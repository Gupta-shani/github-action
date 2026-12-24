# GIS Portal

Angular web app (`web/`) and NestJS API on Fastify (`api/`), on PostgreSQL + PostGIS (its schema and migrations are in `api/migrations/`).

## What runs

| Part | What it does | Where (development) |
| --- | --- | --- |
| PostgreSQL 18 + PostGIS 3.7 | Database `gis-portal`: schemas `auth`, `master`, `audit`, `gis` | host, 127.0.0.1:5432 |
| API | Sign-in, access decisions, GIS files, tiles, exports | `api/`, port 3000 |
| Web | The screens | `web/`, port 4200 (proxies `/api` to 3000) |
| Redis | Rate limits, one-time passwords, the import queue (BullMQ) | Docker, 127.0.0.1:6381 |
| Martin 1.16 | Vector tiles from `gis.layer_mvt`, map fonts | Docker, 127.0.0.1:3010 |
| SeaweedFS | The original uploaded files | Docker, 127.0.0.1:8899 |
| GDAL | Reads uploads and writes Shapefile/KML exports, in a standing container with no network (`docker exec`) | Docker, service `gdal` |
| Web in Docker | nginx with the built web app, passes `/api` to the API (`web/nginx.conf.template`) | Docker, service `web`, `http://localhost:4200` |

## First run

```bash
# 1. Database (as the PostgreSQL owner). Needs the package postgresql-18-postgis-3.
cd api && npm ci
cp .env.example .env        # fill it in: DB_HOST/DB_PORT/DB_NAME, the owner, the three role passwords, REDIS_HOST/REDIS_PORT
npm run db:migrate -- --create

# 2. Services
(cd .. && docker compose --env-file api/.env up -d redis martin seaweedfs gdal)      # .env: HOST_UID / HOST_GID = the user the API runs as (id -u, id -g)

# 3. API and web (Node 24)
npm install && npm run start:dev
cd ../web && npm install && npm start
```

Example sign-ins: after `npm run db:migrate`, run the example data in with
`npm run db:seed` in `api/` (`SEED_PASSWORD` in `.env`, at least 15 characters)
(development only; every example user gets `SEED_PASSWORD`; it can be run again). The users are `sec.admin` (gives out access),
`ravi.kumar` (district magistrate with three roles), `meena.devi` (block officer), `sanjay.verma` (scheme officer; must change the
password first), `policy.author`, `policy.approver`, `asha.auditor` and `old.user`. Give someone GIS rights from Access management.

## Where web code goes (`web/src/app`)

The app is split into modules, one per area of the portal. A module holds everything that only it needs.

```
core/                 app-wide plumbing with no screen: guards, HTTP interceptor, languages, theme, cookies
  services/           services used by more than one module: auth, hierarchy
shared/components/    screen pieces used by more than one module (language and theme switch)
layout/               header and side menu around the signed-in pages
modules/
  auth/               login/, change-password/, components/ (map behind the card), styles/, auth.routes.ts
  dashboard/          the survey dashboard and its charts, dashboard.routes.ts
  master-data/        hierarchy/, fields/, code-values/, users/, actions/, resources/, permissions/, roles/, role-assignments/, policies/ (one folder per screen), services/, master-data.routes.ts
  map/                viewer/, files/, styles/, basemaps/ (one folder per screen)
                      components/  attribute table, feature panel, symbol swatch
                      lib/         map engine, style compiler, file reading, geometry maths, test helpers
                      services/    gis.service.ts
                      map.routes.ts
```

Rules:

- A screen is one folder: its component, template, styles and test. Nothing else goes in it.
- A service sits in `services/` of the module that uses it. When a second module needs it, it moves to `core/services/` and is injected from there (`inject(HierarchyService)`).
- A component or helper used by several screens of one module sits in that module's `components/` or `lib/`. When a second module needs it, it moves to `shared/`.
- A module never imports from another module: only from `core/` and `shared/`.
- Each module lists its pages in `<module>.routes.ts`; `app.routes.ts` only joins them.
- Every component and service has its `.spec.ts` beside it.

## Where API code goes (`api/src`)

The API has one module per area, and inside a module each kind of file has its own folder.

```
main.ts, app.module.ts
config/               environment settings and their checks
common/               filters/, controllers/ (health), utils/ (trusted networks, proxy address)
db/                   the database connections and the table definitions the login flow uses
redis/, sms/          connections to Redis and the SMS gateway (sms/services/ holds the senders)
scripts/              commands run by hand: db:migrate, db:rotate, db:seed
modules/
  auth/               login, sessions, permissions
  users/              user administration
  hierarchy/          projects and zones
  master-data/        fields and code values
  roles/              roles with their permissions, role assignments (ask, approve, reject, revoke)
  access/             actions, resources and their permissions; policies with versions (draft, approve, switch off)
  gis/                files, layers, styles, basemaps, export
```

Inside every module:

| Folder | What belongs there |
|---|---|
| `controllers/` | The HTTP addresses: reads the request, calls a service, nothing else |
| `services/` | The work itself: rules, database queries, audit events |
| `dto/` | The shape and checks of what a request may send |
| `guards/`, `pipes/`, `decorators/` | Who may call, how a parameter is checked, request helpers |
| `utils/` | Plain functions and types with no Nest parts (password rules, style checks, file readers) |
| `<module>.module.ts` | Lists the module's controllers and services |

A test sits beside the file it tests. A new address goes in a controller, its logic in a service, its input in a DTO.

## Database changes

The database is defined by the numbered files in `api/migrations/`: the schema and every change to it.
Three commands of the API project work on it, each as the owner of the database:

| Command | What it does |
|---|---|
| `npm run db:migrate -- --create` | On a new server: creates the database and the service roles, then runs every migration |
| `npm run db:migrate` | Runs the migrations this database has not had yet |
| `npm run db:rotate` | Archives audit rows older than a year to `AUDIT_ARCHIVE_DIR`, then deletes them (cron, daily) |

A change to the database is a new numbered file in `api/migrations/` (the next number, one transaction:
`BEGIN; ... COMMIT;`). Files `1`–`42` are the baseline, one per table. A database made with the earlier migration files is moved over once with `npm run db:migrate -- --baseline --through 42`. Apply what a database has not had yet, in order:

```bash
cd api
npm run db:migrate
```

It connects as the owner of the database (`DB_OWNER_USER` in `.env`), because migrations create tables and grant rights.
The API never reads the owner's login. Leave `DB_OWNER_PASSWORD` empty on a server and keep it in `~/.pgpass`. What has been
applied is kept in `public.schema_migrations`. A file that fails is rolled back whole and the command stops.

## Checks

```bash
cd api && npm test                      # unit tests
cd web && npx ng test --watch=false     # unit tests
```

## The whole portal in Docker, and measuring speed

```bash
# from the root of the repository; the base image needs `docker login dhi.io` once
docker compose --env-file api/.env up -d --build     # http://localhost:4200 (stop `npm start` first, or set WEB_PORT)
docker compose --env-file api/.env ps                # api and web report "healthy"
```

To time one action by hand: the map element (`[role=application]`) carries `data-layers-drawn` and `data-map-idle`,
the `performance.now()` times at which the GIS layers, and then the basemap too, were last completely drawn.

## Production with Docker

Everything except the database runs from `deploy/docker-compose.prod.yml`:

| Image | Built from | Holds |
| --- | --- | --- |
| `gis-portal-web` | `deploy/web.Dockerfile` | the built web app and nginx (`deploy/nginx.conf.template`): TLS, HTTP/2, compression, security headers, `/api` passed to the API |
| `gis-portal-api` | `deploy/api.Dockerfile` | the API on Node 24 together with GDAL, so imports and exports need no Docker inside the container |
| Redis, Martin, SeaweedFS | public images | queue and counters, vector tiles and fonts, the original uploaded files |

```bash
# 1. The database server: PostgreSQL + PostGIS, set up once with `npm run db:migrate -- --create` in `api/` (it creates the service roles).
# 2. Settings and certificate
cd deploy
cp .env.example .env                 # database host/port/name + role passwords, JWT secret, SMS gateway, trusted networks
cp /path/to/certificate.crt certs/server.crt && cp /path/to/private.key certs/server.key
# 3. Build and start
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml ps        # web and api report "healthy"
```

Only `web` publishes ports (80 redirects to 443). The API container runs as an unprivileged user on a read-only file
system with all capabilities dropped; `/tmp` (a tmpfs, `UPLOAD_TMP_SIZE`) is where uploads are read and exports written.
To update: pull the code, run the database migrations (below), then the same `up -d --build`.

## Before going to production

- The API must only be reachable through the front proxy, which terminates TLS and **sets** `X-Forwarded-For` (the compose
  file above does this). Port 3000, Martin, SeaweedFS, Redis and PostgreSQL must not be reachable from outside: the API
  trusts the proxy for the caller's address, and Martin and SeaweedFS have no access control of their own.
- `NODE_ENV=production` (secure cookies, real SMS sender), a long random `JWT_ACCESS_SECRET`, `TRUSTED_NETWORKS` set to the office networks.
- The API image runs GDAL in its own container (`GDAL_RUNNER=local`). That container has network access, unlike the
  no-network GDAL container used in development, so its hardening (read-only, no capabilities, unprivileged user, internal
  network only) is what contains a malicious upload: keep those settings.
- The basemaps and the 3D terrain come from public servers on the internet. From the development network they took 1.4 to 8 s
  to complete a view, far more than the portal's own layers. For a fast and dependable basemap, host one (for example a
  PMTiles extract of India served by Martin, or the organisation's own imagery service) and put its address in `gis.basemaps`.
- Check the terms of use of each basemap service for your use (OpenStreetMap's public tiles and Esri's services have limits), or point `gis.basemaps` at your own.
