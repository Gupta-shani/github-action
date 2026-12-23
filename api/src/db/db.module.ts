import {
  Global,
  Inject,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { DbLogin, Env } from '../config/env.js';
import * as schema from './schema.js';

export const PG_POOL = Symbol('PG_POOL');
export const DB = Symbol('DB');
/** The pool of the GIS part of the API (database role portal_app: no access to credentials, sessions or audit tables). */
export const APP_PG_POOL = Symbol('APP_PG_POOL');
export const APP_DB = Symbol('APP_DB');

/** Bounded pools: a slow query is cancelled, a full pool refuses quickly instead of queueing without end. */
const poolOptions = (login: DbLogin, name: string, max: number) => ({
  ...login,
  max,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  statement_timeout: 20_000,
  idle_in_transaction_session_timeout: 60_000,
  application_name: name,
});
export type Database = NodePgDatabase<typeof schema>;

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        new Pool(
          poolOptions(
            config.get('DB_AUTH', { infer: true }),
            'gis-portal-auth',
            10,
          ),
        ),
    },
    {
      provide: DB,
      inject: [PG_POOL],
      useFactory: (pool: Pool): Database => drizzle(pool, { schema }),
    },
    {
      provide: APP_PG_POOL,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        new Pool(
          poolOptions(
            config.get('DB_APP', { infer: true }),
            'gis-portal-app',
            20,
          ),
        ),
    },
    {
      provide: APP_DB,
      inject: [APP_PG_POOL],
      useFactory: (pool: Pool): Database => drizzle(pool, { schema }),
    },
  ],
  exports: [DB, APP_DB, APP_PG_POOL, PG_POOL],
})
export class DbModule implements OnApplicationShutdown {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(APP_PG_POOL) private readonly appPool: Pool,
  ) {
    // An idle connection that breaks (database restart) must not crash the process: the pool replaces it.
    for (const p of [pool, appPool]) {
      p.on('error', (error) => new Logger('Database').error(error.message));
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([this.pool.end(), this.appPool.end()]);
  }
}
