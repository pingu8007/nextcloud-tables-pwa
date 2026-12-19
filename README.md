# Tables for Nextcloud (PWA client)

> **AI-generated content.** This repository is written and maintained by
> Claude, an AI model made by Anthropic, acting on behalf of the repository
> owner. That covers the code, tests, workflow, documentation and commit
> messages. It has been tested against a local Nextcloud test server, not yet
> in production use: review before use. See [AI disclosure](#ai-disclosure).

A PWA client for [Nextcloud Tables][tables] that works offline for viewing
(editing needs a connection). It is a static site, deployed to GitHub Pages at
<https://pingu8007.github.io/nextcloud-tables-pwa/>.

- Several servers and accounts at once: OAuth 2.0 (authorization code +
  refresh token) or app password
- Tables and views: browse both; add, edit and delete rows in tables
  (needs a connection). Rows of views are read-only (see
  [Not planned](#not-planned))
- Rich text cells shown formatted (Markdown) in the row dialog; the list
  shows them as plain text
- Optional, turned on in the settings (off by default): card layout,
  columns hidden on this device, statistics
- Card layout for phones: each row as a card with its title (first column)
  and the fields that have a value. Once turned on, narrow screens (up to
  640 px) open in it;
  the toolbar switches between cards and the grid, remembered per table or
  view on the device. Cards are virtualized like the grid
- Columns hidden on this device only, per table or view (toolbar 欄位); the
  server is not changed
- Statistics of the rows shown (after filter and search): sum, average,
  minimum and maximum of numbers, counts per option, checked boxes, date
  ranges, filled and distinct values. Computed from the cached rows, offline
  too
- 複製為新列 (copy to a new row) in the row dialog
- An info capsule in the header opens the description of the table or view,
  why it is read-only (if it is), when its data and its settings were last
  changed and by whom, the owner, your permissions on a shared one, and, for
  those who can manage it, who it is shared with
- Share settings (manage permission and a connection): add users and groups,
  change their permissions, remove shares. Finding users and groups needs
  OCS (Nextcloud app build, or CORS for the autocomplete, see Server
  requirements); otherwise type the exact id
- Favorites (star in the header, always shown; changing it needs OCS, see
  below)
- CSV export of the cached rows, also offline
- Create, change and delete views: title, emoji, description, shown columns
  and their order, the view's read-only/mandatory flags per column, filter
  and sort; or save the current filter and sort of a table as a view
- "再做一筆" (add another) in the new-row dialog for quick data entry: the
  dialog stays open after saving, and fields ticked in front of their name
  get their last value filled into the next row. Kept per table or view on
  the device; turning it off forgets the values
- Create tables (blank or from a Tables template), rename them, change
  their emoji, archive and unarchive them, and delete them once deleting is
  allowed in the settings; add, edit and delete columns
  (text, link, number, stars, progress, single/multi choice, check, date,
  time, date and time). Needs a connection
- Offline viewing; filtering (AND/OR groups, magic values such as `@me` and
  `@datetime-date-today`), multi-column sorting and search keep working
  offline
- Pinned (offline) tables and views are refreshed with every sync, not
  only when opened, and in the background through Periodic Background Sync
  where the browser supports it; any table or view opened once stays
  readable offline (see [When it syncs](#when-it-syncs))
- Small footprint for low-end phones: IndexedDB storage, filtering and
  sorting in a Web Worker, virtual scrolling (about 30 rows in the DOM), about
  60 KB gzipped of JavaScript (app and query worker)
- Adjustable frozen columns (none by default; kept per table or view),
  limited to a share of the screen width
- Column widths fit their content: measured in the query worker from up to
  1000 cached rows per column, between a minimum and a cap (320 px, 420 px
  for long text); a few values far longer than the rest are cut off instead
  of widening the column. Text enlarged by the browser or the system (text
  scaling) is measured on the page and the widths scaled to match. A width
  saved on the server (set in the web interface, by dragging here, or in the
  column dialog) is used instead, unless the device is set to always fit
  widths
- The classic Nextcloud look (blue header bar), with a dark theme
- Header bar: table actions (add row, sync, offline pin, export, settings).
  Add row and sync come first; the others appear in that order as the width
  allows and otherwise sit in a "more" menu. On very narrow screens the info
  capsule shrinks to one icon, then sync, then the favorite star and add row
  together, move to that menu too. The toolbar below holds only viewing
  controls (search, filter, sort)

The UI is in Traditional Chinese.

[tables]: https://apps.nextcloud.com/apps/tables

## Build and deploy

```sh
npm ci
npm test
npm run build   # → dist/
```

The build uses relative paths (`base: './'`) and hash routing, so it works
under a sub-path such as `https://<user>.github.io/<repo>/` with no 404
fallback.

- **GitHub Pages**: `.github/workflows/pages.yml` tests and builds every push
  and pull request. On `main` it force-pushes the build as a single commit to
  the `gh-pages` branch, which Pages serves (*Deploy from a branch*).
- **Cloudflare Pages** (alternative): build command `npm run build`, output
  directory `dist`. `public/_headers` sets cache and security headers there;
  GitHub Pages ignores it.

The production build writes a strict Content Security Policy into
`index.html` (see `vite.config.ts`). `connect-src` allows any `https:` origin
because users can add any Nextcloud server.

### Build information

Every build records what it was made from, shown under 關於 in the settings:
the version from `package.json`, the full commit hash (linked to GitHub) and
the commit date, read from git at build time (`buildInfo` in
`vite.config.ts`). A build from a working tree with uncommitted changes to
tracked files is marked as such; a build without git shows the commit as
unknown. The commit date is used instead of the build time so that the same
commit gives the same files. The Nextcloud app build fails if `package.json`
and `appinfo/info.xml` disagree on the version.

This is what the build reports about itself, not a proof: a modified copy
can show any commit.

### Demo build

`npm run build:demo` builds into `dist-demo/` a version that talks to a fake
Nextcloud running inside the browser (`src/demo.ts`, `test/mock-core.mjs`),
with sample data, buttons to simulate going offline and a concurrent edit,
and no service worker. It is for trying the UI where no server is reachable.
The normal build contains none of this code.

## Plans

The three builds share one code base but have different roles:

- **Android app** (in progress): the device carried around. All features;
  after 1.0.0 also experimental features and personalization, meaning
  add-ons layered over the existing features (in the spirit of userscripts)
  that may go well beyond what Tables itself does. These are planned for the
  Android app only; how they will work is not decided.
- **Nextcloud app** (`tables_pwa`): the first line, on the platform itself.
  The same full feature set, without the personalization add-ons.
- **PWA** (GitHub Pages): for users who are not Nextcloud administrators and
  cannot install the Nextcloud app on their server. It is kept working, but
  its features are not expected to grow much beyond the current ones.

Further:

- Until 1.0.0 the work is verifying, fixing and finishing the existing
  features, not adding new ones. Experimental features start after 1.0.0.
- An Android app, packaged with Capacitor from the same web code (see
  below). Its release builds will be published on F-Droid only.
- No iOS app.

## Android app (in progress)

`android/` is a Capacitor project wrapping the client built in "android" mode
(`npm run build:android`: no service worker; the assets ship in the APK).
Requests go through Capacitor's native HTTP (`CapacitorHttp`), so the
cross-origin limits of the browser do not apply. It is built in GitHub
Actions only (`android-debug.yml`, debug APKs) and has not been run on a
device yet.

- Version: `versionCode` and `versionName` are literal values in
  `android/app/build.gradle` (F-Droid reads them with a regex);
  `versionCode = major * 10000 + minor * 100 + patch`, `versionName` equals
  `version` in `package.json` (0.9.0 → 900).
- Channels (product flavors): `standard`, and `fdroid` with the application
  id suffix `.fdroid`, because F-Droid signs its builds with its own key.
  Debug builds add `.debug`.
- Debug signing in CI: a fixed key from the repository secrets
  `CI_DEBUG_KEYSTORE_B64` (base64 of a PKCS#12 keystore, alias `ci-debug`)
  and `CI_DEBUG_KEYSTORE_PASSWORD`, so CI builds install over each other.
  It is never used for releases; without it Gradle's default debug key is
  used.
- Dependencies: Capacitor and AndroidX only (MIT, Apache-2.0); the Google
  services plugin is removed. Store texts are in `fastlane/metadata/android/`.
- The Capacitor CLI needs Node.js 24.
- Open: the application id (`moe.pingu.tables` is provisional) and the name,
  how F-Droid builds the npm part, background sync (WorkManager), sign-in in
  the app, and a Content Security Policy once checked on a device.

## Nextcloud app (`tables_pwa`)

The same client can be installed into Nextcloud as an app, with the app id
`tables_pwa` (app ids allow only lowercase letters, digits and underscores).
It then runs on Nextcloud's own origin as a standalone full-screen page (no
Nextcloud header or core scripts, to stay light and to start offline), opened
from the app menu as *Tables Offline*.

Differences from the standalone PWA:

- **Logged-in user only.** The account is whoever is logged in to Nextcloud;
  there is no OAuth, app password or account management. (The Nextcloud web
  interface has no multi-account sessions.) If a different user logs in,
  local data of the previous user is deleted.
- **No server setup.** Same-origin requests need no CORS, so the reverse-proxy
  configuration below is not needed. OCS is available, so views shared
  directly with the user are listed.
- **Theming.** The header follows the instance's theming colour.

**Requirements**: Nextcloud 33–35 with the Tables app, the same range as
the latest Tables release (2.5.0).

### Build and install

```sh
npm ci
npm run package:nextcloud    # → build/tables_pwa-<version>.tar.gz
```

CI builds the same tarball on every push (workflow *Nextcloud app package*,
artifact `tables_pwa`).

Install it like any manually installed app: unpack the tarball into an apps
folder (the official Docker image uses `custom_apps/`), then enable it. Enabling
an app changes the server's app configuration; `occ app:disable tables_pwa`
reverts it.

To upgrade, delete the old app folder first so that files removed in the
new version do not linger. This deletes only the app's own files; the
Nextcloud database and user data are not touched.

```sh
rm -rf /var/www/html/custom_apps/tables_pwa    # upgrade only
tar -xzf tables_pwa-<version>.tar.gz -C /var/www/html/custom_apps/
sudo -u www-data php occ app:enable tables_pwa
# official Docker image:
docker exec -u www-data <container> php occ app:enable tables_pwa
```

The app is not signed. Nextcloud's integrity check only verifies apps that
ship with Nextcloud or contain an `appinfo/signature.json`, so an unsigned app
in `custom_apps/` does not trigger an integrity warning.

### How it fits into Nextcloud

- `PageController` serves the built `static/index.html` as a blank template
  (no layout), with Nextcloud's CSP nonce on the script tag and
  `worker-src 'self'` added to the policy.
- The service worker (`/apps/tables_pwa/sw.js`) and the query Web Worker
  (`/apps/tables_pwa/worker.js`) are served from app routes, not from the
  static folder. A service worker's default scope is its script's folder, and
  a worker script is matched against service worker scopes by its own URL;
  the static folder (`/custom_apps/…`) is outside the app route.
- Requests carry the login cookies and `OCS-APIRequest: true`, which passes
  Nextcloud's CSRF check. A `requesttoken` is never used: when a CSRF check
  fails on a CORS-enabled endpoint, `CORSMiddleware` logs the whole session
  out, and a token cached for offline use can go stale.
- Before each sync and each edit the client checks with OCS that the
  logged-in user is still the account it is working for.
- Nextcloud does not expose when a session expires ("remember me" renews it
  silently), so the client cannot tell in advance. Only a definite answer
  hides the cache: when the server answers 401, or reports a different user,
  the tables and the navigation are hidden until the user logs in again.
  Offline the cache stays visible, since the session cannot be checked.

Logging out of Nextcloud deletes the app's cached data: Nextcloud's login page
(`/login?clear=1` after logout) deletes every IndexedDB database of the
origin, and on HTTPS it also sends `Clear-Site-Data: "cache", "storage"` to
browsers other than Chrome. Edits are never queued, so nothing unsent is lost;
the cache is downloaded again after the next login.

## Hosting and credentials

The standalone PWA stores app passwords and OAuth tokens (and the OAuth client
secret) in the browser's IndexedDB, readable by any page of the same origin.
On GitHub Pages that origin is `https://<user>.github.io`, shared by every
project page of that user and by the user site, which can also register a
service worker over this app's path. A bug or third-party script in any of
those pages could read the credentials. For accounts that matter, serve the
PWA from an origin of its own (a custom domain, or Cloudflare Pages) or use
the Nextcloud app build, which stores no credentials.

The PWA refuses to run inside a frame of another site (it shows a notice
instead), so a page cannot overlay it to trick clicks. On Cloudflare Pages,
`public/_headers` also sends `Content-Security-Policy: frame-ancestors
'none'`; GitHub Pages cannot set response headers.

## Server requirements

This section applies to the standalone PWA (another origin than Nextcloud).

| Feature | Stock Nextcloud | Needs CORS from a reverse proxy |
|---|---|---|
| App password login, reading and writing tables and views (Tables API v1) | ✅ | — |
| OAuth 2.0 login (token endpoint) | ❌ | ✅ |
| Listing views shared directly with the user (Tables API v2 / OCS) | ❌ | ✅ (optional) |
| Favorites, table descriptions, column order (Tables API v2 / OCS) | ❌ | ✅ (optional) |
| Searching users and groups to share with (OCS autocomplete) | ❌ | ✅ (optional; otherwise type the id) |

### Servers on the local network

A server at home (a private address such as `192.168.x.x`, a `.local` name,
or a name that resolves to a private address) is subject to the platform's
local network permission:

- **Browsers** (Chrome 142 and later, other Chromium browsers): the PWA is
  served from a public address, so the browser asks for "local network
  access" (`local-network`; `loopback-network` for the device itself). The
  prompt should follow a user action, and a service worker cannot trigger it.
  For a server whose address is known to be private from its name, the client
  therefore does not sync on its own while the permission has not been asked
  for: a notice offers 允許存取, which sends a request from the click. If the
  permission was refused, the notice explains where to allow it in the site
  settings. Requests to an `http://` server on a private address carry
  `targetAddressSpace`, as Chrome requires from an `https://` page. A server
  with a public-looking name that resolves to a private address is only
  recognized after a failed request; the same notice then appears. An
  enterprise policy can block or allow local network access without asking.
- **Android app** (target SDK 37): the `ACCESS_LOCAL_NETWORK` runtime
  permission on Android 17 and later (part of "nearby devices"), declared in
  the manifest and requested through the same notice by the `LocalNetwork`
  plugin in `android/`. Older Android versions do not ask.
- The **Nextcloud app** build talks to its own server and is not affected.

These behaviours were checked against the `nextcloud/server` and
`nextcloud/tables` sources:

- Tables API v1 (`/index.php/apps/tables/api/1/…`) is marked `#[CORS]` and
  answers preflight requests, but `CORSMiddleware` then **only accepts HTTP
  Basic auth**. The client therefore always sends `Basic <user>:<token>`.
  App passwords and OAuth access tokens are both app tokens on the server, so
  this works for both.
- An app token is only accepted together with the **login name** it was
  created with (`Session::validateTokenLoginName`). The login name can differ
  from the user id, for example when logging in with an e-mail address or
  through LDAP. The client sends the login name in Basic auth and uses the
  user id for ownership and `@me` filters.
- The OAuth token endpoint (`/index.php/apps/oauth2/api/v1/token`) and the OCS
  endpoints send no CORS headers. Browsers block their responses unless a
  reverse proxy adds them.
- Nextcloud's OAuth does not support PKCE and requires a client secret, so
  the secret is stored on the device. It is as sensitive as an app password.

### Registering an OAuth client

An admin adds a client under *Administration settings → Security → OAuth 2.0
clients*. The redirect URI must match the app's address exactly, for this
deployment `https://pingu8007.github.io/nextcloud-tables-pwa/`. The login
dialog shows the value to use.

The OAuth login dialog has an optional *Nextcloud login name* field. Fill it
in if you log in to Nextcloud with something other than your user id (an
e-mail address, an LDAP name): the access token is only accepted together
with that login name, and the token response only reports the user id.

With an app password, the dialog asks for the login name. The user id is
taken from the owner of a table that is not shared with you; if you have no
such table, the login name is used as the user id, and `@me` filters and
ownership may be wrong until the two match.

### Traefik (Docker labels)

Add CORS on these paths only (the last two are optional). Replace `<NC_HOST>`, `<APP_ORIGIN>` and the
service name; reuse the entry point and TLS settings of your existing
Nextcloud router.

```yaml
labels:
  - traefik.http.middlewares.nct-cors.headers.accesscontrolalloworiginlist=<APP_ORIGIN>   # e.g. https://pingu8007.github.io
  - traefik.http.middlewares.nct-cors.headers.accesscontrolallowmethods=GET,POST,PUT,DELETE,OPTIONS
  - traefik.http.middlewares.nct-cors.headers.accesscontrolallowheaders=Authorization,Content-Type,Accept,OCS-APIRequest
  - traefik.http.middlewares.nct-cors.headers.accesscontrolmaxage=86400
  - traefik.http.middlewares.nct-cors.headers.addvaryheader=true
  - traefik.http.routers.nextcloud-cors.rule=Host(`<NC_HOST>`) && (Path(`/index.php/apps/oauth2/api/v1/token`) || PathPrefix(`/ocs/v2.php/apps/tables/api/2/`) || Path(`/ocs/v2.php/core/autocomplete/get`))
  - traefik.http.routers.nextcloud-cors.priority=1000
  - traefik.http.routers.nextcloud-cors.middlewares=nct-cors
  - traefik.http.routers.nextcloud-cors.service=<nextcloud service>
```

Traefik's headers middleware answers preflight requests itself. Do not apply
it to `/index.php/apps/tables/api/1/`: Nextcloud already sends
`Access-Control-Allow-Origin` there, and a duplicate header makes browsers
reject the response. Do **not** set `Access-Control-Allow-Credentials: true`:
the client sends no cookies, and enabling it only widens CSRF exposure.

### nginx

```nginx
location = /index.php/apps/oauth2/api/v1/token {
    add_header Access-Control-Allow-Origin "<APP_ORIGIN>" always;
    add_header Vary Origin always;
    if ($request_method = OPTIONS) { add_header Access-Control-Allow-Origin "<APP_ORIGIN>"; add_header Access-Control-Allow-Methods "POST, OPTIONS"; add_header Access-Control-Allow-Headers "Content-Type"; return 204; }
    # …the same fastcgi / proxy settings as your existing index.php location
}
```

Do the same for `/ocs/v2.php/apps/tables/api/2/` and
`/ocs/v2.php/core/autocomplete/get`, adding `Authorization, OCS-APIRequest`
to the allowed headers and the methods they use.

## Architecture

```
src/
  lib/          no DOM access; shared by the window, the worker and the service worker
    api.ts        Tables API v1 client (Basic auth, timeouts, error classes)
    auth.ts       app password / OAuth login, refresh-token rotation (Web Locks across tabs and the SW)
    db.ts         IndexedDB: accounts / nodes / columns / rows / members / meta
    edit.ts       row create/update/delete, sent to the server at once; the cache is updated from the answer
    entry-memory.ts  remembered fields and values for "再做一筆"
    markdown.ts   Markdown subset to a tree (rich text, descriptions); never HTML
    csv.ts        CSV export of cached rows
    structure.ts  tables (create/rename/archive/delete), columns, widths, order (v2),
                  views (create/update/delete; rows of views stay read-only); manage permission
    sync.ts       navigation list → paged download (500 rows/page); one sync per account (Web Locks)
    query.ts      offline filter/sort engine, following the Tables web frontend and ColumnsHelper.php
    values.ts     display, comparison, serialization and validation per column type
    col-width.ts  column widths fitted to content (canvas text measurement in the worker)
    shares.ts     share list and settings (v1), user/group search (OCS autocomplete)
    stats.ts      per-column statistics of the shown rows (run in the worker)
  workers/query.worker.ts   holds only the open table; the UI fetches 100-row chunks on demand
  sw.ts         app-shell precache, Periodic Sync
  nextcloud.ts  Nextcloud app build: paths from the page, logged-in user check
  ui/           Preact components
nextcloud-app/  the tables_pwa Nextcloud app (PHP); the client is built into static/
```

The build mode decides the target: default = PWA, `demo` = in-browser mock
server, `nextcloud` = the app (`VITE_TARGET=nextcloud`, output in
`nextcloud-app/static/`).

**Data model.** `rows` holds server state only. A view's row ids are stored in
`members`. Views may carry only some columns; their rows are merged into
existing records, so the table keeps its other cells (they may be older than
the view's until the table itself is downloaded again).

**Editing.** Offline use is for viewing. Edits are sent to the server
immediately and need a connection; there is no offline queue, so there is
nothing to reconcile later. Only changed cells are sent and the server
merges them into the row: concurrent changes to other columns are kept, and
for the same column the last write wins. If the request fails, the dialog
stays open with the input intact.

**Read-only.** Rows of views are always read-only; editing them is not
planned (see [Not planned](#not-planned)). A table is also read-only
without any edit permission, and everything is read-only offline. The browser
can report a connection while the server is unreachable (Wi-Fi without
internet, a VPN down, the server down), so an account whose last sync could
not reach its server is also read-only until a sync succeeds. The header
then shows a lock in the info capsule; tapping it explains why.

**Views.** Views are created, changed and deleted with API v1 (CORS-enabled).
Creating needs the manage permission on the table, changing or deleting it
on the view. A new view has no columns and shows no rows until they are set,
so the client creates it and sends its settings right after; if that second
request fails, the dialog says the view exists and continues as an edit of
it. v1 `updateView` changes only the keys it receives, but sending `columns`
alone makes the server rebuild the column settings without the read-only and
mandatory flags, so the full `columnSettings` is always sent. Layout (tiles,
gallery) and card settings are never sent and stay as they are; an empty
emoji is ignored by the server, so an emoji cannot be removed here. The
filter uses the same model as the local filter (OR-ed groups of AND-ed
rules, the same operators and `@` placeholders), so the local filter and
sort of a table can be saved as a view; search text cannot. The server
evaluates view filters in SQL, which can differ slightly from the local
evaluation (for example case sensitivity, or `@my-name` matching the display
name); after saving, the view shows what the server selects. After a change
the view is downloaded again. Deleting a view removes it and its shares on
the server (the table's rows stay) and its cache and per-view settings on
the device. The per-column flags apply in the Nextcloud web interface; rows
of views stay read-only here.

**Rich text and descriptions.** Tables stores rich text and descriptions as
the Markdown of the Nextcloud Text editor. `lib/markdown.ts` parses the
subset that editor writes (headings, emphasis, strike, code, lists and task
lists, quotes, rules, tables, links) into a tree that is rendered as
elements, never as HTML, so stored content cannot run script. Links are kept
only for http(s) and mailto; images become links and are not loaded (they
could come from anywhere, and attachments need the session). The list shows
rich text as plain text made with a few regular expressions, so long lists
stay as fast as before. In the row dialog an editable rich-text field shows
the formatted text with "編輯", which opens the Markdown source.

**Favorites** exist only in API v2 (OCS): the star in the header can be
toggled in the Nextcloud app build, and in the PWA when OCS is reachable
cross-origin; otherwise a favorite still shows its star.

**CSV export** is made in the query worker from the device's copy, so it works
offline (as of the last sync): the rows shown now (after filter, sort and
search) or all cached rows of the table or view, with the columns of the
table or view in their order; columns hidden on this device are exported
too. Numbers are written without prefix or suffix, choices by label,
check as true/false, rich text as Markdown, links as their address. UTF-8
with a byte order mark and CRLF line ends; text that starts with `=`, `+`,
`-` or `@` gets a leading `'` so spreadsheets do not run it as a formula.

**Deleting** tables and views is offered only after "允許刪除表格與視圖" is
turned on in the settings (off by default, per device). Deleting a table
removes its rows, columns and views on the server and on the device, and
asks for the table's name to be typed.

**Add another.** The option and the remembered values are stored per table or
view in IndexedDB (meta store, `entry:<node key>`), so they survive a reload.
Values are kept only for ticked fields; unticking a field forgets its value,
and turning the option off deletes the entry. Removing an account deletes its
entries. Editing an existing row is not affected.

**Table structure.** Creating a table, renaming it and archiving it use the
v1 API (CORS-enabled), so they work in the PWA too. Changing a table needs
the manage permission (owner, or shared with manage). v1 treats a missing
`archived` field as false, so the client always sends title, emoji and the
current archive state together; otherwise renaming an archived table would
unarchive it. Archiving is a property of the table and applies to everyone
who can see it. Tables has no trash, so deleting is off until allowed in the
settings (see Deleting).

Columns are created with the formats of the Tables web interface (options as
JSON, a single-choice default as an id string, multi-choice as a JSON list,
check as `true`/`false`, date defaults `today`/`now`; link columns enable
the `url`, `files` and `contacts` providers). The type cannot change after
creation, as in the web interface. v1 `updateColumn` sets description,
defaults, limits, link providers, user/group options and `customSettings`
(column width, relation target) from the request even when they are missing,
so an update first fetches the column and sends every field back with the
changes. Option ids are kept, so the server keeps their UUIDs and existing
values. Removing an option that cached rows use, or deleting a column, asks
for confirmation first and says how many rows are affected. Default values
apply to new rows only; the server does not fill existing rows. After a
change the column lists of the table and its cached views are downloaded
again; rows are not, except that cells of a deleted column are dropped.
User/group and relation columns can be renamed, described and made
mandatory; their other settings are left to the web interface.

**Column widths.** Tables stores a width per column in `customSettings.width`
(50–1000 px; `null` means automatic, as when the width field is emptied in
the web interface). Two settings on the device, both off by default: dragging
the right edge of a column header saves the width on the server (manage
permission and a connection needed; shared with everyone who sees the
table), and "一律使用自動欄寬" ignores saved widths on this device. Dragging
is off while widths are forced to automatic, since a dragged width would not
show. The column dialog has a width field and "還原為自動欄寬".

**Description and column order** can only be changed through API v2 (OCS).
They are offered in the Nextcloud app build, and in the PWA when OCS is
reachable cross-origin (see Server requirements); otherwise the table
settings say so. v2 keeps fields that are left out.

**Downloads.** Rows are downloaded in pages of 500 that overlap by one row.
If the overlap does not match, rows moved between requests (for example,
deleted on the server); that download then deletes nothing locally, and the
next one does. For a view, rows already known to belong to it are kept until
a complete download shows otherwise.

**Shared views.** Whether OCS is reachable is only recorded as unavailable
after a definite answer (CORS failure or a non-retryable error) while the
Tables API itself works; rate limits and server errors are retried on the
next sync.

**View filters.** A view's own filter runs on the server and is not
re-evaluated locally, so differences between the local and the server's SQL
semantics cannot hide rows. Your own filters and sorting run entirely
locally and work offline.

### When it syncs

Each sync refreshes the navigation, every pinned table and view, and the one
that is open. A table or view that is not pinned is refreshed only while
open, but its rows stay on the device after it is closed, so it can still be
read offline as of its last sync.

- In the foreground: on start, when the connection comes back, when the app
  returns to the foreground (after 5 minutes), and every 5 minutes while
  open. Opening a table or pressing the sync button in the header waits for
  a sync already running instead of being skipped. Pinning an item downloads
  it at once.
- In the background: Periodic Sync refreshes pinned items on the browser's
  schedule (Chromium, only for an installed app).
- With Data Saver on, pinned items are not downloaded; only the open one is.
- Unpinning keeps the cached rows. "清除未設離線的快取" in the settings
  deletes the cache of everything not pinned.

## Known limitations

- User/group and relation columns are read-only: picking users needs the
  autocomplete API, which is OCS and has no CORS.
- Without OCS, views shared directly with you (without the whole table) are
  not listed. Add one by id under Settings, or configure CORS for OCS as
  above.
- On iOS, an app added to the home screen finishes OAuth in Safari, which
  does not share storage with the app. Use an app password on iOS, or log in
  with OAuth in Safari before adding the app to the home screen.
- Safari and Firefox do not support Periodic Background Sync; pinned items
  refresh when the app is opened.
- Not supported yet: creating user/group or relation columns, link shares,
  shares with Teams (circles), how a share shows in the receiver's
  navigation, transferring ownership, and Contexts. Rich text is edited as
  Markdown source.
- Favorites need OCS (Nextcloud app build, or CORS for OCS).

### Not planned

What this client does not intend to support:

- Editing offline. Rows open read-only without a connection. Queued edits
  would have to be reconciled with changes made on the server in the
  meantime, and could fail long after the user left the dialog (a column
  deleted, a permission removed, a value no longer valid). Edits are sent at
  once instead, and a failed one leaves the dialog open with the input.
- Import through the Tables import API (it imports a file already stored in
  Nextcloud Files). If import is added, the file would rather be read on the
  device and its rows created in batches; that is not planned either.
- Exporting and importing a table's structure (scheme), including creating a
  table from a scheme and previewing scheme changes.
- Editing rows of views. A row added or changed through a view can fall
  outside the view's filter: the server accepts it, but the row leaves the
  view, and a user who can see only the view cannot open, change or delete
  it again (checked against Tables 2.5.0). A view may also leave out columns
  that are mandatory in the table, and its own read-only and mandatory flags
  add rules a user cannot see from the view. The Tables web interface checks
  after an edit whether the row is still in the view, with an internal
  endpoint that has no CORS. Rather than reproduce that, rows are edited in
  the table, here or in the Nextcloud web interface.

## Testing

```sh
npm test                           # unit + integration tests (fake-indexeddb + built-in mock server)
node test/mock-server.mjs 8081     # mock Nextcloud for manual testing: user alice / app-pass-1, 1200 rows; --cors simulates a reverse proxy
```

The mock server reproduces the CORS and auth behaviour of a stock server as
described above. End-to-end runs in Chrome against it covered login, a
1200-row table, filtering and sorting, an offline reload, and editing.

The client was also run in Chrome against a local Nextcloud 35.0.3 with Tables
2.5.0 (PHP 8.3 built-in server, SQLite): app password login from another
origin, listing, opening a table, and adding a row. The same server confirmed
the CORS behaviour in [Server requirements](#server-requirements).

For the Nextcloud app, `test/e2e/setup-nextcloud.sh` sets up such a server with
the app in `custom_apps/`, and `test/e2e/nextcloud_app.py` (Python Playwright)
logs in through Nextcloud's form, opens a table, reloads offline from the
service worker and checks that rows are read-only, reconnects, edits a row
and checks the edit on the server, with Nextcloud's CSP enforced. Logging out was checked to delete the app's
IndexedDB as described above.

## AI disclosure

- **Authored by AI**: every file in this repository except `LICENSE` was
  generated by Claude (Anthropic), including the PHP code of the Nextcloud
  app in `nextcloud-app/`. `LICENSE` is the unmodified AGPL-3.0 text.
- **Maintained by AI**: commits and CI changes are made by Claude. Commits
  carry a `Co-Authored-By: Claude` trailer.
- **Human involvement**: the owner sets the requirements and project rules
  and reviews the result in use. The owner does not review each change line
  by line.
- **Sources consulted**: API behaviour was checked by reading the
  `nextcloud/server` and `nextcloud/tables` sources. No code from them is
  copied here; the filter semantics are reimplemented.
- **Verification state**: tested against the mock server in
  `test/mock-core.mjs`, and in Chrome against a local Nextcloud 35.0.3 with
  Tables 2.5.0, both as a PWA and as the Nextcloud app (see
  [Testing](#testing)). Nextcloud 33 and 34, pretty URLs (without
  `index.php`) and reverse proxies were not tested. Not yet tested in production use,
  with OAuth against a real server, or in Safari or Firefox. Nothing is
  claimed to work beyond that.

## Project rules

- No paid resources. CI uses only standard GitHub-hosted runners and GitHub
  Pages, which are free for public repositories.
- No private information: examples use placeholders.

## License

AGPL-3.0-or-later. Icons are from Material Design Icons (Pictogrammers,
Apache-2.0). This project is not affiliated with Nextcloud GmbH.
