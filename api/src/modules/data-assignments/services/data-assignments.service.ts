import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Readable } from 'node:stream';
import { type SQL, sql } from 'drizzle-orm';
import { coversNode, coversUser } from '../../auth/utils/admin-area.js';
import {
  AdminTransaction,
  type Actor,
} from '../../auth/services/admin-transaction.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import type { Tx } from '../../auth/services/auth-audit.service.js';
import { CSV_MAX_ROWS, exportSize, streamCsv } from '../../survey/csv.js';
import {
  HierarchyService,
  type NodeEntry,
  pathOf,
} from '../../hierarchy/services/hierarchy.service.js';
import { type Page, matches, paged } from '../../users/list-page.js';
import type {
  AssignDto,
  DataAssignmentQuery,
} from '../dto/data-assignment.dto.js';

/** Newest first; the id keeps rows placed at the same moment in one order. */
const ORDER = sql`a."validFrom" DESC, a.id DESC`;

/** One row of the CSV. */
type CsvRow = {
  n: number;
  userName: string;
  username: string;
  roles: string[];
  path: string[];
  nodeCd: number;
};

/** The deepest level a user can be placed at: level 1 is the authority, 2 a zone, 3 a Project. */
const LAST_LEVEL = 3;

/**
 * A user placed at a node of level 1 to 3: the authority (everything), a zone or a Project. `id` names the assignment for good,
 * through all its versions.
 */
export type DataAssignment = {
  id: number;
  userId: number;
  userName: string;
  username: string;
  nodeCd: number;
  level: number;
  /** The names from the top of the hierarchy down to the node: its location. Empty when the node is no longer in the tree. */
  path: string[];
  /** The roles the user holds now. */
  roles: string[];
};

export type Options = {
  users: { id: number; name: string; username: string }[];
  /** The nodes of levels 1 to 3: the places a user can be assigned to. */
  nodes: NodeEntry[];
  /** For levels 1 to 3: the name of the node type the nodes of that level have (master data), e.g. Authority, Zone, Project. */
  levelNames: string[];
};

/**
 * Who works where (master.data_assignment). A user placed at a node has it and everything below it: the authority gives every
 * zone, a zone all its Projects, a Project that Project only. It is set here directly, with no approval. A row is in force while its status is ACTIVE and today is within its
 * dates; making it inactive sets its status. Rows are never deleted, and every change is in the audit log.
 */
@Injectable()
export class DataAssignmentsService {
  constructor(
    private readonly admin: AdminTransaction,
    private readonly hierarchy: HierarchyService,
  ) {}

  /**
   * The assignments in force, newest first, a page at a time, with the location of each and the roles of the user. `node`
   * narrows the list to the people who work there; the search looks at the user, the roles and the location.
   */
  list(
    actor: Actor,
    client: ClientInfo,
    q: DataAssignmentQuery,
  ): Promise<Page<DataAssignment>> {
    return this.admin.run(
      actor,
      client,
      'data_assignment.VIEW',
      async (tx) => {
        const from = await this.inForce(tx, q);
        if (!from) {
          return { rows: [], total: 0 };
        }
        return paged<DataAssignment>(
          tx,
          sql`SELECT a.id, a."userId", a."userName", a.username, a."nodeCd", a.level, a.path, a.roles`,
          from,
          ORDER,
          q,
        );
      },
    );
  }

  /**
   * The same list as CSV, all of it (not one page), with the same node and search: streamed, and refused before anything is
   * read when it has more than CSV_MAX_ROWS rows. The download is in the audit log.
   */
  csv(
    actor: Actor,
    client: ClientInfo,
    q: DataAssignmentQuery,
  ): Promise<Readable> {
    return streamCsv<CsvRow>(
      (work) => this.admin.run(actor, client, 'data_assignment.VIEW', work),
      async (tx) => {
        // A node no longer in the hierarchy has nobody: the file holds the header only, as the list shows no rows.
        const from = await this.inForce(tx, q);
        const { rows: counted } = from
          ? await tx.execute<{ n: number }>(
              sql`SELECT count(*)::int AS n FROM (SELECT 1 ${from} LIMIT ${CSV_MAX_ROWS + 1}) capped`,
            )
          : { rows: [{ n: 0 }] };
        exportSize(counted[0]!.n);
        await this.admin.record(tx, actor, client, 'DATA_ASSIGNMENTS_EXPORTED', {
          rows: counted[0]!.n,
          filters: { node: q.node, q: q.q },
        });
        return {
          header: ['S.No.', 'User', 'Username', 'Assigned role', 'Location'],
          queries: from
            ? [
                sql`SELECT row_number() OVER (ORDER BY ${ORDER})::int AS n, a."userName", a.username, a.roles, a.path, a."nodeCd"
                    ${from} ORDER BY ${ORDER}`,
              ]
            : [],
          cells: (row) => [
            row.n,
            row.userName,
            row.username,
            row.roles.join(', ') || 'No role yet',
            row.path.length > 0 ? row.path.join(' › ') : `Node ${row.nodeCd}, no longer in the hierarchy`,
          ],
        };
      },
    );
  }

  /**
   * The FROM and WHERE of the assignments in force that the person may see, after the node and the search; null when the
   * node is not in the hierarchy. `node` keeps everyone who works there: placed at the node, below it, or above it.
   */
  private async inForce(tx: Tx, q: DataAssignmentQuery): Promise<SQL | null> {
    let under = sql`TRUE`;
    if (q.node !== undefined) {
      const node = await this.hierarchy.find(tx, q.node);
      if (!node) {
        return null;
      }
      // Everyone who works there: placed at the node or below it, or above it (a zone's person covers its schemes).
      under = sql`(master.node_under(da.node_cd, ${q.node}::int, ${node.level}::smallint)
                   OR master.node_under(${q.node}::int, da.node_cd, da.node_level))`;
    }
    return sql`FROM (
      SELECT da.assignment_bk::int AS id, u.user_id::int AS "userId", u.full_name AS "userName", u.username,
             da.node_cd AS "nodeCd", da.node_level AS level, da.valid_from AS "validFrom",
             ${pathOf(sql`da.node_cd`, sql`da.node_level`)} AS path,
             COALESCE((SELECT array_agg(DISTINCT r.role_name ORDER BY r.role_name)
                         FROM master.role_assignments ra JOIN master.roles r ON r.role_id = ra.role_id AND r.is_active
                        WHERE ra.user_id = da.user_id AND ra.valid_during @> now()), '{}') AS roles
        FROM master.data_assignment da
        JOIN auth.users u ON u.user_id = da.user_id
       WHERE da.status = 'ACTIVE' AND now() >= da.valid_from AND now() < da.valid_upto
         AND ${coversNode(sql`da.node_cd`)} AND ${under}) a
     WHERE ${matches(q.q, sql`a."userName"`, sql`a.username`, sql`array_to_string(a.roles, ' ')`, sql`array_to_string(a.path, ' ')`)}`;
  }

  /** What the form offers: the users who can be assigned and the places. */
  options(actor: Actor, client: ClientInfo): Promise<Options> {
    return this.admin.run(
      actor,
      client,
      'data_assignment.VIEW',
      async (tx) => {
        const users = await tx.execute<Options['users'][number]>(sql`
          SELECT user_id::int AS id, full_name AS name, username FROM auth.users
           WHERE status = 'ACTIVE' AND ${coversUser(sql`user_id`)} ORDER BY full_name, user_id`);
        const nodes = await this.hierarchy.inArea(
          tx,
          await this.hierarchy.nodes(tx, LAST_LEVEL),
        );
        const { rows: types } = await tx.execute<{
          code: string;
          name: string;
        }>(
          sql`SELECT code, value AS name FROM master.code_value WHERE field_code = 'GIS001' AND status = 'ACTIVE'`,
        );
        const typeName = new Map(types.map((type) => [type.code, type.name]));
        // The types used at a level, by name; two different types at one level are both named.
        const levelNames = Array.from({ length: LAST_LEVEL }, (_, index) =>
          [
            ...new Set(
              nodes
                .filter((node) => node.level === index + 1 && node.nodeType)
                .map((node) => typeName.get(node.nodeType!) ?? node.nodeType!),
            ),
          ].join(' / '),
        );
        return { users: users.rows, nodes, levelNames };
      },
    );
  }

  assign(
    actor: Actor,
    client: ClientInfo,
    dto: AssignDto,
  ): Promise<{ id: number }> {
    return this.admin.run(
      actor,
      client,
      'data_assignment.CREATE',
      async (tx) => {
        const found = await this.hierarchy.find(tx, dto.nodeCd);
        if (!found || found.level > LAST_LEVEL) {
          throw new BadRequestException('Choose a node of level 1 to 3');
        }
        const place = { ...found.path[found.level - 1]!, level: found.level };
        await this.admin.assertCoversNode(tx, place.cd);
        await this.admin.assertCoversUser(tx, dto.userId);
        // Placing a user is as strong as managing them: not a user with more access than the person.
        await this.admin.assertUserWithin(tx, actor, dto.userId);
        const user = await tx.execute(
          sql`SELECT 1 FROM auth.users WHERE user_id = ${dto.userId} AND status = 'ACTIVE'`,
        );
        if (!user.rows[0]) {
          throw new BadRequestException('Choose an active user');
        }
        // One placing of a user at a time, so two requests cannot both find the place free.
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtext('da-user'), ${dto.userId}::int)`,
        );
        // A place is covered when the place itself or any place above it is assigned already.
        const covering = new Map(found.path.map((node) => [node.cd, node.name]));
        const held = await tx.execute<{ nodeCd: number }>(sql`
          SELECT node_cd AS "nodeCd" FROM master.data_assignment
           WHERE user_id = ${dto.userId} AND status = 'ACTIVE' AND now() < valid_upto
             AND node_cd IN (${sql.join(
               [...covering.keys()].map((cd) => sql`${cd}`),
               sql`, `,
             )})
           ORDER BY node_level DESC LIMIT 1`);
        const covered = held.rows[0];
        if (covered) {
          throw new ConflictException(
            covered.nodeCd === place.cd
              ? 'This user is already assigned here'
              : `This user already has ${covering.get(covered.nodeCd)}, which covers this place`,
          );
        }
        const { rows } = await tx.execute<{ id: number }>(sql`
          INSERT INTO master.data_assignment (assignment_bk, node_cd, node_level, user_id, changed_by, change_reason)
          VALUES (nextval('master.data_assignment_id_seq'), ${place.cd}, ${place.level}, ${dto.userId}, ${actor.userId}, 'Assigned on the Access management screen')
          RETURNING assignment_bk::int AS id`);
        const { id } = rows[0]!;
        await this.admin.record(tx, actor, client, 'DATA_ASSIGNED', {
          id,
          userId: dto.userId,
          nodeCd: place.cd,
          level: place.level,
        });
        return { id };
      },
    );
  }

  /** Makes an assignment inactive from now on: its own row gets status INACTIVE. The change is kept in the audit log. */
  end(actor: Actor, client: ClientInfo, id: number): Promise<void> {
    return this.admin.run(
      actor,
      client,
      'data_assignment.DELETE',
      async (tx) => {
        const { rows: target } = await tx.execute<{
          nodeCd: number;
          userId: number;
        }>(sql`
          SELECT node_cd AS "nodeCd", user_id::int AS "userId" FROM master.data_assignment
           WHERE assignment_bk = ${id} AND status = 'ACTIVE' AND now() < valid_upto FOR UPDATE`);
        if (!target[0]) {
          throw new NotFoundException('Assignment not found');
        }
        await this.admin.assertCoversNode(tx, target[0].nodeCd);
        await this.admin.assertUserWithin(tx, actor, target[0].userId);
        await this.admin.assertNotLastAdministrator(tx, {
          userId: target[0].userId,
        });
        const { rows } = await tx.execute<{
          nodeCd: number;
          userId: number;
        }>(sql`
          UPDATE master.data_assignment
             SET status = 'INACTIVE', valid_upto = now(), changed_by = ${actor.userId}, changed_at = now(),
                 change_reason = 'Made inactive on the Access management screen'
           WHERE assignment_bk = ${id} AND status = 'ACTIVE' AND now() < valid_upto
          RETURNING node_cd AS "nodeCd", user_id::int AS "userId"`);
        const current = rows[0];
        if (!current) {
          throw new NotFoundException('Assignment not found');
        }
        await this.admin.record(tx, actor, client, 'DATA_ASSIGNMENT_ENDED', {
          id,
          userId: current.userId,
          nodeCd: current.nodeCd,
        });
      },
    );
  }
}
