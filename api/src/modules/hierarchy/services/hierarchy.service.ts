import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type SQL, sql } from 'drizzle-orm';
import {
  AdminTransaction,
  type Actor,
} from '../../auth/services/admin-transaction.service.js';
import type { Tx } from '../../auth/services/auth-audit.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import type { Env } from '../../../config/env.js';
import type { CreateNodeDto } from '../dto/create-node.dto.js';
import type { ProjectListQuery } from '../dto/project-list.dto.js';
import { COUNT_CAP, type Page } from '../../users/list-page.js';
import {
  NODE_CODE,
  NODE_CODE_MESSAGE,
  type NodeFieldsDto,
} from '../dto/node-fields.dto.js';

export const MAX_LEVEL = 7;
/** The master data field whose code values are the node types (Master data > Code values). */
const NODE_TYPE_FIELD = 'GIS001';
const LEVELS = [1, 2, 3, 4, 5, 6, 7] as const;

export type PathNode = {
  cd: number;
  name: string;
  nodeType: string | null;
  userCd: string | null;
};

/** A node of the flat list: its level, the node it is under (none for a top-level node) and the names from the top down to it. */
export type NodeEntry = PathNode & {
  level: number;
  parentCd: number | null;
  path: string[];
};

export type Listing = { path: PathNode[]; nodes: PathNode[]; level: number };

type Row = Record<string, string | number | boolean | null>;

/**
 * The code of a node when none is given: its name in upper case with letters and digits kept (a zone), and for a node below a
 * zone the code of its parent in front (a Project: ZONE_Project). A name without Latin letters or digits falls back to its number.
 */
const deriveCode = (
  name: string,
  cd: number,
  parentCd: string | null,
): string => {
  const own =
    name
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || `N${cd}`;
  return (parentCd ? `${parentCd}_${own}` : own).slice(0, 50);
};

const col = (name: string) => sql.raw(name);
/** The column holding the code of a level; for a node that exists only as a row's leaf, the leaf columns. */
const lvl = (n: number, field: 'cd' | 'value' | 'node_type' | 'user_cd') =>
  col(n > MAX_LEVEL ? `leaf_${field}` : `lvl${n}_${field}`);
const anyColumnEquals = (cd: number): SQL =>
  sql.join(
    [...LEVELS.map((n) => sql`${lvl(n, 'cd')} = ${cd}`), sql`leaf_cd = ${cd}`],
    sql` OR `,
  );

/** The nodes a row describes, top down. A leaf that is not on the path (older data) is the node below its last level. */
const rowPath = (row: Row): PathNode[] => {
  // A column a query left out (a level below the ones it needs) is no node either.
  const path = LEVELS.filter((n) => row[`lvl${n}_cd`] != null).map((n) => ({
    cd: row[`lvl${n}_cd`] as number,
    name: row[`lvl${n}_value`] as string,
    nodeType: row[`lvl${n}_node_type`] as string | null,
    userCd: row[`lvl${n}_user_cd`] as string | null,
  }));
  const leafCd = row['leaf_cd'] as number | null;
  if (leafCd != null && !path.some((node) => node.cd === leafCd)) {
    path.push({
      cd: leafCd,
      name: row['leaf_value'] as string,
      nodeType: row['leaf_node_type'] as string | null,
      userCd: row['leaf_user_cd'] as string | null,
    });
  }
  return path;
};

/**
 * A node the person may see: in their area, or above a place of theirs (the way down to it). Someone at the top sees all.
 * `level` is the level of the node `cd`.
 */
const visible = (cd: SQL, level: SQL): SQL =>
  sql`((SELECT master.admin_is_global()) OR master.admin_covers_node((${cd})::int)
       OR EXISTS (SELECT 1 FROM master.session_places() p WHERE master.node_under(p.node_cd, (${cd})::int, (${level})::smallint)))`;

const names = (depth: number): SQL =>
  sql`(ARRAY[${sql.join(
    LEVELS.filter((n) => n <= depth).map((n) => lvl(n, 'value')),
    sql`, `,
  )}])::text[]`;

/**
 * The names from the top down to the node `cd` of `level` (8: a leaf below level 7), as text[]; empty when no active row
 * carries the node. Each level is looked up by its own column; a leaf of older data is found by the leaf column.
 */
export const pathOf = (cd: SQL, level: SQL): SQL =>
  sql`COALESCE(CASE ${level} ${sql.join(
    LEVELS.map(
      (n) =>
        sql`WHEN ${sql.raw(String(n))} THEN (SELECT ${names(n)} FROM master.proj_hier WHERE status = 'ACTIVE' AND ${lvl(n, 'cd')} = ${cd} ORDER BY id LIMIT 1)`,
    ),
    sql` `,
  )} END,
    (SELECT array_remove(${names(MAX_LEVEL)}, NULL) || leaf_value::text FROM master.proj_hier WHERE status = 'ACTIVE' AND leaf_cd = ${cd} ORDER BY id LIMIT 1),
    '{}'::text[])`;

/**
 * The project hierarchy in master.proj_hier. Every row holds the whole path of its node (level 1 to 7) and a leaf. A node is
 * known by its code, and its position is the level that carries that code. Rows written by this service describe one node each
 * (the node's own level and the leaf are the same node); older rows describe a leaf below a path, which is read the same way.
 */
@Injectable()
export class HierarchyService {
  constructor(
    private readonly admin: AdminTransaction,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** The children of a node (or the top-level nodes), with the path that leads to it. */
  list(
    actor: Actor,
    client: ClientInfo,
    parentCd: number | undefined,
  ): Promise<Listing> {
    return this.admin.run(actor, client, 'hierarchy_admin.VIEW', async (tx) => {
      const parent =
        parentCd === undefined ? undefined : await this.locate(tx, parentCd);
      // A node outside the person's area is not found, the same as one that does not exist.
      if (parent && !(await this.sees(tx, parentCd!, parent.level))) {
        throw new NotFoundException('Node not found');
      }
      const level = parent?.level ?? 0;
      if (level >= MAX_LEVEL) {
        return { path: parent!.path, nodes: [], level };
      }
      const nodes = await this.children(tx, parent, true);
      return { path: parent?.path ?? [], nodes, level };
    });
  }

  /** The authority and the zones the person may see (levels 1 and 2), for the zone filter and the form. */
  top(actor: Actor, client: ClientInfo): Promise<NodeEntry[]> {
    return this.admin.run(actor, client, 'hierarchy_admin.VIEW', async (tx) =>
      this.inArea(tx, await this.nodes(tx, 2), true),
    );
  }

  /**
   * One page of the schemes (Projects, level 3) the person may see, newest first: of one zone, and holding the words in
   * the names from the zone down or in the user code.
   */
  projects(
    actor: Actor,
    client: ClientInfo,
    q: ProjectListQuery,
  ): Promise<Page<NodeEntry>> {
    return this.admin.run(actor, client, 'hierarchy_admin.VIEW', async (tx) => {
      const words = q.q.toLowerCase();
      const wanted = (await this.nodes(tx, 3)).filter(
        (node) =>
          node.level === 3 &&
          (q.zoneCd === undefined || node.parentCd === q.zoneCd) &&
          (!words ||
            `${node.path.slice(1).join(' ')} ${node.userCd ?? ''}`
              .toLowerCase()
              .includes(words)),
      );
      const shown = (await this.inArea(tx, wanted, true)).sort(
        (a, b) => b.cd - a.cd,
      );
      // Counted like every list: past COUNT_CAP it says "more than".
      return {
        rows: shown.slice(q.offset, q.offset + q.limit),
        total: Math.min(shown.length, COUNT_CAP + 1),
      };
    });
  }

  /**
   * The active nodes of levels 1 to `depth` (all of them by default), inside a transaction that has already been allowed, for
   * screens that offer a place to choose. Only the columns of those levels are read, each path once.
   */
  async nodes(tx: Tx, depth = MAX_LEVEL + 1): Promise<NodeEntry[]> {
    const levels = LEVELS.filter((n) => n <= depth);
    const fields = ['cd', 'value', 'node_type', 'user_cd'] as const;
    // The leaf is a node of its own when it is not on the path, and within `depth` only while the path is shorter.
    const leafOwn = sql.join(
      [
        ...(depth > MAX_LEVEL ? [] : [sql`${lvl(depth, 'cd')} IS NULL`]),
        ...levels.map((n) => sql`leaf_cd IS DISTINCT FROM ${lvl(n, 'cd')}`),
      ],
      sql` AND `,
    );
    const { rows } = await tx.execute<Row>(sql`
      SELECT DISTINCT ${sql.join(
        [
          ...levels.flatMap((n) => fields.map((field) => lvl(n, field))),
          ...fields.map(
            (field) =>
              sql`CASE WHEN ${leafOwn} THEN ${col(`leaf_${field}`)} END AS ${col(`leaf_${field}`)}`,
          ),
        ],
        sql`, `,
      )}
        FROM master.proj_hier WHERE status = 'ACTIVE'`);
    const nodes = new Map<number, NodeEntry>();
    for (const row of rows) {
      const path = rowPath(row);
      path.forEach((node, index) => {
        if (!nodes.has(node.cd)) {
          nodes.set(node.cd, {
            ...node,
            level: index + 1,
            parentCd: path[index - 1]?.cd ?? null,
            path: path.slice(0, index + 1).map(({ name }) => name),
          });
        }
      });
    }
    return [...nodes.values()].sort((a, b) =>
      a.path.join('\u0000').localeCompare(b.path.join('\u0000')),
    );
  }

  /** The nodes in the person's area; with `above`, also the nodes above a place of theirs (the way down to it). */
  async inArea(
    tx: Tx,
    nodes: NodeEntry[],
    above = false,
  ): Promise<NodeEntry[]> {
    if (nodes.length === 0) {
      return nodes;
    }
    const { rows } = await tx.execute<{ cd: number }>(sql`
      SELECT n.cd FROM unnest(string_to_array(${nodes.map((node) => node.cd).join(',')}, ',')::int[],
                              string_to_array(${nodes.map((node) => node.level).join(',')}, ',')::int[]) AS n(cd, level)
       WHERE ${above ? visible(sql`n.cd`, sql`n.level`) : sql`(SELECT master.admin_is_global()) OR master.admin_covers_node(n.cd)`}`);
    const area = new Set(rows.map((row) => Number(row.cd)));
    return nodes.filter((node) => area.has(node.cd));
  }

  /** Where a node is (its level and the nodes from the top down to it), or nothing when no active node has this code. */
  async find(
    tx: Tx,
    cd: number,
  ): Promise<{ level: number; path: PathNode[]; row: Row } | undefined> {
    const { rows } = await tx.execute<Row>(
      sql`SELECT * FROM master.proj_hier WHERE status = 'ACTIVE' AND (${anyColumnEquals(cd)}) ORDER BY id LIMIT 1`,
    );
    const row = rows[0];
    if (!row) {
      return undefined;
    }
    const level = rowPath(row).findIndex((node) => node.cd === cd) + 1;
    return { level, path: rowPath(row).slice(0, level), row };
  }

  create(
    actor: Actor,
    client: ClientInfo,
    dto: CreateNodeDto,
  ): Promise<{ cd: number }> {
    return this.admin.run(
      actor,
      client,
      'hierarchy_admin.CREATE',
      async (tx) => {
        await this.lockWrites(tx);
        const parent =
          dto.parentCd === undefined
            ? undefined
            : await this.locate(tx, dto.parentCd);
        if (parent && dto.moduleCd) {
          throw new BadRequestException(
            'moduleCd is only for a top-level node; the others take the module of their parent',
          );
        }
        const level = (parent?.level ?? 0) + 1;
        if (level > MAX_LEVEL) {
          throw new BadRequestException(
            `The hierarchy has at most ${MAX_LEVEL} levels`,
          );
        }
        await this.requireNodeType(tx, dto.nodeType);
        await this.requireFreeName(tx, parent, dto.name);

        const next = await tx.execute<{ cd: number }>(sql`
        SELECT 1 + GREATEST(${sql.join([...LEVELS.map((n) => sql`COALESCE(MAX(${lvl(n, 'cd')}), 0)`), sql`COALESCE(MAX(leaf_cd), 0)`], sql`, `)}) AS cd
          FROM master.proj_hier`);
        const cd = next.rows[0]!.cd;
        const parentCode =
          parent && parent.level >= 2
            ? parent.path[parent.level - 1]!.userCd
            : null;
        const userCd = dto.userCd ?? deriveCode(dto.name, cd, parentCode);
        if (!NODE_CODE.test(userCd)) {
          throw new BadRequestException(NODE_CODE_MESSAGE);
        }
        await this.requireFreeCode(tx, userCd);

        const path: PathNode[] = [
          ...(parent?.path ?? []),
          { cd, name: dto.name, nodeType: dto.nodeType, userCd },
        ];
        const columns: [SQL, string | number | boolean | null][] = [];
        path.forEach((node, index) => {
          const n = index + 1;
          columns.push(
            [lvl(n, 'cd'), node.cd],
            [lvl(n, 'value'), node.name],
            [lvl(n, 'node_type'), node.nodeType],
            [lvl(n, 'user_cd'), node.userCd],
          );
        });
        columns.push(
          [col('leaf_cd'), cd],
          [col('leaf_value'), dto.name],
          [col('leaf_node_type'), dto.nodeType],
          [col('leaf_user_cd'), userCd],
          [
            col('module_cd'),
            parent?.row['module_cd'] ?? dto.moduleCd ?? 'ADMIN',
          ],
          [
            col('fin_year'),
            parent?.row['fin_year'] ?? new Date().getFullYear(),
          ],
          [col('status'), 'ACTIVE'],
          [col('is_leaf'), 1],
        );
        await tx.execute(sql`INSERT INTO master.proj_hier (${sql.join(
          columns.map(([name]) => name),
          sql`, `,
        )})
                           VALUES (${sql.join(
                             columns.map(([, value]) => sql`${value}`),
                             sql`, `,
                           )})`);
        if (parent) {
          // The parent is a node with children now, not a leaf.
          await tx.execute(
            sql`UPDATE master.proj_hier SET is_leaf = 0 WHERE status = 'ACTIVE' AND leaf_cd = ${parent.path[parent.level - 1]!.cd} AND is_leaf = 1`,
          );
        }
        await this.admin.record(tx, actor, client, 'NODE_CREATED', {
          cd,
          userCd,
          name: dto.name,
          level,
          parentCd: dto.parentCd ?? null,
        });
        return { cd };
      },
    );
  }

  /** The name, code and type are copied into every row that carries the node, as the path of a row is stored in the row. */
  update(
    actor: Actor,
    client: ClientInfo,
    cd: number,
    dto: NodeFieldsDto,
  ): Promise<void> {
    return this.admin.run(
      actor,
      client,
      'hierarchy_admin.UPDATE',
      async (tx) => {
        await this.lockWrites(tx);
        const node = await this.locate(tx, cd);
        const current = node.path[node.level - 1]!;
        // Without a code given, the code follows the name: kept while the name is, made again from the new name when it changes.
        const parentNode = node.path[node.level - 2];
        const userCd =
          dto.userCd ??
          (current.name === dto.name && current.userCd
            ? current.userCd
            : deriveCode(
                dto.name,
                cd,
                parentNode && node.level > 2 ? parentNode.userCd : null,
              ));
        if (current.userCd?.toLowerCase() !== userCd.toLowerCase()) {
          if (!NODE_CODE.test(userCd)) {
            throw new BadRequestException(NODE_CODE_MESSAGE);
          }
          await this.requireFreeCode(tx, userCd);
        }
        if (current.nodeType !== dto.nodeType) {
          await this.requireNodeType(tx, dto.nodeType);
        }
        if (current.name !== dto.name) {
          await this.requireFreeName(
            tx,
            node.level > 1
              ? await this.locate(tx, node.path[node.level - 2]!.cd)
              : undefined,
            dto.name,
            cd,
          );
        }
        await tx.execute(sql`UPDATE master.proj_hier SET leaf_value = ${dto.name}, leaf_node_type = ${dto.nodeType}, leaf_user_cd = ${userCd}
                            WHERE status = 'ACTIVE' AND leaf_cd = ${cd}`);
        await tx.execute(sql`UPDATE master.proj_hier SET ${lvl(node.level, 'value')} = ${dto.name}, ${lvl(node.level, 'node_type')} = ${dto.nodeType},
                                  ${lvl(node.level, 'user_cd')} = ${userCd}
                            WHERE status = 'ACTIVE' AND ${lvl(node.level, 'cd')} = ${cd}`);
        await this.admin.record(tx, actor, client, 'NODE_UPDATED', {
          cd,
          from: current,
          to: { name: dto.name, nodeType: dto.nodeType, userCd },
        });
      },
    );
  }

  /**
   * Nodes are never deleted: the node and everything below it become INACTIVE, which keeps the history. Access is decided by
   * the database from the whole table, whatever the status, so a node that still carries access (or holds the administration
   * root) is refused: the access has to be revoked first. So is a node with live GIS files or surveys waiting below it.
   */
  deactivate(actor: Actor, client: ClientInfo, cd: number): Promise<void> {
    return this.admin.run(
      actor,
      client,
      'hierarchy_admin.UPDATE',
      async (tx) => {
        await this.lockWrites(tx);
        const node = await this.locate(tx, cd);
        const codes = await this.subtree(tx, node);
        if (
          codes.includes(this.config.get('ADMIN_ROOT_NODE_CD', { infer: true }))
        ) {
          throw new ConflictException(
            'The administration root cannot be deactivated',
          );
        }
        const inCodes = sql.join(
          codes.map((code) => sql`${code}`),
          sql`, `,
        );
        // Roles have no place (migration 62): access at a place is a placing on the Access management screen.
        const access = await tx.execute(sql`
          SELECT 1 FROM master.data_assignment
           WHERE node_cd IN (${inCodes}) AND status = 'ACTIVE' AND now() < valid_upto LIMIT 1`);
        if (access.rows.length > 0) {
          throw new ConflictException(
            'Access is still granted at this node or below it. Revoke it first',
          );
        }
        // GIS files, and surveys waiting for review, would be left at a place nobody can choose any more.
        const data = await tx.execute(sql`
          SELECT 1 FROM gis.datasets WHERE scheme_cd IN (${inCodes}) AND status <> 'DELETED'
          UNION ALL
          SELECT 1 FROM survey.submissions WHERE scheme_cd IN (${inCodes}) AND status = 'SUBMITTED'
          LIMIT 1`);
        if (data.rows.length > 0) {
          throw new ConflictException(
            'GIS files or surveys waiting for review are still at this node or below it. Delete or review them first',
          );
        }
        const { rows } = await tx.execute<{
          id: number;
        }>(sql`UPDATE master.proj_hier SET status = 'INACTIVE'
                            WHERE status = 'ACTIVE' AND (leaf_cd = ${cd} OR ${lvl(node.level, 'cd')} = ${cd}) RETURNING id`);
        const parent = node.path[node.level - 2];
        if (parent) {
          // A parent whose last child is gone is a leaf again.
          await tx.execute(sql`UPDATE master.proj_hier SET is_leaf = 1
                              WHERE status = 'ACTIVE' AND is_leaf = 0 AND leaf_cd = ${parent.cd}
                                AND NOT EXISTS (SELECT 1 FROM master.proj_hier c WHERE c.status = 'ACTIVE' AND ${sql.raw(`c.lvl${node.level - 1}_cd`)} = ${parent.cd} AND c.leaf_cd <> ${parent.cd})`);
        }
        await this.admin.record(tx, actor, client, 'NODE_DEACTIVATED', {
          cd,
          level: node.level,
          rows: rows.length,
        });
      },
    );
  }

  /** One writer at a time: every change reads the tree first (the parent, the codes in use, the next code) and must not race another. */
  private lockWrites(tx: Tx) {
    return tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('master.proj_hier writes'))`,
    );
  }

  /** The active children of a node (the top-level nodes when there is no parent). */
  private async children(
    tx: Tx,
    parent: { level: number; path: PathNode[] } | undefined,
    seen = false,
  ): Promise<PathNode[]> {
    const level = parent?.level ?? 0;
    if (level >= MAX_LEVEL) {
      return [];
    }
    const child = level + 1;
    const { rows } = await tx.execute<PathNode>(sql`
        SELECT cd, name, "nodeType", "userCd" FROM (
          SELECT DISTINCT ON (COALESCE(${lvl(child, 'cd')}, leaf_cd))
                 COALESCE(${lvl(child, 'cd')}, leaf_cd) AS cd, COALESCE(${lvl(child, 'value')}, leaf_value) AS name,
                 COALESCE(${lvl(child, 'node_type')}, leaf_node_type) AS "nodeType",
                 COALESCE(${lvl(child, 'user_cd')}, leaf_user_cd) AS "userCd"
            FROM master.proj_hier
           WHERE status = 'ACTIVE'
             AND ${parent ? sql`${lvl(level, 'cd')} = ${parent.path[level - 1]!.cd} AND COALESCE(${lvl(child, 'cd')}, leaf_cd) <> ${parent.path[level - 1]!.cd}` : sql`${lvl(1, 'cd')} IS NOT NULL`}
           ORDER BY COALESCE(${lvl(child, 'cd')}, leaf_cd), id) children
         ${seen ? sql`WHERE ${visible(sql`cd`, sql`${child}`)}` : sql``}
        ORDER BY cd DESC`);
    return rows;
  }

  /** The code of the node and of every node below it (the nodes that deactivating it deactivates). */
  private async subtree(
    tx: Tx,
    { level, path }: { level: number; path: PathNode[] },
  ): Promise<number[]> {
    const cd = path[level - 1]!.cd;
    const columns = [
      ...LEVELS.filter((n) => n >= level).map((n) => lvl(n, 'cd')),
      col('leaf_cd'),
    ];
    const { rows } = await tx.execute<{ cd: number }>(sql`
      SELECT DISTINCT unnest(ARRAY[${sql.join(columns, sql`, `)}]) AS cd FROM master.proj_hier
       WHERE status = 'ACTIVE' AND (leaf_cd = ${cd} OR ${lvl(level, 'cd')} = ${cd})`);
    return rows.map((row) => row.cd).filter((code) => code !== null);
  }

  /** Where a node is: its level, and the nodes from the top down to and including itself. */
  private async locate(
    tx: Tx,
    cd: number,
  ): Promise<{ level: number; path: PathNode[]; row: Row }> {
    const found = await this.find(tx, cd);
    if (!found) {
      throw new NotFoundException('Node not found');
    }
    return found;
  }

  private async sees(tx: Tx, cd: number, level: number): Promise<boolean> {
    const { rows } = await tx.execute<{ ok: boolean }>(
      sql`SELECT ${visible(sql`${cd}`, sql`${level}`)} AS ok`,
    );
    return rows[0]?.ok === true;
  }

  /** A node is given one of the types of the master data. An older node keeps the type it has while that is not changed. */
  private async requireNodeType(tx: Tx, nodeType: string): Promise<void> {
    const { rows } = await tx.execute(sql`
      SELECT 1 FROM master.code_value WHERE field_code = ${NODE_TYPE_FIELD} AND code = ${nodeType} AND status = 'ACTIVE'`);
    if (!rows[0]) {
      throw new BadRequestException('Choose a node type from the list');
    }
  }

  /** A code names one active node. It is looked for in every level, as nodes above a leaf have no row of their own in older data. */
  private async requireFreeCode(tx: Tx, userCd: string): Promise<void> {
    const taken =
      await tx.execute(sql`SELECT 1 FROM master.proj_hier WHERE status = 'ACTIVE'
      AND (${sql.join([...LEVELS.map((n) => sql`lower(${lvl(n, 'user_cd')}) = lower(${userCd})`), sql`lower(leaf_user_cd) = lower(${userCd})`], sql` OR `)}) LIMIT 1`);
    if (taken.rows.length > 0) {
      throw new ConflictException(
        `The code ${userCd} is already used by another node`,
      );
    }
  }

  /** Two siblings are not given the same name (in any case), as the choices in a level would look the same. */
  private async requireFreeName(
    tx: Tx,
    parent: { level: number; path: PathNode[] } | undefined,
    name: string,
    exceptCd?: number,
  ): Promise<void> {
    const taken = (await this.children(tx, parent)).some(
      (sibling) =>
        sibling.cd !== exceptCd &&
        sibling.name.toLowerCase() === name.toLowerCase(),
    );
    if (taken) {
      throw new ConflictException(
        `${name} already exists here. Names are unique within the same parent`,
      );
    }
  }
}
