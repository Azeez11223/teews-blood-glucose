# Teews — Blood Glucose Tracker

Teews helps patients log blood glucose around meals, compare trends and discuss their records with verified doctors. Patients choose which doctors can access their health information and can revoke that access at any time. The application and diagrams use the name **Sweety**.

[Quick start](#quick-start) · [Local development](#run-locally) · [Health profiles](#health-profiles-and-consultation-files) · [Doctor access](#doctor-access-and-chat) · [Reports](#reports-and-downloads) · [Authentication](#authentication) · [Architecture](#architecture) · [API](#api) · [Tests](#tests)

**Download the diagrams:** [Two-page workflow and architecture PDF](docs/workflow-and-architecture.pdf?raw=true) · [Workflow PNG](docs/workflow.png?raw=true) · [Architecture PNG](docs/architecture.png?raw=true)

## What you can do

- **Log readings** before breakfast and after breakfast, lunch and dinner. Review, edit or delete entries in the reading history.
- **Compare trends** across consecutive 7-, 30- or 90-day periods. Download a PDF report or readings-only CSV.
- **Keep a health profile** with blood group, height, weight, medical history and previous consultation reports.
- **Connect with a verified doctor** by sending a request or confirming a doctor code for immediate sharing.
- **Talk to a doctor** in private chat, reply to advice and track follow-up dates.
- **Receive reminders** in the notification inbox when readings are missing or a follow-up is approaching.

## Quick start

Install **Node.js 24** with npm and start **Docker Desktop** or **Docker Engine with Compose v2**. Then run:

```sh
git clone https://github.com/Azeez11223/teews-blood-glucose.git
cd teews-blood-glucose
npm run docker:up
```

Open **[localhost:8080](http://localhost:8080)** and choose **Sign up → Patient**. After signing in, add a reading and select the same report date to see it in the daily summary.

The launcher creates a private `.env` in the repository root. [Docker Compose](docker-compose.yml) starts PostgreSQL and Redis, applies migrations and starts the API, reminder worker and nginx web server. The `migrate` container exits after setup.

| Run mode | Command | Web app | Database |
| --- | --- | --- | --- |
| Full Docker stack | `npm run docker:up` | [localhost:8080](http://localhost:8080) | PostgreSQL in a Docker volume |
| Local development | `npm run dev` | [localhost:5173](http://localhost:5173) | PostgreSQL configured in `server/.env` |
| Local with caching and reminders | `npm run dev:redis` | [localhost:5173](http://localhost:5173) | Same local PostgreSQL database, with temporary Redis in Docker |

**Docker and local development use separate databases.** Check the stack with `docker compose ps -a`. Stop it with `npm run docker:down` to keep the database and Redis volumes. Keep the generated `.env` with the deployment.

## Run locally

Use Node.js 24, npm and a running PostgreSQL server. From the repository root:

```sh
npm ci
npm --prefix server ci
npm --prefix client ci
```

1. Create a database with `createdb -U postgres teews_db`, or use an existing database.
2. Copy [server/.env.example](server/.env.example) to `server/.env`. Set `DB_NAME=teews_db` or your chosen database name, then fill in `DB_HOST`, `DB_PORT`, `DB_USER` and `DB_PASSWORD`.
3. Generate a signing key with the command below and set `JWT_SECRET` to its output.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Start the frontend and API together:

```sh
npm run dev
```

The launcher applies [database migrations](server/migrations/), generates a missing `TWO_FACTOR_KEY` and starts Vite and Express. The API usually runs at `http://localhost:5000/api`. If that port is busy, the launcher picks another port and configures Vite automatically. Use `/db-test` on the API host to check PostgreSQL connectivity. Press **Ctrl+C** to stop.

For caching and daily reminders, set `REDIS_URL` or use `npm run dev:redis` instead. The latter starts a temporary Redis container on `127.0.0.1:6380`.

<details>
<summary>Additional configuration</summary>

| Variable | Purpose |
| --- | --- |
| `PORT` | Preferred Express port, default `5000`. |
| `CLIENT_ORIGIN` | Exact frontend origin allowed by the API. Defaults to local development origins. |
| `VITE_API_URL` | Public API URL ending in `/api` for a separately hosted [web client](client/README.md). |
| `GOOGLE_CLIENT_ID` | Public Google OAuth Web client ID. See [Google sign-in](#google-sign-in). |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Optional password-reset email delivery. Port `587` uses STARTTLS and `465` uses implicit TLS. The sender defaults to `SMTP_USER`. |
| `TWO_FACTOR_KEY` | Independent 32-byte encryption key encoded as 64 hex characters. Keep it with your backups: restoring enrolled accounts requires the matching key. |
| `REDIS_URL` | Dedicated Redis 7+ connection for reports and background jobs. Use `noeviction` for BullMQ. |
| `REMINDER_CRON` | Daily reading reminder schedule. Default: `0 20 * * *` in the PostgreSQL time zone. |
| `TRUST_PROXY_HOPS` | Defaults to `0`. Compose sets `1` for its trusted nginx proxy. |

For a standalone deployment, run `npm --prefix server run migrate` before starting the API with `npm --prefix server start`. Run `npm --prefix server run worker` separately when using Redis. Set production secrets on the server and serve the frontend over HTTPS. Only public values belong in `VITE_*` variables.

</details>

## Accounts and permissions

| Role | Access |
| --- | --- |
| Patient | Manage personal readings, health details, consultation files, report downloads and doctor access. Chat and respond to advice. |
| Doctor | Submit credentials for verification. Once approved, review connection requests and shared records, download reports, send advice and schedule follow-ups. |
| Admin | Verify doctors, activate or deactivate patient and doctor accounts, and view audited, read-only patient glucose records. |
| Super Admin | All Admin permissions plus contact and credential edits, Admin management, analytics, operational audit logs and reminder settings. |

Patients and doctors can register directly. Each **Users → Patient record** page view records the administrator, patient ID and timestamp. Administrators cannot edit readings or open private advice, chat or consultation files. Changing a verified doctor’s name or professional credentials pauses patient access until a new review is approved.

### Create the first Super Admin

After the database has been initialized, temporarily set `SUPER_ADMIN_NAME`, `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD` in your shell. Use an unused email address and a password of at least 12 characters. Run the command for your database:

| Database | Command |
| --- | --- |
| Local | `npm --prefix server run seed:super` |
| Docker | `docker compose exec -e SUPER_ADMIN_NAME -e SUPER_ADMIN_EMAIL -e SUPER_ADMIN_PASSWORD api npm run seed:super` |

Clear the three variables afterward. The [seed script](server/seed-super.js) creates only the first Super Admin. Sign in and open **Admins → Create admin** to add a reviewer.

## Health profiles and consultation files

Every patient receives a permanent ID such as `PAT-00000008`, visible in **My profile**. This identifies the account; it does not grant access. Patients and doctors can update their name, phone and email. Changing your own email requires confirmation with your current password or linked Google account.

Patients can add a blood group, height in cm, weight in kg and medical history. Under **Previous consultation reports**, enter a title, optionally add the visit date and upload a PDF, JPEG or PNG. The limit is **5 MB per file and 20 files per patient**. Patients can download or remove their files.

The API stores files in PostgreSQL and checks permission again on every download. Doctors with active access can view the profile and download files under **Patient reports**. Only the patient can edit health details and manage uploads.

## Doctor access and chat

[![Workflow showing doctor verification, both ways to connect, shared care and revocation](docs/workflow.svg)](docs/workflow.png)

To try the workflow, use separate browser profiles for the patient and doctor. For sample readings, set `DEMO_EMAIL` and `DEMO_PASSWORD` in a development environment and run `npm --prefix server run seed:demo`.

1. **Doctor:** Submit your specialization, qualifications, registration number and experience in **My profile**.
2. **Reviewer:** Open **Doctor verification**, check the credentials independently and record a decision. The app does not verify licensing registries automatically.
3. **Patient:** In **My doctors**, choose one of two ways to connect. Both require an active, verified doctor.
   - **Available doctors → Connect → Send request:** Search by name or specialty. The doctor sees the patient’s name and ID, but no medical information, until they approve on their dashboard. The doctor can decline, and the patient can cancel a pending request.
   - **Use doctor code → Find doctor → Share now → Grant report access:** Enter the 12-character code and confirm the doctor’s identity. This grants immediate access and replaces any pending request for that doctor. Looking up a code alone does not share records.
4. **Doctor:** Select the patient in **Patient reports**. Choose **Reading history → Advise** to discuss a specific reading or **Doctor advice → New advice** for a general recommendation.
5. **Patient:** Acknowledge advice, ask for clarification or mark it complete. Check **Follow-ups** for upcoming dates.

**Chat** opens a right-side conversation panel. Press **Enter** to send or **Shift+Enter** for a new line. Open conversations refresh every three seconds. Direct messages are separate from replies to advice.

**My doctors → Revoke** immediately blocks new messages in both directions and ends the doctor's access to the patient's records and conversations. The doctor's open chat clears on its next check. The patient keeps past advice and can read previous messages under **Sharing history**. Sharing again starts a new conversation.

## Reports and downloads

The patient dashboard compares consecutive periods and shows glucose variability, days logged and a daily breakdown. Missing days appear as gaps. The doctor dashboard supports patient search, activity filters, recent averages and follow-up tracking.

Patients open **Glucose reports**. Doctors open **Patient reports** and select a connected patient. Choose a report date and period: a single day, the last 7, 15, 30 or 90 days, month to date, or the previous calendar month. Rolling ranges include the selected date.

| Download | Contents |
| --- | --- |
| PDF | Patient name, ID, phone, email, doctor details and code, glucose summary and daily readings. Multi-day reports add a trend chart. Sample readings are marked. |
| CSV | One row per non-sample reading, with only the date, time slot and glucose value in mg/dL. |

The PDF filename uses only the patient's name and ID. The patient's copy lists active doctors; a doctor's copy identifies only that doctor. Consultation files are separate downloads.

Downloads require at least one reading in the selected format. **A 90-day report requires readings on at least 60 distinct days** in that window. Multiple readings on one day count once. The server rechecks both access and eligibility at download time.

## Authentication

Email sign-up is available by default. The API hashes passwords with bcrypt, issues one-day JWTs and checks account status and permissions on each authenticated request.

**Forgot password** requires a configured SMTP sender. Active patients and doctors with a password can request a six-digit email code, valid for ten minutes and up to five attempts. A successful reset signs out previous sessions and preserves enrolled two-factor authentication. Google-only accounts continue to use Google sign-in.

### Google sign-in

1. In [Google Auth Platform](https://console.cloud.google.com/auth/clients), configure the app branding and audience. Add test users if the project is in testing mode.
2. Create a **Web application** client. Add `http://localhost`, `http://localhost:5173` and `http://localhost:8080` as authorized JavaScript origins for local use. For a hosted deployment, add its exact HTTPS origin.
3. Set `GOOGLE_CLIENT_ID` in `server/.env` for local development or the root `.env` for Docker. Restart the local launcher or rerun `npm run docker:up`. The popup flow uses the public client ID only.
4. Choose **Sign in with Google**. New users confirm their name and choose **Patient** or **Doctor**. Doctors still need approval.

The Google button stays disabled until a client ID is configured. The API verifies Google's signed ID token and uses the stable Google account identifier. An email match alone never grants access to an existing account.

### Google Authenticator

All four roles can enable two-factor authentication under **Security → Google Authenticator → Enable 2FA**. Confirm your password or Google account. Scan the QR code or enter the manual setup key, then submit the six-digit code within ten minutes.

Save the eight single-use recovery codes when shown. If you lose your phone, choose **Use a recovery code** at sign-in. For five minutes afterward, you can confirm your identity and disable 2FA to enroll a new device. **Get new codes** invalidates the previous set. Enabling, disabling or replacing codes also invalidates previous sessions.

## Architecture

[![System architecture: React, nginx, Express, PostgreSQL, Redis and BullMQ](docs/architecture.svg)](docs/architecture.png)

<details>
<summary>Service connections</summary>

```mermaid
flowchart LR
    Browser["React web app"] -->|Docker| Web["nginx :8080"]
    Web -->|/api| API["Node.js + Express"]
    Browser -->|Local development| API
    API -->|Permissions and records| DB[(PostgreSQL)]
    API -->|Report cache| Redis[(Redis)]
    Redis <-->|Scheduled jobs| Worker["BullMQ worker"]
    Worker -->|Check readings and save reminders| DB
```

</details>

The [React client](client/README.md) uses Vite, Tailwind CSS, shadcn/ui, Axios and Recharts. The [Express API](server/index.js) checks current permissions in PostgreSQL before returning patient data, including cached reports.

- **Storage:** [Migration 010](server/migrations/010_patient_care.sql) adds `patient_profiles`, `consultation_reports` and `connection_requests`. Only an active `report_access` grant authorizes doctor access. Existing grants are preserved.
- **Reports:** Redis caches previews for five minutes. A reading change rotates the patient's cache version in the same PostgreSQL transaction. Reports fall back to PostgreSQL if Redis is unavailable. PDF, CSV and file downloads bypass Redis.
- **Daily reminders:** At 20:00 by default, the [worker](server/worker.js) creates one inbox reminder for each active patient with fewer than four readings that day.
- **Follow-ups:** The inbox checks for upcoming follow-ups separately. The default reminder window is three days. Completed and archived advice is excluded.

## API

The base path is `/api`. Authenticated requests use `Authorization: Bearer <token>`. See the [route handlers](server/routes/) and [permission checks](server/middleware/permissions.js) for the full request and response definitions.

### Readings and reports

Create a reading with `POST /api/readings`, or edit one with `PUT /api/readings/:id`:

```json
{ "reading_date": "2026-10-15", "slot": "After lunch", "glucose_value": 112 }
```

Readings must be whole numbers from **40 to 600 mg/dL** on a valid date no later than today. Each patient can record one reading per date in each slot: `Morning fasting`, `After breakfast`, `After lunch` and `After dinner`.

| Report | Example request | Inclusive date range |
| --- | --- | --- |
| Daily | `GET /api/reports/daily?date=2026-10-15` | October 15 |
| Rolling | `GET /api/reports/rolling?date=2026-10-15&days=15` | October 1–15; also accepts 7, 30 or 90 days |
| Month to date | `GET /api/reports/monthly?date=2026-10-15` | October 1–15 |
| Previous month | `GET /api/reports/previous-month?date=2026-10-15` | September 1–30 |

The average includes every reading in the range and is rounded to one decimal place. Doctors append `&patientId=<id>` to these requests. The API checks the active grant before looking up a report. `X-Report-Cache` indicates `HIT`, `MISS` or `BYPASS`.

Append `&format=pdf` or `&format=csv` for an attachment. Insufficient data returns `422`. For dashboard analytics, `GET /api/reports/trends?date=2026-10-15&days=30` returns both comparison windows. `GET /api/reports/overview?date=2026-10-15` returns a verified doctor's active patient summaries.

<details>
<summary>Other API endpoints</summary>

All paths below are relative to `/api`.

| Area | Endpoints |
| --- | --- |
| Registration and login | `POST /auth/register`, `POST /auth/login`, `GET /session` |
| Password recovery | `POST /auth/password-reset/request`, `POST /auth/password-reset/verify`, `POST /auth/password-reset/complete` |
| Profile and health details | `PATCH /profile`, `GET /profile/medical`, `PUT /profile/medical` |
| Consultation files | `POST /profile/medical/reports` (multipart `title`, optional `consultation_date`, `report`), `GET` or `DELETE /profile/medical/reports/:id` |
| Google | `GET /auth/google/config`, `POST /auth/google` |
| Two-factor authentication | `GET /security/2fa`, `POST /security/2fa/setup`, `POST /security/2fa/enable`, `POST /security/2fa/regenerate`, `POST /security/2fa/disable` |
| Reading history | `GET /readings?page=1&limit=20`, `DELETE /readings/:id` |
| Doctor profile | `GET /doctor-profile`, `PUT /doctor-profile` |
| Sharing | `GET /sharing`, `GET /sharing/doctors`, `POST /sharing/lookup`, `POST /sharing` with `doctorId` to request or `doctorCode` to grant, `DELETE /sharing/:doctorId` |
| Connection requests | `GET /sharing/requests`, `PATCH /sharing/requests/:id` with `decision` of `approved` or `declined`, `DELETE /sharing/requests/:id` to cancel |
| Chat | `GET /chats`, `GET /chats/unread`, `GET /chats/:accessId`, `POST /chats/:accessId`, `PATCH /chats/:accessId/read` |
| Advice | `GET /advice/summary`, `GET /advice`, `POST /advice`, `GET /advice/:id`, `PATCH /advice/:id`, `PATCH /advice/:id/status`, `POST /advice/:id/responses` |
| Inbox | `GET /notifications`, `PATCH /notifications/:id/read`, `PATCH /notifications/read-all` |
| Administration | `GET /admin/stats`, `GET /admin/users`, `GET /admin/patients/:id/record`, `GET /admin/audit`, `PATCH /admin/users/:id/status`, `GET /admin/doctors/:id`, `PATCH /admin/doctors/:id` |
| Super Admin | `PATCH /admin/users/:id/profile`, `PUT /admin/doctors/:id`, `POST /admin/admins`, `PATCH /admin/admins/:id`, `GET /admin/settings`, `PATCH /admin/settings` |

Email sign-in accepts `{ email, password }`. Google sign-in accepts `{ credential }`. If the response contains `needsRegistration`, resubmit the credential with `role` and `name`. If it contains `requiresTwoFactor`, resubmit the original sign-in fields with `code`. A successful sign-in returns `{ user, token }`.

</details>

## Tests

After installing dependencies, run these commands from the repository root:

```sh
npm --prefix server test
npm --prefix client test
npm --prefix client run lint
npm --prefix client run build
```

The [API tests](server/test/api.test.js) use temporary PostgreSQL tables. Set `TEST_REDIS_URL` to a dedicated test Redis instance to include caching and queue tests, or run `npm run docker:test` with the full stack running. Google sign-in tests use signed test credentials.

The [workspace tests](client/src/App.test.jsx) and [reading form tests](client/src/components/readings/GlucoseForm.test.jsx) use Vitest and React Testing Library. They run without a live API.

## License

[MIT](LICENSE)
