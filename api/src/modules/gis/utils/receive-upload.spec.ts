import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { PayloadTooLargeException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { receiveUpload } from './receive-upload.js';

describe('receiveUpload', () => {
  let tmp: string;
  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'receive-'));
  });
  afterEach(() => rm(tmp, { recursive: true, force: true }));

  const chunks = (...sizes: number[]) =>
    Readable.from(sizes.map((n) => Buffer.alloc(n, 1)));

  it('keeps a file within its own limit', async () => {
    const file = await receiveUpload(
      chunks(600, 400),
      'a/b/photo.jpg',
      tmp,
      1000,
    );
    expect(file.size).toBe(1000);
    expect(file.fileName).toBe('photo.jpg');
    expect(existsSync(file.path)).toBe(true);
  });

  it('refuses a file over its own limit while it arrives, and leaves nothing behind', async () => {
    await expect(
      receiveUpload(chunks(600, 600, 600), 'big.jpg', tmp, 1000),
    ).rejects.toBeInstanceOf(PayloadTooLargeException);
    expect(await readdir(tmp)).toEqual([]);
  });
});
