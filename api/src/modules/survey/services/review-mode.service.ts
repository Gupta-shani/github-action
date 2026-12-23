import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../auth/services/admin-transaction.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import { GisAccess } from '../../gis/services/gis-access.service.js';
import type { ReviewModeDto } from '../dto/survey.dto.js';
import { lockScheme } from '../survey-place.js';
import { writeLog } from '../survey-log.js';
import { pending, pendingThem } from './reviewers.service.js';

/** Reviewer mode per scheme: on (a listed reviewer decides) or off (approved on arrival). Its history is survey.log. */
@Injectable()
export class ReviewModeService {
  constructor(private readonly access: GisAccess) {}

  /**
   * Switches a scheme's reviewer mode. On needs a listed reviewer first; off needs no survey waiting for review (each must have a
   * decision first). Submissions and reviews of the scheme wait for the switch.
   */
  set(actor: Actor, client: ClientInfo, schemeCd: number, dto: ReviewModeDto) {
    return this.access.tx(actor, client, async (tx) => {
      const { rows: scheme } = await tx.execute<{ name: string }>(sql`
        SELECT name FROM gis.places WHERE place_cd = ${schemeCd}`);
      if (!scheme[0])
        throw new NotFoundException('Scheme or village not found');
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
      await lockScheme(tx, schemeCd);
      const on = (
        await tx.execute<{ on: boolean }>(
          sql`SELECT survey.review_on(${schemeCd}) AS on`,
        )
      ).rows[0]!.on;
      if (on === dto.on) return { schemeCd, on };
      if (dto.on) {
        const { rows } = await tx.execute(
          sql`SELECT 1 FROM survey.scheme_reviewers WHERE scheme_cd = ${schemeCd} LIMIT 1`,
        );
        if (rows.length === 0) {
          throw new ConflictException(
            'Please assign a reviewer first on this scheme, then turn on reviewer mode.',
          );
        }
      } else {
        const waiting = (
          await tx.execute<{ n: number }>(sql`
            SELECT count(*)::int AS n FROM survey.submissions WHERE scheme_cd = ${schemeCd} AND status = 'SUBMITTED'`)
        ).rows[0]!.n;
        if (waiting > 0) {
          throw new ConflictException(
            `${pending(waiting)} pending for review in this scheme. Please review ${pendingThem(waiting)} first, then turn off reviewer mode.`,
          );
        }
      }
      await writeLog(tx, client, actor, {
        event: dto.on ? 'REVIEW_MODE_ON' : 'REVIEW_MODE_OFF',
        schemeCd,
        reason: dto.reason.trim(),
        detail: { scheme: scheme[0].name },
      });
      return { schemeCd, on: dto.on };
    });
  }
}
