import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { MobileLoginDto, MobileRefreshDto } from './mobile-auth.dto.js';

const DEVICE = '0123456789abcdef0123456789abcdef';
const errors = async (type: new () => object, body: object) =>
  (
    await validate(plainToInstance(type, body), {
      whitelist: true,
      forbidNonWhitelisted: true,
    })
  ).flatMap((e) => [
    e.property,
    ...(e.children ?? []).map((c) => `${e.property}.${c.property}`),
  ]);

describe('mobile sign-in input', () => {
  it('needs the device id of the phone, in the expected form', async () => {
    const login = { username: 'meena.devi', password: 'secret' };
    expect(
      await errors(MobileLoginDto, {
        ...login,
        device: { deviceId: DEVICE, model: 'SM-A546E' },
      }),
    ).toEqual([]);
    expect(await errors(MobileLoginDto, login)).toEqual(['device']);
    expect(await errors(MobileLoginDto, { ...login, device: {} })).toEqual([
      'device',
      'device.deviceId',
    ]);
    expect(
      await errors(MobileLoginDto, { ...login, device: { deviceId: 'ABC' } }),
    ).toEqual(['device', 'device.deviceId']);
  });

  it('refuses unknown fields', async () => {
    expect(
      await errors(MobileLoginDto, {
        username: 'a',
        password: 'b',
        device: { deviceId: DEVICE },
        role: 'ADMIN',
      }),
    ).toEqual(['role']);
  });

  it('takes a refresh token only in the form the server makes them', async () => {
    expect(
      await errors(MobileRefreshDto, {
        refreshToken: 'x'.repeat(43),
        deviceId: DEVICE,
      }),
    ).toEqual([]);
    expect(
      await errors(MobileRefreshDto, {
        refreshToken: 'x'.repeat(42),
        deviceId: DEVICE,
      }),
    ).toEqual(['refreshToken']);
    expect(
      await errors(MobileRefreshDto, {
        refreshToken: "x'; drop table".padEnd(43, 'x'),
        deviceId: DEVICE,
      }),
    ).toEqual(['refreshToken']);
  });
});
