# Phase 1 validation — 2026-11-22

All active code is inside the existing SAFAR project. The same Expo identity is retained.

Passed on this workstation:

- Prisma schema validation and client generation; both migrations applied to the isolated test database and persistent local development database.
- Root Expo, API, admin and shared-workspace TypeScript checks.
- 24 automated unit/integration tests, including OTP single use and attempt limits, refresh reuse/session revocation, RBAC, browser-origin protections, socket authentication, rejection-time constraints and append-only audit history.
- API production bundle, Next.js production build, and Expo web export.
- Edge browser against the exported SAFAR app: passenger OTP login, page reload/session restoration and logout.
- Edge browser against the production admin panel: admin OTP login, account directory and reload/session restoration.
- Visual inspection of passenger and admin screenshots.

Preview processes: exported SAFAR web app on loopback port 8081, admin on 3000, local development API on 4000. Mock OTP is displayed on-screen; no SMS was sent.

Metro was slow while indexing the expanded project. Its file-map exclusions now omit backend/admin output and archived dependencies. The current preview uses the exported build; re-export after edits or stop the preview and run Metro for live development.

Not validated here: Docker execution (Docker unavailable), real PostgreSQL multi-connection locking, real Redis/multi-node sockets, real SMS delivery, Android/iOS builds or public deployment. The isolated database tests use PGlite's PostgreSQL protocol and Prisma adapter with one connection.

Dependency audit: no high/critical advisories after targeted patches; four moderate transitive Expo/minimatch advisories and one low esbuild development-tool advisory remain for release review. No forced Expo downgrade was applied.

Phase 2–7 workflows are not complete. Existing Supabase rides remain available in the home route during the backend migration; API phone sessions do not authenticate with Supabase.
