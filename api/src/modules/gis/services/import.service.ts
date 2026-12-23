import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Worker as Thread } from 'node:worker_threads';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import type { Pool, PoolClient } from 'pg';
import type { Env } from '../../../config/env.js';
import { APP_PG_POOL } from '../../../db/db.module.js';
import { GdalService } from './gdal.service.js';
import { AttributeCollector } from '../utils/import-attributes.js';
import {
  ImportProblem,
  type Source,
  openSources,
} from '../utils/gis-sources.js';
import { LayersService } from './layers.service.js';
import {
  FILE_PROBLEM,
  type ReaderJob,
  type ReaderMessage,
  readSource,
} from '../utils/import-reader.worker.js';
import { StorageService } from './storage.service.js';
import { describeError } from '../../../common/utils/describe-error.js';
import { type GeometryType, defaultStyle } from '../utils/style.js';

const QUEUE = 'gis-import';
const FAMILIES: Record<number, { type: GeometryType; suffix: string }> = {
  1: { type: 'POINT', suffix: 'points' },
  2: { type: 'LINE', suffix: 'lines' },
  3: { type: 'POLYGON', suffix: 'polygons' },
};
const MAX_FEATURES = 2_000_000;
/** A Shapefile with more features than this is read by several readers at once, each taking a range of feature numbers. */
const PARALLEL_FROM = 40_000;
const READERS = 4;
/** Feature ids of one reader start this far after those of the reader before it. */
const ID_SPACE = 10_000_000;
const WORLD = 40075016.68557849;
/** An unpacked archive may be this many times larger than the upload limit, and no more. */
const UNPACKED_FACTOR = 12;
/** How often imports that lost their queue job (Redis restarted, the job ended without a word) are looked for. */
const SWEEP_MS = 60_000;

interface ImportRow {
  import_id: string;
  dataset_id: string;
  version: number;
  source_format: string;
  storage_key: string;
  original_filename: string;
  file_size: string;
  created_by: string;
  dataset_name: string;
  entries: string[] | null;
}

/** A reader's failure: what the file holds is said to the person (ImportProblem); anything else stays a fault of ours. */
function readerProblem(source: Source, message: string): Error {
  return message.startsWith(FILE_PROBLEM)
    ? new ImportProblem(`${source.name}: ${message.slice(FILE_PROBLEM.length)}`)
    : new Error(`Reader of "${source.name}": ${message}`);
}

/**
 * Turns an uploaded file into layers and features, in the background (BullMQ).
 *
 * Built for speed on large files: the features are read by several GDAL readers at once, each on its own thread, and
 * streamed into an unlogged staging table; the database then repairs and projects the geometry with parallel workers
 * and writes each finished row ONCE, straight into the layer's own table, which has no index yet; the indexes are
 * built in one pass each. The layer goes live as soon as the map can draw it; the indexes that only speed up filters
 * and search follow right after.
 *
 * The switch itself is one transaction: the dataset shows the new file completely, or not at all.
 */
@Injectable()
export class ImportService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(ImportService.name);
  private readonly connection: Redis;
  private readonly queue: Queue;
  private readonly maxUnpacked: number;
  private worker?: Worker;
  private sweeper?: NodeJS.Timeout;
  private readonly waiting = new Map<number, () => void>();
  private readonly handedOver = new Map<number, string>();

  constructor(
    @Inject(APP_PG_POOL) private readonly pool: Pool,
    private readonly gdal: GdalService,
    private readonly storage: StorageService,
    private readonly layers: LayersService,
    private readonly config: ConfigService<Env, true>,
  ) {
    // BullMQ blocks on its connection, so it has its own (and must never give up retrying).
    this.connection = new Redis({
      ...config.get('REDIS', { infer: true }),
      maxRetriesPerRequest: null,
    });
    this.queue = new Queue(QUEUE, { connection: this.connection });
    this.maxUnpacked =
      config.get('UPLOAD_MAX_MB', { infer: true }) *
      1024 *
      1024 *
      UNPACKED_FACTOR;
  }

  async onApplicationBootstrap(): Promise<void> {
    this.worker = new Worker(
      QUEUE,
      async (job) =>
        job.name === 'purge'
          ? this.purge(Number(job.data.datasetId))
          : this.process(Number(job.data.importId)),
      { connection: this.connection.duplicate(), concurrency: 2 },
    );
    this.worker.on('error', (error) =>
      this.logger.error(`Import worker: ${error.message}`),
    );
    // Uploads that were handed over to an import which a restart cut off (the import fetches the file from the store instead).
    const tmp = this.config.get('UPLOAD_TMP_DIR', { infer: true });
    for (const name of await readdir(tmp).catch(() => [] as string[])) {
      if (name.startsWith('handover-'))
        await rm(join(tmp, name), { force: true });
    }
    // Staging tables of imports that were cut off by a restart. A running import keeps its own (gis.stage_drop): its re-run
    // makes new ones, and another API may be running it.
    await this.pool
      .query(
        `SELECT gis.stage_drop(x.id) FROM (SELECT DISTINCT substr(tablename, 2)::bigint AS id FROM pg_tables
                                             WHERE schemaname = 'gis_stage' AND tablename ~ '^[rz][0-9]{1,18}$') x`,
      )
      .catch((error: unknown) =>
        this.logger.error(`Import staging cleanup\n${describeError(error)}`),
      );
    // The queue lives in Redis, which keeps nothing on disk here: after a restart, imports that were waiting or half
    // done are queued again. (A half-done import left nothing behind: the switch is one transaction.) The same is done
    // every minute for an import whose job went missing while the API ran.
    await this.requeue(0);
    this.sweeper = setInterval(() => {
      this.requeue(SWEEP_MS / 1000).catch((error: unknown) =>
        this.logger.error(`Import sweep\n${describeError(error)}`),
      );
    }, SWEEP_MS);
    this.sweeper.unref();
    void this.missingIndexes();
  }

  async onApplicationShutdown(): Promise<void> {
    clearInterval(this.sweeper);
    await this.worker?.close();
    await this.queue.close();
    this.connection.disconnect();
  }

  /** The job id is the import id, so the same import is never queued twice. `localFile`: the upload, still on this machine's disk. */
  async enqueue(importId: number, localFile?: string): Promise<void> {
    if (localFile) this.handedOver.set(importId, localFile);
    await this.queue.add(
      'import',
      { importId },
      {
        jobId: `import-${importId}`,
        removeOnComplete: true,
        removeOnFail: true,
        attempts: 1,
      },
    );
  }

  /**
   * Resolves when the import has ended (on the map, or failed), or after `timeout` ms, whichever is first; true when it
   * ended. A small file is processed in about half a second, so the upload request waits that long and the page can
   * show the finished file straight away instead of asking again and again. (Only the API process that runs the import
   * knows when it ends: another one simply waits out the timeout and the page falls back to asking.)
   */
  settled(importId: number, timeout: number): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(importId);
        resolve(false);
      }, timeout);
      this.waiting.set(importId, () => {
        clearTimeout(timer);
        resolve(true);
      });
    });
  }

  /**
   * Queues again every waiting or running import (older than `minAgeSeconds`) that has no job in the queue. The job id is
   * the import id, so an import whose job is there is never queued twice. A running import whose job is gone was cut
   * off: it starts again from the file (it left nothing behind).
   */
  private async requeue(minAgeSeconds: number): Promise<void> {
    const { rows } = await this.pool.query<{ import_id: string }>(
      `SELECT import_id FROM gis.imports WHERE status IN ('QUEUED','RUNNING') AND created_at < now() - make_interval(secs => $1) ORDER BY import_id`,
      [minAgeSeconds],
    );
    for (const row of rows) {
      const importId = Number(row.import_id);
      if (!(await this.queue.getJob(`import-${importId}`))) {
        if (minAgeSeconds > 0)
          this.logger.warn(`Import ${importId} had no queue job: queued again`);
        await this.enqueue(importId);
      }
    }
  }

  /**
   * The filter, search and plot number indexes of finished layers that a restart cut off before they were built (they are
   * built right after a layer goes live). In the background: the layers work without them, only slower.
   */
  private async missingIndexes(): Promise<void> {
    try {
      const { rows } = await this.pool.query<{
        layer_id: string;
        part: string;
      }>(
        `SELECT l.layer_id, p.part
           FROM gis.layers l JOIN gis.imports i ON i.import_id = l.import_id AND i.status = 'DONE'
          CROSS JOIN (VALUES ('props'), ('search'), ('plotno')) p(part)
          WHERE l.is_live AND to_regclass(format('gis.f_%s', l.layer_id)) IS NOT NULL
            AND to_regclass(format('gis.f_%s_%s', l.layer_id, p.part)) IS NULL`,
      );
      for (const row of rows) {
        await this.unhurried(`SELECT gis.layer_table_index($1, $2)`, [
          row.layer_id,
          row.part,
        ]);
        this.logger.log(
          `Built the missing ${row.part} index of layer ${row.layer_id}`,
        );
      }
    } catch (error) {
      this.logger.error(`Missing layer indexes\n${describeError(error)}`);
    }
  }

  /** After a delete: the tables of the dataset's retired layers and the stored originals go, in the background. */
  async enqueuePurge(datasetId: number): Promise<void> {
    await this.queue.add(
      'purge',
      { datasetId },
      {
        removeOnComplete: true,
        removeOnFail: 50,
        attempts: 3,
        backoff: { type: 'fixed', delay: 5000 },
      },
    );
  }

  private async warm(layerIds: number[], version: number): Promise<void> {
    for (const layerId of layerIds) {
      const { rows } = await this.pool.query<{ box: number[] | null }>(
        `SELECT ARRAY[ST_XMin(bbox), ST_YMin(bbox), ST_XMax(bbox), ST_YMax(bbox)] AS box FROM gis.layers WHERE layer_id = $1`,
        [layerId],
      );
      const box = rows[0]?.box;
      if (box)
        await this.layers
          .warm(layerId, version, box as [number, number, number, number])
          .catch(() => undefined);
    }
  }

  private announce(importId: number): void {
    this.waiting.get(importId)?.();
    this.waiting.delete(importId);
  }

  private async purge(datasetId: number): Promise<void> {
    const { rows } = await this.pool.query<{ status: string }>(
      `SELECT status FROM gis.datasets WHERE dataset_id = $1`,
      [datasetId],
    );
    if (rows[0]?.status !== 'DELETED') {
      return;
    }
    const { rows: layers } = await this.pool.query<{ layer_id: string }>(
      `SELECT layer_id FROM gis.layers WHERE dataset_id = $1 AND NOT is_live`,
      [datasetId],
    );
    for (const layer of layers) {
      await this.pool.query(`SELECT gis.layer_table_drop($1)`, [
        layer.layer_id,
      ]);
    }
    const { rows: files } = await this.pool.query<{ storage_key: string }>(
      `SELECT storage_key FROM gis.imports WHERE dataset_id = $1`,
      [datasetId],
    );
    await Promise.all(
      files.map((file) => this.storage.remove(file.storage_key)),
    );
    this.logger.log(
      `Purged dataset ${datasetId}: ${layers.length} layer tables, ${files.length} stored files`,
    );
  }

  private async process(importId: number): Promise<void> {
    const started = Date.now();
    const dir = join(
      this.config.get('UPLOAD_TMP_DIR', { infer: true }),
      `import-${importId}-${randomUUID()}`,
    );
    try {
      const { rows } = await this.pool.query<ImportRow>(
        `SELECT i.import_id, i.dataset_id, i.version, i.source_format, i.storage_key, i.original_filename, i.file_size, i.created_by,
                d.name AS dataset_name, i.source_entries AS entries
           FROM gis.imports i JOIN gis.datasets d ON d.dataset_id = i.dataset_id
          WHERE i.import_id = $1 AND i.status IN ('QUEUED','RUNNING')`,
        [importId],
      );
      const job = rows[0];
      if (!job) {
        return;
      }
      // Readable by the GDAL container's user; the directory name is unguessable and it lives for seconds.
      await mkdir(dir, { recursive: true, mode: 0o755 });
      await this.progress(importId, 'Reading the file', 3, true);
      const summary = await this.run(job, dir);
      this.logger.log(
        `Import ${importId} of dataset ${job.dataset_id}: ${summary.features} features in ${summary.layers.length} layers, on the map after ${summary.liveAfter} ms (${summary.timings})`,
      );
      this.announce(importId);
      // The layers are live. What follows makes the first look at them fast (tiles of the zoomed-out views), and
      // filters and the search of the attribute table.
      void this.warm(summary.layers, job.version);
      await Promise.all(
        summary.layers.flatMap((layer) =>
          ['props', 'search', 'plotno'].map((part) =>
            this.unhurried(`SELECT gis.layer_table_index($1, $2)`, [
              layer,
              part,
            ]),
          ),
        ),
      ).catch((error: unknown) =>
        this.logger.error(
          `Search indexes of import ${importId}\n${describeError(error)}`,
        ),
      );
      this.logger.log(
        `Import ${importId}: search indexes ready, ${Date.now() - started} ms in all`,
      );
    } catch (error) {
      const message =
        error instanceof ImportProblem
          ? error.message
          : 'The file could not be processed. Check that it opens in a GIS program, then try again';
      if (!(error instanceof ImportProblem)) {
        this.logger.error(`Import ${importId} failed\n${describeError(error)}`);
      }
      await this.fail(importId, message);
      this.announce(importId);
    } finally {
      await rm(dir, { recursive: true, force: true });
      await this.pool
        .query(`SELECT gis.stage_drop($1)`, [importId])
        .catch(() => undefined);
    }
  }

  private async run(
    job: ImportRow,
    dir: string,
  ): Promise<{
    features: number;
    layers: number[];
    liveAfter: number;
    timings: string;
  }> {
    const importId = Number(job.import_id);
    const began = Date.now();
    const marks: string[] = [];
    let last = began;
    const mark = (name: string) => {
      marks.push(`${name} ${Date.now() - last}`);
      last = Date.now();
    };

    const warnings: string[] = [];
    const sources = await this.sources(job, dir, warnings);
    const expected = sources.reduce(
      (sum, source) => sum + source.info.featureCount,
      0,
    );
    if (sources.length === 0 || expected === 0) {
      throw new ImportProblem('The file holds no features');
    }
    if (expected > MAX_FEATURES) {
      throw new ImportProblem(
        `The file holds ${expected.toLocaleString('en-IN')} features. The limit is ${MAX_FEATURES.toLocaleString('en-IN')} per file`,
      );
    }
    const crs = [
      ...new Set(sources.map((source) => source.info.crs ?? 'none')),
    ].join(', ');
    mark('open');

    // 1. Every feature of every source layer, streamed by the reader threads into the staging table. The owner makes the
    // staging tables (gis_stage.r<import> and z<import>, new and empty); this role may only add rows to them and read them.
    const raw = `gis_stage.r${importId}`;
    await this.pool.query(`SELECT gis.stage_create($1)`, [importId]);
    const collectors = new Map<string, AttributeCollector>();
    let read = 0;
    let reader = 0;
    const onProgress = (count: number) => {
      read += count;
      void this.progress(
        importId,
        'Reading features',
        5 + Math.round((55 * Math.min(read, expected)) / expected),
      ).catch(() => undefined);
    };
    for (const [sourceNo, source] of sources.entries()) {
      const total = source.info.featureCount;
      const ranges =
        source.ranged && total >= PARALLEL_FROM
          ? Array.from({ length: READERS }, (_, index) => ({
              from: Math.floor((index * total) / READERS),
              to:
                index === READERS - 1
                  ? total + 1
                  : Math.floor(((index + 1) * total) / READERS),
            }))
          : [undefined];
      const results = await Promise.all(
        ranges.map((range) =>
          this.reader(
            {
              db: this.config.get('DB_APP', { infer: true }),
              table: raw,
              sourceNo,
              firstId: 1 + reader++ * ID_SPACE,
              command: this.gdal.featuresCommand(
                source,
                source.info.name,
                source.assumeWgs84,
                range,
              ),
            },
            source,
            onProgress,
          ),
        ),
      );
      for (const [family, collected] of results.flat()) {
        const key = `${sourceNo}:${family}`;
        const collector = collectors.get(key) ?? new AttributeCollector();
        collector.absorb(collected);
        collectors.set(key, collector);
      }
    }
    if (read === 0) {
      throw new ImportProblem('No feature in the file has a geometry');
    }
    mark('read');

    const client = await this.pool.connect();
    try {
      // 2. The switch, as one transaction: layers, their tables, the map index, and the dataset pointing at them.
      await client.query(
        `SET statement_timeout = 0; SET idle_in_transaction_session_timeout = 0; SET work_mem = '256MB'; SET synchronous_commit = off`,
      );
      await client.query('BEGIN');
      await client.query(
        `SELECT set_config('audit.user_id', $1, true), set_config('audit.job', $2, true)`,
        [job.created_by, `import-${importId}`],
      );
      // Features without a shape (family 0) are not a layer of their own: they are rows of the first layer of their source.
      const { rows: groups } = await client.query<{
        source_no: number;
        family: number;
      }>(
        `SELECT DISTINCT source_no, family FROM ${raw} WHERE family <> 0 ORDER BY 1, 2`,
      );
      const { rows: unshaped } = await client.query<{ source_no: number }>(
        `SELECT DISTINCT source_no FROM ${raw} WHERE family = 0`,
      );
      for (const { source_no } of unshaped) {
        if (!groups.some((group) => group.source_no === source_no)) {
          throw new ImportProblem(
            `No feature of the layer "${sources[source_no]?.name ?? source_no}" has a shape. The file cannot be shown on the map`,
          );
        }
      }

      let features = 0;
      const created: number[] = [];
      for (const [index, group] of groups.entries()) {
        const source = sources[group.source_no]!;
        const family = FAMILIES[group.family]!;
        const splits =
          groups.filter((other) => other.source_no === group.source_no).length >
          1;
        const name =
          groups.length === 1
            ? job.dataset_name
            : `${source.name}${splits ? ` (${family.suffix})` : ''}`.slice(
                0,
                200,
              );
        await this.progress(
          importId,
          'Building the map layer',
          70 + Math.round((25 * index) / groups.length),
        );
        const { rows: inserted } = await client.query<{ layer_id: string }>(
          `INSERT INTO gis.layers (dataset_id, import_id, name, source_layer, geometry_type, is_live)
           VALUES ($1, $2, $3, $4, $5, TRUE) RETURNING layer_id`,
          [job.dataset_id, importId, name, source.name, family.type],
        );
        const layerId = Number(inserted[0]!.layer_id);
        // The zoom level of every feature first (from the centres and sizes the readers noted); then geometry is
        // prepared by parallel workers and each row written once, complete, into a table without indexes.
        await this.zoomLevels(client, importId, group);
        mark('zoom');
        // The first layer of a source also takes the source's features that have no shape.
        const first =
          groups.find((other) => other.source_no === group.source_no) === group;
        const filled = await client.query<{ n: string }>(
          `SELECT gis.layer_table_fill($1, $2, $3, $4, $5) AS n`,
          [layerId, importId, group.source_no, group.family, first],
        );
        const rowCount = Number(filled.rows[0]!.n);
        await client.query(`TRUNCATE gis_stage.z${importId}`);
        mark('write');
        if (rowCount === 0) {
          // Nothing of this kind was read: the layer never goes live.
          await client.query(
            `UPDATE gis.layers SET is_live = FALSE WHERE layer_id = $1`,
            [layerId],
          );
          await client.query(`SELECT gis.layer_table_drop($1)`, [layerId]);
          continue;
        }
        await client.query(`SELECT gis.layer_table_index($1, 'map')`, [
          layerId,
        ]);
        mark('index');

        const collector =
          collectors.get(`${group.source_no}:${group.family}`) ??
          new AttributeCollector();
        const unshapedAttributes = first
          ? collectors.get(`${group.source_no}:0`)
          : undefined;
        if (unshapedAttributes) collector.absorb(unshapedAttributes.export());
        const attributes = collector.result(
          source.info.fields.map((field) => field.name),
          warnings,
        );
        await client.query(
          `UPDATE gis.layers l SET feature_count = s.n, bbox = s.box, attributes = $2::jsonb, style = $3::jsonb, z_order = $4, attribute_values = $5::jsonb
             FROM (SELECT count(*) AS n, ST_SetSRID(ST_Expand(ST_Extent(geom), 0.00001)::geometry, 4326) AS box FROM gis.f_${layerId}) s
            WHERE l.layer_id = $1`,
          [
            layerId,
            JSON.stringify(attributes),
            JSON.stringify(defaultStyle(family.type, layerId)),
            layerId,
            JSON.stringify(collector.values()),
          ],
        );
        features += rowCount;
        created.push(layerId);
      }
      if (features === 0) {
        throw new ImportProblem(
          'No feature lies inside the valid range of the map. The coordinate system of the file is probably wrong or missing',
        );
      }

      await client.query(
        `UPDATE gis.datasets d
            SET status = 'READY', version = $2, source_format = $3, original_filename = $4, file_size = $5, feature_count = $6,
                updated_by = $7, updated_at = now(),
                bbox = (SELECT ST_SetSRID(ST_Extent(bbox)::geometry, 4326) FROM gis.layers WHERE dataset_id = d.dataset_id AND is_live)
          WHERE d.dataset_id = $1`,
        [
          job.dataset_id,
          job.version,
          job.source_format,
          job.original_filename,
          job.file_size,
          features,
          job.created_by,
        ],
      );
      await client.query(
        `UPDATE gis.imports SET status = 'DONE', stage = 'Done', progress = 100, finished_at = now(), source_crs = $2,
                feature_count = $3, warnings = $4::jsonb WHERE import_id = $1`,
        [importId, crs, features, JSON.stringify(warnings)],
      );
      await client.query(
        `SELECT audit.log_event('DATA', 'GIS_IMPORT_COMPLETED', 'SUCCESS', NULL, NULL, $1::jsonb, NULL, $2::bigint)`,
        [
          JSON.stringify({
            datasetId: Number(job.dataset_id),
            importId,
            version: job.version,
            features,
            layers: created.length,
            crs,
            milliseconds: Date.now() - began,
            steps: marks.join(', '),
          }),
          job.created_by,
        ],
      );
      await client.query('COMMIT');
      mark('switch');
      return {
        features,
        layers: created,
        liveAfter: Date.now() - began,
        timings: marks.join(', '),
      };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      await client.query('RESET ALL').catch(() => undefined);
      client.release();
    }
  }

  /**
   * What the file holds, ready to be read. A zipped Shapefile is unpacked first (only its own parts, under names chosen
   * here), because an unpacked Shapefile can be read in ranges by several readers at once.
   */
  private async sources(
    job: ImportRow,
    dir: string,
    warnings: string[],
  ): Promise<Source[]> {
    const extension = job.storage_key.split('.').pop()!;
    const input = join(dir, `input.${extension}`);
    // The API that received the upload still has the file: it is taken from there. Any other worker fetches it from the store.
    const handed = this.handedOver.get(Number(job.import_id));
    this.handedOver.delete(Number(job.import_id));
    const moved = handed
      ? await rename(handed, input).then(
          () => true,
          () => false,
        )
      : false;
    if (!moved) {
      await this.storage.download(job.storage_key, input);
    }
    await chmod(input, 0o644);
    return openSources(
      this.gdal,
      {
        dir,
        extension,
        entries: job.entries ?? [],
        fileName: job.original_filename,
        format: job.source_format,
        maxUnpacked: this.maxUnpacked,
      },
      warnings,
    );
  }

  /** One reader thread (see import-reader.worker.ts). Resolves with what it gathered about the attributes, per geometry family. */
  private async reader(
    job: ReaderJob,
    source: Source,
    onProgress: (count: number) => void,
  ) {
    if (source.info.featureCount < PARALLEL_FROM) {
      // A small source is read here, in the API's own thread: it is done before a thread would have started.
      const message = await readSource(job, onProgress).catch(
        (error: unknown) => ({
          type: 'error' as const,
          message: String((error as Error)?.message ?? error),
        }),
      );
      if (message.type !== 'done') {
        throw readerProblem(
          source,
          message.type === 'error' ? message.message : 'stopped',
        );
      }
      onProgress(message.read);
      return message.attributes;
    }
    return new Promise<Extract<ReaderMessage, { type: 'done' }>['attributes']>(
      (resolve, reject) => {
        const thread = new Thread(
          new URL('../utils/import-reader.worker.js', import.meta.url),
          { workerData: job },
        );
        let settled = false;
        const finish = (work: () => void) => {
          if (!settled) {
            settled = true;
            work();
          }
        };
        thread.on('message', (message: ReaderMessage) => {
          if (message.type === 'progress') {
            onProgress(message.read);
          } else if (message.type === 'done') {
            onProgress(message.read);
            finish(() => resolve(message.attributes));
          } else {
            finish(() => reject(readerProblem(source, message.message)));
          }
        });
        thread.on('error', (error) => finish(() => reject(error)));
        thread.on('exit', (code) =>
          finish(() =>
            reject(
              new Error(`Reader of "${source.name}" stopped with code ${code}`),
            ),
          ),
        );
      },
    );
  }

  /**
   * The first zoom at which each feature of a layer is worth drawing, into gis_stage.z<import> (fid, zoom), empty before.
   *
   * So that a dense layer is still visible when zoomed far out, one feature per grid cell (1/64 of a tile side) is kept at
   * every zoom. The representatives are chosen from the finest zoom upwards: the representative of a coarse cell is one
   * of the representatives of the four cells it is made of, so each step only looks at what the step before kept. (A
   * feature that is large enough to see at a zoom is drawn there anyway: that part is plain arithmetic, done on insert.)
   * A tile so holds at most about 4,096 representatives plus the features big enough to see, whatever the layer's size.
   */
  private async zoomLevels(
    client: PoolClient,
    importId: number,
    group: { source_no: number; family: number },
  ): Promise<void> {
    // Cells are whole numbers: at zoom 13 from the centre of the feature, and one bit fewer for every zoom above it.
    const cell = WORLD / 2 ** 13 / 64;
    await client.query(
      `CREATE TEMP TABLE import_rep_13 ON COMMIT DROP AS
       SELECT min(fid) AS fid, ix, iy
         FROM (SELECT fid, floor(cx / ${cell})::int AS ix, floor(cy / ${cell})::int AS iy FROM gis_stage.r${importId} WHERE source_no = $1 AND family = $2) c
        GROUP BY ix, iy`,
      [group.source_no, group.family],
    );
    const levels = [13];
    for (let zoom = 12; zoom >= 0; zoom--) {
      const { rowCount } = await client.query(
        `CREATE TEMP TABLE import_rep_${zoom} ON COMMIT DROP AS
         SELECT min(fid) AS fid, ix >> 1 AS ix, iy >> 1 AS iy FROM import_rep_${zoom + 1} GROUP BY ix >> 1, iy >> 1`,
      );
      levels.push(zoom);
      if ((rowCount ?? 0) <= 1) {
        break;
      }
    }
    // A real (unlogged) table, not a temporary one: the parallel workers that fill the layer's table must be able to read it.
    await client.query(
      `INSERT INTO gis_stage.z${importId} (fid, zoom)
       SELECT fid, min(zoom)::smallint AS zoom FROM (${levels.map((zoom) => `SELECT fid, ${zoom} AS zoom FROM import_rep_${zoom}`).join(' UNION ALL ')}) reps GROUP BY fid`,
    );
    await client.query(
      `DROP TABLE ${levels.map((zoom) => `import_rep_${zoom}`).join(', ')}`,
    );
  }

  /** A statement that may take longer than the pool's statement timeout allows (building an index). */
  private async unhurried(text: string, params: unknown[]): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('SET statement_timeout = 0');
      await client.query(text, params);
    } finally {
      await client.query('RESET statement_timeout').catch(() => undefined);
      client.release();
    }
  }

  private async progress(
    importId: number,
    stage: string,
    progress: number,
    start = false,
  ): Promise<void> {
    // The job names itself and the uploader for the audit trigger (the change of status to RUNNING is a logged change).
    await this.pool.query(
      `UPDATE gis.imports i SET status = 'RUNNING', stage = $2, progress = $3${start ? ', started_at = now()' : ''}
         FROM (SELECT set_config('audit.job', $4, true),
                      set_config('audit.user_id', (SELECT created_by::text FROM gis.imports WHERE import_id = $1), true)) job
        WHERE i.import_id = $1 AND i.status IN ('QUEUED','RUNNING')`,
      [
        importId,
        stage,
        Math.max(0, Math.min(99, progress)),
        `import-${importId}`,
      ],
    );
  }

  /** A failed upload leaves its dataset marked FAILED, so the uploader sees why. */
  private async fail(importId: number, message: string): Promise<void> {
    const client = await this.pool.connect().catch((error: unknown) => {
      this.logger.error(
        `Could not record the failure of import ${importId}\n${describeError(error)}`,
      );
      return undefined;
    });
    if (!client) return;
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT set_config('audit.user_id', (SELECT created_by::text FROM gis.imports WHERE import_id = $1), true), set_config('audit.job', $2, true)`,
        [importId, `import-${importId}`],
      );
      const { rows } = await client.query<{
        dataset_id: string;
        created_by: string;
      }>(
        `UPDATE gis.imports SET status = 'FAILED', stage = 'Failed', error = $2, finished_at = now()
          WHERE import_id = $1 AND status IN ('QUEUED','RUNNING') RETURNING dataset_id, created_by`,
        [importId, message],
      );
      const job = rows[0];
      if (job) {
        await client.query(
          `UPDATE gis.datasets SET status = 'FAILED', updated_at = now() WHERE dataset_id = $1 AND version = 0 AND status = 'PROCESSING'`,
          [job.dataset_id],
        );
        await client.query(
          `SELECT audit.log_event('DATA', 'GIS_IMPORT_FAILED', 'FAILURE', NULL, NULL, $1::jsonb, NULL, $2::bigint)`,
          [
            JSON.stringify({
              datasetId: Number(job.dataset_id),
              importId,
              error: message,
            }),
            job.created_by,
          ],
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      this.logger.error(
        `Could not record the failure of import ${importId}\n${describeError(error)}`,
      );
    } finally {
      client.release();
    }
  }
}
