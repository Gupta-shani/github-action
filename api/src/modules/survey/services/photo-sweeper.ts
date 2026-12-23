import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { APP_DB, type Database } from '../../../db/db.module.js';
import { StorageService } from '../../gis/services/storage.service.js';

const EVERY_MS = 60 * 60 * 1000;
const KEEP_DAYS = 7;
const BATCH = 200;

/** Photos uploaded but never sent with a survey for a week are removed, from the database and from the file store. */
@Injectable()
export class PhotoSweeper implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(PhotoSweeper.name);
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(APP_DB) private readonly db: Database,
    private readonly storage: StorageService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.sweep(), EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** One batch (several API instances share the rows: a row another one holds is skipped). Returns how many were removed. */
  async sweep(): Promise<number> {
    try {
      const { rows } = await this.db.execute<{ key: string }>(sql`
        DELETE FROM survey.photos WHERE photo_id IN (
          SELECT photo_id FROM survey.photos
           WHERE submission_id IS NULL AND uploaded_at < now() - make_interval(days => ${KEEP_DAYS})
           ORDER BY uploaded_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
        RETURNING storage_key AS key`);
      // One file that cannot be removed must not stop the others; its key is logged so it can be cleaned up.
      const results = await Promise.allSettled(
        rows.map((row) => this.storage.remove(row.key)),
      );
      results.forEach((result, i) => {
        if (result.status === 'rejected')
          this.log.warn(
            `Orphaned photo file ${rows[i]!.key}: ${String(result.reason)}`,
          );
      });
      return rows.length;
    } catch (error) {
      this.log.warn(
        `Photo sweep failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return 0;
    }
  }
}
