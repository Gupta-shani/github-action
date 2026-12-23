import {
  bigint,
  boolean,
  customType,
  inet,
  integer,
  pgSchema,
  real,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

const citext = customType<{ data: string }>({ dataType: () => 'citext' });
const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const id = (name: string) => bigint(name, { mode: 'number' });
const at = (name: string) => timestamp(name, { withTimezone: true });

// Only the columns the login flow touches. The tables themselves are created by the files in migrations/.
const auth = pgSchema('auth');

export const userStatus = auth.enum('user_status', [
  'PENDING',
  'ACTIVE',
  'LOCKED',
  'SUSPENDED',
  'DISABLED',
]);

export const users = auth.table('users', {
  userId: bigint('user_id', { mode: 'number' })
    .primaryKey()
    .generatedAlwaysAsIdentity(),
  username: citext('username').notNull(),
  employeeCode: citext('employee_code'),
  createdAt: at('created_at'),
  fullName: text('full_name').notNull(),
  email: citext('email'),
  designation: text('designation'),
  mobile: varchar('mobile', { length: 15 }),
  status: userStatus('status').notNull(),
  deactivatedAt: at('deactivated_at'),
  photoKey: text('photo_key'),
  photoMime: text('photo_mime'),
  photoSize: integer('photo_size'),
  photoUpdatedAt: at('photo_updated_at'),
});

export const credentials = auth.table('credentials', {
  userId: id('user_id').primaryKey(),
  passwordHash: text('password_hash'),
  passwordSetAt: at('password_set_at'),
  mustReset: boolean('must_reset').notNull(),
  failedAttempts: integer('failed_attempts').notNull(),
  lockedUntil: at('locked_until'),
  lastLoginAt: at('last_login_at'),
});

export const passwordHistory = auth.table('password_history', {
  userId: id('user_id').notNull(),
  passwordHash: text('password_hash').notNull(),
  setAt: at('set_at').notNull().defaultNow(),
});

export const sessions = auth.table('sessions', {
  sessionId: uuid('session_id').primaryKey().defaultRandom(),
  userId: id('user_id').notNull(),
  refreshHash: bytea('refresh_hash').notNull(),
  /** The one role assignment the session runs under, chosen at login. */
  assignmentId: id('assignment_id').notNull(),
  /** The place (master.data_assignment.assignment_bk) the session works in; null = every place of the user. */
  placeBk: id('place_bk'),
  prevRefreshHash: bytea('prev_refresh_hash'),
  rotatedAt: at('rotated_at'),
  ipAddress: inet('ip_address'),
  userAgentHash: bytea('user_agent_hash'),
  deviceId: text('device_id'),
  /** WEB: a browser tab, cookie + CSRF. MOBILE: the app, bearer access token + rotating refresh token. */
  channel: text('channel').$type<'WEB' | 'MOBILE'>().notNull().default('WEB'),
  lastSeenAt: at('last_seen_at').notNull().defaultNow(),
  idleExpiresAt: at('idle_expires_at').notNull(),
  absoluteExpiresAt: at('absolute_expires_at').notNull(),
  revokedAt: at('revoked_at'),
  revokedReason: text('revoked_reason'),
});

/** The device and network a session was opened from (migrations/24_auth_session_clients_migration.sql). */
export const sessionClients = auth.table('session_clients', {
  sessionId: uuid('session_id').primaryKey(),
  deviceId: text('device_id'),
  deviceType: text('device_type'),
  deviceVendor: text('device_vendor'),
  deviceModel: text('device_model'),
  osName: text('os_name'),
  osVersion: text('os_version'),
  browserName: text('browser_name'),
  browserVersion: text('browser_version'),
  userAgent: text('user_agent'),
  ipAddress: inet('ip_address'),
  forwardedFor: text('forwarded_for'),
  via: text('via'),
  proxySuspected: boolean('proxy_suspected').notNull(),
  timezone: text('timezone'),
  language: text('language'),
  screenWidth: integer('screen_width'),
  screenHeight: integer('screen_height'),
  viewportWidth: integer('viewport_width'),
  viewportHeight: integer('viewport_height'),
  orientation: text('orientation'),
  pixelRatio: real('pixel_ratio'),
  cpuCores: integer('cpu_cores'),
  deviceMemory: real('device_memory_gb'),
  connectionType: text('connection_type'),
  downlinkMbps: real('downlink_mbps'),
  rttMs: integer('rtt_ms'),
  webgl: boolean('webgl'),
});
