# SAFAR Play Store release pack

The project is not yet submitted to Google Play. It has Android package `pk.safar.rides`, a local release AAB, and a local upload-key file. The existing release AAB was built with a localhost API fallback, so it is for local experimentation only. Its upload-key continuity has not been verified against the local keystore. There is no live production API deployment, public privacy-policy host, or verified Play Console release state.

## Store listing draft

**App name:** SAFAR — Rides in Pakistan
**Short description:** Book local rides, agree on fares, and track your verified driver.
**Full description:**

SAFAR helps passengers and drivers arrange local trips in Pakistan.

- Choose a pickup and destination on the map.
- Request available ride categories and agree on a fare.
- See trip status and the assigned driver's vehicle and contact details.
- Drivers can register, submit verification documents and manage their availability after approval.
- View trip history, ratings, notifications and wallet records.

Availability and features depend on your area and the live SAFAR service. Verify all feature claims against the production build before submitting this text.

**Category:** Maps & Navigation (confirm in Play Console).
**Target audience:** Adults arranging transport; do not select children as a target audience.
**Contact:** [OPERATOR SUPPORT EMAIL]
**Privacy policy URL:** [PUBLIC HTTPS URL HOSTING `privacy-policy.html`]
**Account deletion URL:** [PUBLIC HTTPS ACCOUNT-DELETION REQUEST PAGE]

## Data Safety worksheet draft

Confirm each declaration against the exact release APK/AAB and configured providers. App code and SDK behavior can change the answer.

| Data | Collected | Shared | Purpose / handling |
| --- | --- | --- | --- |
| Name, email, phone, profile photo | Yes, when supplied | Limited to trip participants/support where needed | Account, sign-in, ride coordination |
| Precise location | Yes, while setting a trip and when a driver is online/on a trip | Ride participants and configured map/matching services | Pickup, dispatch, route and trip status |
| Government ID and licence images, vehicle details/photos | Drivers only | Restricted admin/verification service | Driver eligibility and safety review |
| Ride routes, trip status, fares and ratings | Yes | Passenger/assigned driver and operations | Ride service, receipts, fraud/support |
| Wallet ledger, bank proof and withdrawal details | Only where wallet functions are used | Restricted finance administrators/payment provider if enabled | Reconciliation and support; mock mode does not move money |
| Push token and app diagnostics | If push/diagnostics are enabled | Expo or configured diagnostics provider | Deliver notifications and secure/operate the app |

For every row, confirm collection timing, whether the data is optional, whether encrypted in transit, retention/deletion behavior, SDK collection, and sharing. Confirm the “data is not sold”/advertising answers based on final SDK inventory, not assumptions. Do not submit this worksheet as-is without operator review.

## Release blockers and sequence

1. Deploy the API, PostgreSQL and Redis to managed production services over HTTPS. A Render Blueprint is prepared in `render.yaml`; no SAFAR service currently exists in the signed-in Render workspace. The blueprint provisions paid-capable Singapore resources and will show the plan charges in Render before provisioning. Configure real OTP delivery, private object storage for driver documents, push credentials if enabled, monitoring, backups and an incident contact. The current environment lacks the Twilio and private S3 credentials required by the production API. Current local services are development-only; Play Store users cannot reach `localhost`.
2. Configure production client URLs with HTTPS; verify ride flows, authorization, data deletion, backup restore and the actual document-storage access policies.
3. Complete `privacy-policy.html`: legal operator, public privacy contact and address, exact production vendors/hosting regions, retention periods and deletion path. Publish it at a public HTTPS URL. Google Play requires a public policy on both the store listing and within the app.
4. Add working in-app account deletion and a public deletion request page. Confirm retention exceptions and the support process.
5. Use the existing upload key safely. The local release AAB is signed with a self-signed `SAFAR Upload` certificate, but matching it to `android/app/safar-upload.jks` requires the owner to verify the protected alias and password. Never commit the keystore or print passwords. If this key was used for an earlier distributed APK, preserve its certificate for updates. Enroll in Play App Signing and store a protected backup of the upload key.
6. After the HTTPS API is live, build a fresh signed AAB with the production API URL. Set a release version/version code, install/test the release build on real devices, and inspect the final merged manifest/permissions and SDK data behavior. The checked-in release script asks for the URL and signing credentials at build time. The current AAB contains `http://localhost:4000` and must not be uploaded.
7. In the owner's Play Console account, register the package, complete listing assets, content rating, target audience, app access/reviewer instructions, ads declaration, Data Safety, privacy/deletion links and any local financial-services declarations. Upload the AAB to internal testing first.
8. For personal Play developer accounts created after 13 November 2023, complete the required closed test with at least 12 testers opted in continuously for 14 days, then apply for production access. Other account types may have different requirements. Google controls review and publication timing. The admin dashboard also needs a public HTTPS deployment before production operations. The current Render blueprint provisions the API, database and Redis only.

## Signing environment

Android Gradle reads `SAFAR_UPLOAD_KEYSTORE`, `SAFAR_UPLOAD_STORE_PASSWORD`, `SAFAR_UPLOAD_KEY_ALIAS`, and `SAFAR_UPLOAD_KEY_PASSWORD` from the environment. Supply these through a local protected environment or secret manager. Never place them in the root Expo `.env`, `EXPO_PUBLIC_*`, source control, Play listing or chat. The Android project already refuses to build a release if the required signing inputs are missing.

After the production API is deployed and the upload-key alias/passwords are available, run this local masked-prompt script from PowerShell:

```powershell
Set-Location D:\React\SAFAR
.\scripts\build-play-release.ps1
```

It asks for the HTTPS production API URL, the key alias and masked keystore/key passwords. Passwords are held only in that PowerShell process for the Gradle invocation and removed afterward. It refuses a local HTTP/localhost API URL. The AAB output is `android/app/build/outputs/bundle/release/app-release.aab`. Review the Android version code in Play Console before building an update; Android requires each uploaded release to have a higher version code.

## Official references

- [Create and set up a Play Console app](https://support.google.com/googleplay/android-developer/answer/9859152)
- [Testing requirements for new personal developer accounts](https://support.google.com/googleplay/android-developer/answer/14151465)
- [Prepare your app for review and privacy policy](https://support.google.com/googleplay/android-developer/answer/9859455)
- [Play Console Data Safety](https://support.google.com/googleplay/android-developer/answer/10787469)
- [Android app signing](https://developer.android.com/studio/publish/app-signing)
