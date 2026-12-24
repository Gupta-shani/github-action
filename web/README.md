# GIS Portal — web

The browser side of the GIS Portal. It is an Angular 22 app made of standalone components, with signals and OnPush change detection. Maps use MapLibre GL, styling uses Tailwind CSS 4, and tests use Vitest.

It talks only to the portal API under `/api/v1/...`. The API, database and services are described in the [repository README](../README.md).

---

## Contents

1. [Run, build, test](#run-build-test)
2. [How the app starts](#how-the-app-starts)
3. [Folder layout](#folder-layout)
4. [Sign-in, session and security](#sign-in-session-and-security)
5. [Screens and the permission each needs](#screens-and-the-permission-each-needs)
6. [Modules in detail](#modules-in-detail)
7. [Shared pieces](#shared-pieces)
8. [Languages (English / Hindi) and themes (light / dark)](#languages-english--hindi-and-themes-light--dark)
9. [Styling](#styling)
10. [API endpoints the web app calls](#api-endpoints-the-web-app-calls)
11. [Tests](#tests)
12. [Performance script](#performance-script)
13. [Production image](#production-image)
14. [Known build warnings and notes](#known-build-warnings-and-notes)

---

## Run, build, test

You need Node 24: the production image is built on `node:24-bookworm-slim`, and v24.22.2 / npm 11.19.1 were used to check these commands.

| Command | What it does |
| --- | --- |
| `npm install` | Install the dependencies |
| `npm start` (`ng serve`) | Development server on `http://localhost:4200`. `proxy.conf.json` passes `/api` to `http://localhost:3000`, where the API must be running |
| `npm run build` (`ng build`) | Production build into `dist/gis/browser` |
| `npm run watch` | Development build, rebuilt on every change |
| `npm test` (`ng test`) | Unit tests with Vitest in jsdom. Add `--watch=false` for a single run |

Last checked on 2026-11-18:

- `ng test --watch=false` passed 64 test files and 356 tests.
- `ng build` completed with 3 warnings, listed under [Known build warnings](#known-build-warnings-and-notes).

You can sign in as the example users that `npm run db:seed` creates in `api/` (see the repository README).

---

## How the app starts

- `src/main.ts` calls `bootstrapApplication(App, appConfig)`. `App` is a component that holds only `<router-outlet />`.
- `src/app/app.config.ts` sets up these providers:
  - `provideBrowserGlobalErrorListeners()`
  - `provideAppInitializer(searchableSelects)`: every `<select>` in the app opens a searchable list (see [Shared pieces](#shared-pieces)).
  - `provideHttpClient(withInterceptors([authInterceptor]))`
  - `provideRouter(routes, withPreloading(PreloadAllModules), withViewTransitions({ onViewTransitionCreated: flipCards }))`. Every page is lazy-loaded, then fetched in the background once the first page is shown. View transitions are used only for the card turn between the login and change-password pages (`core/card-flip.ts`).
- `src/app/app.routes.ts` arranges the routes like this:
  ```
  AUTH_ROUTES                     login, change-password        (no guard)
  ''  canActivate: [authGuard]    Shell (header + side menu)
        children: DASHBOARD_ROUTES, MASTER_DATA_ROUTES, MAP_ROUTES   (each page: permissionGuard)
  '**' → ''
  ```
- `angular.json` also does the following:
  - It copies `maplibre-gl-{worker,shared}.mjs` to `/maplibre`, so the map worker loads from our own site.
  - It loads the styles `azure-blue.css` (Angular Material), `maplibre-gl.css` and `src/styles.css`.
  - It builds web workers with `tsconfig.worker.json`.
  - Budgets: initial bundle 500 kB to warn and 1 MB to fail; any component style 7 kB to warn and 8 kB to fail.

---

## Folder layout

```
web/
  angular.json, proxy.conf.json, tsconfig*.json, .postcssrc.json (Tailwind), .prettierrc
  public/                 favicon.ico, logo.png
  src/
    index.html, main.ts, styles.css
    app/
      app.ts, app.config.ts, app.routes.ts
      core/               app-wide plumbing with no screen
        api-error.ts        errorMessage(): the text to show for a failed call
        auth.guard.ts       authGuard
        permission.guard.ts permissionGuard
        auth.interceptor.ts CSRF header, 401 retry, password re-confirm (step-up)
        card-flip.ts        login ↔ change-password card turn
        cookie.ts           readCookie / writeCookie / clearCookie
        device-info.ts      what the browser tells about its device at login
        i18n.ts, hi.ts      t() and the Hindi texts
        theme.ts            light / dark
        services/           auth, gis (GIS files, layers, basemaps), survey (survey, map-change and colour APIs), hierarchy, data-assignment
      shared/             pieces used by more than one module
        searchable-select.ts
        map/                map engine and its helpers (map-engine, style.model, style-compiler, shape-images, geo-math, lineage-notes, testing)
        components/         confirm-password, dialog-close, display-options, node-picker
      layout/             shell.ts/.html (header + side menu); the menu entries are in core/nav.ts
      modules/
        auth/               login/, change-password/, components/login-map.ts, styles/auth-page.css
        dashboard/          dashboard page, area-map, date-bars, dashboard.model, survey-sample
        map/                viewer/, files/, styles/, basemaps/, villages/, components/, lib/ (map-only helpers)
        master-data/        one folder per admin screen, services/, shared helpers
```

Rules followed in the code:

- Services used by more than one module go in `core/services`. A module's own services go in its `services/` folder.
- Screen pieces and helpers used by more than one module go in `shared/` (the map engine is in `shared/map/`).
- A module never imports from another module, only from `core/` and `shared/`.
- Every component, service and helper has a `.spec.ts` beside it.

---

## Sign-in, session and security

**No token is held in the page.** The session is an httpOnly cookie set by the API, which the page cannot read. `AuthService` keeps only the `Session` it is told about:

- `csrfToken`
- `user.fullName`
- `assignment { assignmentId, roleName, nodeName }`
- `permissions: string[]`

| Piece | What it does |
| --- | --- |
| `AuthService.login(username, password)` | `POST /api/v1/auth/login`, sent together with `device: deviceInfo()`. The answer is one of three: `OK` (signed in), `SELECT` (the person holds several roles and must pick one), or `RESET_REQUIRED` (the password must be changed first) |
| `AuthService.select(selectionToken, assignmentId)` | `POST /api/v1/auth/select`, also with `device` |
| `AuthService.refresh()` | `GET /api/v1/session`: asks who the cookie belongs to, one request at a time. It is skipped when this tab has not signed in (`tab.signedIn()`), so a new tab never sends a request that can only fail |
| `AuthService.logout()` | `POST /api/v1/auth/logout`, then clears the local state |
| `AuthService.can(permission)` | Hides what the role may not do. **The API decides again on every request** |
| `authGuard` | Lets the user in if a session is known or `refresh()` succeeds. Otherwise it goes to `/login` |
| `permissionGuard` | Reads `route.data.permission`. A user without it is sent to `/` |
| `authInterceptor` | Adds `X-Tab-Id` to every `/api/` request (sign-in included). Skips `/auth/` URLs for the rest. It adds `X-CSRF-Token` to every request other than GET, HEAD or OPTIONS. On a 401 it calls `refresh()` once and retries; if that fails, it goes to `/login`. On a 403 with `STEP_UP_REQUIRED` it asks for the password again (see below) and resends the request |
| `StepUp` + `<app-confirm-password>` | Password re-confirm for risky administration. Requests that are waiting share one question. The password goes to `POST /api/v1/session/confirm`. If the person cancels, the waiting requests fail with the original error |
| `errorMessage(error, unauthorized)` | Returns the caller's text for a 401. For 400, 403, 404, 409, 429 and 503 it shows the API's own `message`. Anything else becomes "Something went wrong. Try again." |
| `tab` (`core/tab-session.ts`) | **Each tab signs in on its own.** A random 22-character id per tab, sent as `X-Tab-Id` on every API request and map tile; the API keeps the tab's session in the cookie `p_x1_<id>`, so a new tab opens on `/login`. The id survives a reload (it is put in `sessionStorage` key `p_t5` only on `pagehide`/`freeze` and taken out as soon as the page runs, so a duplicated tab copies nothing and starts signed out). Sign-out gives the tab a new id |
| `deviceInfo()` | Only sends what the browser offers without asking: timezone, language, screen and viewport size, orientation, pixel ratio, CPU cores, memory, connection, WebGL, and (Chromium only) platform version and model. It also sends a random `deviceId` kept in the cookie `COOKIE.deviceId`. Empty values are left out |

The map screen calls `refresh()` every 4 minutes, because map tiles are fetched outside `HttpClient`. A 401 on a tile also triggers a refresh, and then the tiles are reloaded.

**Cookies the web app writes itself** (`core/cookie.ts`: one year, `SameSite=Lax`, `Secure` on https, values over 3500 bytes are not stored).
The names are listed once, in `COOKIE`, and say nothing about what they hold; every value is stored base64url-encoded.
That only keeps a look at the browser's storage from telling anything: it is not protection, so nothing secret is ever kept here.
The session cookie `p_x1_<tab id>` (one per signed-in tab) is set by the API (`api/src/modules/auth/utils/session-cookie.ts`), httpOnly, so the page never sees it.

| Cookie | `COOKIE.` | What it holds |
| --- | --- | --- |
| `p_v7` | `deviceId` | A random id for this browser |
| `p_c4` | `lang` | `en` / `hi` |
| `p_r9` | `theme` | `light` / `dark` |
| `p_m3` | `mapState` | The saved map view: centre, zoom, basemap, hidden layers, opacity, whether the panel is open |

---

## Screens and the permission each needs

The side menu (`core/nav.ts`) shows only the entries the signed-in role has permission for (`visibleNav(can)`). A group or section left empty is hidden as well. Each route checks the same permission again with `permissionGuard`.

| Menu | URL | Component | Permission |
| --- | --- | --- | --- |
| — | `/login` | `Login` | none |
| — | `/change-password` | `ChangePassword` | none |
| Monitor › Dashboard | `/` | `Dashboard` | signed in |
| Monitor › Map | `/map` | `MapPage` | `gis_file.VIEW` |
| GIS data › GIS files | `/files` | `Files` | `gis_file.VIEW` |
| GIS data › Layer styles | `/styles` | `Styles` | `gis_style.UPDATE` |
| GIS data › Basemaps | `/basemaps` | `Basemaps` | `gis_basemap.UPDATE` |
| Master data › Projects and zones | `/projects` | `Hierarchy` | `hierarchy_admin.VIEW` |
| Master data › Fields | `/master-data/fields` | `Fields` | `field_admin.VIEW` |
| Master data › Code values | `/master-data/code-values` | `CodeValues` | `code_value_admin.VIEW` |
| Users and access › Users | `/users/list` | `Users` | `user_admin.VIEW` |
| Users and access › Role assignment | `/users/role-assignments` | `RoleAssignments` | `role_assignment.VIEW` |
| Users and access › Access management | `/access-management` | `DataAssignmentPage` | `data_assignment.VIEW` |
| Users and access › Access review | `/users/access-review` | `AccessReview` | `access_review.VIEW` |
| Security setup › Roles | `/users/roles` | `Roles` | `role_admin.VIEW` |
| Security setup › Resources | `/users/resources` | `Resources` | `resource_admin.VIEW` |
| (tab of Resources) | `/users/resource-action-mapping` | `ResourceActionMapping` | `resource_action_mapping_admin.VIEW` |
| Security setup › Actions | `/users/actions` | `Actions` | `action_admin.VIEW` |
| Security setup › Policies | `/users/policies` | `Policies` | `policy_admin.VIEW` |

Inside a screen, buttons appear only for the matching `<resource>.CREATE` / `UPDATE` / `DELETE` permission. GIS files and layers also carry per-item flags from the API: `canUpdate`, `canDelete`, `canExport`, `canStyle`.

---

## Modules in detail

### Shell (`layout/`)

- **Header:**
  - Logo and "GIS Portal".
  - The language and theme switch (`<app-display-options>`).
  - The user's name and role.
  - An "Account" menu showing name, role and place, with "Change password" and "Sign out". Escape or a click outside closes it.
- **Side menu:**
  - From 1024 px wide up, it sits beside the page and collapses to a 72 px icon rail (264 px open).
  - Below 1024 px it is a drawer with a backdrop that closes after every navigation.
  - A group opens by itself when the current URL is one of its pages.
- `/map` and `/styles` fill the whole page, with no padding and no page scroll.
- `<app-confirm-password />` is placed here once, for the password re-confirm.

### Auth (`modules/auth/`)

- **Login (`/login`):**
  - Username (required, max 20) and password (required, max 64, show/hide toggle).
  - A Caps Lock warning.
  - When the person holds several roles, the "Sign in as" step offers one choice per role, shown as "role · place".
  - `RESET_REQUIRED` goes to `/change-password` with the username and `forced: true`.
  - There is no captcha in the UI. Wrong passwords, lockouts and rate limits are reported by the API and shown through `errorMessage`.
- **Change password (`/change-password`):**
  - It works without a session, in two steps:
    1. Username and current password, then `POST /api/v1/auth/change-password/otp`. An OTP is sent to the registered mobile, shown masked as `mobileHint`.
    2. A 6-digit OTP, the new password (12–64 characters, checked twice) and confirmation, then `POST /api/v1/auth/change-password`.
  - "Resend OTP" unlocks after 60 s.
  - The browser checks only the length. The API also checks the character classes (upper, lower, digit, special).
  - Every session of the user ends after the change.
- **`login-map.ts`:** the animated, decorative SVG map behind the card (`aria-hidden`). It is drawn from a seeded random generator, so it looks the same on every load. Its animation stops under `prefers-reduced-motion`.

### Dashboard (`modules/dashboard/`)

**The dashboard calls no API yet.** Its data comes from `sampleSurveyData()` in `survey-sample.ts`, a fixed sample that stands in for the survey API. The page shows a "Sample data" badge.

- **Filters:** Zone, Project (the list follows the chosen zone) and Period (last 7 / 30 days).
- `buildDashboard(data, filters, today)` in `dashboard.model.ts` works out everything the page shows. The page then shows, in order:
  1. Five KPI cards.
  2. Overall progress.
  3. A zone-wise progress table.
  4. An area map (`app-area-map`, SVG).
  5. A date-wise bar chart (`app-date-bars`, SVG).
  6. "Needs attention" (only the failed-GIS-files item links, to `/files`).
  7. A sortable user-wise table.
  8. The latest 5 surveys.

### Map / GIS (`modules/map/`)

| Screen | What the user can do |
| --- | --- |
| **Map** `/map` | **Layers:** layer list with search, show/hide, opacity, draw order (saved for everyone only when every layer allows styling), legend, zoom to layer, attribute table and a link to its style. **Basemaps:** pick one, or none. **Tools:** zoom, north up, 2D/3D (with terrain when a TERRAIN basemap exists), measure distance or area, my location, go to "lat, lon", save the view as PNG, full screen. **Other:** click a feature for its details (stepping through overlapping features); coordinates shown in DD / DMS / UTM / Web Mercator. `?dataset=<id>` opens the map on that file's layers |
| **GIS files** `/files` | **List:** search and zone filter, live progress of files still processing (polled every 200 ms, slowing to 1500 ms), and the error of a failed file. **Actions:** View on map (in an overlay), Edit (name, zone, project, description), Download the original, Delete. **Upload** (needs `gis_file.CREATE`): drag and drop several files, each previewed on a map in the browser before saving, each saved to a Zone and a Project |
| **Layer styles** `/styles` | **Symbol:** point shape and size; fill; stroke with dash. **Classify:** single, categorized (up to 250 categories), graduated (quantile / equal / manual, 2–10 classes) or rules. **Labels.** **Visibility:** zoom range, opacity, 3D extrusion. Changes show on the map at once. Then: Save, Discard, or Reset to default. `?layer=<id>` opens that layer |
| **Basemaps** `/basemaps` | Add, edit, make default, switch on/off, or delete basemaps of kind `XYZ`, `WMS` or `TERRAIN`, each with a trial map. **Browser checks:** the URL must be `https://` with the right placeholders, the code must match `^[a-z][a-z0-9_]{1,40}$`, max zoom must be 1–24, tile size 256 or 512. The API checks the same rules again |

**Upload formats:** Shapefile (as a `.zip`, or loose `.shp` + `.shx` + `.dbf`, with optional `.prj` and `.cpg`), KML, KMZ, and GeoJSON (`.geojson` or `.json`).

- The browser reads files in a web worker (`lib/file-preview.worker.ts`, using `shpjs`, `@tmcw/togeojson`, `@xmldom/xmldom` and `fflate`).
- Loose Shapefile parts are zipped before upload.
- A file over 80 MB (`PREVIEW_MAX_BYTES`) is uploaded without a preview. The preview draws at most 25,000 features.
- The server reads the file again and trusts nothing from the preview.
- The web code sets no upload size limit; the API decides that.

**Library (`lib/` for map-only helpers, `shared/map/` for the map engine and helpers other modules use):**

| File | Purpose |
| --- | --- |
| `shared/map/map-engine.ts` | `MapEngine` wraps one MapLibre map: basemap rasters at the bottom, GIS vector layers, and tool layers (highlight, labels, preview, measure) on top. Screens get it through the `MAP_ENGINE` injection token, so tests can replace it. Each GIS layer has its own vector tile source `/api/v1/gis/layers/tiles/{z}/{x}/{y}?v=<version>&l=…`. The cookie is sent only to our own API, never to basemap servers. With no saved view the map opens on India |
| `map-state.ts` | `MapState`: reads and saves the view in the `COOKIE.mapState` cookie |
| `shared/map/style.model.ts` | The `LayerStyle` shape (`version: 1`), point shapes, rule operators, colour ramps and palettes. The API checks the same shape in `api/src/gis/style.ts` |
| `shared/map/style-compiler.ts` | `compileLayer()` turns a style into MapLibre layers `gis-<id>-fill/-3d/-line/-point/-hl/-label`. Also `filterExpression()` and `legend()` |
| `file-reader.ts`, `file-preview.worker.ts`, `file-preview.types.ts` | Group the chosen files and read the previews in the worker |
| `shared/map/geo-math.ts` | Distance, length, area, UTM, coordinate formats, `parseLatLon` |
| `shared/map/testing.ts` | Test builders (`testLayer`, `testStyle`, `testBasemap`, `testDataset`), `supportDialogs()`, and `fakeMapEngine()` |

**Components:**

- `app-attribute-table`: sorting, search, filters and paging (50 rows) all happen on the server. "Show only these on the map". Export as xlsx, csv, shp, kml or geojson through a one-time link.
- `app-feature-panel`: one feature's details.
- `app-dataset-map`: a map of a single file.
- `app-symbol-swatch`: a small SVG preview of a symbol.

### Master data and access (`modules/master-data/`)

`crud-page.ts` is the abstract `CrudPage<Row>`, used by Actions, Fields, Code values, Resources, Resource-action mapping, Roles and Role assignment. A subclass names its `resource` and gives `fetch` / `fill` / `store` / `erase`. The base class then provides:

- the list and loading state
- the form dialog and delete dialog
- one change at a time
- reloading the list after a change
- the error shown inside the dialog
- `canCreate` / `canUpdate` / `canDelete`

| Screen | What it does |
| --- | --- |
| **Users** | Search (250 ms debounce). Create a user: name; username of 3–20 characters; mobile `^[6-9]\d{9}$`; initial password of 12–64 characters, which must be changed at first login. Edit, reset password, activate or deactivate. Users are never deleted |
| **Role assignment** | Filter by ACTIVE / REVOKED, one row per user. Assign a role with an optional last day and a reason (min 3 characters), with a preview of what the role allows. Revoking needs a reason. Nothing is deleted |
| **Access management** | Places a user at a hierarchy node (levels 1–3) with `app-node-picker`; the user gets that node and everything below it. Ending an assignment keeps its history |
| **Access review** | Read-only. All users, or those not signed in for 90 days. "What can they do?" shows the effective access per resource |
| **Projects and zones** | Lists projects (level 3), 10 per page, with a zone filter and search. Add a zone (under the authority) or a project (under a zone), edit, view. Nodes are never deleted: deactivating covers the node and everything below it. The server makes the code from the name |
| **Fields / Code values** | Field catalogue (code, business name, technical name, domain). The code values of a chosen field |
| **Roles** | Code `^[A-Z][A-Z0-9_]{1,49}$`, name, description. Permissions chosen in a grid grouped by resource. System roles are read-only. "Mapped resources" and "Users" open dialogs |
| **Resources / Resource-action mapping** | Two tabs (`app-catalog-tabs`). System resources stay active. A mapping is a resource + action permission. Deleting is allowed only when nothing uses it |
| **Actions** | Code `^[A-Z][A-Z0-9_]{0,29}$`. Built-in actions cannot be switched off or deleted. You are warned when switching off would disable permissions |
| **Policies** | Policies of effect `DENY` ("Refuse when…") or `REQUIRE` ("Refuse unless…"). Each targets a permission, role, user and/or place; at least one target is required. A rule builder (`policy-rule.ts`) builds all/any conditions on request, subject, node and record attributes, and shows the rule "in words". Saving creates a new version, which needs a reason; a version can also hide columns and set a max row count. Switching a version off needs a reason |

Helpers:

- `column-list.ts`: validates column names.
- `permission-groups.ts`: groups permissions by resource.
- `policy-rule.ts`: converts between a stored condition and the rule builder; anything nested deeper than one all/any group is shown as read-only JSON.

---

## Shared pieces

| Piece | Purpose |
| --- | --- |
| `shared/searchable-select.ts` | `searchableSelects()` is registered once at start-up. It makes every single, enabled `<select>` open a searchable list in place of the browser's own. Keys: arrows, Home/End, Enter, Escape, Tab. It fires `input` and `change` only when the value changes, and works inside `<dialog>`. **Screens just write a plain `<select>`** |
| `app-confirm-password` | The password re-confirm dialog, driven by `StepUp` |
| `app-dialog-close` | The close (×) button for any `<dialog>`. It calls `dialog.close()` so the dialog's `(close)` handler runs |
| `app-display-options` | The language switch (English / हिंदी) and the light/dark theme switch |
| `app-node-picker` | Picks a hierarchy node one level at a time. Inputs: `nodes`, `maxLevel` (3), `levelNames`, `emptyLabel`, `idPrefix`. Output: `chosen` |

---

## Languages (English / Hindi) and themes (light / dark)

- **Text:** every visible text goes through `t('English text', ...values)` from `core/i18n.ts`.
  - The English text is the key, and `core/hi.ts` (`HI`) holds its Hindi.
  - `{0}`, `{1}` … are filled from the values.
  - `t.any(text)` translates text that is only known at run time, such as API messages and list labels, when `HI` has it; otherwise it shows the text as it came.
  - The choice is saved in the `COOKIE.lang` cookie and also sets `<html lang>`.
  - A spec checks that every placeholder of the English text is kept in its Hindi.
- **New text:** add it to `hi.ts`, otherwise the TypeScript key type (`Key = keyof typeof HI`) does not compile.
- **Theme:** `core/theme.ts` sets `<html data-theme="light|dark">` from the saved choice, or else the device setting. `styles.css` defines every colour name once for light and again under `:root[data-theme='dark']`. The header and side menu are dark in both themes.

---

## Styling

- **Tailwind CSS 4** through PostCSS (`.postcssrc.json`). Fonts are **Poppins** 400/500/600/700 (`@fontsource/poppins`).
- **Colour names** (`styles.css`, `@theme`): `header`, `sidebar`, `page`, `line`, `line-soft`, `ink`, `muted`, `label`, `accent`, `accent-strong`, `accent-ink`, `surface`, `surface-2`, `hover`, `tint`, `control`, `danger`, `warn`, `good`. Use these names, not fixed colours, so both themes work.
- **Shared classes:** `.panel`, `.btn-sm`, `.btn-primary`, `.text-input`, `.is-invalid`, and for the map `.map-btn`, `.map-tool`, `.map-tool-on`.
- **Breakpoints:** extra breakpoints from 320 px (`3xs`) to 3840 px (`uhd`) are added alongside Tailwind's own. The root font size grows at 1920 px, 2560 px and 3840 px wide.
- **Selects:** use `appearance: base-select` where the browser supports it (Chrome/Edge 135+); other browsers keep the native look.
- **Formatting:** Prettier uses `printWidth` 100, single quotes, and the Angular parser for HTML. EditorConfig uses 2-space indent and UTF-8.

---

## API endpoints the web app calls

Every path below starts with `/api/v1`.

| Area | Endpoints |
| --- | --- |
| Auth / session | `POST auth/login`, `POST auth/select`, `POST auth/logout`, `POST auth/change-password/otp`, `POST auth/change-password`, `GET session`, `POST session/confirm` |
| GIS files | `GET gis/datasets`, `GET gis/datasets/nodes?permission=`, `POST gis/datasets` (multipart; `file` is sent last so the API checks access before reading it), `PATCH/DELETE gis/datasets/:id`, `POST gis/datasets/:id/original-link` |
| GIS layers | `GET gis/layers`, `PATCH gis/layers/:id`, `PUT gis/layers/order`, `PUT/DELETE gis/layers/:id/style`, `GET gis/layers/:id/stats`, `GET gis/layers/:id/features`, `GET gis/layers/:id/features/:featureId`, `POST gis/layers/:id/export-link` |
| Map tiles and fonts (MapLibre, not `HttpClient`) | `gis/layers/tiles/{z}/{x}/{y}`, `gis/layers/fonts/{fontstack}/{range}.pbf` |
| Basemaps | `GET gis/basemaps`, `GET gis/basemaps/all`, `POST gis/basemaps`, `PUT/DELETE gis/basemaps/:id` |
| Hierarchy | `GET hierarchy/nodes/all`, `GET hierarchy/nodes?parent=`, `POST hierarchy/nodes`, `PATCH hierarchy/nodes/:cd`, `POST hierarchy/nodes/:cd/deactivate` |
| Access management | `GET data-assignments`, `GET data-assignments/options`, `POST data-assignments`, `POST data-assignments/:id/end` |
| Users | `GET users?search=`, `POST users`, `PATCH users/:id`, `POST users/:id/activate`, `POST users/:id/deactivate`, `POST users/:id/reset-password` |
| Roles | `GET/POST roles`, `GET roles/permissions`, `GET roles/:id/users`, `PATCH/DELETE roles/:id` |
| Role assignment | `GET role-assignments?status=`, `GET role-assignments/options`, `POST role-assignments`, `POST role-assignments/:id/revoke` |
| Access review | `GET access-review`, `GET access-review/:userId/effective` |
| Security catalogue | `GET/POST access/actions`, `PATCH/DELETE access/actions/:id`, and the same for `access/resources` and `access/permissions` |
| Master data | `GET/POST master-data/fields`, `PATCH/DELETE master-data/fields/:code`, `GET master-data/code-values?field=`, `POST master-data/code-values`, `PATCH/DELETE master-data/code-values/:id` |
| Policies | `GET policies`, `GET policies/options`, `POST policies`, `POST policies/:policyId/versions`, `POST policies/versions/:versionId/retire` |

Services are `providedIn: 'root'`, use `inject(HttpClient)`, and return Promises (`firstValueFrom`).

---

## Tests

- **Runner:** `ng test`, which is Angular's unit-test builder with **Vitest** and **jsdom**. `tsconfig.spec.json` adds `vitest/globals`.
- **Rule:** every unit has a spec beside it. There are 64 spec files in `src/`.
- **HTTP:** specs use `provideHttpClient()` + `provideHttpClientTesting()` and `HttpTestingController`:
  - `expectOne` checks the exact method, URL and body, then `flush` sends the answer.
  - `expectNone` proves that a client-side check stopped the request.
- **Doubles:**
  - `AuthService` is replaced with a stub such as `{ can: (p) => permissions.includes(p) }`, so view-only roles can be tested.
  - Map screens use `fakeMapEngine().provider` (from `shared/map/testing.ts`) because the real map needs WebGL. They then assert on the recorded `calls`.
- **Dialogs:** jsdom lacks `showModal` / `close`, so specs add them (`supportDialogs()` or a local stub).
- **Style:** inputs are set with `fixture.componentRef.setInput()`, and elements are found by role, `aria-label`, or their visible text. Pure helpers (geo-math, style compiler, dashboard model, policy-rule, …) are tested without TestBed.
- **Expected noise:** jsdom prints "Not implemented: HTMLCanvasElement's getContext()" during the run. It does not fail any test.

---

## Production image

`web/Dockerfile` (service `web` of the root `docker-compose.yml`) works in two stages:

1. It runs `npm ci` and `ng build` on Node 24.
2. It copies `dist/gis/browser` into **nginx:alpine** with `nginx.conf.template`.

The nginx setup:

- Listens on `WEB_LISTEN` (default 4200, plain HTTP) and passes `/api/` to `API_UPSTREAM` (default `127.0.0.1:3000`). It has no TLS: on a server, put a TLS proxy in front.
- Sends `index.html` with `no-cache`, and hashed assets with a 1-year `immutable` cache.
- Sends any unknown path to `index.html`.

`proxy.conf.json` is only for `npm start` (`ng serve`); the image does not use it.

---

## Known build warnings and notes

`ng build` passed on 2026-11-18 with these warnings:

- The initial bundle is 519.61 kB, over the 500 kB warning budget (the error limit is 1 MB).
- `modules/auth/styles/auth-page.css` is 7.33 kB, over the 7 kB per-component warning budget.
- `@xmldom/xmldom`, used by the preview worker, is CommonJS rather than ESM.

Other things the code shows:

- The dashboard uses sample data until the survey API exists.
- `GisService.renameLayer()` (`PATCH gis/layers/:id`) is not called from any screen.
