# Driver finance and admin profile reviews

This work extends the existing SAFAR app and its shared backend. The admin panel now has direct navigation for driver wallets, verification, profile update requests and account directory.

## Wallet accounting

Money is integer paisa, represented by decimal strings in JSON. Rates use basis points (700 = 7%). The commission engine rounds half up to the nearest paisa using integer arithmetic.

Every balance change posts a balanced journal with debit/credit entries in a database transaction. Wallets are locked in stable ID order. Database constraints check journal balance, wallet/ledger agreement and each entry's running balance at commit; ledger entries and journals cannot be edited/deleted. System clearing/revenue accounts provide the corresponding postings. A wallet is created at zero, with no fake opening funds.

Idempotency keys are namespaced to the owner/action. Repeated keys with the same payload return the earlier result; a changed payload conflicts. Payment confirmation uses its request ID as the journal identity. Concurrent confirmations cannot double-credit a wallet. Manual adjustments require an admin, explicit credit/debit, reason and idempotency key; the amount and actor are audited. An admin cannot adjust/review their own wallet funding request.

Withdrawal requests reserve available balance while PENDING/PROCESSING. They do not change ledger balance until payout is marked successful. Other withdrawals/adjustment debits cannot spend reserved funds. Rejection releases the hold. Bank withdrawals need admin approval before manual payment can be recorded with its real reference. Actual bank/provider transfers remain outside this manual adapter; operators must verify the transfer before marking paid.

## Commission and eligibility

Admin can change global ride/package percentages, minimum available wallet balance, and a driver's override (blank means global). Changes require a reason. Rate history stores old/new effective rates and old/new driver overrides with actor/time. Settings reject stale edits; commission snapshots already stored on rides are not rewritten.

The finance eligibility gate requires an active, VERIFIED driver and available balance at least the configured minimum (default PKR 100). It is available at `GET /v1/driver/wallet/eligibility`. The existing verification-only gate remains separate. No online/dispatch endpoint is introduced here; the Phase 4 lifecycle must use the finance gate before enabling online status/requests.

`FinanceService.settleCompletedRide` is an internal integration point for Phase 4. It accepts only COMPLETED rides with accepted fare/rate snapshots. Cash rides debit commission from the driver's wallet and credit platform revenue; zero commission produces no invented wallet movements. Wallet-paid rides debit the passenger and credit driver earnings, then debit commission and credit revenue, yielding fare minus commission to the driver. Settlement is idempotent. Cash commission may create recorded negative balance; it blocks driver eligibility/new withdrawals until topped up. A commission debit can also reduce funds available for a pending withdrawal, so the payout must recheck funds before being recorded paid. No public finance endpoint can fabricate a completed ride or invoke this settlement.

## Payments

The `PaymentProvider` interface has createTopUp, verifyWebhook, createPayout and getStatus. Implemented modes:

- MockAdapter: development only; signed webhook confirmation, test top-ups/payouts. No external money moves. Driver/admin test-confirm actions are disabled in production.
- BankTransferAdapter: manual proof plus admin review, with reference uniqueness and explicit paid status. Proof images use private/encrypted document storage.
- EasypaisaAdapter/JazzCashAdapter: fail closed as unconfigured; they are not displayed as working payment methods. Real merchant API adapters and credentials belong to Phase 7.

The mock webhook HMAC secret is server-only. Set `PAYMENT_WEBHOOK_SECRET` for an independent secret, or development uses a domain-separated HMAC derived from the OTP secret. The public endpoint verifies the raw request bytes/signature, provider reference, amount and pending request before posting. Provider status records in the database remain authoritative; in-memory mock provider status is only a development convenience.

Holding user funds may have regulatory requirements in Pakistan (SBP). Keep this as an internal ledger and settle through licensed providers. This code does not establish permission to hold customer funds or live merchant-account readiness.

## Admin and driver usage

Open `http://127.0.0.1:3000/`, log in, and choose **Wallets & commissions**. Search a driver, open the wallet, view balances/income/commission/transactions, post a reasoned adjustment or change their rate. Separate tabs review top-ups, withdrawals and global commission history. All lists are paginated. Finance/report PDFs and full statements remain Phase 6.

The existing passenger/driver app's phone account screen includes the driver's wallet. Drivers can submit test/bank top-ups, upload bank proof, request withdrawals and see their requests/history. Test confirmation buttons clearly state that no real money moves. A bank account for receiving deposits has not been configured; users must obtain verified bank instructions from the operator before making a real transfer.

The **Profile update requests** admin section shows applicant name/phone, old/new values and photos, approve/reject note and reviewer name. Existing encrypted history and 24-hour driver reapply protection remain in force.

Local development applies `20261122000500_wallet_ledger` on API restart. PostgreSQL deployments run `npm run db:migrate`, then restart the API. Keep existing encryption keys and private storage. Run `npm run phase3:check` for schema/generation/type/tests/API/admin builds; export the Expo web build separately before restarting the stable preview. Automated integration tests use the isolated PostgreSQL-compatible PGlite harness; real PostgreSQL multi-connection locks, Redis, Docker, mobile devices and live payment providers need deployment verification.
