import { createReadStream, createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env.js';

/**
 * The object store for the original uploaded files (SeaweedFS filer, plain HTTP on the internal network).
 * Keys are made by the API from numbers and a random id, never from a file name the user chose.
 */
@Injectable()
export class StorageService {
  private readonly base: string;

  constructor(config: ConfigService<Env, true>) {
    this.base = config.get('SEAWEEDFS_URL', { infer: true }).replace(/\/$/, '');
  }

  async put(key: string, filePath: string, size: number): Promise<void> {
    const response = await fetch(this.url(key), {
      method: 'PUT',
      headers: {
        'content-type': 'application/octet-stream',
        'content-length': String(size),
      },
      body: Readable.toWeb(createReadStream(filePath)) as unknown as BodyInit,
      duplex: 'half',
    } as RequestInit).catch(() => null);
    if (!response?.ok) {
      throw new ServiceUnavailableException(
        'The file store is not available. Try again in a moment',
      );
    }
    await response.body?.cancel();
  }

  /** The stored file as a stream, for a download. */
  async get(key: string): Promise<Readable> {
    const response = await fetch(this.url(key)).catch(() => null);
    if (!response?.ok || !response.body) {
      throw new ServiceUnavailableException(
        'The file store is not available. Try again in a moment',
      );
    }
    return Readable.fromWeb(response.body as never);
  }

  async download(key: string, toPath: string): Promise<void> {
    await pipeline(
      await this.get(key),
      createWriteStream(toPath, { mode: 0o600 }),
    );
  }

  /** Removing a file that is already gone is not an error. */
  async remove(key: string): Promise<void> {
    await fetch(this.url(key), { method: 'DELETE' })
      .then((response) => response.body?.cancel())
      .catch(() => undefined);
  }

  private url(key: string): string {
    return `${this.base}/${key.split('/').map(encodeURIComponent).join('/')}`;
  }
}
