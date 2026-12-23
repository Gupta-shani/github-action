import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import type { Actor } from '../../auth/services/admin-transaction.service.js';
import type { Tx } from '../../auth/services/auth-audit.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import { GisAccess } from '../../gis/services/gis-access.service.js';
import type {
  ReviewerAddDto,
  ReviewerBulkDto,
  ReviewerSchemesQueryDto,
} from '../dto/survey.dto.js';
import { lockScheme } from '../survey-place.js';
import { writeLog } from '../survey-log.js';

/** The words of a refusal that stops a switch or a removal while surveys wait: said to the admin as they are. */
export const pending = (n: number) =>
  n === 1 ? '1 survey is' : `${n} surveys are`;
export const pendingThem = (n: number) => (n === 1 ? 'it' : 'them');

const likePattern = (text: string) =>
  `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * Who may review each scheme's surveys. Reviewer mode on: only the people listed for the scheme (who also hold the review
 * permission at its place) can approve, return or reject. Built for thousands of schemes: the table is paged on the server and
 * a change can go to many schemes at once, written to the survey log as one row.
 */
@Injectable()
export class ReviewersService {
  constructor(private readonly access: GisAccess) {}

  /**
   * Every scheme the caller may see, with its zone, mode, waiting surveys and listed reviewers: a CTE named `rows`. Who may
   * see which scheme is one set-based query (survey.allowed_schemes), not a decision per scheme: it has to serve 10,000+.
   */
  private base(client: ClientInfo): SQL {
    const env = this.access.env(client);
    return sql`
      schemes AS (SELECT p.zone_cd, p.zone_name, p.place_cd AS scheme_cd, p.name AS scheme_name, p.kind FROM gis.places p),
      modes AS (
        SELECT DISTINCT ON (l.scheme_cd) l.scheme_cd, l.event = 'REVIEW_MODE_ON' AS mode_on, l.occurred_at AS changed_at,
               l.reason AS changed_reason, (SELECT u.full_name FROM auth.users u WHERE u.user_id = l.user_id) AS changed_by
          FROM survey.log l
         WHERE l.event IN ('REVIEW_MODE_ON', 'REVIEW_MODE_OFF') AND l.scheme_cd IS NOT NULL ORDER BY l.scheme_cd, l.log_id DESC),
      waiting AS (SELECT s.scheme_cd, count(*)::int AS n FROM survey.submissions s WHERE s.status = 'SUBMITTED' GROUP BY s.scheme_cd),
      revs AS (
        SELECT sr.scheme_cd, count(*)::int AS n, (array_agg(u.full_name ORDER BY u.full_name))[1:2] AS names
          FROM survey.scheme_reviewers sr JOIN auth.users u ON u.user_id = sr.user_id GROUP BY sr.scheme_cd),
      rows AS (
        SELECT s.zone_cd, s.zone_name, s.scheme_cd, s.scheme_name, s.kind, COALESCE(m.mode_on, TRUE) AS mode_on,
               COALESCE(w.n, 0) AS waiting, COALESCE(r.n, 0) AS reviewers, COALESCE(r.names, '{}') AS names,
               m.changed_at, m.changed_by, m.changed_reason
          FROM schemes s LEFT JOIN modes m ON m.scheme_cd = s.scheme_cd LEFT JOIN waiting w ON w.scheme_cd = s.scheme_cd
          LEFT JOIN revs r ON r.scheme_cd = s.scheme_cd
         WHERE s.scheme_cd IN (SELECT a.scheme_cd FROM survey.allowed_schemes('survey_review_mode.VIEW', ${env}::jsonb) a))`;
  }

  /** The filters of the table as a condition on `rows` (aliased r). */
  private where(q: ReviewerSchemesQueryDto): SQL {
    const parts: SQL[] = [sql`TRUE`];
    if (q.q?.trim()) {
      const text = q.q.trim();
      parts.push(
        sql`(r.scheme_name ILIKE ${likePattern(text)} OR r.scheme_cd::text = ${text})`,
      );
    }
    if (q.zoneCd) parts.push(sql`r.zone_cd = ${q.zoneCd}`);
    if (q.kind)
      parts.push(sql`r.kind = ${q.kind === 'village' ? 'VILLAGE' : 'SCHEME'}`);
    if (q.mode)
      parts.push(q.mode === 'on' ? sql`r.mode_on` : sql`NOT r.mode_on`);
    if (q.reviewers)
      parts.push(
        q.reviewers === 'none' ? sql`r.reviewers = 0` : sql`r.reviewers > 0`,
      );
    if (q.attention === 'modeOnNoReviewer')
      parts.push(sql`r.mode_on AND r.reviewers = 0`);
    if (q.attention === 'waitingNoReviewer')
      parts.push(sql`r.waiting > 0 AND r.reviewers = 0`);
    return sql.join(parts, sql` AND `);
  }

  /** One page of the table, with the totals the filters and the "needs attention" counts need. */
  schemes(actor: Actor, client: ClientInfo, q: ReviewerSchemesQueryDto) {
    const env = this.access.env(client);
    return this.access.tx(actor, client, async (tx) => {
      const { rows } = await tx.execute<{
        page: unknown[];
        total: number;
        attention: number;
        waitingNoReviewer: number;
        all: number;
      }>(sql`
        WITH ${this.base(client)},
        changeable AS (SELECT a.scheme_cd FROM survey.allowed_schemes('survey_review_mode.UPDATE', ${env}::jsonb) a),
        picked AS (
          SELECT r.* FROM rows r WHERE ${this.where(q)}
           ORDER BY r.scheme_cd DESC LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize})
        SELECT (SELECT COALESCE(json_agg(json_build_object(
                  'zoneCd', p.zone_cd, 'zoneName', p.zone_name, 'schemeCd', p.scheme_cd, 'schemeName', p.scheme_name,
                  'village', p.kind = 'VILLAGE',
                  'on', p.mode_on, 'waiting', p.waiting, 'reviewers', p.reviewers, 'names', p.names,
                  'changedAt', p.changed_at, 'changedBy', p.changed_by, 'changedReason', p.changed_reason,
                  'canChange', p.scheme_cd IN (SELECT c.scheme_cd FROM changeable c))
                  ORDER BY p.scheme_cd DESC), '[]'::json) FROM picked p) AS page,
               (SELECT count(*)::int FROM rows r WHERE ${this.where(q)}) AS total,
               (SELECT count(*)::int FROM rows r WHERE r.mode_on AND r.reviewers = 0) AS attention,
               (SELECT count(*)::int FROM rows r WHERE r.waiting > 0 AND r.reviewers = 0) AS "waitingNoReviewer",
               (SELECT count(*)::int FROM rows) AS "all"`);
      const one = rows[0]!;
      return {
        rows: one.page,
        total: one.total,
        page: q.page,
        pageSize: q.pageSize,
        counts: {
          modeOnNoReviewer: one.attention,
          waitingNoReviewer: one.waitingNoReviewer,
          all: one.all,
        },
      };
    });
  }

  /** The zones that have a scheme the caller may see, for the Zone filter (villages have no zone: the kind filter finds them). */
  zones(actor: Actor, client: ClientInfo) {
    return this.access.tx(actor, client, async (tx) => {
      const { rows } = await tx.execute(sql`
        WITH ${this.base(client)}
        SELECT r.zone_cd AS "zoneCd", min(r.zone_name) AS name FROM rows r WHERE r.zone_cd IS NOT NULL GROUP BY r.zone_cd ORDER BY min(r.zone_name)`);
      return rows;
    });
  }

  /** One scheme: its mode, the surveys waiting and every listed reviewer with whether they can review today. */
  scheme(actor: Actor, client: ClientInfo, schemeCd: number) {
    return this.access.tx(actor, client, async (tx) => {
      const decision = await this.access.decideAt(
        tx,
        client,
        'survey_review_mode.VIEW',
        schemeCd,
      );
      const head = await this.head(tx, schemeCd);
      if (!decision.allowed || !head)
        throw new NotFoundException('Scheme or village not found');
      const canChange = (
        await this.access.decideAt(
          tx,
          client,
          'survey_review_mode.UPDATE',
          schemeCd,
        )
      ).allowed;
      const { rows: reviewers } = await tx.execute(sql`
        SELECT sr.user_id::int AS "userId", u.full_name AS "fullName", u.designation, ab.full_name AS "addedBy", sr.added_at AS "addedAt",
               survey.can_review_at(sr.user_id, sr.scheme_cd) AS "canReview"
          FROM survey.scheme_reviewers sr JOIN auth.users u ON u.user_id = sr.user_id LEFT JOIN auth.users ab ON ab.user_id = sr.added_by
         WHERE sr.scheme_cd = ${schemeCd} ORDER BY sr.added_at DESC, sr.user_id DESC`);
      return { ...head, canChange, reviewers };
    });
  }

  /**
   * People who hold the review permission somewhere, found by name: who a change to many schemes can name. Only people whose
   * places meet the caller's (one inside the other), chosen by survey.reviewer_people before its limit.
   */
  people(actor: Actor, client: ClientInfo, q: string | undefined) {
    return this.access.tx(actor, client, async (tx) => {
      const decision = await this.access.decideAt(
        tx,
        client,
        'survey_review_mode.UPDATE',
        null,
      );
      if (!decision.allowed)
        throw new ForbiddenException(
          await this.access.refusalMessage(tx, decision),
        );
      const { rows } = await tx.execute(sql`
        SELECT c.user_id::int AS "userId", c.full_name AS "fullName", c.designation FROM survey.reviewer_people(${q?.trim() ?? ''}, 20) c`);
      return rows;
    });
  }

  /** People who can be listed for the scheme (their role holds the review permission at its place), found by name. */
  candidates(
    actor: Actor,
    client: ClientInfo,
    schemeCd: number,
    q: string | undefined,
  ) {
    return this.access.tx(actor, client, async (tx) => {
      await this.mustChange(tx, client, schemeCd);
      const { rows } = await tx.execute(sql`
        SELECT c.user_id::int AS "userId", c.full_name AS "fullName", c.designation FROM survey.reviewer_candidates(${schemeCd}, ${q?.trim() ?? ''}, 20) c`);
      return rows;
    });
  }

  /** Lists a person for one scheme. They must hold the review permission at the scheme's place. */
  add(actor: Actor, client: ClientInfo, schemeCd: number, dto: ReviewerAddDto) {
    return this.access.tx(actor, client, async (tx) => {
      const scheme = await this.mustChange(tx, client, schemeCd);
      await lockScheme(tx, schemeCd);
      const person = (
        await tx.execute<{ name: string; ok: boolean }>(sql`
          SELECT u.full_name AS name, survey.can_review_at(u.user_id, ${schemeCd}) AS ok FROM auth.users u WHERE u.user_id = ${dto.userId}`)
      ).rows[0];
      if (!person) throw new NotFoundException('Person not found');
      if (!person.ok)
        throw new BadRequestException(
          'This person cannot review at this scheme: their role does not allow reviewing here',
        );
      const { rows } = await tx.execute(sql`
        INSERT INTO survey.scheme_reviewers (scheme_cd, user_id, added_by) VALUES (${schemeCd}, ${dto.userId}, ${actor.userId})
        ON CONFLICT DO NOTHING RETURNING user_id`);
      if (rows.length === 0)
        throw new ConflictException(
          'This person is already a reviewer of the scheme',
        );
      await writeLog(tx, client, actor, {
        event: 'REVIEWER_ADDED',
        schemeCd,
        reason: dto.reason.trim(),
        detail: { scheme, userId: dto.userId, person: person.name },
      });
      return { schemeCd, userId: dto.userId };
    });
  }

  /**
   * Takes a person off a scheme. Not when they are the last listed reviewer who can still review there (survey.can_review_at)
   * while reviewer mode is on or surveys wait: nobody could decide them. A listed person who can no longer review may always
   * go, and so may the last reviewer of a scheme in reviewer mode off with nothing waiting.
   */
  remove(
    actor: Actor,
    client: ClientInfo,
    schemeCd: number,
    userId: number,
    reason: string,
  ) {
    return this.access.tx(actor, client, async (tx) => {
      const scheme = await this.mustChange(tx, client, schemeCd);
      await lockScheme(tx, schemeCd);
      const { rows } = await tx.execute<{
        name: string;
        reviews: boolean;
        others: number;
        on: boolean;
        waiting: number;
      }>(sql`
        SELECT u.full_name AS name, survey.can_review_at(sr.user_id, sr.scheme_cd) AS reviews,
               (SELECT count(*)::int FROM survey.scheme_reviewers x
                 WHERE x.scheme_cd = ${schemeCd} AND x.user_id <> ${userId} AND survey.can_review_at(x.user_id, x.scheme_cd)) AS others,
               survey.review_on(${schemeCd}) AS "on",
               (SELECT count(*)::int FROM survey.submissions WHERE scheme_cd = ${schemeCd} AND status = 'SUBMITTED') AS waiting
          FROM survey.scheme_reviewers sr JOIN auth.users u ON u.user_id = sr.user_id
         WHERE sr.scheme_cd = ${schemeCd} AND sr.user_id = ${userId}`);
      const one = rows[0];
      if (!one)
        throw new NotFoundException(
          'This person is not a reviewer of the scheme',
        );
      if (one.reviews && one.others === 0 && one.waiting > 0) {
        throw new ConflictException(
          `${pending(one.waiting)} pending for review in this scheme. Please review ${pendingThem(one.waiting)} first, then remove the reviewer.`,
        );
      }
      if (one.reviews && one.others === 0 && one.on) {
        throw new ConflictException(
          'This is the only reviewer who can review surveys of this scheme, and reviewer mode is on. Please add another reviewer first, or turn off reviewer mode, then remove this reviewer.',
        );
      }
      await tx.execute(
        sql`DELETE FROM survey.scheme_reviewers WHERE scheme_cd = ${schemeCd} AND user_id = ${userId}`,
      );
      await writeLog(tx, client, actor, {
        event: 'REVIEWER_REMOVED',
        schemeCd,
        reason: reason.trim(),
        detail: { scheme, userId, person: one.name },
      });
      return { schemeCd, userId };
    });
  }

  /** What a bulk change would do, nothing saved: how many schemes get the person, already have them, or cannot. */
  preview(actor: Actor, client: ClientInfo, dto: ReviewerBulkDto) {
    return this.access.tx(
      actor,
      client,
      async (tx) => (await this.bulk(tx, client, actor, dto, false)).counts,
    );
  }

  /** Lists one person for many schemes at once: ONE log row for the whole change (who, why, how many), not one per scheme. */
  assign(actor: Actor, client: ClientInfo, dto: ReviewerBulkDto) {
    return this.access.tx(actor, client, async (tx) => {
      const { counts, person } = await this.bulk(tx, client, actor, dto, true);
      if (counts.add > 0) {
        await writeLog(tx, client, actor, {
          event: 'REVIEWERS_ASSIGNED',
          reason: dto.reason.trim(),
          detail: {
            userId: dto.userId,
            person,
            ...counts,
            scope: dto.schemeCds ? 'SELECTED' : 'FILTER',
          },
        });
      }
      return counts;
    });
  }

  /** The schemes of a bulk change that the caller may change, and what a listing of the person would do to each. */
  private async bulk(
    tx: Tx,
    client: ClientInfo,
    actor: Actor,
    dto: ReviewerBulkDto,
    write: boolean,
  ) {
    if (!dto.schemeCds === !dto.filter)
      throw new BadRequestException(
        'Name the schemes, or give the filters, not both',
      );
    const env = this.access.env(client);
    const targets = dto.schemeCds
      ? sql`SELECT x.cd FROM unnest(${`{${dto.schemeCds.join(',')}}`}::int[]) AS x(cd)
             WHERE x.cd IN (SELECT a.scheme_cd FROM survey.allowed_schemes('survey_review_mode.UPDATE', ${env}::jsonb) a)`
      : sql`SELECT r.scheme_cd AS cd FROM rows r WHERE ${this.where(dto.filter!)}
             AND r.scheme_cd IN (SELECT a.scheme_cd FROM survey.allowed_schemes('survey_review_mode.UPDATE', ${env}::jsonb) a)`;
    const withRows = dto.filter ? sql`${this.base(client)},` : sql``;
    const person = (
      await tx.execute<{ name: string }>(
        sql`SELECT full_name AS name FROM auth.users WHERE user_id = ${dto.userId}`,
      )
    ).rows[0];
    if (!person) throw new NotFoundException('Person not found');
    const sheet = sql`
      WITH ${withRows} targets AS (${targets}),
      reviewable AS (SELECT v.scheme_cd FROM survey.can_review_schemes(${dto.userId}, (SELECT array_agg(t.cd) FROM targets t)) v),
      checked AS (
        SELECT t.cd, EXISTS (SELECT 1 FROM survey.scheme_reviewers sr WHERE sr.scheme_cd = t.cd AND sr.user_id = ${dto.userId}) AS listed,
               t.cd IN (SELECT v.scheme_cd FROM reviewable v) AS ok FROM targets t)`;
    const { rows } = await tx.execute<{
      total: number;
      already: number;
      noAccess: number;
      add: number;
    }>(sql`
      ${sheet}
      SELECT count(*)::int AS total, (count(*) FILTER (WHERE listed))::int AS already,
             (count(*) FILTER (WHERE NOT listed AND NOT ok))::int AS "noAccess", (count(*) FILTER (WHERE NOT listed AND ok))::int AS add
        FROM checked`);
    const counts = rows[0]!;
    if (write && counts.add > 0) {
      await tx.execute(sql`
        ${sheet}
        INSERT INTO survey.scheme_reviewers (scheme_cd, user_id, added_by)
        SELECT c.cd, ${dto.userId}, ${actor.userId} FROM checked c WHERE NOT c.listed AND c.ok ON CONFLICT DO NOTHING`);
    }
    return { counts, person: person.name };
  }

  /** The place's name and zone (a village has none) and its mode and waiting surveys; none when there is no such place. */
  private async head(tx: Pick<Tx, 'execute'>, schemeCd: number) {
    const { rows } = await tx.execute<{
      schemeCd: number;
      schemeName: string;
      zoneCd: number | null;
      zoneName: string | null;
      village: boolean;
      on: boolean;
      waiting: number;
    }>(sql`
      SELECT p.place_cd AS "schemeCd", p.name AS "schemeName", p.zone_cd AS "zoneCd", p.zone_name AS "zoneName", p.kind = 'VILLAGE' AS village,
             survey.review_on(p.place_cd) AS "on",
             (SELECT count(*)::int FROM survey.submissions s WHERE s.scheme_cd = p.place_cd AND s.status = 'SUBMITTED') AS waiting
        FROM gis.places p WHERE p.place_cd = ${schemeCd} LIMIT 1`);
    return rows[0] ?? null;
  }

  /** The scheme's name; the caller must be allowed to change reviewers there (the Configuration permission). */
  private async mustChange(
    tx: Tx,
    client: ClientInfo,
    schemeCd: number,
  ): Promise<string> {
    const head = await this.head(tx, schemeCd);
    if (!head) throw new NotFoundException('Scheme or village not found');
    const decision = await this.access.decideAt(
      tx,
      client,
      'survey_review_mode.UPDATE',
      schemeCd,
    );
    if (!decision.allowed)
      throw new ForbiddenException(
        await this.access.refusalMessage(tx, decision),
      );
    return head.schemeName;
  }
}
