# SAFAR

Passenger/driver dashboards, accepted-driver details, travel history, cancellation, ratings and profile navigation are described in [Account dashboards](docs/ACCOUNT_DASHBOARDS.md). Open `/` and sign in by email. The shared Map & rides home has Dashboard, My profile, Wallet / receipts and Notifications tabs for passengers and drivers; `/phone-login` redirects to this same entry.

Bank deposit crediting, driver screenshot review, 80%/90% recharge reminders, native push setup and the driver finance dashboard are documented in [Wallet recharge](docs/WALLET_RECHARGE.md). The phone-account cash-ride flow completes rides and deducts their commission atomically.

SAFAR is the existing Expo passenger/driver app in `D:\React\SAFAR`. Its new shared API and admin panel live in this same project. There is no second mobile app.

The admin panel now uses the **existing SAFAR admin email/password**, including `admin@safar.test`. Open **Admin Panel** from SAFAR or visit [the local panel](http://127.0.0.1:3000/). A currently signed-in SAFAR admin can open it through the app without entering credentials again. Otherwise enter the existing password directly in the panel; there is no new password or email confirmation step. See [unified admin identity and security](docs/ADMIN_SECURITY.md).

Play Store release is not submitted yet. The package is `pk.safar.rides`. A signed AAB exists locally, but it embeds a localhost API fallback and must not be uploaded. Production API deployment, public privacy-policy and account-deletion pages, signing-key verification and Play Console setup remain outstanding. A listing draft, Data Safety worksheet and release checklist are in [Play Store release pack](docs/PLAY_STORE_RELEASE.md). The privacy policy page is a draft until the operator fills its marked company/contact/retention fields and hosts it publicly.

Real SMS/storage account steps, the local credential-entry helper and connection checks are in [PROVIDER_SETUP.md](docs/PROVIDER_SETUP.md). Run `npm run setup:providers`; the account owner must create the missing provider account/keys. No secrets belong in chat.

## Phase 3: driver wallets and admin finance

Driver wallets, admin adjustments, commission settings/history, top-up/withdrawal review and the driver wallet screen are now implemented. See [Phase 3 finance](docs/PHASE3_FINANCE.md) for the accounting rules, routes, payment-mode boundaries and run/test instructions. Admin navigation now opens **Profile update requests** directly.

## Phase 2: driver registration and admin verification

The existing SAFAR phone flow now includes passenger registration, driver applications, private photos, service areas, admin verification, a 24-hour rejection wait, and profile update requests. Sign in with email at `/`, then open the wallet connection screen to verify the existing phone account and complete its registration form.

Driver requirements: full name, CNIC number, licence number, city/areas, vehicle type/make/model/colour/plate, and six photos: profile, CNIC front/back, licence, vehicle, vehicle registration. Passenger registration needs a name; its profile photo is optional. Uploaded files must be JPG/PNG/WebP, at least 100 × 100 pixels, no more than 5 MB and 20 megapixels. The server decodes and re-encodes them as JPEG, strips metadata, encrypts bytes, and saves immutable document records owned by the uploader.

In the admin panel, **Driver verification** lists/filter/searches drivers and opens their application, private photos and review history. An admin approves or rejects a submitted PENDING application, or suspends a VERIFIED driver. Rejection/suspension requires a reason. Rejecting records `rejectedAt` and `canReapplyAt = rejectedAt + 24 hours`. The app shows the reason and a live countdown based on server time. A direct API resubmission is blocked before that time. Rejected drivers can correct their application when the wait ends. A registered name is changed through a profile request. PENDING, REJECTED and SUSPENDED drivers fail the verified-driver access gate; dispatch itself is Phase 4.

Registered users request changes under **Request a profile update**. No request changes the real profile before approval. Users see request status and rejection notes; admins review old/new values under **Profile update requests**. New phone changes require an unconsumed OTP challenge and revoke old sessions after approval. Driver identity/document/vehicle/area changes require driver verification again. Rejected drivers cannot use a profile change to bypass the 24-hour wait. One pending profile request per user, row locks, stale-value checks and immutable history protect review decisions. An admin cannot approve their own driver/profile request.

Local preview: `npm run dev:api:local` automatically applies the new migration. Photos persist encrypted in ignored `.local/private-documents`; the database is in `.local/api-database`. Keep the generated `DATA_ENCRYPTION_KEY` with these files—changing or losing it makes existing encrypted records unreadable. Use synthetic documents for development fixtures.

Standard PostgreSQL backend: stop/restart the API after `npm run db:migrate`. The new migration is `prisma/migrations/20261122000300_profile_review_integrity/migration.sql`. It is applied to the API database, not the old Supabase project.

Production document storage requires `STORAGE_DRIVER=s3` and `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`; set `S3_ENDPOINT` for a compatible provider and `S3_FORCE_PATH_STYLE=true` where required. For AWS S3, omit `S3_ENDPOINT` and use the appropriate region. Provision a private bucket, block public access, restrict the service principal to GetObject/PutObject on `documents/*`, enable encrypted storage/backups, and permit no public object ACLs. Never put these credentials in the mobile/admin environment. Authenticated API reads return a data URI with `Cache-Control: no-store`; no public photo URLs or URL credentials are exposed. Admin photo/application/history reads are audited. This adapter is implemented, but a real bucket requires a deployment smoke test with operator credentials. A failed database insert can leave an unreferenced encrypted object; production lifecycle/maintenance should remove only confirmed unreferenced objects after a retention window.

Use `npm run phase2:check` for schema, TypeScript, automated tests and backend/admin builds. Phase 2 tests include upload validation/ownership, approval, rejection reason, the exact 24-hour boundary, concurrent review, history integrity, approved profile changes and verified-driver gating. Admin and driver browser cookies are separate, so both can be logged in on the same host; the admin client uses `ADMIN_WEB` and `X-Safar-Client: admin`. The current web preview serves the exported bundle; after edits, export again and reload. Native photo selection uses Expo SDK 57 ImagePicker; device builds still need Android/iOS validation.

## Phase 1: phone authentication and platform foundation

Implemented: Express/TypeScript API, Prisma/PostgreSQL schema and migrations, Redis rate limiting, authenticated Socket.IO foundation, phone OTP, rotating refresh sessions, role checks, the phone login screen in the existing Expo app, and a Next.js admin login/account directory. Registration review and internal finance are described above. Live providers, bargaining and package workflows remain in Phases 4–7.

The current Supabase ride prototype is preserved while those workflows are migrated. Existing Supabase email accounts and the new phone accounts are separate during this transition. No hosted Supabase data is changed by these migrations. See [DECISIONS.md](DECISIONS.md) for defaults and [the ER diagram](docs/ERD.md) for the schema.

```text
app/ + src/          Existing SAFAR Expo app, including /phone-login
server/              Shared Express API, auth, realtime and integration tests
admin/               SAFAR Next.js admin web panel
packages/shared/     Contracts, validation, EN/Urdu strings and session client
prisma/              Schema, versioned migrations, development seed
docs/                ER diagram and API documentation
```

### Quick preview on this Windows computer

For the Android Studio emulator, see [Android local launch](docs/ANDROID_LOCAL.md). The single command `npm run android:safar` handles the local SDK setup, emulator, backend connection and native development build; `npm run android:studio` opens the generated native project.

Node.js 24 is required. Run these setup commands in PowerShell:

```powershell
Set-Location D:\React\SAFAR
npm install
npm run setup:platform
npm run db:generate
```

Setup creates missing `server/.env` and `admin/.env.local`, generates independent development secrets, and preserves existing configuration. It does not print secrets or modify the existing Expo `.env`.

Use separate VS Code terminals for these long-running commands:

```powershell
# Terminal 1: local development API, no Docker needed
npm run dev:api:local

# Terminal 2: the existing SAFAR app
npm run web -- --port 8081

# Terminal 3: SAFAR admin panel
npm run dev:admin
```

Open [SAFAR](http://127.0.0.1:8081/), select **Passenger** or **Driver**, and sign in with email/password. Phone verification is available inside the account for connecting an existing wallet. The [admin panel](http://127.0.0.1:3000/) uses the same API at port 4000. Use the same hostname (`127.0.0.1` or `localhost`) for app, admin and API so browser cookies work.

Both SAFAR sign-in screens show **Admin Panel** below the Passenger/Driver choices. Tap it to open the administrator login in the same browser tab (or the device browser on native). It is a navigation shortcut; admin authorization is still enforced by the shared API. Set `EXPO_PUBLIC_ADMIN_URL` to the deployed dashboard URL, or to a computer address reachable from a physical phone during development. The local default is port 3000 and matches localhost/127.0.0.1 to the current browser hostname.

The local harness binds to loopback, applies migrations, seeds fixtures, and persists its database in ignored `.local/api-database`. It uses **PGlite and an in-memory rate limiter for development only**. It does not replace PostgreSQL/Redis deployment testing. Stop it before starting the standard API on port 4000.

| Development account | Phone | Access |
| --- | --- | --- |
| Legacy admin fixture | `03000000001` | Test-only, retired automatically when the verified existing email admin links |
| Passenger | `03000000002` | PASSENGER |
| Verified driver fixture | `03000000003` | DRIVER, VERIFIED |
| Pending driver fixture | `03000000004` | DRIVER, PENDING |

These phone accounts are synthetic test fixtures, with no real verification documents or funded wallets. When connecting one of these phone fixtures from an email account, select its role and enter the random **development OTP displayed on the screen**. No SMS is sent in mock mode. The admin panel uses the existing email/password instead. A new phone can self-register as passenger/driver, never as admin. Production refuses mock OTP and the seed script refuses production.

The root `.env.example` lists public mobile configuration. The main `/` route starts with email/password sign-in for passengers and drivers. Phone verification is used within the account for wallet linkage. `/phone-login` redirects to `/`; no separate home-mode switch is needed. On a physical phone, use a reachable HTTPS API URL in `EXPO_PUBLIC_API_URL`; localhost refers to the phone itself. The native app needs rebuilding after adding Expo SecureStore.

### PostgreSQL + Redis setup (Docker)

Install Docker with Compose, then use the generated `server/.env`:

```powershell
npm run infra:up
npm run db:migrate
npm run db:seed
npm run dev:api
```

Alternatively run the API and one-shot migrations in containers:

```powershell
docker compose --env-file server/.env up --build -d
# Seed the local Docker database, only in development:
npm run db:seed
```

Ports: PostgreSQL `5433`, Redis `6380`, API `4000`. S3 credentials are placeholders for the document-upload phase; no object-storage service is started in Phase 1. Docker was unavailable on the implementation workstation; the container path needs a smoke test in a Docker-equipped environment before release.

For deployment, use managed PostgreSQL/Redis, restrict database credentials, configure TLS and exact HTTPS `CORS_ORIGINS`, set `NODE_ENV=production`, and use a real SMS provider. The implemented Twilio adapter needs `OTP_PROVIDER=twilio`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_FROM` in `server/.env`; merchant/sender approval and Pakistan SMS delivery must be verified with the provider. JWT/OTP secrets and `DATA_ENCRYPTION_KEY` stay server-side. Never place private credentials in `EXPO_PUBLIC_*` or `NEXT_PUBLIC_*`. Only set trusted proxy hops when a controlled reverse proxy actually exists.

### API and checks

Interactive [OpenAPI/Swagger](http://127.0.0.1:4000/docs/) and [OpenAPI JSON](http://127.0.0.1:4000/openapi.json) are available only in development/test; production returns 404. Source: `server/src/openapi.ts`.

| Method | Route | Purpose |
| --- | --- | --- |
| POST | `/v1/auth/otp/request`, `/v1/auth/otp/verify` | Request and consume phone OTP |
| POST | `/v1/auth/admin/password`, `/v1/auth/supabase/exchange` | Existing verified SAFAR admin identity and app-to-panel sign-in |
| POST | `/v1/auth/refresh`, `/v1/auth/logout`, `/v1/auth/logout-all` | Rotate/revoke sessions |
| GET | `/v1/me` | Current authenticated account |
| GET | `/v1/passenger/status` | Passenger role gate |
| GET | `/v1/driver/status`, `/v1/driver/eligibility` | Own verification state and verified-driver gate |
| GET | `/v1/admin/status`, `/v1/admin/users` | Admin gate and cursor-paginated account list |
| GET | `/health/live`, `/health/ready` | Process/dependency readiness |

Socket.IO requires an access token in handshake `auth.token`; it assigns the user's private room server-side. Only `session:ready` and `system:ping` are available in Phase 1. Online status and ride dispatch are later-phase features.

```powershell
npm run phase1:check
npm run build:admin
npm run build:web
```

For a stable preview, stop any server on port 8081 and run `npm run preview:web`. This rebuilds the current source into `.expo/web-preview` before serving SAFAR at `http://127.0.0.1:8081/`; `/phone-login` redirects to that same route. Reload previously open browser tabs once after restarting the preview. Use `npm run web -- --port 8081` for live development with automatic updates.

Tests cover phone normalization, strict validation, OTP consumption/expiry/attempt limits, refresh rotation and replay revocation, RBAC, account blocking, web cookie/origin protections and socket authentication. Tests use a fresh ephemeral PGlite instance by default. To run the same integration suite against PostgreSQL, set `TEST_DATABASE_URL` to an explicitly dedicated **localhost database ending `_test`**, then run `npm run test:platform`. Its public schema is recreated by the test harness. Never use an application database. Embedded tests serialize database work; real PostgreSQL concurrent transactions and real Redis behavior still require verification before deployment.

Wallets in later phases will be an internal ledger settled through licensed providers. Holding user funds may have regulatory requirements in Pakistan (SBP); the scaffold is not authorization to hold customer funds.

## Existing Supabase prototype ride flow

- Passengers choose Bike, Mini, Car with AC, Cargo, or Rent a car; set pickup with GPS or a map pin; type a destination label and pin its exact point; and offer a fare.
- Nearby verified drivers who are online receive offers. Their approximate locations appear on the passenger map.
- Drivers can accept one request, load alternative road routes, and share their selected route with the passenger.
- The app uses Supabase Auth/Realtime, MapLibre with OpenFreeMap tiles, and OSRM-compatible routing.

## Setup

1. Follow [SUPABASE_SETUP.md](SUPABASE_SETUP.md) and apply both SQL migrations in order.
2. Set the SAFAR Supabase project URL and publishable key in `.env`.
3. Restart Expo after changing `.env`.

Run the web preview with `npm run web` or start Metro with `npm start`. In VS Code, open `D:\React\SAFAR`, then click **start** under **NPM SCRIPTS** in the Explorer sidebar. The web preview needs browser location permission for GPS. On Android/iOS, build the custom development app because SAFAR includes native MapLibre and GPS modules.

## Prototype limits

- Driver location updates while SAFAR is open in the foreground. Background tracking and push notifications are not configured.
- Passenger destination labels are entered by hand; the pin is selected on the map.
- Route choices currently use the public OSRM demo server. Configure a production routing service with `EXPO_PUBLIC_ROUTING_URL` before a public launch.
- Real payment, in-ride chat, cancellation fees, and trip completion flows are not implemented.
