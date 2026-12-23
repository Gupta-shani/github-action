import { describe, expect, it } from 'vitest';
import { validateEnv } from './env.js';

const base = {
  PORT: '3000',
  DB_HOST: 'db.example',
  DB_PORT: '5432',
  DB_NAME: 'gis-portal',
  DB_AUTH_PASSWORD: 'auth-secret',
  DB_APP_PASSWORD: 'app-secret',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
  JWT_ACCESS_TTL_SECONDS: '300',
  SESSION_IDLE_SECONDS: '900',
  SESSION_ABSOLUTE_SECONDS: '28800',
  REDIS_HOST: 'redis.example',
  REDIS_PORT: '6379',
  AUTH_RATE_LIMIT_PER_MINUTE: '20',
  ADMIN_ROOT_NODE_CD: '10',
  CORS_ORIGIN: 'http://example',
};
const live = {
  SMS_PROVIDER: 'twofactor',
  SMS_OTP_URL: 'https://2factor.in/API/V1',
  SMS_API_KEY: 'key',
  SMS_TEMPLATE_NAME: 'Password OTP',
};

describe('validateEnv (SMS settings)', () => {
  it('accepts the development sender outside production', () => {
    expect(validateEnv({ ...base, SMS_PROVIDER: 'console' }).SMS_PROVIDER).toBe(
      'console',
    );
  });

  it('refuses the development sender in production, because it sends nothing', () => {
    expect(() =>
      validateEnv({ ...base, SMS_PROVIDER: 'console', NODE_ENV: 'production' }),
    ).toThrow(/production/);
  });

  it('accepts a fixed development OTP only with the development sender outside production', () => {
    const dev = {
      ...base,
      SMS_PROVIDER: 'console',
      DEV_FIXED_OTP: '123456',
      DEV_FIXED_OTP_ENABLED: 'true',
    };
    expect(validateEnv(dev).DEV_FIXED_OTP).toBe('123456');
    expect(
      validateEnv({ ...base, SMS_PROVIDER: 'console' }).DEV_FIXED_OTP,
    ).toBe('');
    expect(validateEnv({ ...dev, NODE_ENV: 'development' }).DEV_FIXED_OTP).toBe(
      '123456',
    );
    for (const NODE_ENV of ['production', 'staging', 'test']) {
      expect(() => validateEnv({ ...dev, NODE_ENV })).toThrow(
        /production|DEV_FIXED_OTP is for development only/,
      );
    }
    expect(() =>
      validateEnv({
        ...base,
        ...live,
        DEV_FIXED_OTP: '123456',
        DEV_FIXED_OTP_ENABLED: 'true',
      }),
    ).toThrow(/DEV_FIXED_OTP/);
    expect(() => validateEnv({ ...dev, DEV_FIXED_OTP: '12ab' })).toThrow(
      /6 digits/,
    );
  });

  it('ignores the fixed OTP while the switch is off or missing, even when the code is in the file', () => {
    const off = { ...base, SMS_PROVIDER: 'console', DEV_FIXED_OTP: '123456' };
    expect(validateEnv(off).DEV_FIXED_OTP).toBe('');
    expect(
      validateEnv({ ...off, DEV_FIXED_OTP_ENABLED: 'false' }).DEV_FIXED_OTP,
    ).toBe('');
    expect(
      validateEnv({
        ...off,
        NODE_ENV: 'production',
        ...live,
        DEV_FIXED_OTP_ENABLED: 'false',
      }).DEV_FIXED_OTP,
    ).toBe('');
  });

  it('refuses an unknown provider', () => {
    expect(() =>
      validateEnv({ ...base, SMS_PROVIDER: 'carrier-pigeon' }),
    ).toThrow(/SMS_PROVIDER/);
  });

  it.each(['SMS_OTP_URL', 'SMS_API_KEY', 'SMS_TEMPLATE_NAME'])(
    'needs %s for the real gateway',
    (name) => {
      expect(() => validateEnv({ ...base, ...live, [name]: '' })).toThrow(
        new RegExp(name),
      );
    },
  );

  it('accepts a complete real-gateway configuration', () => {
    expect(validateEnv({ ...base, ...live }).SMS_PROVIDER).toBe('twofactor');
  });
});

describe('validateEnv (JWT lifetime)', () => {
  it('defaults the unused JWT lifetime and still checks one that is given', () => {
    const { JWT_ACCESS_TTL_SECONDS: _, ...rest } = base;
    const env = { ...rest, SMS_PROVIDER: 'console' };
    expect(validateEnv(env).JWT_ACCESS_TTL_SECONDS).toBe(120);
    expect(
      validateEnv({ ...env, JWT_ACCESS_TTL_SECONDS: '300' })
        .JWT_ACCESS_TTL_SECONDS,
    ).toBe(300);
    expect(() => validateEnv({ ...env, JWT_ACCESS_TTL_SECONDS: '-1' })).toThrow(
      /positive integer/,
    );
  });
});

describe('validateEnv (TRUSTED_PROXIES)', () => {
  const env = { ...base, SMS_PROVIDER: 'console' };

  it('defaults to a proxy on this host and accepts a list of networks', () => {
    expect(validateEnv(env).TRUSTED_PROXIES).toBe('127.0.0.1,::1');
    expect(validateEnv({ ...env, TRUSTED_PROXIES: '' }).TRUSTED_PROXIES).toBe(
      '127.0.0.1,::1',
    );
    expect(
      validateEnv({ ...env, TRUSTED_PROXIES: '172.16.0.0/12, 10.1.2.3' })
        .TRUSTED_PROXIES,
    ).toBe('172.16.0.0/12, 10.1.2.3');
  });

  it('refuses a value that is not a list of networks, at start-up', () => {
    expect(() => validateEnv({ ...env, TRUSTED_PROXIES: 'nginx' })).toThrow(
      /TRUSTED_PROXIES/,
    );
  });
});

describe('validateEnv (CORS_ORIGIN)', () => {
  it('accepts one origin, http or https, with a port', () => {
    expect(
      validateEnv({
        ...base,
        SMS_PROVIDER: 'console',
        CORS_ORIGIN: 'https://portal.example.in',
      }).CORS_ORIGIN,
    ).toBe('https://portal.example.in');
    expect(
      validateEnv({
        ...base,
        SMS_PROVIDER: 'console',
        CORS_ORIGIN: 'http://localhost:4200',
      }).CORS_ORIGIN,
    ).toBe('http://localhost:4200');
  });

  it.each([
    '*',
    'https://portal.example.in/',
    'https://portal.example.in/app',
    'portal.example.in',
    'ftp://portal.example.in',
    'https://a.in,https://b.in',
  ])('refuses %s, so credentials never go to any site', (origin) => {
    expect(() =>
      validateEnv({ ...base, SMS_PROVIDER: 'console', CORS_ORIGIN: origin }),
    ).toThrow(/CORS_ORIGIN must be one origin/);
  });
});

describe('validateEnv (database and Redis, from host, port and passwords)', () => {
  const env = { ...base, SMS_PROVIDER: 'console' };

  it('gives each pool its own role and password on the same server', () => {
    const valid = validateEnv(env);
    const server = { host: 'db.example', port: 5432, database: 'gis-portal' };
    expect(valid.DB_AUTH).toEqual({
      ...server,
      user: 'portal_auth_svc',
      password: 'auth-secret',
    });
    expect(valid.DB_APP).toEqual({
      ...server,
      user: 'portal_app',
      password: 'app-secret',
    });
    expect(valid.REDIS).toEqual({ host: 'redis.example', port: 6379 });
  });

  it('keeps a password with URL characters as it is', () => {
    expect(
      validateEnv({ ...env, DB_APP_PASSWORD: 'p@ss:w/rd#1' }).DB_APP.password,
    ).toBe('p@ss:w/rd#1');
  });

  it.each([
    'DB_HOST',
    'DB_PORT',
    'DB_NAME',
    'DB_AUTH_PASSWORD',
    'DB_APP_PASSWORD',
    'REDIS_HOST',
    'REDIS_PORT',
  ])('refuses to start without %s', (key) => {
    expect(() => validateEnv({ ...env, [key]: '' })).toThrow(
      new RegExp(`${key} is required`),
    );
  });

  it.each(['DB_PORT', 'REDIS_PORT', 'PORT'])(
    'refuses a %s that is not a port number',
    (key) => {
      for (const value of ['0', '70000', 'abc', '54.3']) {
        expect(() => validateEnv({ ...env, [key]: value })).toThrow(
          new RegExp(key),
        );
      }
    },
  );

  it('takes optional TLS and Redis AUTH settings', () => {
    const on = validateEnv({
      ...env,
      DB_SSL: 'true',
      REDIS_PASSWORD: 'pw',
      REDIS_TLS: 'true',
    });
    expect(on.DB_AUTH.ssl).toBe(true);
    expect(on.DB_APP.ssl).toBe(true);
    expect(on.REDIS).toEqual({
      host: 'redis.example',
      port: 6379,
      password: 'pw',
      tls: {},
    });
    expect(validateEnv(env).DB_AUTH.ssl).toBeUndefined();
  });

  it('listens on every interface unless API_HOST is set', () => {
    expect(validateEnv(env).API_HOST).toBe('0.0.0.0');
    expect(validateEnv({ ...env, API_HOST: '127.0.0.1' }).API_HOST).toBe(
      '127.0.0.1',
    );
  });
});
