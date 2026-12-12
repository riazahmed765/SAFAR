# Real SMS and private storage setup

Current state: the account owner confirmed no SMS/S3 credentials are available. The local app remains operational with mock OTP and encrypted local documents. No real SMS, remote storage activation or public deployment has been performed.

Run `npm run setup:providers` from `D:\React\SAFAR` to open the local operator helper. Use the random localhost URL printed by that process. It listens only on `127.0.0.1:8092`, expires after an hour, enforces same-origin/token checks and does not return stored secrets. Credentials are stored in ignored `server/.env`; existing database/encryption keys and provider modes are preserved. Never paste credentials in chat.

## SMS account

1. The account owner creates/verifies a [Twilio account](https://www.twilio.com/try-twilio), completes any required account/billing steps and opens the [Console](https://console.twilio.com/).
2. Copy Account SID and Auth Token into the local setup form. Configure an SMS sender that Twilio permits for Pakistan; do not enter an arbitrary phone number or unapproved brand name as `TWILIO_FROM`.
3. Check [Pakistan messaging guidelines](https://www.twilio.com/en-us/guidelines/pk/sms), geographic permissions and any trial-recipient restrictions. Account credentials alone do not prove successful message delivery.
4. Save the fields locally. `npm run check:providers` makes an authenticated account-status read; it does not send SMS. A real phone owned/authorized by the account operator is still needed for an actual delivery test.
5. After real delivery is verified, the standard backend can use `OTP_PROVIDER=twilio`. The explicit local harness requires mock OTP and must not be presented as a production server. Do not switch the current harness to Twilio and expect it to become a deployed service.

Official [Twilio messaging tutorial](https://www.twilio.com/docs/messaging/tutorials/how-to-send-sms-messages) and [trial-account guide](https://www.twilio.com/docs/usage/tutorials/how-to-use-your-free-trial-account).

## Existing SAFAR Supabase project as S3 storage

The existing Supabase project supports server-side S3 access; no separate AWS account is required for that option. See [Supabase S3 authentication](https://supabase.com/docs/guides/storage/s3/authentication).

1. In [SAFAR Storage](https://supabase.com/dashboard/project/flkbhtpoknzeazussttk/storage/buckets), create `safar-private` with **Public bucket disabled**. Existing unrelated buckets need no changes.
2. Open Storage settings → S3 connection, generate S3 credentials and copy the exact endpoint and region shown. Enter access key, secret, region, bucket and endpoint into the local helper. These are S3 credentials, not the publishable/anon key.
3. Supabase's S3 access keys bypass RLS and access all buckets, so keep them server-side. The helper saves them only in `server/.env`.
4. `npm run check:providers` checks authenticated bucket access. `npm run check:providers -- --storage-write-test` additionally writes a tiny encrypted non-personal test object, reads and compares it, checks that an anonymous probe cannot read it, and removes the test object. It reports cleanup failures without printing secrets. The key prefix is `documents/_connection_check/`; IAM-restricted providers must permit Put/Get/Delete for that test prefix. Supabase's documented S3 access keys already have broad server access.
5. Keep `STORAGE_DRIVER=local` until existing encrypted documents have been copied to the private bucket under the same object keys and verified with the same `DATA_ENCRYPTION_KEY`. Simply switching the storage driver would strand local photos. Do not regenerate that encryption key.
6. After migration/validation, use `STORAGE_DRIVER=s3` in the standard deployment. Production requires HTTPS S3 endpoint (or AWS's default HTTPS endpoint), private bucket, HTTPS web origins, real PostgreSQL/Redis and stable encryption keys. Domain/hosting and those service credentials remain deployment inputs; having S3 credentials does not itself publish the application.

Map credits now sit in a readable footer below the web map, outside the canvas/ride controls. They remain linked to the provider/data sources.
