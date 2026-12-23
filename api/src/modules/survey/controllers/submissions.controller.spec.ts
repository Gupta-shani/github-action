import 'reflect-metadata';
import {
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { SubmissionsController } from './submissions.controller.js';

const PHOTO = '0b8f6d2e-3c4a-4e5f-9a1b-2c3d4e5f6a7b';

const setup = (outcome: () => Promise<unknown>) => {
  const submissions = { submit: vi.fn(outcome) };
  const photos = { discardUnsent: vi.fn(async () => undefined) };
  const controller = new SubmissionsController(
    submissions as never,
    photos as never,
  );
  const body = {
    clientUuid: '6f1c2a40-1b2c-4d5e-8f90-123456789abc',
    kind: 'EDIT',
    layerId: 72,
    featureId: 20000021,
    formVersion: 1,
    baseVersion: 0,
    values: {},
    deviceTime: '2026-11-20T10:00:00Z',
    photoUuids: [PHOTO],
    mapLocation: { lat: 25.43, lon: 81.79 },
    location: { lat: 25.43, lon: 81.79, accuracyM: 6 },
  };
  const send = (extra: object = {}) =>
    controller.submit({ user: { userId: 38 } } as never, {} as never, {
      ...body,
      ...extra,
    });
  return { photos, send };
};

describe('SubmissionsController.submit', () => {
  it('leaves no photo stored when the survey is refused', async () => {
    const { photos, send } = setup(() =>
      Promise.reject(new BadRequestException('Plot not found')),
    );
    await expect(send()).rejects.toThrow('Plot not found');
    expect(photos.discardUnsent).toHaveBeenCalledWith(
      { userId: 38 },
      {},
      [PHOTO],
      'Plot not found',
    );
  });

  it('leaves no photo stored when the body itself is refused, and says why', async () => {
    const { photos, send } = setup(async () => ({ id: 1 }));
    await expect(send({ visitNo: 2 })).rejects.toThrow();
    expect(photos.discardUnsent).toHaveBeenCalledWith(
      { userId: 38 },
      {},
      [PHOTO],
      'property visitNo should not exist',
    );
  });

  it('keeps the photos when the survey is taken, or the server failed (the app sends both again)', async () => {
    const ok = setup(async () => ({ id: 1 }));
    await expect(ok.send()).resolves.toEqual({ id: 1 });
    const broken = setup(() =>
      Promise.reject(new InternalServerErrorException()),
    );
    await expect(broken.send()).rejects.toThrow();
    expect(ok.photos.discardUnsent).not.toHaveBeenCalled();
    expect(broken.photos.discardUnsent).not.toHaveBeenCalled();
  });
});
