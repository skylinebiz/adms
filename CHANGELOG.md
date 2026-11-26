# Changelog

All notable changes to this project are documented in this file.

Versioning follows [Semantic Versioning](https://semver.org/)
(`MAJOR.MINOR.PATCH`): MAJOR for breaking changes, MINOR for
backward-compatible features, PATCH for backward-compatible fixes.

> Entries up to and including **2.2.0** are a retroactive reconstruction
> from git history - this project wasn't versioned from day one. The
> commit hash after each entry is the change it corresponds to. From
> **2.3.0** onward, every change that lands gets its own version bump and
> its own entry here, in the same commit as the change itself.

## [2.23.1] - 2026-11-26

### Fixed

- Accounts written by the previous server version during a rolling deploy
  (after the 2.23.0 migration, before the new server starts) could have been
  refused at login, and such a signup deleted by the unverified-signup
  cleanup. An account now counts as unverified only if a verification email
  was actually sent to it; login, resend, the cleanup and the Admin Users
  badge all use this one rule (`isEmailVerified`).
- Saving Settings from a browser still running the previous admin UI (which
  sends every field) failed while SMTP was not configured. A save is now
  refused only if it turns signups on from off, or changes mail settings
  while signups are on.
- Added upgrade-safety tests: pre-upgrade session tokens, legacy logins, the
  cleanup sparing pre-upgrade companies, and saves from the previous UI.

## [2.23.0] - 2026-11-26

### Added

- **Email verification for public signup.** Signup now creates the company
  and admin unverified and emails a single-use link (valid 24 hours). No
  session is issued until the link is clicked; signing in before that is
  refused with a "verify your email" message and a **Resend verification
  email** button (needs the password; one email per minute). Signups still
  unverified after 48 hours are deleted by the worker's hourly sweep, which
  frees their slug and email.
- **Forgot password.** "Forgot password?" on the login page emails a
  single-use reset link (valid 60 minutes). The response is identical
  whether or not the account exists. A reset also verifies the email.
- **SMTP settings in the admin panel** (Settings -> Email (SMTP)): host,
  port, SSL/TLS / STARTTLS / none, username, password, from address and
  name, plus a **Public URL** used in email links. Changed SMTP values must
  pass **Send test email** before Save is enabled, and the server re-checks
  the connection on save. Required while public signups are on; optional
  when they're off. The SMTP password is stored encrypted (AES-256-GCM,
  keyed off `JWT_SECRET`) and never returned by the API.
- **Disposable email block.** Signup refuses ~10,000 known throwaway
  domains (Mailinator and friends, including subdomains). The list is
  vendored; refresh it with `node scripts/update-disposable-domains.mjs`.
- **Bot protection on signup:** a hidden honeypot field (bots get a fake
  success, nothing is created) and optional Cloudflare Turnstile (site and
  secret key in Settings; the secret is checked with Cloudflare on save).
- Admin Users page shows a **Verified / Unverified** badge for each user.

### Changed

- **Public signups need working mail.** Until SMTP and the Public URL are
  configured, the signup page shows "signups disabled" and the API refuses
  signups, even with the Public signups setting on. Configure them in
  Settings right after upgrading.
- Every admin that existed before this release is marked verified, so no
  existing account is locked out. Admins created by another admin, and the
  seeded super admin, are verified on creation.
- Upgraded to `nodemailer` 10 (new dependency).

## [2.22.1] - 2026-10-26

### Changed

- README: the setup demo video is now the first thing on the page, as a large
  heading plus a clickable thumbnail, since new sign-ups were struggling to
  set up their devices.

## [2.22.0] - 2026-10-26

### Added

- Setup demo video (https://www.youtube.com/watch?v=XgwOILGEwFI) linked from
  the README, the admin sidebar ("Setup Demo Video"), the **Add a device**
  guide, and the login screen. The URL lives in one place,
  `admin-ui/src/utils/links.ts`.

## [2.21.2] - 2026-10-26

### Added

- `CLAUDE.md`: project guide for Claude Code sessions (stack, layout,
  commands, gotchas, release convention, and design decisions distilled from
  this changelog).

## [2.21.1] - 2026-10-26

### Fixed

- Migration `lowercase_admin_emails` targeted `"AdminUser"` instead of the
  real table name `"admin_users"` and failed to apply. If it already failed
  on a database, recover with
  `prisma migrate resolve --rolled-back 20261026120000_lowercase_admin_emails`
  before redeploying.

## [2.21.0] - 2026-10-26

### Added

- Confirm-password field on signup, new admin user, and admin password reset
  forms; a mismatch blocks submission.

### Fixed

- Admin emails are now trimmed and lowercased on signup, login, admin-user
  create/update, and the bootstrap seed, so a differently-capitalized email
  no longer fails login. Migration `lowercase_admin_emails` normalizes
  existing rows (skipping any that would collide with another account).

## [2.20.2] - 2026-10-23

### Changed

- README: added a legal notice and disclaimer (independent project, ADMS is
  ZKTeco-controlled and not an open standard, legality and biometric-data
  compliance are the user's responsibility, no warranty). Clarified that a
  failed webhook is attempted 5 times in total.

## [2.20.1] - 2026-10-23

### Changed

- Raw Data Dump (per-device raw logs) no longer returns request bodies in
  the list: it returns a computed `bodySize`, and the body is fetched via
  the new `GET /api/devices/:id/raw-logs/:logId` only when a row's details
  are opened, same as the Raw Request Log in 2.20.0.

## [2.20.0] - 2026-10-23

### Changed

- Raw logs (`RawRequestLog`, `DeviceRawLog`, unregistered-device pings) no
  longer truncate `rawBody` to 10,000 characters. Anything accepted under
  `ADMS_MAX_BODY_SIZE` is now stored in full; the retention sweep already
  bounds how long large bodies live. Rows logged before this version stay
  truncated.
- Raw Request Log list no longer returns request bodies - it returns a
  computed `bodySize` instead, and the body is fetched via the new
  `GET /api/raw-requests/:id` only when a row's details are opened.

## [2.19.1] - 2026-10-19

### Fixed

- `docker-compose.yml` now passes `TRUST_PROXY_HOPS` through to the server
  container. In 2.19.0 it was only read from the host environment, so
  setting it in `.env` had no effect inside Docker.

## [2.19.0] - 2026-10-19

### Added

- **Rate limiting on public signup and login** to curb signup abuse and
  password guessing. Signup: 5 attempts per hour per IP (every attempt
  counts). Login: only *failed* attempts count - 30 per 15 minutes per IP
  and 10 per 15 minutes per email; a successful login clears that email's
  counter. Over the limit returns `429` with a `Retry-After` header.
- New `TRUST_PROXY_HOPS` env var (default `0`). Set it to the number of
  reverse proxies in front of the app so limits key on the real client IP
  instead of the proxy's.
- Limits are held in memory per server instance and reset on restart.

## [2.18.0] - 2026-10-17

### Added

- Every table in the admin panel (Companies, Admin Users, Devices, Unregistered
  Devices, Punch Records, Failed Webhooks, Raw Data Dump, Raw Request Log) is now
  a server-side datatable: click a column header to sort, use the search box to
  filter, and pick 10/25/50/100 rows per page. Sorting, searching and paging all
  happen in the database, so large tables stay fast.
- New filters: Devices by status and (super admin) company; Admin Users by role
  and (super admin) company. The Raw Request Log's exact serial-number filter is
  now the search box (substring match, also matches the endpoint).
- Shared backend helper `src/utils/datatable.ts` (whitelisted sort columns, stable
  `id` tiebreaker, case-insensitive search) used by every list endpoint.
- Migration `20261017120000_datatable_sort_indexes` adds an index for each
  sortable column. Columns that are computed, free text or near-constant (webhook
  status, verify mode, last error, method, body size, secret) are not sortable.

## [2.17.3] - 2026-10-07

### Changed

- A device's **label** now defaults to its serial number when it's added
  (directly or by claiming an unregistered device) without one, and
  clearing the label in the edit drawer falls back to the serial number
  instead of leaving it blank.
- Migration `20261007120000_default_device_label_to_serial` backfills
  existing devices with a null or blank label to their serial number.

## [2.17.2] - 2026-10-07

### Changed

- **Settings** is now a single card with one **Save** button instead of
  four separate cards with their own save actions. Each section (Public
  signups, Data retention, Webhook delivery, Date & time display) shares
  the same title / description / fields layout, with shorter descriptions.
  Save is disabled until something changes, and the footer shows "Last
  changed", "unsaved changes", or "Settings saved." accordingly.
- The **Allow public signups** checkbox and the date/time format pickers no
  longer apply instantly - they're saved with everything else. The date/time
  preview reflects the picked formats before saving.

## [2.17.1] - 2026-10-06

### Changed

- **Unregistered Devices** now has a single, compact **Add a device** guide
  in place of the separate "How to add a device" and "Connect a device"
  cards: connect the device (with the three server addresses to try in
  order), refresh to check it's connected, claim it, then restart the
  device 10–15 seconds after claiming. The pending-device table has its own
  header with a **Refresh** button, and "Delete selected" only appears once
  rows are selected.
- The **Devices** page no longer shows connection instructions; its
  **+ Add device** button leads to the guide on Unregistered Devices.
- The admin panel now sets a 14px base font size and consistent line
  height, so body text no longer falls back to the browser's 16px next to
  the smaller text around it.

## [2.17.0] - 2026-10-06

### Added

- **Settings → Public signups.** A super admin can now turn off public
  self-signup. It's on by default, so existing installs behave as before.
  While it's off, `POST /api/admin/auth/signup` returns 403, the signup
  page shows a "Signups disabled" notice instead of the form, and the login
  page hides its "Create a company" link. A super admin can still create
  companies from the Companies page. The current state is exposed publicly
  at `GET /api/admin/auth/signup-status`.

## [2.16.2] - 2026-10-02

### Changed

- **Icon-only row actions in every table.** The icon buttons Devices got in
  2.16.1 are now a shared `IconButton` component used by every table's row
  actions: Punch Records and Failed Webhooks (delivery log, retry now,
  delete), Unregistered Devices (claim, delete), Raw Data Dump and Raw
  Request Log (view, delete), Admin Users (reset password, delete) and
  Companies (delete). Every action shows its name on hover/focus.
- A disabled **Retry now** explains why in its tooltip ("no active
  webhook"), and only its icon is greyed out, so the tooltip stays
  readable.
- **Devices: long company names are shortened.** Names over 15 characters
  show as the first 15 plus "…", with the full name on hover.

## [2.16.1] - 2026-10-02

### Changed

- **Devices: icon-only row actions.** Edit, Webhook, Commands, Punches,
  Raw Data and Delete are now compact icon buttons (from `lucide-react`)
  instead of text buttons, so a row's actions take far less width. Each
  icon's meaning shows as a small label on hover or keyboard focus, and
  is exposed to screen readers via `aria-label`.

## [2.16.0] - 2026-09-28

### Changed

- **One way to add a device: ping, then claim.** The Devices page's
  "+ Register device" popup (manual serial number entry) is gone - there
  were two parallel ways to add a device and admins kept asking which one
  to use. The button is now **+ Add device** and takes you straight to
  **Unregistered Devices**, which gained a numbered "How to add a device"
  guide (point the device at the Cloud Server URL → wait for its first
  ping → pick a timezone and Claim). The "Connect a device" notes and
  empty-table messages on both pages now describe only that flow.
- `DeviceDrawer` is edit-only now (its create mode and the admin UI's
  `api.createDevice` client were removed). The backend
  `POST /api/admin/devices` endpoint is unchanged and still available for
  scripted/emergency use - this is a UI-only change.

## [2.15.0] - 2026-09-07

### Added

- **Configurable date/time display format.** Every timestamp in the admin
  panel now renders as `YYYY-MM-DD HH:MM:SS` (24-hour) by default, instead
  of each page calling `toLocaleString()` independently and rendering
  whatever shape the viewer's browser locale happened to produce. A new
  "Date & time display" section on the Settings page lets an admin switch
  the date part (`YYYY-MM-DD`, `DD-MM-YYYY`, `DD/MM/YYYY`, `MM/DD/YYYY`)
  and time part (24-hour, 12-hour) independently, with a live preview.
  UI-only: the preference lives in that browser's `localStorage`, never
  touches the database or any API - punch records keep their existing
  UTC-vs-viewer's-local-timezone rules (`formatPunchTime`/
  `formatAccurateTime`), only the display shape changed. New
  `admin-ui/src/utils/dateFormat.ts`.

## [2.14.2] - 2026-08-26

### Fixed

- **Table action buttons wrapped onto multiple lines**, stretching rows
  absurdly tall, well before the row actually ran out of horizontal room -
  `.actions-cell` was the one table cell fighting the "every cell stays on
  one line, `.table-wrap` scrolls horizontally instead" pattern every
  other column already followed (`white-space: nowrap`). Fixed by making
  it consistent with the rest of the table (`flex-wrap: nowrap`, no
  min-width) instead of patching the old mobile-only `min-width: 200px`
  band-aid with a bigger magic number - buttons now take their natural
  width and the table scrolls horizontally if a screen is too narrow for
  all of it, at any size, with no new breakpoint.
- **`.main` had a hardcoded `max-width: 1200px`**, wasting real width on
  screens above that regardless of content - removed. `.main` is already
  `flex: 1` next to a fixed-width sidebar, so it was already bounded by
  the viewport on every screen; individual cards that want a narrower
  reading width (forms, prose) already set their own, so nothing that
  benefited from the cap regresses, and content that wants more room
  (tables) isn't starved of it.

## [2.14.1] - 2026-08-24

### Added

- The "Connect a device" card (Devices, Unregistered Devices) now shows
  the full Cloud Server Setting instructions in the UI, not just a single
  URL line: "Enable Domain Name: ON", and the 3-option server-address
  fallback order (`https://` → `http://` → no scheme) with real URLs
  built from the viewer's own host and the selected company's slug -
  matching what's documented in the README.
- **The card is no longer company_admin-only** - super_admin now sees it
  too, with a company picker (only shown when there's more than one
  company) since super_admin isn't tied to a single company/slug the way
  company_admin is. New shared `ConnectDeviceCard` component, extracted
  out of the two pages that each had their own copy.

## [2.14.0] - 2026-08-24

### Added

- **Webhook max attempts and per-attempt timeout moved into the Settings
  page**, alongside data retention - `WEBHOOK_MAX_ATTEMPTS`/
  `WEBHOOK_TIMEOUT_MS` are no longer env vars (removed from `.env.example`
  and `docker-compose.yml`). Both now live on `PlatformSettings`
  (`webhookMaxAttempts` default 5, `webhookTimeoutMs` default 8000ms),
  editable from a new "Webhook delivery" card on the same super-admin-only
  Settings page, saved independently of data retention. Takes effect
  immediately, no restart - `computeStatus`/`statusCondition` (the
  pending/failed classification) and the worker's dispatch/backoff logic
  all now take these as live parameters instead of reading a
  fixed-at-startup config value. Verified live: flipping max attempts from
  5 to 7 immediately changed an existing 5-attempt record's badge from
  "failed" to "pending", and the worker's very next tick logged "will
  retry" instead of "retries exhausted" for it.
- README: updated to match (Environment Variables table, the new
  "adms.adrk.in's configuration" bullets, and the Webhook delivery
  section).

## [2.13.0] - 2026-08-24

### Added

- **Data retention policy.** A new platform-wide `PlatformSettings`
  singleton (default `dataRetentionDays: 30`) editable from a new
  super-admin-only **Settings** page. A background sweep in `worker.ts`
  (hourly, plus once on startup) permanently deletes punch/attendance
  records (and their cascaded webhook delivery history), Raw Data Dump
  entries, Raw Request Log entries, Unregistered Devices ping history,
  and device command history older than the configured window.
  Companies, devices, admin accounts, and pending (unclaimed) device
  summaries are never touched, regardless of age. New `GET`/`PATCH
  /api/admin/settings` (super_admin only); the deletion logic itself is
  `runRetentionSweep()` in the new `src/retentionSweep.ts`, kept separate
  from `worker.ts` so it's importable (by tests, or anything else)
  without triggering `worker.ts`'s own `main().catch(...)` side effect.
- README: documented the new feature, and that
  [adms.adrk.in](https://adms.adrk.in) runs a 10-day retention window
  (not the 30-day default) plus its other non-secret env var defaults,
  for anyone integrating against the hosted instance.

### Fixed

- **Test fixture leak**: `tests/helpers/securityTestApp.ts`'s
  `cleanupAll()` relied on cascading a company delete to clean up admin
  fixtures, which never reaches a `SUPER_ADMIN` fixture (`companyId` is
  always `null` for that role, by definition never attached to any
  company). Every super_admin fixture created across every prior test
  run had been leaking into the database indefinitely - 29 orphaned
  `admin-sectest-*@example.test` rows had accumulated over the course of
  this project's testing and were cleaned up. `cleanupAll()` now deletes
  by tagged email directly, independent of company cascade.

## [2.12.1] - 2026-08-19

### Fixed

- ERPNext webhook template sent `log_type: "Auto"`, an invalid value -
  Employee Checkin's `log_type` is a Select field limited to blank/`IN`/
  `OUT`. Changed to `log_type: ""` (blank), which is what actually makes
  ERPNext infer IN/OUT by alternating.

## [2.12.0] - 2026-08-19

### Fixed

- **Removing or disabling a device's webhook flipped every one of its
  pending/failed punch records to "NA"**, discarding whether they'd
  actually been attempted. `computeStatus`/`statusCondition` derived
  "not_applicable" from the device's *current* webhook config, which wins
  over attempt history unconditionally - so a record that had exhausted
  all retries (or was simply mid-backoff) looked identical to one that had
  genuinely never been attempted, the moment the webhook was removed. This
  also meant the "Failed Webhooks" page could show rows badged "NA" (its
  own listing query is independent of device state, so the records stayed
  listed - only the badge was wrong), and filtering the main list by
  `?status=failed` made those same records disappear. Fixed: "not
  applicable" is now reserved for records that never had a webhook to try
  (held at ingestion, or zero attempts before one was ever configured) -
  anything with at least one real attempt keeps reporting "failed" or
  "pending" based on its own history, regardless of what the device's
  webhook config looks like right now. A still-mid-backoff record whose
  webhook gets pulled out from under it is now reported as "failed" (with
  its last error), not silently downgraded to "pending" or "NA".
- **"Retry now" stayed clickable with no active webhook to retry against**,
  including the pre-existing case (unrelated to the bug above) of a device
  that never had a webhook configured at all - the worker's claim query
  requires an active webhook, so clicking just queued the record and the
  API returned a hollow `{ok:true}` that would never actually fire. The
  button is now disabled (with a tooltip) whenever the device has no
  active webhook, and `POST /:id/retry` / `POST /retry-bulk` reject or
  silently exclude such records server-side too, since a disabled button
  is a UI nicety, not a substitute for the API refusing to lie about what
  it just queued.

## [2.11.0] - 2026-08-18

### Fixed

- **Clicking "Retry" on a webhook delivery reset the attempt counter to
  zero** instead of continuing it. Since `webhookAttempts` also drives the
  "failed" threshold and the automatic backoff schedule, resetting it
  meant a record that had already exhausted `WEBHOOK_MAX_ATTEMPTS` got a
  *fresh* run through all of them again on the next manual retry, instead
  of the one additional attempt the click was actually asking for.
  `resetForRetry` now only clears `nextAttemptAt`/`webhookHeld` to queue it
  - the attempt count is a running total for the record's whole life and
  is never rolled back. A manual retry on an already-exhausted record now
  produces exactly one more attempt (logged and counted normally) before
  re-parking, and can be clicked again any number of times after that.

### Added

- The webhook delivery log (Punch Records → Log) now shows the request
  URL for every attempt, and a collapsed-by-default "Request sent" section
  with the exact headers (including the computed `X-Webhook-Signature`)
  and JSON body that were actually POSTed - previously only the response
  was shown. Captured verbatim from the same `dispatchWebhook()` call that
  made the request (`WebhookDelivery.requestBody`/`requestHeaders`,
  nullable). Deliveries recorded before this shipped have nothing to
  backfill it with, so the drawer shows "not captured for this delivery"
  for those instead of hiding the section.

## [2.10.2] - 2026-08-18

### Fixed

- **Worker container crash-looped on `Missing required environment
  variable: JWT_SECRET`** - a direct regression from 2.10.0's fix. That
  change correctly made `JWT_SECRET` a hard requirement (no more insecure
  fallback) for `server.ts`, which does sign/verify admin session tokens -
  but `worker.ts` imports the same shared `src/config.ts`, which validates
  every field eagerly at import time regardless of which ones the
  importing entry point actually reads. `worker.ts` never touches a JWT at
  all, and its `docker-compose.yml` environment block never included
  `JWT_SECRET` (it didn't need to, before the fallback was removed).
  `worker` now receives `JWT_SECRET` the same way `server` already does.

## [2.10.1] - 2026-08-18

### Added

- 10 more E2E security tests, prompted by a direct question about two gaps
  in the 2.10.0 review: whether query-string filters referencing a real
  resource are checked for ownership (they were - `?deviceId=`/`?companyId=`
  on every list endpoint stay AND'd with the caller's own company scope,
  confirmed for punch-records, admin-users, and unregistered-pings), and
  whether a real-but-foreign ID mixed into a bulk array is handled
  correctly (it is - silently dropped, not 500'd and not acted on). Also
  added a same-company cross-device raw-log ID confusion check, and a
  syntactically-valid-but-nonexistent `companyId` check across every
  create/claim endpoint - the last of which surfaced the bug below.

### Fixed

- **A well-formed but nonexistent `companyId` crashed device/admin-user
  creation with a 500** instead of a clean rejection. `POST /devices`,
  `POST /devices/claim`, and `POST /admin-users` all trust the request
  body's `companyId` once a super_admin sends it (a company_admin is
  already forced to their own real company, but super_admin is
  deliberately exempt from that check) - a fabricated ID trips the
  database's foreign-key constraint instead of any validation the app
  itself was doing, and that constraint violation was propagating as an
  unhandled rejection through `errorHandler`'s generic 500 path. All three
  now catch it (`P2003`) and return a clean 400.

## [2.10.0] - 2026-08-18

### Added

- Full end-to-end security test suite (`tests/security/`, 240 new tests
  across 4 files) driving the real Express app + a live Postgres DB via
  supertest, no mocking: every protected route rejects a missing/garbage/
  forged/expired session (`authRequired.spec.ts`), every super_admin-only
  action 403s a real company_admin session (`roleAuthorization.spec.ts`),
  cross-company IDOR coverage on every resource type
  (`crossCompanyIsolation.spec.ts`), and hostile-JSON fuzzing across every
  create/update endpoint - wrong types, mass-assignment attempts, SQLi-
  shaped strings, prototype-pollution keys, malformed JSON, oversized
  payloads (`inputValidation.spec.ts`).
- `src/app.ts`: extracted the Express app construction out of `server.ts`
  into a `buildApp()` factory with no port binding, so the test suite above
  can exercise the real middleware stack in-process.
- `src/utils/ssrfGuard.ts`: rejects a device `webhookUrl` that resolves to
  a loopback/RFC1918/link-local/cloud-metadata address, checked at
  create/update time and again at dispatch time (both the real worker send
  and the on-demand "Send test webhook" button).
- `docker-compose.yml`: publishes postgres to `127.0.0.1:5432` so the new
  test suite (and `prisma migrate dev`) can reach it from the host.

### Fixed

- **SSRF via webhook URL** (found by the security review above): any
  authenticated company_admin — including a brand-new, unvetted
  self-signup — could point a device's `webhookUrl` at an internal address
  (loopback, a private-network host, the cloud metadata endpoint) and, via
  "Send test webhook," get the response echoed straight back to them. Now
  blocked by `ssrfGuard.ts`; see the new "Webhook delivery" note in the
  README for the residual DNS-rebinding caveat.
- **JWT_SECRET silently defaulted to a hardcoded, publicly-known string**
  if the env var was unset - a deployment that forgot to set it would boot
  fine and sign every admin session (including super_admin) with a secret
  anyone could read in this repo. Now required at startup with no
  fallback; the server refuses to boot rather than run insecurely.
- **Malformed/oversized request bodies returned a generic 500** instead of
  the 400/413 body-parser had already correctly determined - the shared
  `errorHandler` was discarding any status code already attached to an
  error (JSON syntax errors, payload-too-large) and collapsing everything
  to "Internal server error." Now passes through a well-formed 4xx as-is
  and only escalates genuinely unexpected errors to 500.

## [2.9.1] - 2026-08-17

### Fixed

- Mobile viewport pass across the admin UI. Table-layout's `auto` sizing was
  squeezing narrow-content cells down to a sliver whenever a table had other
  wide columns, starving their `flex-wrap` contents of room:
  - Every table's actions cell (Edit/Webhook/Commands/Delete/etc. buttons)
    was wrapping one button per line and stretching rows absurdly tall on
    phone-width screens. Introduced a shared `.actions-cell` class
    (`min-width: 200px`) and applied it across Devices, Unregistered
    Devices, Punch Records, Raw Data Dump, and Raw Request Log.
  - The per-row timezone `<select>` on the Unregistered Devices claim table
    was squeezed to ~57px, showing only "(UTC" with the option text
    clipped - an admin couldn't tell what timezone they were about to claim
    a device with. Same issue on the super-admin company picker in that
    table. Both cells now carry an explicit `min-width`.
  - The "Create company" button sat pinned to one side of the form on
    narrow screens instead of reading as the primary action. It now goes
    full-width below the Name/Slug fields under 480px.

## [2.9.0] - 2026-08-17

### Changed

- Split the device drawer into three focused dialogs, opened directly
  from the Devices list instead of one congested form:
  - **Device drawer** (Edit) now holds only device *definition* fields -
    serial number, label, secret, timezone.
  - New **Webhook** dialog (new "Webhook" button per row) holds
    everything webhook-related - URL, enabled toggle, secret, custom
    headers, custom body template, template picker, send test webhook.
  - New **Commands** dialog (new "Commands" button per row) holds the
    raw ADMS command tool - send a command, view delivery/ACK history.
- The Devices list's Webhook column no longer shows the URL at all, not
  even masked - just whether a webhook is configured and, if so, whether
  it's enabled.

No backend changes - the admin API already supported partial device
updates, so this is purely an admin-UI reorganization.

## [2.8.1] - 2026-08-17

### Documentation

- Added a README disclaimer under "Telling the device its own timezone":
  a not-yet-claimed device's very first handshake structurally can never
  carry `TimeZone=` (there's no `Device` row - and so no configured
  timezone - until it's claimed), so firmware with the clock-reset-on-
  connect quirk can end up with a wrong clock before an admin ever gets
  a chance to set the right timezone. Recommends claiming a device with
  its correct timezone *before* treating it as live, then restarting it
  immediately after claiming - the restart both forces the fresh
  handshake needed to actually deliver the corrected `TimeZone=`, and
  surfaces a wrong timezone choice immediately instead of via a later,
  unrelated reboot.

## [2.8.0] - 2026-08-17

### Added

- Hardcoded webhook templates: a "Use a template" picker in the device
  drawer's webhook section prefills URL, headers, and body template for
  common downstream systems, using the existing custom-headers/body
  machinery - everything prefilled stays fully editable, and only
  ALL-CAPS placeholder text (site URL, API key/secret) is left for the
  user to fill in. Code-only for now, not configurable from the admin UI:
  add a new template by creating a file under `src/webhooks/templates/`
  and listing it in that directory's `index.ts`; the UI reads whatever's
  registered there via the new `GET /api/admin/webhook-templates`.
- First (and for now only) template: **ERPNext / Frappe HR — Employee
  Checkin**, wired to the real `add_log_based_on_employee_field` push API
  (Frappe token-auth header, `employee_field_value`/`timestamp`/
  `device_id`/`log_type` body, `hrms` vs `erpnext` app-name note for
  older ERPNext versions) - see "Webhook templates" in the README for
  full setup steps.
- New `punch_time_frappe` placeholder: `punch_time`'s same digits
  formatted as `"YYYY-MM-DD HH:mm:ss.000000"`, the naive-timestamp string
  Frappe/ERPNext's REST API expects (`punch_time` itself is ISO8601,
  which Frappe doesn't accept for this field). Available in any custom
  body template, not just the ERPNext one.

## [2.7.0] - 2026-08-17

### Added

- `robots.txt` disallowing every crawler (`User-agent: *`, `Disallow: /`)
  - this is a backend service, nothing here is meant to be indexed by
  search engines or AI/LLM crawlers.
- `/` now redirects (301) to `/admin` instead of 404ing - nothing is
  actually served at the bare root path.

## [2.6.5] - 2026-08-17

### Documentation

- Rewrote the README's security section: try HTTPS first (many newer
  ZKTeco/eSSL devices support it - no caveats apply if it works), fall
  back to plain HTTP only if the device can't, with the existing
  private-LAN/VPN guidance now scoped specifically to that HTTP-fallback
  case instead of framed as universal. Reframed the per-device secret
  explicitly as security-by-obscurity (real, but not encryption).
  Corrected the previous absolute claim that device firmware "cannot do
  TLS" - true for many older units, not true in general.
- Added a "Hosted vs. self-hosted" section: this project is 100% open
  source with no differences between self-hosting and the free hosted
  instance at [adms.adrk.in](https://adms.adrk.in) (genuine usage free
  indefinitely, spam blocked, no uptime SLA), including a note that the
  platform-level super_admin account the multitenancy architecture
  requires is never used day-to-day there - every company is fully
  self-service and isolated.
- Generalized ZKTeco-specific wording throughout to reflect eSSL support
  (added in 2.5.0) and general ADMS-protocol compatibility: title, intro,
  the device-connection section (now mentions trying HTTPS and the eSSL
  `.aspx` endpoint variant), and two spots describing generic ADMS
  firmware behavior that were only worded as ZKTeco-specific.

## [2.6.4] - 2026-08-17

### Fixed

- The default timezone picker (in both the device create form and the
  Unregistered Devices claim row, added in 2.6.3) was hardcoded to
  `"Asia/Kolkata"`, but that name is an IANA alias of the canonical
  `"Asia/Calcutta"` - depending on the ICU version bundled with the
  browser/Node runtime, `Intl.supportedValuesOf("timeZone")` may only
  return one of the two. A default that doesn't match any real `<option>`
  silently falls back to the browser's default (the first item in the
  list, nowhere near IST) instead of erroring - caught live while
  verifying the claim flow: the picker showed `Pacific/Midway` selected.
  Now resolved dynamically against the actual option list.

## [2.6.3] - 2026-08-17

### Added

- The "Connect a device" onboarding card (Cloud Server URL instructions)
  now also shows on Unregistered Devices, not just Devices - the page a
  new company_admin actually lands on first while waiting for their
  device to show up.

### Changed

- Device timezone is now mandatory, required both when registering a
  device directly and when claiming one from Unregistered Devices (which
  gets its own timezone picker on the claim row now) - it's load-bearing
  for accurate punch-time conversion and the ADMS handshake `TimeZone=`
  fix, so "unset" was never really a safe default. Devices that existed
  before this requirement were one-time backfilled to `Asia/Kolkata`.

## [2.6.2] - 2026-08-17

### Changed

- Removed the `TimeZone=` line from the `getrequest` poll response
  (added speculatively in 2.5.2). Confirmed live, on a real
  eSSL SilkBio-101TC, that it wasn't needed: the handshake-only fix from
  2.5.1 works fine on its own - the device just needed a power cycle to
  re-trigger a fresh handshake. No reference ADMS implementation found
  ever puts `TimeZone=` in a getrequest response, so this was a
  reasonable guess that turned out to be a no-op. `getrequest` is back
  to its pre-2.5.2 shape: queued-command delivery only.

### Confirmed

- The `TimeZone=` handshake field (2.5.1) is now confirmed working live
  on real hardware, including the fractional-minutes encoding for
  half-hour zones like IST (`330`) - previously flagged as an unverified
  guess. See "Telling the device its own timezone" in the README,
  including the power-cycle note: some firmware only re-runs the
  handshake on boot/reconnect, so a newly-set timezone may not reach the
  device until then.

## [2.6.1] - 2026-08-17

### Fixed

- `devicecmd` ACK matching used `/ID=(\S+)/` to pull a command's ID out
  of the device's response body, but that only stops at whitespace, not
  `&` - on the body's own documented shape
  (`ID=<id>&Return=<code>&CMD=<...>`), it silently captured the ID plus
  every field after it as one string, matched no row, and got logged as
  "ack for unknown command id" even when the ID at the start was
  correct. Caught live while verifying the new command tool. Now
  `/ID=([^&\s]+)/`.

## [2.6.0] - 2026-08-17

### Added

- Manual raw ADMS command tool: a new "Send raw ADMS command" section in
  the device edit drawer (backed by `POST`/`GET
  /api/admin/devices/:id/commands`) queues an arbitrary command for
  delivery on the device's next `/iclock/getrequest` poll and shows
  whether/how it responds. Built after confirming, live against a real
  eSSL SilkBio-101TC, that the `TimeZone=` field from 2.5.1/2.5.2 is
  delivered correctly but silently ignored by that firmware - this
  exists to test what a given firmware actually understands (there's no
  complete public spec for this protocol) without needing direct
  database/shell access to the server.

## [2.5.2] - 2026-08-17

### Fixed

- The `TimeZone=` handshake fix from 2.5.1 only reached devices that
  repeat the full `GET /iclock/cdata` handshake regularly. Confirmed live
  against a real eSSL SilkBio-101TC that it does not - it lives almost
  entirely in the `GET /iclock/getrequest` poll loop instead, so the
  device never actually saw the fix. `TimeZone=<value>` is now also sent
  from `getrequest`, on every poll (not just once), so a device that
  drifts again for any reason self-corrects within one poll cycle.

## [2.5.1] - 2026-08-17

### Added

- Devices with a configured `timezone` now receive a `TimeZone=<value>`
  line in the ADMS handshake response (`GET /iclock/cdata`), telling
  firmware that resets its own clock on first network contact (observed
  on an eSSL SilkBio-101TC) what its clock/timezone should actually be.
  Mirrors a real, confirmed-working field from the reference project this
  codebase mirrors protocol behavior from
  (`github.com/saifulcoder/adms-server-ZKTeco`), which ships it commented
  out by default. See "Telling the device its own timezone" in the
  README for the value-encoding caveat (whole-hour offsets are
  confirmed-working; fractional-hour offsets like IST are a best-effort
  guess, unverified on real hardware).

## [2.5.0] - 2026-08-17

### Added

- Support for eSSL-firmware devices, which call the ADMS endpoints with
  an `.aspx` suffix (`/iclock/cdata.aspx`, `/iclock/getrequest.aspx`,
  ...) because eSSL's own ADMS server is ASP.NET-based. Every device
  route now accepts both the bare and `.aspx`-suffixed spelling -
  observed live from a SilkBio-101TC that was 404ing on every ping while
  an equivalent ZKTeco-branded unit worked. Same protocol otherwise.

## [2.4.1] - 2026-08-17

### Fixed

- Request logging now covers every connection, not just requests that got
  a complete response: each request logs at arrival (`[req]`, with client
  IP) as well as completion (`[res]`, with status + duration), and raw
  TCP connections + protocol errors log at the socket level (`[tcp]`) -
  so a device that opens a connection but never speaks valid HTTP (e.g.
  HTTPS against the plain-HTTP port, or garbage bytes) is visible too,
  instead of leaving no trace.

## [2.4.0] - 2026-08-17

### Added

- Console log of every incoming HTTP request (method, full URL, response
  status, duration), including requests that match no route at all.
  Previously a device pinging an unserved path - e.g. firmware that can't
  carry the company-slug prefix and calls bare `/iclock/cdata` - 404'd
  with zero trace in either the Raw Request Log or the server output.
  Watch with `docker compose logs -f server`.

## [2.3.1] - 2026-08-17

### Fixed

- Device status no longer gets stuck on "ONLINE" forever. It was written
  once to the database on first contact and never revisited, so a device
  that pinged once and then went silent stayed "ONLINE" indefinitely.
  Status (`UNKNOWN`/`ONLINE`/`OFFLINE`) is now computed from `lastSeenAt`
  at read time instead of stored - see "Device online/offline status" in
  the README. New `DEVICE_OFFLINE_THRESHOLD_MS` env var (default 5 min)
  controls how long after last contact a device still counts as online.
  The now-unused `Device.status` column and `DeviceStatus` enum are
  dropped from the schema.

## [2.3.0] - 2026-08-17

### Added

- Application version number, shown in the admin UI's sidebar footer.
  Served from a new public `GET /api/admin/version` endpoint, sourced
  directly from `package.json` so it can't drift out of sync.
- This CHANGELOG's forward-looking process: from this version on, every
  change bumps `package.json`'s version and gets an entry here, in the
  same commit.

## [2.2.0] - 2026-08-17

### Added

- `ADMS_MAX_BODY_SIZE` env var to configure the device request body size
  cap (was hardcoded to 5MB). An oversized payload is now acked `OK`
  (never rejected outright) but dropped and logged loudly, so a device
  can't wedge itself retrying an identical oversized payload forever.
  (`5db93f5`)

### Documentation

- Documented the ADMS response-code policy (`200`/`401`/`503`/`500`) and
  the fixes below in the README. (`8d60ec6`)

## [2.1.3] - 2026-08-17

### Fixed

- Unclaimed devices no longer silently lose punch/data batches sent
  before they're claimed - data-bearing requests now get a `503`
  (withheld ack, device retries on its own schedule) instead of a
  `200 OK` that quietly discarded the data forever. (`85c4c65`)

## [2.1.2] - 2026-08-17

### Fixed

- Punch ingestion is now a single atomic batch insert (was one insert per
  record with no transaction) and classifies DB errors: connection/unknown
  errors withhold the ack so the device retries, bad-data errors skip only
  the offending record(s) instead of the whole batch. (`657b9bd`)

## [2.1.1] - 2026-08-17

### Fixed

- Unhandled errors in async ADMS route handlers (e.g. Postgres briefly
  unreachable) no longer risk hanging the request or crashing the whole
  process. Every device-facing error response is now always plain text,
  never JSON, matching what ZKTeco firmware actually expects. (`f54eaa0`)

## [2.1.0] - 2026-08-17

### Changed

- `Device.deviceSecret` is now mandatory - every device must have a
  secret configured, closing the "device with no secret stays open to
  anyone" gap. (`0fcc531`)

## [2.0.6] - 2026-08-17

### Fixed

- Stopped logging a duplicate `UnregisteredDevicePing` row on every retry
  from a device that's already pending, once its `PendingDevice` row
  exists. (`056ac99`)

## [2.0.5] - 2026-08-17

### Fixed

- Fixed a race condition (TOCTOU) in pending-device registration: two
  concurrent first-contact pings for the same serial number could clobber
  each other's captured secret/company. Now enforced as an atomic
  compare-and-set at the database level. (`4162d1c`)

## [2.0.4] - 2026-08-17

### Fixed

- Fixed a cross-company data leak: a `company_admin` session with no
  company attached could be treated as "no filter" and see/act on data
  across every company. (`f9262ac`)

## [2.0.3] - 2026-08-17

### Fixed

- Removed the ability to edit a company's slug after creation - changing
  a live company's slug orphaned any device already pointed at the old
  device URL. (`ae121de`)

## [2.0.2] - 2026-08-17

### Fixed

- Company slug lookup in device URLs is now case-insensitive, so a stray
  capital letter typed into a device's keypad doesn't drop its ping into
  the unscoped bucket. (`e52914b`)

## [2.0.1] - 2026-08-17

### Fixed

- `/health` now performs a real database round-trip instead of just
  confirming the process is up; added a matching docker-compose
  healthcheck so orchestrators can tell when the server can't actually
  serve requests. (`fc29cb4`)

## [2.0.0] - 2026-08-13

### Changed (Breaking)

- **Product pivot: public self-service company signup.** Anyone can now
  sign up, creating their own company and becoming its first admin with
  no super_admin involved. Every device URL now requires a company slug
  prefix (`/:companySlug/:secret/iclock/...`), **replacing the old bare
  `/:secret/iclock` path entirely.** Not-yet-claimed devices are
  attributed to a company from first contact, so a company_admin can
  self-serve claiming their own pending devices. (`02d6279`)

## [1.4.1] - 2026-08-13

### Fixed

- Fixed the device timezone field in the device edit drawer. (`fd5b2d2`)

## [1.4.0] - 2026-08-13

### Added

- Per-device IANA timezone setting, used to compute each punch's real UTC
  instant (`PunchRecord.punchTimeUtc`) from the device's local wall-clock
  digits (which carry no timezone info of their own). New webhook
  placeholders: `punch_time_utc`, `device_timezone`. (`2b7648b`)

## [1.3.0] - 2026-08-13

### Added

- Per-device secret + pending-device registration flow: an unrecognized
  device pings in as "pending," carrying over whatever secret it's
  already sending, until an admin claims it into a company. (`3cdef33`)

## [1.2.3] - 2026-08-12

### Fixed

- Webhook status badge shows "N/A" instead of "pending" when a device has
  no webhook configured. (`fa26193`)
- Punches ingested before a webhook is configured no longer auto-send as
  a backlog burst the moment one is added later. (`fa26193`)

## [1.2.2] - 2026-08-12

### Fixed

- Fixed punch time display formatting in the admin UI. (`986a8f4`)

## [1.2.1] - 2026-08-12

### Documentation

- Added a security warning to the README. (`d684611`)

## [1.2.0] - 2026-08-12

### Added

- Responsive/mobile admin UI: off-canvas sidebar navigation on small
  screens, redesigned stylesheet with design tokens. (`8e12eb1`)

## [1.1.0] - 2026-08-12

### Added

- Delete (single + bulk) for punch records, raw data dump, raw request
  log, and unregistered devices. (`df98dd2`)

## [1.0.0] - 2026-08-12

### Added

- Initial release: multitenant ADMS push-protocol server for ZKTeco
  devices, with a full admin API + React admin UI (companies, devices,
  punch records, webhook delivery with retry and custom
  headers/body-template support, raw data/request logging, pagination
  throughout), Docker deployment. (`24804ea`)
