import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { type ClassConstructor, plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { AuthenticatedRequest } from '../../auth/guards/session-auth.guard.js';

export interface ReceivedFile {
  dir: string;
  path: string;
  fileName: string;
  size: number;
  sha256: Buffer;
}

/** Stores an upload in a private temporary directory, bounded in size, and returns its size and SHA-256. */
export async function receiveUpload(
  stream: Readable & { truncated?: boolean },
  fileName: string,
  tmp: string,
  maxBytes: number,
): Promise<ReceivedFile> {
  const dir = join(tmp, `upload-${randomUUID()}`);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, 'file');
  const hash = createHash('sha256');
  let size = 0;
  try {
    stream.on('data', (chunk: Buffer) => {
      hash.update(chunk);
      size += chunk.length;
      // The server-wide limit is the largest a GIS file may be: this upload's own limit is enforced here, as it streams in.
      if (size > maxBytes) {
        stream.destroy(
          new PayloadTooLargeException(
            `The file is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`,
          ),
        );
      }
    });
    await pipeline(stream, createWriteStream(path, { mode: 0o600 }));
    if (stream.truncated) {
      throw new PayloadTooLargeException(
        `The file is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`,
      );
    }
    if (size === 0) {
      throw new BadRequestException('The file is empty');
    }
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
  // The name is kept for display only: no path, no control characters, bounded.
  const shown =
    (fileName.split(/[\\/]/).pop() ?? 'file')
      .replace(/[\u0000-\u001f]/g, '')
      .slice(0, 255) || 'file';
  return { dir, path, fileName: shown, size, sha256: hash.digest() };
}

/**
 * Reads a multipart/form-data request: the fields first, then at most one file. `authorize` runs with the fields when the
 * file part is reached (or at the end, when there is none): a caller who may not upload is refused before a byte of the
 * file has been stored.
 */
export async function readUpload<T>(
  request: AuthenticatedRequest,
  authorize: (fields: Record<string, string>) => Promise<T>,
  receive: (
    stream: Readable & { truncated?: boolean },
    fileName: string,
  ) => Promise<ReceivedFile>,
  fileRequired: boolean,
): Promise<{ fields: T; file: ReceivedFile | null }> {
  if (!request.isMultipart()) {
    throw new BadRequestException('Send the file as multipart/form-data');
  }
  const raw: Record<string, string> = {};
  for await (const part of request.parts()) {
    if (part.type === 'field') {
      if (typeof part.value === 'string') raw[part.fieldname] = part.value;
      continue;
    }
    const fields = await authorize(raw);
    return { fields, file: await receive(part.file, part.filename) };
  }
  if (fileRequired) {
    throw new BadRequestException('No file was sent');
  }
  return { fields: await authorize(raw), file: null };
}

/** The form fields of an upload, checked with the same rules as a JSON body. */
export async function formFields<T extends object>(
  type: ClassConstructor<T>,
  raw: Record<string, string>,
): Promise<T> {
  const dto = plainToInstance(type, raw);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  if (errors.length > 0) {
    throw new BadRequestException(
      errors.flatMap((error) => Object.values(error.constraints ?? {})),
    );
  }
  return dto;
}
