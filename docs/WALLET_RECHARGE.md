# Bank deposits, commission and recharge alerts

Open the admin panel → Wallets & commissions → Open wallet.

Use **Add verified bank deposit** after checking the operator's bank statement. Enter the actual received amount in PKR, the bank's unique transaction reference and a verification note. This posts a balanced ledger journal, retains the admin audit and creates the driver's wallet-credit notification. Repeating the same operation cannot credit twice. Bank references are normalized to uppercase; a reference credited manually cannot also be approved on a screenshot request.

Drivers use **Continue with phone number** (`/phone-login`) in the existing app. Under Driver wallet, choose Bank transfer, enter the amount and upload a receipt screenshot. The admin opens **Top-up requests**, or **Review this driver's bank screenshots** from the wallet, opens the private bank proof, verifies actual receipt in the bank and approves with its reference. Uploading a screenshot alone never adds funds. Use the pending request rather than creating a separate manual deposit for that transfer. Other wallet corrections retain their separate audited form.

## Reverse or correct a mistaken credit

In **Open wallet → Wallet transaction history**, added deposits and direct credit entries have **Correct amount** and **Reverse full credit** controls. Enter the amount this original credit should have been (not the desired whole-wallet balance), with a mandatory reason. For an accidental PKR 5,000 credit that should have been PKR 1,000, enter 1,000; the wallet receives a linked PKR 4,000 debit. Reversing sets that credit's effective amount to zero. A reversed credit can later be restored to the correct amount through the same original entry.

The immutable original posting is retained. Each correction posts a balanced compensating journal, records previous/new effective amounts plus reason, audits the admin and notifies the driver. The original bank reference stays reserved to prevent the same transfer being re-added as a fresh deposit. Correction history shows the effective credit; the balance-after column always describes the original historical posting.

The API requires administrator access, verifies driver/entry ownership, prevents self-review, serializes corrections under wallet locks, rejects stale values and deduplicates retries. Correction postings cannot themselves be corrected; use the original credit. It rejects reductions exceeding unspent, unreserved balance. Existing ride income and commission charges are not rewritten. Recharge base changes by the correction difference, while commission consumption and the current alert cycle are preserved. Positive corrections do not invent a new recharge event.

Migration: `20261127000200_wallet_credit_corrections`; restart the local API to apply it, or deploy migrations through the standard PostgreSQL process. No existing wallet amount is changed merely by deploying this feature.

## Recharge cycle

Each approved top-up or positive admin correction starts a cycle using the resulting positive wallet balance, including leftover funds after debt repayment. Commission debits accumulate against that base. At 80% and 90%, one durable notification is created for each threshold/cycle. A single ride crossing both creates both reminders. Retrying settlement cannot duplicate the notifications. Withdrawals, held funds and correction debits are not classified as ride commission consumption. New funding resets consumption; old notifications remain in history. Existing balances establish a base during migration without generating historical alerts.

For a PKR 1,000 recharge balance, the reminders occur when cumulative commission reaches PKR 800 and PKR 900. Commission rates are captured when a ride is accepted, so later setting changes apply to future acceptances. Completing a cash ride posts commission and completion atomically; repeated completion does not charge twice. Cancellation before start has no commission charge.

## Ride integration and dashboard

The existing phone-account flow now includes a basic cash-ride panel. A registered passenger selects pickup/destination on the map, enters landmarks, category and offered fare. A verified driver with a matching vehicle and funded wallet goes online, sees requests within 5 km, accepts, arrives, starts and completes. Active-ride uniqueness, ownership and transition checks are enforced by the API. Locations expire from availability after 90 seconds without a heartbeat. This panel uses the shared API ledger and is separate from the preserved legacy Supabase ride prototype. No historical Supabase ride or driver records are silently imported. Bargaining, ratings, expanded dispatch and package workflows remain separate work.

The admin summary shows all shared-API drivers, verification counts, completed/cancelled rides, completed fare income, deducted commission and pending bank proofs. Each driver row includes account status, verification, online/offline/on-ride activity, area, wallet, effective rate, gross/net income and ride counts. Lists are paginated and refresh every 15 seconds. Income is completed fare total; net income subtracts posted commission. Unassigned passenger cancellations count in the overall summary and are not attributed to a driver.

## Phone push setup

Wallet notifications are always stored in the authenticated in-app inbox. Native Android/iOS also has an **Enable phone push notifications** button. The current local project has no EAS project ID or Android/iOS push credentials, so live delivery cannot be enabled or verified on this workstation yet.

1. Link this existing SAFAR app to its owner's Expo project with EAS; keep the existing Android/iOS app identity. Configure `expo.extra.eas.projectId` with the real project ID. Do not invent an ID or create a second app.
2. Configure the owner's FCM v1 Android credentials / APNs iOS credentials with EAS. If using a local Android build, configure the matching `android.googleServicesFile` privately.
3. Build and install the updated SAFAR development or release app. Browser preview cannot receive native phone pushes; Android Expo Go cannot provide remote push notifications.
4. Sign in as driver, tap Enable phone push notifications and allow the operating system prompt. The app obtains an Expo push token and registers it for the current API session. Re-enable for a new sign-in as needed. The Disable button unregisters the current session's devices. Revoked/expired sessions cannot receive queued notifications.
5. If enhanced Expo push security is enabled for the Expo project, set `EXPO_ACCESS_TOKEN` in ignored `server/.env` / deployment secrets. Never put it in public Expo config.
6. Restart the API after migration and keep it running. The durable worker sends queued notices through Expo, checks receipts after 15 minutes, removes unregistered devices and retries transient failures with backoff. Failed jobs remain marked FAILED for operator inspection. A crash after provider acceptance can repeat a phone push; the in-app event remains unique. Provider acceptance/receipt does not prove the user saw a notification.

Native foreground notifications show a banner/list entry; tapping wallet notifications opens the existing phone account route. Device tokens are encrypted in the API database, are never returned in lists and are tied to authenticated sessions. Transferring a device token to a new session removes queued deliveries for the old session.

Use the [Expo SDK 57 notifications reference](https://docs.expo.dev/versions/v57.0.0/sdk/notifications/) and [push setup guide](https://docs.expo.dev/push-notifications/push-notifications-setup/) for owner account/credential steps. No real deposit, deduction or push was sent during implementation; test fixtures use isolated local databases and mocked Expo transport.

## Running

The additive migration is `20261127000100_wallet_notifications`. The local API applies it on restart, preserving existing records/keys. Standard PostgreSQL deployments run `npm run db:migrate` and restart the API. Run the local API, Expo app and Next admin together as described in README. The Expo notifications config plugin requires a fresh native build.
