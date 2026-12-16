# Sweety – Blood Glucose Tracker & Patient Care

Sweety lets patients record up to four blood glucose readings a day, review reports and trends, and share their records with an approved doctor. Doctors write observations, advice and follow-ups. Administrators review profiles and manage accounts without access to medical records.

## Architecture and permissions

[![Sweety system architecture: React, nginx, Express, PostgreSQL, Redis and BullMQ](docs/architecture.svg)](docs/architecture.svg)

[Download the presentation image (PNG)](docs/architecture.png)

The React/Vite client uses shadcn/ui, Tailwind CSS, Recharts and Axios. A role-specific workspace uses hash navigation and checks `GET /api/session` before displaying private pages. Express verifies the JWT, loads current account permissions from PostgreSQL, then applies role and resource checks. PostgreSQL holds accounts, records, access periods, conversations, the inbox and operational events. Sensitive changes and their notifications or audit entries commit together.

| Account | How to get one | Permissions |
| --- | --- | --- |
| Patient | Public registration | Own readings, reports, doctor sharing, advice progress and replies |
| Doctor | Public registration, then profile review | Own profile and notifications while pending or rejected. After approval: shared patient profiles, read-only readings, reports, trends and advice for the active grant |
| Admin | Created by a Super Admin | Review doctors, search/filter patients and doctors, manage account status, view aggregate sharing counts and permitted account/review events |
| Super Admin | One-time environment seed | Admin capabilities plus Admin creation, editing and status, registration trends, aggregate advice activity, full operational audit and reminder settings |

Neither administrative role can grant itself medical access, read advice or inspect individual glucose readings. Role assignments are audited. There is no public promotion endpoint, and Super Admin accounts cannot be deactivated through the API.

## Quick start with Docker Compose

With Docker Desktop (Linux containers) or Docker Engine + Compose v2 and Node.js installed, run from the repository root:

```sh
npm run docker:up
```

Open **http://localhost:8080** and register a patient. This starts a **separate database**. Existing accounts and readings from a local PostgreSQL installation stay in that installation. To use those accounts with the new features, see `npm run dev:redis` below.

The command generates a private root `.env` once, then runs `docker compose up --build -d`. Existing settings are preserved and a missing `TWO_FACTOR_KEY` is added. For manual setup without Node, create a root `.env` with `SWEETY_DB_PASSWORD`, `SWEETY_JWT_SECRET` and `TWO_FACTOR_KEY` (each an independent random 32-byte value encoded as hex), `SWEETY_TIMEZONE` (IANA name, default `UTC`) and `SWEETY_WEB_PORT` (default `8080`). Keep these settings for the lifetime of the database volume. The root file is separate from `server/.env`.

| Compose service | Responsibility |
| --- | --- |
| `web` | nginx serves the Vite production build and proxies `/api` to Express. Only the web port is published on loopback |
| `api` | Authenticated Express API. PostgreSQL is required; reports also work during a Redis outage |
| `postgres`, `migrate` | PostgreSQL 17 and a one-shot schema migration before API and worker startup. An exited `migrate` with code 0 is normal |
| `redis` | Private Redis 7.4 with `noeviction` and append-only persistence |
| `worker` | BullMQ daily reading reminder scheduler and consumer |

```sh
docker compose ps -a
docker compose logs --tail 20 worker
npm run docker:test
npm run docker:down
```

`docker:down` keeps named PostgreSQL and Redis volumes. To create the initial Super Admin in this database, set the three `SUPER_ADMIN_*` variables temporarily in your **shell** and run:

```sh
docker compose exec -e SUPER_ADMIN_NAME -e SUPER_ADMIN_EMAIL -e SUPER_ADMIN_PASSWORD api npm run seed:super
```

Clear those variables afterward. Do not put real patient data in a demo installation.

## Run locally

Use **Node.js 24**, npm, and PostgreSQL. The commands below start in the repository root.

### 1. Create the database

For a **new** installation, create the empty database using PostgreSQL tools:

```sh
createdb -U postgres sweety_db
```

**Existing installations:** Back up the database, stop older API processes, and use your existing database name below. Do not recreate the database. Older API versions do not understand revocation timestamps.

### 2. Install dependencies and configure the API

```sh
npm ci
npm --prefix server ci
npm --prefix client ci
```

Copy `server/.env.example` to `server/.env` on first setup only. Do not commit `.env`. Configure these variables:

| Variable | Use |
| --- | --- |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | PostgreSQL connection; the migration user needs schema and table alteration rights |
| `JWT_SECRET` | Private random signing key, at least 32 bytes in production. Changing it signs everyone out |
| `PORT` | Preferred API port, default 5000 |
| `GOOGLE_CLIENT_ID` | Optional public Google OAuth **Web application** client ID. The API supplies it to the sign-in page. Set in `server/.env` locally or the root `.env` for Compose |
| `TWO_FACTOR_KEY` | Independent 32-byte encryption key (64 hex characters). The dev launcher adds one to `server/.env` if missing. Set it explicitly for standalone API deployments. Back it up securely and keep it stable across restarts and JWT rotations |
| `CLIENT_ORIGIN` | Exact browser origin for CORS, e.g. `https://care.example.org`; defaults to local development origins |
| `REDIS_URL` | Optional dedicated Redis 7+ connection for cache and queue. Leave unset to run without Redis |
| `REMINDER_CRON` | Optional BullMQ schedule, default `0 20 * * *` (20:00 in PostgreSQL's time zone) |
| `TRUST_PROXY_HOPS` | Default 0. Set to 1 only for a single trusted proxy that replaces `X-Forwarded-For`; configured automatically for Compose nginx |
| `SUPER_ADMIN_NAME`, `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD` | One-time bootstrap only |
| `DEMO_EMAIL`, `DEMO_PASSWORD` | Optional local demo seed only |
| `VITE_API_URL` | Client build variable, full API URL ending in `/api`. The root dev launcher sets this automatically |

Generate a signing key for a new installation:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

### 3. Migrate and create the first Super Admin

```sh
npm --prefix server run migrate
```

[The migration runner](server/migrate.js) takes a PostgreSQL advisory lock and applies missing versions in one transaction, recorded in `schema_migrations`. Version `001_schema.sql` uses the original [baseline](server/schema.sql). [002_care.sql](server/migrations/002_care.sql) upgrades roles, adds session and profile state, assigns IDs to existing grants and creates the care tables. Running it again skips installed versions. Leave applied files intact and add future numbered SQL files in `server/migrations/`.

Existing users, codes, readings and grants are kept. Earlier grants have no known grant timestamp. Existing doctors start **pending** and must submit credentials and pass review before their existing shares are usable. Previously deleted shares cannot be reconstructed.

For the **first** Super Admin, temporarily provide `SUPER_ADMIN_NAME`, `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD` in the seed process environment or `server/.env`. Use an unused address and a unique password (12+ characters, at most 72 bytes). Run:

```sh
npm --prefix server run seed:super
```

Remove all three seed variables afterward. The script hashes the password and refuses to create another Super Admin or replace an existing account. Sign in and open **Admins → Create admin** to add a reviewer.

### 4. Start the API and web app together

From the repository root:

```sh
npm run dev
```

The command runs migrations before starting the API and frontend. If `REDIS_URL` is configured it also launches the worker. Press **Ctrl+C** to stop the services. If the preferred port is busy the launcher picks a free port and points Vite at the new API automatically. The `[server]` line prints the URL. Replace `/api` with `/db-test` to check PostgreSQL connectivity.

**Existing local database + Docker Redis:** Instead of `npm run dev`, run `npm run dev:redis`. This starts Vite, Express and BullMQ against your existing `server/.env` database and a separate temporary Redis container bound to `127.0.0.1:6380` with a random per-launch password. No Redis configuration is needed. The worker recreates its schedule at startup. This mode does not share jobs or cache keys with the port 8080 stack.

Open the URL Vite prints (normally `http://localhost:5173`). Choose **Sign up**, register with a name, email, and password, then sign in. To use a separately hosted API, set `VITE_API_URL` in `client/.env` to its full URL including `/api` and run `npm --prefix client run dev` instead.

### Sign in with Google

1. In [Google Auth Platform](https://console.cloud.google.com/auth/clients), configure the app branding and audience. For an external app in testing, add the Google accounts you want to test with.
2. Create an OAuth client of type **Web application**. Under **Authorized JavaScript origins**, add `http://localhost`, `http://localhost:5173` and `http://localhost:8080` for the local setups. Add the exact HTTPS origin for a hosted frontend. This uses the Google Identity Services popup and needs no redirect URI or client secret.
3. Add `GOOGLE_CLIENT_ID=YOUR_WEB_CLIENT_ID.apps.googleusercontent.com` to `server/.env` for local development and/or the root `.env` for Compose. Restart `npm run dev` (or `npm run dev:redis`) or rerun `npm run docker:up`. Without an ID, the Google button is disabled and email login remains available.
4. Choose **Sign in with Google** or **Sign up with Google**. On first use confirm your name, select **Patient** or **Doctor**, and create your account. Doctors still submit their profile and await approval. Returning users keep the role already assigned to the account.

Google-only accounts have no Sweety password. The API verifies Google's signed ID token, audience, issuer, expiration and verified email, and identifies the user by Google's stable subject. An email match never links an existing password account. Google credentials stay in memory during the flow; only the Sweety session token and public user profile are saved by the client. The same account status and 2FA checks apply to both sign-in methods.

### Two-factor authentication (2FA)

All four roles can opt in under **Security → Google Authenticator → Enable 2FA**. Confirm your password or your Google account. In Google Authenticator tap **+ → Scan a QR code** or **Enter a setup key** (time based). Enter the six-digit Sweety code within 10 minutes. Save the eight single-use recovery codes for account recovery. The API generates the QR code locally. TOTP verifies the code, not the identity of the app generating it.

- Sign in with your password or Google, then use a fresh authenticator code or choose **Use a recovery code**. App codes change every 30 seconds and cannot be reused, including the one used to enable 2FA.
- **Security → Get new codes** replaces all old recovery codes. Disabling or replacing codes requires confirming the original sign-in method and a fresh second factor. For five minutes after signing in with a recovery code, that verification also counts toward disabling 2FA, so you can replace a lost phone.
- Enabling, disabling or replacing codes revokes prior sessions and returns a replacement token to this browser. 2FA is optional until enrolled. Recovery codes are stored as hashes; authenticator secrets are encrypted with AES-256-GCM. Restoring a database requires the matching `TWO_FACTOR_KEY` to use its authenticator secrets.

### Demo and doctor code workflow

Use a separate development database and synthetic identities. Set `DEMO_EMAIL` (e.g. `patient@example.test`) and `DEMO_PASSWORD` temporarily and run `npm --prefix server run seed:demo`. This creates a patient and four sample readings across three days, skipping occupied slots. Reusing the same demo account requires the correct password. Remove the two variables afterward. Use separate browser profiles or private windows for concurrent roles.

1. Register a Doctor, sign in and submit specialization, qualification, medical registration number and experience under **My profile**.
2. In **Doctor verification**, an Admin or Super Admin reviews the latest submission, checks supporting evidence and the relevant registry independently, confirms the review and enters a decision note. Use synthetic review data only for demos. Rejection permits resubmission. Platform approval is not a licensing certificate; Sweety performs no automatic registry lookup.
3. The approved doctor copies the 12-character doctor code. The patient opens **My doctors** or **Share reports**, enters it and selects **Grant report access**.
4. The doctor opens **Patient reports** and selects the patient. The grant covers name, email, account creation date, past and future readings and reports. **Reading history → Advise** links advice to a reading. **Doctor advice → New advice** creates independent advice.
5. The patient reviews the advice, marks it read, acknowledges it, replies or marks it complete. Both parties can review replies and earlier versions. Doctor edits restart progress at `PENDING`. Archive closes the conversation. Follow-up dates appear in **Follow-ups**. Advice is written by the doctor; the application does not diagnose, prescribe or calculate dosages.
6. The patient can use **My doctors → Revoke** anytime. Each grant is a separate `report_access` row. A revocation sets `revoked_at`, notifies the doctor and blocks further access to that grant, including replies. The patient keeps the historical advice and can track personal progress. Sharing again starts a fresh conversation. Deactivation instead suspends access while preserving unrevoked grants.

The bell polls the REST inbox every 30 seconds while signed in. Follow-up reminders are created on inbox retrieval, once per advice/date when within the configured window (default 3 days). Archived and completed advice is skipped. The API enforces revocation on new requests; already displayed information may remain until the next refresh.

### Private doctor–patient chat

Open **Chat** in the header, next to a doctor in **My doctors**, or beside the selected patient in **Patient reports**. The right-side panel shows direct messages separately from advice replies. Press **Enter** to send or **Shift+Enter** for a new line. Open conversations refresh every 3 seconds; the header checks for unread messages every 15 seconds.

Each sharing grant has its own thread. Revoking the grant blocks both participants from sending immediately at the API and removes the doctor's access to the thread. An open doctor panel clears on its next check. The patient retains read-only history under **My doctors → Sharing history**. Sharing again opens a new, empty thread. Admins and unapproved doctors cannot use chat.

### Redis report cache and BullMQ reminders

- Daily and monthly report requests check the session, account and any doctor grant **before** accessing Redis. A five-minute hash stores report results by patient-specific random version and inclusive date range. `X-Report-Cache` is `HIT`, `MISS` or `BYPASS` (disabled or unavailable). HTTP responses remain `no-store`.
- Migration `004_report_versions.sql` rotates the affected user's cache version on every reading insert, update or delete in the same PostgreSQL transaction. API mutations also remove the old Redis hash. A concurrent cache fill, direct import or edit while Redis is offline cannot make old reports current again.
- At 20:00 by default the worker checks the database's current day. Active patients with 0–3 readings get a persistent in-app reminder even when signed out. A unique constraint prevents repeat notifications that day. The worker retries failed jobs up to three attempts. Queue messages contain no patient identifiers or glucose values; completion logs report only the number created.
- The reminder schedule is independent of the doctor follow-up window. Change `REMINDER_CRON` in the appropriate environment file, then restart the worker or rerun Compose. Use the same time zone for the browser and PostgreSQL when testing date boundaries.

## PostgreSQL schema

| Tables | Purpose |
| --- | --- |
| `users`, `doctor_profiles` | bcrypt hash or unique Google subject, roles, unique doctor codes, activation/session versions, professional details, submission number and review outcome |
| `account_two_factor` | Optional encrypted authenticator secret, setup expiry, last accepted time step and hashed recovery codes |
| `glucose_readings` | Patient-owned records with range, slot and uniqueness constraints |
| `report_access` | Grant and revocation dates; one open grant per patient/doctor pair |
| `chat_messages` | Direct messages, sender role, timestamp and read status, scoped to a single grant by [migration 005](server/migrations/005_chat.sql) |
| `doctor_advice` | Advice, observations, priority, progress and follow-up. A composite FK binds both users to the original grant. Deleting a reading clears its optional link |
| `advice_responses`, `advice_revisions` | Sender-attributed replies and previous advice content |
| `notifications` | Per-user persistent messages, reference IDs, reminder deduplication and read flags |
| `audit_logs`, `system_settings` | Operational events without medical content; reminder lead time and editor |
| `schema_migrations` | Applied version ledger |

## Reports

Pick **Report date** once, then switch tabs. Ranges include both endpoints and are independent of history pagination. Saving or deleting a reading refreshes the report.

| Tab | Range for 15 Oct 2026 | API endpoint |
| --- | --- | --- |
| Daily | 15 Oct 2026 | `/api/reports/daily?date=2026-10-15` |
| Month to date | 1–15 Oct 2026 | `/api/reports/monthly?date=2026-10-15` |
| Previous month | 1–30 Sep 2026 | `/api/reports/previous-month?date=2026-10-15` |

Reports show the count, highest, lowest, and average in mg/dL. The average uses **all readings** in the range and is rounded once to one decimal place. The daily view lists readings in slot order. Monthly charts show daily averages and leave gaps for days without data. An empty period shows a message instead of zero-valued glucose statistics.

Migration `003_sample_readings.sql` adds `is_sample` for generated demo data. Sample readings count toward daily slots, summaries and charts. History and reports flag these entries for both patients and authorized doctors. Existing records are not retroactively marked.

## Validation and assumptions

- Readings require a real calendar date and a whole number from **40 through 600 mg/dL**. Dates are stored as PostgreSQL `DATE` values, exchanged as `YYYY-MM-DD`. The browser uses its local date; PostgreSQL `CURRENT_DATE` is authoritative for future-date validation. Local development assumes both use the same time zone.
- Slots are **Morning (fasting)**, **After breakfast**, **After lunch**, and **After dinner**. The first uses `Morning fasting` in the API for compatibility with existing data.
- A database check restricts the slot to those four choices. A unique key on `(user_id, reading_date, slot)` prevents duplicates, including simultaneous submissions. Together these enforce the four-reading cap. A fifth entry gets the full-day message. An edit excludes its own row, so correcting a value on a full day is allowed.
- The two monthly endpoints default to the database's current date when `date` is omitted. The daily endpoint requires a date. The older `/monthly` route name means **month to date**.
- Emails are trimmed and lowercased. Email/password registration requires a nonblank name and a password of at least six characters after trimming, up to bcrypt's 72-byte limit. The server hashes the original password with bcrypt (cost 10). The browser stores the user profile and a one-day JWT, never the password. An expired token returns the user to sign-in.
- Admin credentials require at least 12 characters and use bcrypt cost 12. Failed sign-ins are limited to 15 per IP per 15 minutes. An account status change increments the session version, so previous tokens stay invalid after reactivation. Admin detail updates also revoke that Admin's sessions.

## API

`GET /api/auth/google/config` returns the public client ID or `null`. `POST /api/auth/google` accepts `{ credential }` from Google Identity Services. If `needsRegistration` is returned, resubmit with `role` and `name`; if `requiresTwoFactor` is returned, resubmit the credential with `code`. Google-only users supply a fresh `credential` instead of `password` when managing 2FA.

`POST /api/auth/register` accepts `{ name, email, password, role }`, where `role` is `patient` (default) or `doctor`. `POST /api/auth/login` accepts `{ email, password }` and returns `{ user, token }` or, for enrolled accounts, only `{ requiresTwoFactor: true }`. Resubmit `{ email, password, code }` to complete 2FA. All endpoints below require `Authorization: Bearer <token>`. The API takes the account ID from the verified token and checks the role in PostgreSQL. Doctors must append `&patientId=<id>` to dated report URLs. Unauthorized role or assignment requests return `403`.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/readings?page=1&limit=20` | Newest dates first; returns `readings`, `page`, `limit`, `total`, `totalPages` |
| POST | `/api/readings` | Add a reading |
| PUT | `/api/readings/:id` | Replace the date, slot, and value |
| DELETE | `/api/readings/:id` | Delete an owned reading |
| GET | `/api/session` | Current account, role and doctor review status |
| GET | `/api/security/2fa` | Current enrollment status, unused code count and recent recovery status |
| POST | `/api/security/2fa/setup`, `/api/security/2fa/enable` | Start with `{ password }`, then confirm with `{ code }` to receive recovery codes and a new token |
| POST | `/api/security/2fa/regenerate`, `/api/security/2fa/disable` | Replace recovery codes or turn off 2FA using `{ password, code }` (recent recovery exception above) |
| GET, PUT | `/api/doctor-profile` | Own profile and code; submit `{ specialization, qualification, registration_number, experience_years }` before approval |
| GET | `/api/sharing` | Linked accounts, patient grant history, and the approved doctor's own code if applicable |
| POST | `/api/sharing` | Patient grants access using `{ "doctorCode": "..." }` |
| DELETE | `/api/sharing/:doctorId` | Patient revokes access |
| GET | `/api/chats`, `/api/chats/unread` | Authorized contacts with per-chat unread counts, or only the total unread count |
| GET | `/api/chats/:accessId?before=<messageId>` | Up to 50 messages in chronological order; omit `before` for the latest page |
| POST | `/api/chats/:accessId` | Send `{ message }` (1–3,000 characters) while sharing is active. Sender and recipient are determined by the session and grant |
| PATCH | `/api/chats/:accessId/read` | Mark incoming messages read through `{ through: messageId }` |
| GET | `/api/advice/summary` | Patient dashboard counts, next follow-up and recent titles |
| GET, POST | `/api/advice` | List authorized advice; approved doctor creates advice for a shared patient |
| GET, PATCH | `/api/advice/:id` | Conversation and revisions; author edits content or changes/clears `follow_up_date` |
| PATCH | `/api/advice/:id/status` | Patient advances `{ status }` to `READ`, `ACKNOWLEDGED` or `COMPLETED`; doctor sets `ARCHIVED` |
| POST | `/api/advice/:id/responses` | Active participants send `{ message }` |
| GET | `/api/notifications?page=1&limit=20` | Own inbox, unread and total counts |
| PATCH | `/api/notifications/:id/read`, `/api/notifications/read-all` | Mark one or all of the caller's notifications read |
| GET | `/api/admin/stats` | Aggregate statistics; Super Admin also receives advice activity and six-month registration data |
| GET | `/api/admin/users` | Paginated `search`, `role`, `status` (active/inactive), `verification` (pending/verified/rejected); use `role=admin` as Super Admin for the Admin list |
| GET, PATCH | `/api/admin/doctors/:id` | Review a doctor's profile by user ID; submit `{ decision: "verified" or "rejected", submission, reviewed: true, note }` using the current submission number |
| PATCH | `/api/admin/users/:id/status` | `{ is_active: boolean }` for manageable accounts |
| GET | `/api/admin/audit` | Paginated `type` (account/verification); Super Admin can also filter `sharing` and `setting` |
| POST, PATCH | `/api/admin/admins`, `/api/admin/admins/:id` | Super Admin creates `{ name, email, password }` or updates `{ name, email }` |
| GET, PATCH | `/api/admin/settings` | Super Admin reads or sets `{ days }`, an integer from 0 to 30 |

For doctors, append `?patientId=<id>` to the reading and advice lists, or `&patientId=<id>` when other parameters are present. Patients omit it. The server checks both accounts, approval and the active grant. Advice detail and update requests use the original grant and caller identity, never a client-supplied role.

Example doctor `POST /api/advice` (use an actual shared patient's ID):

```json
{
  "patient_id": 42,
  "title": "Appointment review",
  "description": "Please bring your questions to our next appointment.",
  "category": "Follow-up consultation",
  "priority": "NORMAL",
  "follow_up_date": null
}
```

`observation`, `reading_id`, `report_access_id` (expected grant) and `follow_up_date` are optional. New follow-ups must be today or later. Priorities are `NORMAL`, `IMPORTANT`, `URGENT`. Categories are General health, Diet and nutrition, Physical activity, Lifestyle, Glucose monitoring, Follow-up consultation and Medication-related guidance.

Example `POST` or `PUT` body:

```json
{ "reading_date": "2026-10-15", "slot": "After lunch", "glucose_value": 112 }
```

Pagination defaults to page 1 and 20 rows, with a maximum limit of 100. The dashboard requests eight rows per page. Invalid inputs return `400`, invalid sessions `401`, missing or unowned readings `404`, and duplicate emails or slot conflicts `409`.

## Tests

From the repository root after installing both sets of dependencies:

```sh
npm --prefix server test
npm --prefix client test
npm --prefix client run lint
npm --prefix client run build
```

- **API:** [Node integration tests](server/test/api.test.js) run Express on a temporary port with PostgreSQL temporary tables. The connection needs temporary table privileges. Tests migrate legacy data twice and check all four roles, isolation, verification, sharing, revocation, advice, reminders, account/session controls, rate limiting, CRUD, validation, reports and pagination.
- **UI:** Vitest + React Testing Library exercise the [reading form](client/src/components/readings/GlucoseForm.test.jsx) and [protected workspace](client/src/App.test.jsx) in jsdom, including pending doctors and closed advice conversations. No running API is needed.
- **Redis and BullMQ:** With the full stack running, `npm run docker:test` runs the API suite in the API container, using temporary PostgreSQL tables, Redis database 15 and a unique test queue. Rebuild the stack after changing tests. Outside Docker set `TEST_REDIS_URL` to a dedicated test Redis URL. Without it the two Redis-dependent cases are skipped; reminder eligibility and deduplication still run.

## Deployment

1. Install locked dependencies as above. Back up PostgreSQL. Stop the previous API and run `npm --prefix server run migrate` with schema-owner credentials. Seed once on a new database. For rollback restore the pre-upgrade backup together with its matching application version.
2. Set the runtime DB variables, `NODE_ENV=production`, `JWT_SECRET`, `CLIENT_ORIGIN` and `PORT` via the host's secret/configuration manager. Use a restricted runtime database user. Run `npm --prefix server start` under a process supervisor.
3. Set `VITE_API_URL` to the published HTTPS API URL ending in `/api` **before** `npm --prefix client run build`. Serve `client/dist` as static files over HTTPS. Only public build settings belong in `VITE_*`.
4. For caching and reminders, configure a dedicated private Redis 7+ instance with `noeviction`, set `REDIS_URL` for the API and worker, and supervise `npm --prefix server run worker` separately. Protect Redis storage and backups like PostgreSQL: cached reports contain medical data. Use an isolated Redis database per environment.
5. Verify `/db-test` on the API, sign-in and an authorized test share using synthetic data. The built-in limiter uses process memory and the direct peer IP by default. For a multi-instance setup, enforce a shared per-client limit at the trusted gateway. Avoid logging request bodies and authorization headers.

## Project guide

| Location | Contents |
| --- | --- |
| `client/src/components/` | Authentication, reading forms and history, reports, and the lazy-loaded Recharts chart |
| `client/src/components/ui/` | shadcn/ui components built with Radix UI and Tailwind CSS v4 |
| `client/src/hooks/` | Session handling and cancellable data requests |
| `server/routes/`, `server/middleware/` | Express endpoints, session validation and resource authorization |
| `server/dates.js` | Calendar validation and inclusive report ranges |
| `server/migrate.js`, `server/migrations/` | Versioned upgrades from `server/schema.sql` |

Earlier tracker screenshots: [Sign in](screenshots/login.png) · [Sign up](screenshots/register.png) · [Reading history](screenshots/reading-history.png)

## Author

**M. Anil**

B.Tech – Computer Science and Engineering
