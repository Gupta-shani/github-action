# GIS Portal — API

The server side of the GIS Portal. It is built with **NestJS 12 on Fastify** and runs on Node 24 as ESM (`"type": "module"`). It uses:

- **PostgreSQL + PostGIS**, through `pg` and Drizzle
- **Redis**, through ioredis, with **BullMQ** for imports
- **Martin** for vector tiles
- **GDAL**, in a Docker container, to read uploads and write exports
- **SeaweedFS** to keep the original uploaded files

Every route is under **`/api/v1`**. The web app that calls it is in [`../web`](../web/README.md). How all the parts run together is in the [repository README](../README.md).

---

## Contents

1. [Commands](#commands)
2. [First run](#first-run)
3. [Environment variables](#environment-variables)
4. [Services (docker-compose.yml)](#services-docker-composeyml)
5. [How the app is put together](#how-the-app-is-put-together)
6. [Sign-in, sessions and CSRF](#sign-in-sessions-and-csrf)
7. [Who may do what: RBAC, policies, step-up](#who-may-do-what-rbac-policies-step-up)
8. [Endpoints](#endpoints)
9. [GIS: upload, import, tiles, export](#gis-upload-import-tiles-export)
10. [Errors](#errors)
11. [Rate limits](#rate-limits)
12. [Audit](#audit)
13. [Database](#database)
14. [Tests and checks](#tests-and-checks)
15. [Known gaps](#known-gaps)

---

## Commands

| Command | What it does |
| --- | --- |
| `npm install` | Install dependencies |
| `npm run start:dev` | Start with `nest start --watch` |
| `npm run start:debug` | Same, with the debugger attached |
| `npm run build` | `nest build` into `dist/` |
| `npm run start:prod` | `node dist/main` |
| `npm test` | Unit tests (`vitest run`) |
| `npm run test:watch` / `test:cov` | Tests in watch mode / with coverage |
| `npm run lint` | `oxlint --type-aware src/ test/` |
| `npm run format` | Prettier over `src/` and `test/` |
| `npm run db:migrate` | Apply the database migrations (see [Database](#database)) |
| `npm run db:seed` | Load the example data (development only) |
| `npm run db:rotate` | Archive audit rows older than `AUDIT_KEEP_MONTHS` (12) to `AUDIT_ARCHIVE_DIR`, then delete them |

Last checked on 2026-11-18:

- `npm test` passed 13 files and 90 tests.
- `npm run build` succeeded.
- `npm run lint` exited 0 with 5 warnings.
- `npm run test:e2e` fails, because `vitest.config.e2e.ts` does not exist (see [Known gaps](#known-gaps)).

---

## First run

```bash
# 1. Database: as the PostgreSQL owner, create the database and its roles, then run every migration
cp .env.example .env            # fill it in (next section): DB_*, the owner, the three role passwords, REDIS_*
npm run db:migrate -- --create

# 2. Services
(cd .. && docker compose --env-file api/.env up -d redis martin seaweedfs gdal)

# 3. API
npm install && npm run start:dev

# 4. Example data (development only)
npm run db:seed
```

Every setting comes from `.env`, the `db:*` scripts too; a variable given on the command line wins over the file.
`DB_OWNER_USER` / `DB_OWNER_PASSWORD` are read only by the `db:*` scripts, never by the API. On a server leave
`DB_OWNER_PASSWORD` empty and keep the owner's password in `~/.pgpass`.

Check that the API is up with `GET /api/v1/health`. It needs no login, runs `SELECT 1` on both database pools and pings Redis. It returns `{ "status": "ok" }`, or 503 if any check fails.

---

## Environment variables

`src/config/env.ts` (`validateEnv`) checks these when the app starts. A missing or invalid value stops the start.

**Required**

| Variable | Meaning |
| --- | --- |
| `PORT` | HTTP port |
| `DB_HOST`, `DB_PORT`, `DB_NAME` | The database server, port and name |
| `DB_AUTH_PASSWORD` | Password of role `portal_auth_svc`: the auth pool (`PG_POOL` / Drizzle `DB`, `application_name` `gis-portal-auth`, max 10 connections) |
| `DB_APP_PASSWORD` | Password of role `portal_app`: the business/GIS pool (`APP_PG_POOL` / `APP_DB`, `gis-portal-app`, max 20). The import reader threads use it too |
| `JWT_ACCESS_SECRET` | At least 32 characters. The keys for JWT, CSRF and OTP are all derived from it with HKDF-SHA256 (`utils/keys.ts`) |
| `SESSION_IDLE_SECONDS` | The session ends after this much inactivity |
| `SESSION_ABSOLUTE_SECONDS` | The session ends after this long, whatever happens |
| `REDIS_HOST`, `REDIS_PORT` | Redis (also the host port of the compose `redis` service) |
| `SMS_PROVIDER` | `console` or `twofactor`. `console` is refused when `NODE_ENV=production` |
| `AUTH_RATE_LIMIT_PER_MINUTE` | Limit per IP and route for `/auth/*` and `POST /session/confirm` |
| `ADMIN_ROOT_NODE_CD` | The hierarchy's top node (the authority). It cannot be deactivated |
| `CORS_ORIGIN` | The one allowed origin (CORS with credentials) |

**Required when `SMS_PROVIDER=twofactor`:** `SMS_OTP_URL`, `SMS_API_KEY`, `SMS_TEMPLATE_NAME`.

**Optional**

| Variable | Default | Meaning |
| --- | --- | --- |
| `API_HOST` | `0.0.0.0` | Address the API listens on (not `HOST`: shells export that as the machine's name) |
| `DB_SSL` | `false` | `true` connects to PostgreSQL with TLS |
| `REDIS_PASSWORD`, `REDIS_TLS` | empty, `false` | Redis AUTH password; `true` connects to Redis with TLS |
| `JWT_ACCESS_TTL_SECONDS` | `120` | Default JWT lifetime. The only JWT is the role-selection token, which sets its own 120 s |
| `DEV_FIXED_OTP_ENABLED` | `false` | Switch for `DEV_FIXED_OTP`: `true` uses it, `false` ignores it (the code can stay in the file) |
| `DEV_FIXED_OTP` | empty | Development only: 6 digits that every OTP will be. Needs `SMS_PROVIDER=console` and `NODE_ENV` unset or `development`; refused otherwise. It is still checked like a real OTP |
| `MARTIN_URL` | `http://127.0.0.1:3010` | Tile server |
| `SEAWEEDFS_URL` | `http://127.0.0.1:8899` | File store for the original uploads |
| `GDAL_RUNNER` | `docker` | `docker` (runs `docker exec` in `GDAL_CONTAINER`) or `local` (uses GDAL from the PATH) |
| `GDAL_CONTAINER` | `gis-portal-gdal-1` | Name of the GDAL container |
| `UPLOAD_MAX_MB` | `200` | Largest upload |
| `UPLOAD_TMP_DIR` | `/tmp/gis-portal-uploads` | Work folder for uploads and exports. The GDAL container sees it as `/work`. `.env.example` says to use a folder this user owns that is not under `/tmp`, because after a reboot Docker would re-create it owned by root |
| `TRUSTED_NETWORKS` | empty | Comma-separated CIDRs or IPs. A caller from one of them gets `env.trusted_network = true` in policy checks |
| `TRUSTED_PROXIES` | `127.0.0.1,::1` | Comma-separated CIDRs or IPs of the reverse proxy. Only a connection from one of them may name the client in `X-Forwarded-For` (its last entry); anyone else is taken at its own address. `docker-compose.prod.yml` sets Docker's private networks |
| `API_RATE_LIMIT_PER_MINUTE` | `600` | Per user (or per IP before sign-in) |
| `TILE_RATE_LIMIT_PER_MINUTE` | `12000` | The same, for tiles and fonts |
| `TILE_CACHE_MB` | `128` | In-process tile cache |
| `LOG_LEVEL` | `info` | `fatal` / `error` / `warn` / `info` / `debug` / `trace` |

`NODE_ENV` is read only to refuse development settings in production.

`.env.example` also lists variables not read by the API: `DB_TILES_PASSWORD` (role `portal_tiles`, for Martin, which builds its URL from `DB_*` in `martin.yaml`, so letters and digits only), `SEAWEEDFS_PORT`, `GDAL_IMAGE`, `HOST_UID`, `HOST_GID` (docker-compose), `DB_OWNER_USER` / `DB_OWNER_PASSWORD` (the `db:*` scripts; also the compose `db` service's superuser), `SEED_PASSWORD` (`db:seed`) and `AUDIT_ARCHIVE_DIR` / `AUDIT_KEEP_MONTHS` (`db:rotate`).

---

## Services (`docker-compose.yml`)

The file is in the root of the repository; run it from there with `--env-file api/.env`. Compose project `gis-portal`. Ports are bound to `127.0.0.1` only.

| Service | Image | Notes |
| --- | --- | --- |
| `api` | built from `api/Dockerfile` | Host network, port `${PORT}` on `127.0.0.1`. Reads `api/.env`; GDAL is inside the image (`GDAL_RUNNER=local`) |
| `web` | built from `web/Dockerfile` | Host network, `http://localhost:4200` (`WEB_PORT`). nginx with the built web app; passes `/api` to the API |
| `db` | `postgis/postgis:17-3.5` | Only with `--profile db`. Port `${DB_PORT}`, volume `pgdata`. The repository README describes a PostgreSQL 18 database on the host instead |
| `redis` | `redis:8-alpine` | Nothing kept on disk (`--save "" --appendonly no`). Port `${REDIS_PORT}` |
| `martin` | `ghcr.io/maplibre/martin:1.16.0` | Host network. Uses `api/martin.yaml`, the `DB_*` values and `api/fonts` |
| `gdal` | `${GDAL_IMAGE}` | Only for an API started by hand: started when named, or with `--profile gdal`. Stays running (`sleep infinity`). It has no network, a read-only root, all capabilities dropped, 4 GB memory and 512 pids. Runs as `${HOST_UID}:${HOST_GID}`, with `${UPLOAD_TMP_DIR}` mounted as `/work` |
| `seaweedfs` | `chrislusf/seaweedfs:4.53` | Master, volume and filer in one process. Port `${SEAWEEDFS_PORT}`, volume `seaweed` |

**`martin.yaml`**
- Listens on `127.0.0.1:3010`, with Martin's own cache off (`cache_size_mb: 0`, because the API caches tiles).
- Publishes only the function `gis.layer_mvt` (zoom 0–22). Nothing is published automatically.
- Serves the fonts in `/fonts`: `fonts/NotoSans-Regular.ttf` and `NotoSans-Bold.ttf`.

---

## How the app is put together

**`src/main.ts`** sets up the Fastify adapter and the global behaviour:

- **Proxy trust:** exactly one hop (`trustOneProxy`), so `request.ip` is the last `X-Forwarded-For` entry. nginx must set that header, and the API port must be reachable only from nginx.
- **Request id:** each request gets a random UUID, returned in `X-Request-Id`.
- **Body limits:** JSON bodies up to 1 MiB.
- **Multipart:** 1 file of up to `UPLOAD_MAX_MB`, at most 10 fields of 4096 bytes each, and 12 parts.
- **Helmet:** a CSP of `default-src 'none'; frame-ancestors 'none'`, `Cross-Origin-Resource-Policy: same-site` and `Referrer-Policy: no-referrer`.
- **Logging:** the `authorization`, `cookie` and `set-cookie` headers are left out of logs. There is one JSON access-log line per request; tile and font requests are logged only when they fail.
- **Caching:** `Cache-Control: no-store` unless the route sets its own.
- **Global pipe and filter:** `ValidationPipe({ whitelist, forbidNonWhitelisted, transform })` and `AllExceptionsFilter`.
- **CORS:** `CORS_ORIGIN` (one origin, checked at start-up: no `*`) with credentials; only the headers in `common/utils/cors.ts` may be sent; exposing `X-Request-Id`, `Content-Disposition` and `Retry-After`.
- **Shutdown:** hooks close both database pools and Redis.

**`src/app.module.ts`** imports, in this order:

- `ConfigModule`, then the global `DbModule`, `RedisModule` and `SmsModule`.
- `AuthModule`, which registers the global guards `SessionAuthGuard` and then `ApiThrottleGuard`.
- `UsersModule`, `HierarchyModule`, `MasterDataModule`, `RolesModule`, `DataAssignmentsModule`, `AccessModule`, `GisModule`.

```
src/
  main.ts, app.module.ts
  config/env.ts            validateEnv
  db/                      db.module.ts (two pg pools + Drizzle), schema.ts (Drizzle map of the auth tables used at login)
  redis/                   one ioredis client (maxRetriesPerRequest: 1)
  sms/                     SMS_SENDER: TwoFactorSmsSender (2Factor) or ConsoleSmsSender (development)
  common/                  health controller, AllExceptionsFilter, trust-proxy, trusted-network, access-changed
  modules/
    auth/                  login, session, OTP, step-up, guards, AccessService, AdminTransaction, audit
    users/ hierarchy/ master-data/ roles/ data-assignments/ access/    administration
    gis/                   datasets, layers, tiles, exports, basemaps, downloads, import worker, GDAL, storage
  scripts/                 migrate.ts, seed.ts, audit-rotate.ts
migrations/                the database: one SQL file per table, then later changes
fonts/                     Noto Sans for map labels
```

---

## Sign-in, sessions and CSRF

**Session cookie**
- **One session per browser tab.** The web page sends its tab id (22 base64url characters) in `X-Tab-Id` on every request, and the session lives in the cookie `p_x1_<tab id>` (`sessionCookieName()` in `utils/session-cookie.ts`). Another tab sends another id, finds no cookie of its own and must sign in; two tabs can hold two different users. A client without tabs (curl, the `verify_*.sh` scripts) sends no `X-Tab-Id` and uses the plain name `p_x1`. A malformed id: login/select answer 400, other routes 401.
- Flags: `httpOnly`, `sameSite: strict`, `secure`, `path: /api/v1`, and no `maxAge` (a browser-session cookie; the server enforces idle and absolute expiry). On every login the API removes the cookies of other tabs whose sessions have ended (`SessionService.ended()`, a read-only DB check), so closed tabs do not pile up cookies.
- The value is 32 random bytes (base64url). It is not a JWT.
- The database (`auth.sessions.refresh_hash`) keeps only its SHA-256 hash.

**Login steps**
1. `POST /auth/login` with `{username, password, device?}`. The answer is one of three:
   - `OK`: the cookie is set, and the body holds `csrfToken`, `user`, `assignment` and `permissions`.
   - `SELECT`: the user holds several valid roles. The body holds a `selectionToken` (a JWT valid for 120 s and usable once) and the list of `assignments`.
   - `RESET_REQUIRED`: the password must be changed first.
2. After `SELECT`, `POST /auth/select` with `{selectionToken, assignmentId}`.

A valid assignment means all three of these hold:
- the role assignment is in force now;
- the role is active;
- the user has an ACTIVE data assignment in force now.

With none, the answer is 403.

**Per request** (`SessionAuthGuard`)
- The session is looked up in Redis (`sess:<sha256>`), falling back to the database.
- At most once a minute it is confirmed live in the database. That confirm also moves `idle_expires_at` forward (never past the absolute expiry).
- `GET /session` also checks that the session's assignment is still valid. If not, the session is ended and the call returns 401.

**CSRF**
- The token is `HMAC(csrfKey, sessionId)`, the same for the whole session.
- Every request that is not public and not GET, HEAD or OPTIONS must send it in `X-CSRF-Token`.
- A wrong token gives 403 `{code: 'CSRF_INVALID'}`.
- `/auth/*` routes are public, so they are not CSRF-checked.

**Passwords**
- Hashed with scrypt: 16-byte salt, 64-byte key, stored as `salt:key`.
- **Length:** 12–64 characters.
- **Content:** it must have a lowercase letter, an uppercase letter, a digit and a special character. It must not contain the username or equal the current password.
- **Reuse:** it must not be one of the last 5 passwords.
- **Wrong passwords:** after 5, the account locks for 15 minutes. The client is always told only "Invalid credentials".
- **Unknown usernames:** checked against a dummy hash, so the response time does not reveal whether a username exists.

**Password change by OTP** (it works without a session, so a forced reset can use it)
1. `POST /auth/change-password/otp` checks the current password, then sends a 6-digit OTP to the registered mobile number.
   - The answer is `{otpToken, mobileHint, expiresInSeconds: 300}`.
   - Resending waits 60 s, with at most 5 OTPs per hour.
   - Only an HMAC of the OTP is stored. It allows 3 tries and works once.
2. `POST /auth/change-password` (204) checks, in this order: the current password, the password rules, reuse, then the OTP.
   - On success it saves the new hash, clears the lock and revokes **every session** of the user.

**Other details**
- **SMS:** with `twofactor`, the OTP goes to `POST {SMS_OTP_URL}/{SMS_API_KEY}/SMS/{mobile}/{otp}/{SMS_TEMPLATE_NAME}`, with a 5 s timeout. With `console`, nothing is sent: the OTP is written to the log and to Redis `dev-sms:<mobile>`.
- **Logout:** `POST /auth/logout` revokes the session and clears the cookie.
- **Device:** the optional `device` object (screen, timezone, connection, …) is stored with the session in `auth.session_clients`, along with the browser, OS and device type read from the user agent. Nothing is decided from it.

---

## Who may do what: RBAC, policies, step-up

The decision is made **in the database**. The API never decides access by itself.

- **RBAC.** A permission is a `resource.ACTION` code, such as `gis_file.VIEW` or `role_admin.UPDATE`.
  - A role holds permissions, and a user holds a role (`master.role_assignments`).
  - The places a user may act on come from `master.data_assignment`: a node and everything below it.
- **Policies (ABAC).** They can only take access away:
  - `DENY` refuses when a condition holds; `REQUIRE` refuses unless it holds.
  - Conditions read attributes of the subject (`subject.*`), the place (`node.*`), the request (`env.hour_of_day`, `env.trusted_network`) and the record (`resource.*`).
  - **Obligations:** `mask_columns` hides attributes, and `max_rows` caps exports.
  - `master.authorize(code, node, resource, env)` returns `{allowed, reason, policy_code, obligations}` and refuses when unsure.
- **Administration** goes through `AdminTransaction.run(actor, client, permission, work, screen?)`. In one audited transaction it does this:
  1. Calls `master.begin_request(session, request)`, which writes a signed request context for audit and the database functions.
  2. Asks `master.authorize(permission, NULL, …)`. A refusal gives 403 and an `ADMIN_DENIED` audit event.
  3. **Global settings:** CREATE/UPDATE/DELETE on roles, actions, resources, mappings, policies, fields, code values and the hierarchy need the caller to be placed at the top of the hierarchy (`master.admin_is_global()`).
  4. **Step-up:** some permissions also need the password confirmed within the last 300 s: `role_admin` C/U/D, `role_assignment` C/U, `policy_admin` C/U and `user_admin.UPDATE`. Without it the call gets 403 `{code: 'STEP_UP_REQUIRED'}`. The client then calls `POST /session/confirm {password}` and repeats the request.
  5. **Area-limited admins:** `assertCoversUser` and `assertCoversNode` refuse users and places outside the admin's own area.
  6. After a successful change it fires `accessChanged`, which clears cached decisions (for example the 15 s per-session GIS access cache).
- **Owner roles.** Migration 69 marks `SUPER_ADMIN` and `SECURITY_ADMIN` as `is_system` + `all_actions`. The trigger `trg_tick_system_roles` gives them every new or re-activated permission.
- **Last administrator.** `assertNotLastAdministrator` refuses to disable or remove the last active administrator placed at level 1.

---

## Endpoints

All paths below start with `/api/v1`. "Step-up" means the password re-confirm described above. "Global" means the caller must be placed at the top of the hierarchy.

### Auth and session

| Method | Path | Access | Result |
| --- | --- | --- | --- |
| POST | `/auth/login` | public, rate-limited | `OK` / `SELECT` / `RESET_REQUIRED` |
| POST | `/auth/select` | public, rate-limited | `OK` |
| POST | `/auth/change-password/otp` | public, rate-limited | `{otpToken, mobileHint, expiresInSeconds}` |
| POST | `/auth/change-password` | public, rate-limited | 204 |
| POST | `/auth/logout` | public (needs the cookie) | 204 |
| GET | `/session` | signed in | `{userId, sessionId, csrfToken, user, assignment, permissions}` |
| POST | `/session/confirm` | signed in, rate-limited | 204, or 403 `STEP_UP_FAILED` |
| GET | `/health` | public, not throttled | `{status:'ok'}` or 503 |

### Users — `/users` (never deleted)

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/users?search=` | `user_admin.VIEW` | Up to 200 users, limited to the admin's area |
| POST | `/users` | `user_admin.CREATE` | **Username:** 3–20 characters, `^[a-z0-9][a-z0-9._-]*$`. **Mobile:** `^[6-9]\d{9}$`. **Password:** follows the password rules. Created ACTIVE, and the user must change the password at first login |
| PATCH | `/users/:id` | `user_admin.UPDATE` + step-up | Name, mobile, employee code, email, designation |
| POST | `/users/:id/deactivate`, `/activate` | `user_admin.UPDATE` + step-up | You cannot deactivate yourself, nor the last administrator. Deactivating ends the user's sessions |
| POST | `/users/:id/reset-password` | `user_admin.UPDATE` + step-up | Not on yourself. Must be changed at the next login, and sessions are revoked |

### Roles, role assignment, access review

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/roles`, `/roles/permissions`, `/roles/:id/users` | `role_admin.VIEW` | |
| POST / PATCH / DELETE | `/roles`, `/roles/:id` | `role_admin.CREATE/UPDATE/DELETE` + step-up + global | System roles and roles you hold yourself cannot be changed. A role that was ever assigned, or that a policy uses, cannot be deleted |
| GET | `/role-assignments?status=ACTIVE\|REVOKED`, `/role-assignments/options` | `role_assignment.VIEW` | Limited to the admin's area |
| POST | `/role-assignments` | `role_assignment.CREATE` + step-up | `{userId, roleId, until?, reason}`. Not to yourself, and no overlapping duplicate |
| POST | `/role-assignments/:id/revoke` | `role_assignment.UPDATE` + step-up | `{reason}`. The validity is cut to now; the row is never deleted |
| GET | `/access-review`, `/access-review/:userId/effective` | `access_review.VIEW` | Read-only |

### Access catalogue and policies

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET / POST | `/access/actions` | `action_admin.VIEW/CREATE` | Code `^[A-Z][A-Z0-9_]{0,29}$` |
| PATCH / DELETE | `/access/actions/:id` | `action_admin.UPDATE/DELETE` | Built-in actions stay active and cannot be deleted. An action in use cannot be deleted |
| GET / POST | `/access/resources` | `resource_admin.VIEW/CREATE` | Code `^[a-z][a-z0-9_]{1,49}$` |
| PATCH / DELETE | `/access/resources/:id` | `resource_admin.UPDATE/DELETE` | System resources stay active and cannot be deleted |
| GET / POST | `/access/permissions` | `resource_action_mapping_admin.VIEW/CREATE` | `mapping_code` = `resource.ACTION` |
| PATCH / DELETE | `/access/permissions/:id` | `resource_action_mapping_admin.UPDATE/DELETE` | A permission used by a role or a policy cannot be deleted |
| GET | `/policies`, `/policies/options` | `policy_admin.VIEW` | |
| POST | `/policies` | `policy_admin.CREATE` + step-up + global | `DENY` or `REQUIRE`. At least one target (permission, role, user or node) |
| POST | `/policies/:id/versions` | `policy_admin.CREATE` + step-up + global | `{condition, maskColumns, maxRows?, reason}`. The new version becomes the active one |
| POST | `/policies/versions/:id/retire` | `policy_admin.UPDATE` + step-up + global | `{reason}` |

All writes in this section use the global and step-up rules above. Versions are never edited; a new version replaces the active one.

### Hierarchy, master data, access management

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/hierarchy/nodes?parent=`, `/hierarchy/nodes/all` | `hierarchy_admin.VIEW` | |
| POST | `/hierarchy/nodes` | `hierarchy_admin.CREATE` + global | **Depth:** at most 7 levels. **Node type:** must be an active code value of field `GIS001`. **Names:** unique among siblings. **Codes:** unique; made from the name when not given |
| PATCH | `/hierarchy/nodes/:cd` | `hierarchy_admin.UPDATE` + global | |
| POST | `/hierarchy/nodes/:cd/deactivate` | `hierarchy_admin.UPDATE` + global | Deactivates the node and everything below it. Refused for the subtree holding `ADMIN_ROOT_NODE_CD`, or one with live assignments |
| GET / POST | `/master-data/fields` | `field_admin.VIEW/CREATE` | |
| PATCH / DELETE | `/master-data/fields/:code` | `field_admin.UPDATE/DELETE` | Delete only makes the field inactive, and is refused while it has active code values |
| GET | `/master-data/code-values?field=` | `code_value_admin.VIEW` | |
| POST / PATCH / DELETE | `/master-data/code-values[/:id]` | `code_value_admin.*` | Delete only makes the value inactive |
| GET | `/data-assignments`, `/data-assignments/options` | `data_assignment.VIEW` | Limited to the admin's area |
| POST | `/data-assignments` | `data_assignment.CREATE` + step-up | `{userId, nodeCd}`. Refused when the user is already placed at that node or above it |
| POST | `/data-assignments/:id/end` | `data_assignment.DELETE` + step-up | Status becomes INACTIVE and `valid_upto` = now; history is kept |

### GIS — `/gis`

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/gis/datasets` | `gis_file.VIEW` (checked per row) | Up to 500 files, with `canUpdate`, `canDelete`, `canExport` per row |
| GET | `/gis/datasets/nodes?permission=` | — | Zones and projects where the caller holds `gis_file.CREATE`, `UPDATE` or `VIEW` |
| POST | `/gis/datasets` | `gis_file.CREATE` | Multipart: `name`, `nodeCd`, `description`, then the file. Returns `{id, importId, settled}` |
| PATCH | `/gis/datasets/:id` | `gis_file.UPDATE` (+ `CREATE` on the new node when moving) | Name 1–200, description ≤ 2000. The node must be a project (level 3 or deeper) with a zone |
| DELETE | `/gis/datasets/:id` | `gis_file.DELETE` | The file is marked deleted, then a purge job removes its tables and stored files. Refused while processing |
| POST | `/gis/datasets/:id/original-link` | `gis_file.EXPORT` | One-time link to the original file |
| GET | `/gis/layers` | `gis_file.VIEW` | Up to 1000 live layers, with `canStyle` and `canExport`. Masked attributes are left out |
| PUT | `/gis/layers/order` | `gis_style.UPDATE` on every file | `{layerIds}`, top layer first |
| PATCH | `/gis/layers/:id` | `gis_file.UPDATE` | Rename (1–200 characters) |
| PUT / DELETE | `/gis/layers/:id/style` | `gis_style.UPDATE` | Save a style (checked by `validateStyle`), or reset to the default |
| GET | `/gis/layers/:id/stats?attribute=&classes=` | `gis_file.VIEW` | Values, plus for numbers: min, max, equal-interval and quantile breaks. `classes` 2–12 |
| GET | `/gis/layers/:id/features` | `gis_file.VIEW` | `limit` ≤ 500, `offset`, `sort`, `dir`, `search`, `filters` (JSON, at most 10). The count stops at 10,000 (`more`) |
| GET | `/gis/layers/:id/features/:featureId` | `gis_file.VIEW` | Attributes, bbox, area, length, centre, and the geometry when it has ≤ 50,000 points |
| POST | `/gis/layers/:id/export-link` | `gis_file.EXPORT` | `{format, search?, filters?}` gives `{url, fileName, rows}` |
| GET | `/gis/layers/tiles/:z/:x/:y?l=` | signed in; layers the caller cannot see are skipped | Gzipped MVT |
| GET | `/gis/layers/fonts/:font/:range` | signed in | `Noto Sans Regular` or `Noto Sans Bold` |
| GET | `/gis/downloads/:ticket` | public, rate-limited | Redeems a one-time link (60 s, works once) |
| GET | `/gis/basemaps` | signed in | Active basemaps |
| GET | `/gis/basemaps/all` | `gis_basemap.UPDATE` | |
| POST / PUT / DELETE | `/gis/basemaps[/:id]` | `gis_basemap.UPDATE` | See the basemap rules below |

**Basemap rules**
- **Kind:** `XYZ`, `WMS` or `TERRAIN`.
- **URL:** must be `https://`. It needs `{z}{x}{y}`, or `{bbox-epsg-3857}` for WMS.
- **Code:** `^[a-z][a-z0-9_]{1,40}$`, and it cannot be changed.
- **Default:** there is one, and it must be an active, non-terrain basemap. The current default cannot be deleted.

A GIS file the caller may not see answers **404, not 403**, so its existence is not revealed.

### Mobile app map — `/mobile/map`

Sign in with `/mobile/auth` and send `Authorization: Bearer <access token>` on every call, tiles included.

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/mobile/map/places` | `gis_file.VIEW` | `[{cd, name, schemes: [{cd, name}]}]`. These are the zones where the caller may see files, each with its schemes. Both dropdowns come from this one answer, so picking a zone needs no network call |
| GET | `/mobile/map/schemes/:schemeCd` | `gis_file.VIEW` (checked per file) | `{bbox, maxzoom, sources, layers: [{id, name, file, geometryType, style, attributes, source}]}`. Covers the files of the scheme and of the places below it, with the bottom layer first. `sources` holds the tile addresses, one per 60 layers (usually one). A layer reads `sources[layer.source]`, where its source-layer is `l<id>`. A scheme with nothing the caller may see answers `{bbox: null, maxzoom: 16, sources: [], layers: []}` |

To keep mobile data use low:
- Both answers carry an `ETag` and `Cache-Control: private, no-cache`. Store the answer and send `If-None-Match` next time: while nothing has changed, the reply is a `304` with no body.
- `GET /gis/layers/tiles/...` also sends an `ETag`, and keeps tiles for one hour (`max-age=3600`). The MapLibre Native tile cache on Android and iOS handles this by itself. An unchanged tile then costs a `304` of a few bytes.
- The data versions are part of each tile address in `sources`. A file that was replaced is downloaded again, and an unchanged one stays in the cache.
- Set `maxzoom` as the source's maxzoom. Closer in, the map scales the zoom-16 tiles up instead of downloading new ones.
- Offline use: download a MapLibre Native offline region with the scheme's `bbox`, zooms 0 to `maxzoom`, and the addresses in `sources`. The surveyor downloads once on Wi-Fi and the map then works with no network. A region keeps its tiles until the app deletes it. Refresh it when the scheme answer's ETag changes, because a file was replaced.
- Tiles are vector tiles (gzipped MVT). Only the visible area at the current zoom is downloaded, and features are thinned when zoomed out.

---

## GIS: upload, import, tiles, export

**Upload** (`DatasetsService`, `utils/upload-file.ts`)
1. The fields come first. `gis_file.CREATE` is checked before any byte of the file is stored.
2. The file is written to `UPLOAD_TMP_DIR` while its SHA-256 is computed. Over `UPLOAD_MAX_MB` gives 413.
3. The format is decided from the content; the file extension only has to agree.
   - **ZIP** (Shapefile, or zipped KML or GeoJSON): at most 2000 entries, unpacked size at most `UPLOAD_MAX_MB × 12`, and no unsafe entry names. Every `.shp` needs its `.shx` and `.dbf`.
   - **KMZ** (must hold a `.kml`), **KML**, **GeoJSON** (`.geojson` / `.json`).
   - A loose `.shp`, `.dbf`, `.shx` or `.prj` is refused, with the advice to upload a ZIP.
4. One transaction does the following:
   - inserts the `gis.datasets` and `gis.imports` rows;
   - stores the original in SeaweedFS at `gis/originals/<datasetId>/v<version>-<uuid>.<ext>`;
   - writes the audit event `GIS_FILE_UPLOADED`.
5. A job goes on the BullMQ queue `gis-import` (2 at a time). The request waits up to 2.5 s; `settled` says whether the import has already finished.

**Import** (`ImportService`, GDAL)
- `ogrinfo` reads the layers, CRS and extent. A file with no CRS whose extent fits in longitude/latitude is read as WGS 84, with a warning.
- **Limits:** at most 2,000,000 features; an empty file is refused.
- **Staging:** `ogr2ogr … -t_srs EPSG:4326 -f GeoJSONSeq` streams the features by `COPY` into `gis_stage.r<importId>`. A Shapefile of 40,000 features or more is read by 4 worker threads.
- **Layers:** one per source and geometry family (points, lines, polygons), each with its own table `gis.f_<layerId>`.
- **Zoom levels:** each feature gets the lowest zoom at which it is drawn, from a sampling grid.
- **Attributes:** at most 200 attributes per layer are listed, with their values counted.
- **Progress** (in `gis.imports.stage` and `progress`): `Reading the file` → `Reading features` → `Building the map layer` → `Done` or `Failed`.
- **On failure:** the import is marked `FAILED` with a message the user can read. The staging tables and the work folder are always removed.
- **Restart recovery:** when the API starts, it removes leftover hand-over files, drops leftover `gis_stage` tables and re-queues `QUEUED` and `RUNNING` imports.
- **GDAL** runs through `execFile`/`spawn`, never a shell, with a 15-minute timeout.

**Tiles**
- `l` is a JSON list `[[layerId, [attributes…]], …]`: 1–60 layers, at most 40 attributes each.
- For each layer, the API checks that the caller may see it and removes masked attributes.
- It then fetches that layer's tile from Martin (`/layer_mvt/z/x/y?layer=&props=`), joins the parts and gzips them once.
- **Caching:** tiles go in an in-process LRU cache (`TILE_CACHE_MB`). The cache key includes the dataset version and the attribute list. Responses carry `Cache-Control: private, max-age=3600`.
- An empty tile gives 204.

**Export**
- **Formats:** `geojson`, `kml`, `shp` (zipped), `csv` and `xlsx`.
- **Row cap:** the smallest of 2,000,000, the policy's `max_rows`, and the role's limit. `xlsx` is limited to 200,000 rows.
- **CSV:** starts with a UTF-8 BOM. Cells that start with `= + - @` (or a tab or carriage return) are prefixed with `'`, to protect spreadsheets that open the file.
- **How it is generated:** `kml` and `shp` are made by `ogr2ogr` in the GDAL container; the other formats are streamed from PostgreSQL through a cursor.
- **Link:** the export link (Redis `download:<id>`) is valid for 60 s and works once (`GETDEL`).
- **Audit:** every export is recorded as `GIS_DATA_EXPORTED`, with the format, row count, filters and search.

**Styles** (`utils/style.ts`, `validateStyle`)
- The style is rebuilt field by field, and unknown keys are dropped.
- **Renderers:** `single`, `categorized` (at most 250 categories), `graduated` (a number attribute, 1–12 classes) and `rules` (at most 40 rules).
- **Also:** labels, 3D extrusion, and zoom range.
- The web app's `style.model.ts` follows the same shape.

---

## Errors

`AllExceptionsFilter` handles every error.

- **Nest `HttpException`s** are sent as they are: `{statusCode, message}`, sometimes with a `code`. Codes used: `CSRF_INVALID`, `STEP_UP_REQUIRED`, `STEP_UP_FAILED`.
- **PostgreSQL errors** become plain messages:

| PG code | Status | Message |
| --- | --- | --- |
| `22P02` | 400 | A value in the request is not valid |
| `22003` | 400 | A number in the request is out of range |
| `23503` | 409 | The request refers to something that does not exist |
| `23505` | 409 | That value is already in use (a special message for the active-mobile constraint) |
| `23514` | 400 | A value in the request is not allowed |
| `28000` | 401 | Sign in again |
| `42P01` | 404 | This layer is no longer available. Reload the page |
| `57014` | 503 | The request took too long. Try again |

- **Anything else** gives 500 "Something went wrong. Try again", with the `requestId`, and is logged with its stack trace.

---

## Rate limits

All counters are kept in Redis, in 60-second windows.

| Guard | Applies to | Limit | Refusal |
| --- | --- | --- | --- |
| `RateLimitGuard` | `/auth/*`, `POST /session/confirm`, `/gis/downloads/*` | `AUTH_RATE_LIMIT_PER_MINUTE` per IP and route | 429 + `Retry-After`. The first refusal in a window is audited (`RATE_LIMITED`) |
| `ApiThrottleGuard` (global) | everything else | `API_RATE_LIMIT_PER_MINUTE`, or `TILE_RATE_LIMIT_PER_MINUTE` for routes marked `@Throttle('tiles')` | 429 + `Retry-After` |

`ApiThrottleGuard` counts per user once signed in, and per IP before that. `@Throttle('none')` turns it off for a route; `/health` uses it.

---

## Audit

- **Events.** `audit.log_event` writes `audit.events`: logins, failures, lockouts, OTPs, password changes, step-up, admin changes and denials, GIS uploads, imports, exports and downloads. Each row carries the IP, user, session, request id, user agent and screen (`X-Screen`, the menu name the web sends).
- **Every request.** `RequestAudit` (an `onResponse` hook in `main.ts`) gives every API request that did not write its own event one: `VIEWED` (a read), `CHANGED` (a change no code described), `REQUEST_DENIED` (401/403), `REQUEST_REJECTED` (other 4xx) or `REQUEST_FAILED` (5xx), with route, parameters, query, status, time and the reason answered. Served tiles and fonts, `GET /session` and `/health` are skipped.
- **Row changes.** Triggers write every change to the identity, access and GIS tables into `audit.change_log`. Only the changed columns are kept, and secret columns are left out. Each row also records the screen name and the source (APP, AUTH_SVC, JOB or DB).
- **Append-only.** Each log is one plain table (no partitions). Triggers block UPDATE, DELETE and TRUNCATE on them, even for the owner; rows leave only through `audit.rotate`.
- **Rotation.** `npm run db:rotate` (as the owner, daily from cron) writes the rows older than `AUDIT_KEEP_MONTHS` (default 12) to a gzip JSON-lines file in `AUDIT_ARCHIVE_DIR`, then `audit.rotate` deletes exactly those rows and records the file, row count and SHA-256 as an `AUDIT_ROTATED` event. Keep the archive folder on other storage and back it up: it is the only copy of the old rows.

---

## Database

**Schemas**

| Schema | Main tables |
| --- | --- |
| `auth` | `users`, `credentials`, `password_history`, `sessions` (with the assignment it runs under), `session_clients`, view `session_log` |
| `master` | `proj_hier` (the place hierarchy), `data_assignment`, `roles`, `actions`, `resources`, `resource_action_mapping`, `role_resource_mapping`, `role_assignments`, `policies`, `policy_versions`, `field_info`, `code_value`, `ctx_secret` |
| `audit` | `events`, `change_log` |
| `gis` | `datasets`, `imports`, `layers`, `basemaps`, one `f_<layerId>` table per layer, and the function `layer_mvt` (for Martin) |
| `gis_stage` | Temporary tables of imports in progress |

**Database roles.** `db:migrate -- --create` creates five roles. Nothing is granted to `PUBLIC`.

| Role | Purpose |
| --- | --- |
| `portal_auth_svc` | The only role that sees credentials and writes sessions. Later migrations also let it write the administration tables |
| `portal_app` | The business and GIS role: reads `master`, reads and writes `gis`, fills the import staging tables that `gis.stage_create` makes (it cannot create tables itself) |
| `portal_tiles` | May only run `gis.layer_mvt` (used by Martin) |
| `portal_authz_admin` | Kept for compatibility; holds no rights |
| `portal_auditor` | Kept for compatibility; holds no rights |

**Migrations** live in `migrations/`. Files `1`–`42` are the baseline: one file per table (its columns, keys, indexes, triggers, rights and the rows every install starts with), after the files for the extensions and schemas, the types and the functions of each schema, and the views last. They are the database as it was at the old migration 96 (now 42). Later changes are separate files (`43_…` and up), one transaction each.

- `npm run db:migrate` runs, in file-name order, every file not yet recorded in `public.schema_migrations`.
- Each file runs as one statement; if it fails, nothing of it is kept.
- Flags (after `--`):
  - `--create`: makes the database and the roles on a new server. The role passwords come from `DB_APP_PASSWORD`, `DB_AUTH_PASSWORD` and `DB_TILES_PASSWORD` in `.env`.
  - `--baseline`: marks every file as applied without running it. With `--through <n>`, only the files up to number `n`.
  - A database made with the earlier one-file-per-change migrations is moved over once with `npm run db:migrate -- --baseline --through 42`. After that, `db:migrate` runs `43_…` and every later file. Its old rows in `public.schema_migrations` can stay: they are not read.
- **Add a change** as a new, higher-numbered file. Never edit an applied one.

**Example data** (`npm run db:seed`)
- It is refused when `NODE_ENV=production`.
- It loads `src/scripts/example_data.sql` once (skipped if `sec.admin` exists), then gives the example users (only them) the `SEED_PASSWORD`; `sanjay.verma` keeps "must change the password".
- It refuses a database that has any user other than the example users, so it can never reset real accounts.
- **Users:** `sec.admin`, `ravi.kumar`, `meena.devi`, `sanjay.verma`, `policy.author`, `policy.approver`, `asha.auditor`, `old.user`, and `bootstrap` (which has no password).
- **Also:** a sample hierarchy, node types (`GIS001`) and roles.

---

## Tests and checks

- **Runner:** Vitest (`vitest.config.ts`: `globals`, `**/*.spec.ts`, tsconfig paths). Each spec sits beside the file it tests.
- **Style:** classes are built directly with `new`, and their dependencies are small hand-written fakes (`FakeRedis`, a fake `ConfigService`, a stub DB). There is no Nest `TestingModule`. Many specs use `it.each` tables; the trust-proxy spec uses a real `fastify()` with `inject`.
- **What has specs (13 files):**
  - env validation, trust-proxy, trusted networks, the 2Factor sender;
  - rate-limit and session guards, OTP, step-up;
  - mobile, password rules, user-agent parsing;
  - the GIS style validator and the hierarchy `NodeCdPipe`.
- **What has none:** the controllers, `AuthService`, `SessionService`, `AccessService`, `AdminTransaction`, the admin services, and most of the GIS services (datasets, layers, import, export). These are covered only by the `database/verify_*.sh` scripts.

---

## Known gaps

All of these were found in the code on 2026-11-18.

- **`npm run test:e2e`** points to `vitest.config.e2e.ts`, and `lint` / `format` include `test/`. Neither the file nor the folder exists.
- **Lint warnings (5):**
  - `no-control-regex` in `utils/upload-file.ts:58` and `services/datasets.service.ts:221`;
  - `no-base-to-string` in `services/layers.service.ts:504` and `services/export.service.ts:57,271`.
- **Uploading a new version of a file:** the import code can replace a file's layers and keep their styles, but no endpoint uploads a new version. Every import is version 1.
- **`GET /gis/layers`** still sends each row's raw `obligations`.
- **`POST /data-assignments`** tells the user to choose a node of level 1 to 3, but does not check the level.
- **`SUPER_ADMIN`** is named in the safety rules of the role tables, but no file creates that role; only `SECURITY_ADMIN` is seeded.
- **No row-level security:** there are no `ENABLE ROW LEVEL SECURITY` statements; access is enforced through the database functions and grants above.
- **The `redis` service comment** in `docker-compose.yml` says it holds only rate-limit counters. The API also keeps sessions, OTPs, the import queue and download links there.
- **`seaweedfs`** uses the unpinned tag `latest`.
- **`AGENTS.md`** is NestJS Observe set-up text for AI assistants. `ObserveModule` is not registered in `app.module.ts`.
- **The repository README** says PostgreSQL 18 + PostGIS 3.7, while the `db` service here is `postgis/postgis:17-3.5`.
