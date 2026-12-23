import { DEFAULT_TRUSTED_PROXIES } from '../common/utils/trust-proxy.js';
import { trustedNetworks } from '../common/utils/trusted-network.js';

/** How to reach PostgreSQL as one role: given to pg as is, so a password needs no URL escaping. */
export interface DbLogin {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  /** DB_SSL=true: the connection uses TLS (a managed or TLS-only PostgreSQL). */
  ssl?: boolean;
}

/**
 * The database roles the API and the tile server connect as. Their names are fixed by the migrations (which grant to
 * them), so .env holds only their passwords.
 */
export const DB_ROLES = {
  auth: 'portal_auth_svc',
  app: 'portal_app',
  tiles: 'portal_tiles',
} as const;

export interface Env {
  /** The address the API listens on (default 0.0.0.0: every interface). */
  API_HOST: string;
  PORT: number;
  /** The auth pool (role portal_auth_svc): credentials, sessions, audit. From DB_HOST, DB_PORT, DB_NAME, DB_AUTH_PASSWORD. */
  DB_AUTH: DbLogin;
  JWT_ACCESS_SECRET: string;
  /** Default JWT lifetime. The only JWT is the role-selection token, which sets its own. */
  JWT_ACCESS_TTL_SECONDS: number;
  SESSION_IDLE_SECONDS: number;
  SESSION_ABSOLUTE_SECONDS: number;
  /** Mobile app: life of an access token, then of a session without use, then of a session at most. */
  MOBILE_ACCESS_TTL_SECONDS: number;
  MOBILE_SESSION_IDLE_SECONDS: number;
  MOBILE_SESSION_ABSOLUTE_SECONDS: number;
  /** password: REDIS_PASSWORD (Redis AUTH); tls: REDIS_TLS=true. Both optional. */
  REDIS: { host: string; port: number; password?: string; tls?: object };
  SMS_PROVIDER: 'console' | 'twofactor';
  SMS_OTP_URL: string;
  SMS_API_KEY: string;
  SMS_TEMPLATE_NAME: string;
  /** Development only (NODE_ENV unset or "development"): when DEV_FIXED_OTP_ENABLED=true and this is set, an OTP asked from this machine is this 6-digit code. Otherwise real random OTPs. */
  DEV_FIXED_OTP: string;
  AUTH_RATE_LIMIT_PER_MINUTE: number;
  ADMIN_ROOT_NODE_CD: number;
  CORS_ORIGIN: string;
  /** The GIS part of the API connects as its own database role (portal_app), which cannot read credentials or sessions. */
  DB_APP: DbLogin;
  MARTIN_URL: string;
  SEAWEEDFS_URL: string;
  GDAL_RUNNER: 'docker' | 'local';
  /** The standing container the GDAL tools run in (docker-compose service "gdal"). */
  GDAL_CONTAINER: string;
  UPLOAD_MAX_MB: number;
  UPLOAD_TMP_DIR: string;
  /** Comma-separated CIDR blocks. A request from one of them has env.trusted_network = true in the ABAC policies. */
  TRUSTED_NETWORKS: string;
  /** Comma-separated IPs/CIDRs of the reverse proxy. Only a connection from one of them may name the client in X-Forwarded-For. */
  TRUSTED_PROXIES: string;
  API_RATE_LIMIT_PER_MINUTE: number;
  TILE_RATE_LIMIT_PER_MINUTE: number;
  TILE_CACHE_MB: number;
  LOG_LEVEL: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace';
}

function requireString(config: Record<string, unknown>, key: string): string {
  const value = config[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Environment variable ${key} is required`);
  }
  return value;
}

/**
 * The one browser origin allowed to call the API with its cookie: scheme, host and port only. A wildcard (or a value with
 * a path) is refused at start-up: with credentials it would let any site act as the signed-in person.
 */
function requireOrigin(config: Record<string, unknown>, key: string): string {
  const value = requireString(config, key);
  let origin: string | null = null;
  try {
    origin = new URL(value).origin;
  } catch {
    origin = null;
  }
  if (origin !== value || !/^https?:/.test(value)) {
    throw new Error(
      `Environment variable ${key} must be one origin such as https://portal.example.in (no *, path or trailing /)`,
    );
  }
  return value;
}

function requirePositiveInt(
  config: Record<string, unknown>,
  key: string,
): number {
  const value = Number(requireString(config, key));
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`Environment variable ${key} must be a positive integer`);
  }
  return value;
}

/** A setting with a safe default: used as given when present, and checked the same way. */
function optionalPositiveInt(
  config: Record<string, unknown>,
  key: string,
  fallback: number,
): number {
  const value = config[key];
  return value === undefined || value === ''
    ? fallback
    : requirePositiveInt(config, key);
}

function optionalString(
  config: Record<string, unknown>,
  key: string,
  fallback: string,
): string {
  const value = config[key];
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

function requirePort(config: Record<string, unknown>, key: string): number {
  const value = requirePositiveInt(config, key);
  if (value > 65_535) {
    throw new Error(
      `Environment variable ${key} must be a port number (1-65535)`,
    );
  }
  return value;
}

function isTrue(config: Record<string, unknown>, key: string): boolean {
  return optionalString(config, key, 'false').toLowerCase() === 'true';
}

function dbLogin(
  config: Record<string, unknown>,
  user: string,
  passwordKey: string,
): DbLogin {
  return {
    host: requireString(config, 'DB_HOST'),
    port: requirePort(config, 'DB_PORT'),
    database: requireString(config, 'DB_NAME'),
    user,
    password: requireString(config, passwordKey),
    ...(isTrue(config, 'DB_SSL') ? { ssl: true } : {}),
  };
}

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace'];

export function validateEnv(config: Record<string, unknown>): Env {
  const jwtSecret = requireString(config, 'JWT_ACCESS_SECRET');
  if (jwtSecret.length < 32) {
    throw new Error(
      'Environment variable JWT_ACCESS_SECRET must be at least 32 characters',
    );
  }
  const smsProvider = requireString(config, 'SMS_PROVIDER');
  if (smsProvider !== 'console' && smsProvider !== 'twofactor') {
    throw new Error(
      'Environment variable SMS_PROVIDER must be "console" or "twofactor"',
    );
  }
  if (smsProvider === 'console' && config['NODE_ENV'] === 'production') {
    throw new Error(
      'SMS_PROVIDER=console sends nothing and is not allowed in production',
    );
  }
  // The switch: off (the default) ignores DEV_FIXED_OTP altogether, so the code can stay in the file and be turned on and off.
  const fixedOtpOn =
    optionalString(config, 'DEV_FIXED_OTP_ENABLED', 'false').toLowerCase() ===
    'true';
  const fixedOtp = fixedOtpOn
    ? optionalString(config, 'DEV_FIXED_OTP', '')
    : '';
  if (fixedOtp !== '') {
    if (!/^\d{6}$/.test(fixedOtp)) {
      throw new Error('Environment variable DEV_FIXED_OTP must be 6 digits');
    }
    // Anyone who knows the code could reset any password, so any NODE_ENV but "development" (production, staging,
    // test, ...) refuses it. Unset is allowed because the development start does not set NODE_ENV.
    const nodeEnv = optionalString(config, 'NODE_ENV', 'development');
    if (smsProvider !== 'console' || nodeEnv !== 'development') {
      throw new Error(
        'DEV_FIXED_OTP is for development only: it needs SMS_PROVIDER=console and NODE_ENV unset or "development"',
      );
    }
  }
  const gdalRunner = optionalString(config, 'GDAL_RUNNER', 'docker');
  if (gdalRunner !== 'docker' && gdalRunner !== 'local') {
    throw new Error(
      'Environment variable GDAL_RUNNER must be "docker" or "local"',
    );
  }
  const logLevel = optionalString(config, 'LOG_LEVEL', 'info');
  if (!LOG_LEVELS.includes(logLevel)) {
    throw new Error(
      `Environment variable LOG_LEVEL must be one of ${LOG_LEVELS.join(', ')}`,
    );
  }
  const trustedProxies = optionalString(
    config,
    'TRUSTED_PROXIES',
    DEFAULT_TRUSTED_PROXIES,
  );
  try {
    trustedNetworks(trustedProxies);
  } catch {
    throw new Error(
      'Environment variable TRUSTED_PROXIES must be IP addresses or CIDR blocks separated by commas',
    );
  }
  const smsSetting = (key: string): string => {
    const value = config[key];
    return smsProvider === 'twofactor'
      ? requireString(config, key)
      : typeof value === 'string'
        ? value
        : '';
  };
  return {
    API_HOST: optionalString(config, 'API_HOST', '0.0.0.0'),
    PORT: requirePort(config, 'PORT'),
    DB_AUTH: dbLogin(config, DB_ROLES.auth, 'DB_AUTH_PASSWORD'),
    JWT_ACCESS_SECRET: jwtSecret,
    JWT_ACCESS_TTL_SECONDS: optionalPositiveInt(
      config,
      'JWT_ACCESS_TTL_SECONDS',
      120,
    ),
    SESSION_IDLE_SECONDS: requirePositiveInt(config, 'SESSION_IDLE_SECONDS'),
    SESSION_ABSOLUTE_SECONDS: requirePositiveInt(
      config,
      'SESSION_ABSOLUTE_SECONDS',
    ),
    MOBILE_ACCESS_TTL_SECONDS: optionalPositiveInt(
      config,
      'MOBILE_ACCESS_TTL_SECONDS',
      900,
    ),
    MOBILE_SESSION_IDLE_SECONDS: optionalPositiveInt(
      config,
      'MOBILE_SESSION_IDLE_SECONDS',
      7 * 86_400,
    ),
    MOBILE_SESSION_ABSOLUTE_SECONDS: optionalPositiveInt(
      config,
      'MOBILE_SESSION_ABSOLUTE_SECONDS',
      30 * 86_400,
    ),
    REDIS: {
      host: requireString(config, 'REDIS_HOST'),
      port: requirePort(config, 'REDIS_PORT'),
      ...(optionalString(config, 'REDIS_PASSWORD', '')
        ? { password: optionalString(config, 'REDIS_PASSWORD', '') }
        : {}),
      ...(isTrue(config, 'REDIS_TLS') ? { tls: {} } : {}),
    },
    SMS_PROVIDER: smsProvider,
    SMS_OTP_URL: smsSetting('SMS_OTP_URL'),
    SMS_API_KEY: smsSetting('SMS_API_KEY'),
    SMS_TEMPLATE_NAME: smsSetting('SMS_TEMPLATE_NAME'),
    DEV_FIXED_OTP: fixedOtp,
    AUTH_RATE_LIMIT_PER_MINUTE: requirePositiveInt(
      config,
      'AUTH_RATE_LIMIT_PER_MINUTE',
    ),
    ADMIN_ROOT_NODE_CD: requirePositiveInt(config, 'ADMIN_ROOT_NODE_CD'),
    CORS_ORIGIN: requireOrigin(config, 'CORS_ORIGIN'),
    DB_APP: dbLogin(config, DB_ROLES.app, 'DB_APP_PASSWORD'),
    MARTIN_URL: optionalString(config, 'MARTIN_URL', 'http://127.0.0.1:3010'),
    SEAWEEDFS_URL: optionalString(
      config,
      'SEAWEEDFS_URL',
      'http://127.0.0.1:8899',
    ),
    GDAL_RUNNER: gdalRunner,
    GDAL_CONTAINER: optionalString(
      config,
      'GDAL_CONTAINER',
      'gis-portal-gdal-1',
    ),
    UPLOAD_MAX_MB: optionalPositiveInt(config, 'UPLOAD_MAX_MB', 200),
    UPLOAD_TMP_DIR: optionalString(
      config,
      'UPLOAD_TMP_DIR',
      '/tmp/gis-portal-uploads',
    ),
    TRUSTED_NETWORKS: optionalString(config, 'TRUSTED_NETWORKS', ''),
    TRUSTED_PROXIES: trustedProxies,
    API_RATE_LIMIT_PER_MINUTE: optionalPositiveInt(
      config,
      'API_RATE_LIMIT_PER_MINUTE',
      600,
    ),
    TILE_RATE_LIMIT_PER_MINUTE: optionalPositiveInt(
      config,
      'TILE_RATE_LIMIT_PER_MINUTE',
      12000,
    ),
    TILE_CACHE_MB: optionalPositiveInt(config, 'TILE_CACHE_MB', 128),
    LOG_LEVEL: logLevel as Env['LOG_LEVEL'],
  };
}
