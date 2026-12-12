# SAFAR authentication and driver verification setup

SAFAR uses its own Supabase project for passenger accounts and driver applications. Keep it separate from Resultory and PTS.

## 1. Create and configure a SAFAR Supabase project

1. Create a new Supabase project named SAFAR.
2. In the project SQL Editor, run these files in order:
   - `supabase/migrations/20261118000000_safar_auth_and_driver_review.sql`
   - `supabase/migrations/20261119000000_safar_live_rides.sql`
   - `supabase/migrations/20261120000000_safar_driver_documents_and_areas.sql`
   - `supabase/migrations/20261121000000_safar_driver_whatsapp_contact.sql`
3. Copy the project URL and its **publishable** key into a new `.env` file in this app folder, using `.env.example` as the template. Do not put a service-role key in the app.
4. Enable Google under **Authentication → Sign In / Providers → Google**. Create a Google OAuth client and put its client ID and secret in the Supabase provider settings. The Google OAuth client's authorized redirect URI is the Supabase callback shown on that provider page (`https://<project-ref>.supabase.co/auth/v1/callback`).
5. In **Authentication → URL Configuration → Redirect URLs**, allow the app callbacks:
   - `safar://google-auth` for the native app
   - `http://127.0.0.1:8081` for this local web preview
   - `http://localhost:8081` if using localhost instead
   - the final HTTPS web app origin after deployment
6. Restart Expo after adding `.env` so it reads the new public settings.

Google sign-in creates the Supabase passenger account on first use. Email sign-up may require email confirmation, depending on the project's Auth settings.

## 2. Grant the first SAFAR admin

For a local test admin in project `flkbhtpoknzeazussttk`, run `npm run setup:admin` (Node 24), then open the printed loopback URL. Paste the project's Secret key (or legacy `service_role` key) from Supabase **Settings > API Keys** into that temporary page. Do not put this key in the Expo `.env`, source code, or chat. The helper keeps it only in memory and sends requests from Node to this fixed Supabase project. It closes after 30 minutes.

The helper creates a confirmed `admin@safar.test` account with a random password, grants `profiles.is_admin`, and checks email/password login and the database admin check before displaying credentials. If that test email already exists, it creates a unique test address without modifying the existing account. Save the displayed credentials before closing or refreshing the page: they are not written to disk. A `.test` address has no recovery inbox. After signing in to SAFAR, use **Admin** to review drivers and **Password** to change the password. If setup fails after user creation, the helper attempts to delete only that newly created account and reports cleanup failure explicitly.

After the administrator signs up, run this in the SAFAR project's SQL Editor, replacing the email with the exact admin account email:

Run `supabase/sql/01_promote_safar_admin.sql` in the SAFAR project's SQL Editor after `riazusufzai@gmail.com` has signed up for SAFAR.

Only an administrator explicitly promoted in the database can approve or reject applications. Users cannot set their own admin flag through the app. Admin review is enforced by database permissions and row-level security as well as by the screen.

## Driver details collected

The driver application asks for legal name, phone, 13-digit CNIC, CNIC front and back photos, a driver photo, driving licence number and photo, vehicle type, make, model/year, color, registration plate, city, and service areas. Applicants can see their own application; authorised SAFAR admins can review it. Rejected applications can be corrected and resubmitted. Driver mode is available only after approval, and the database rejects approvals that do not have all required photos and a service area.

Verification images are stored in the private `safar-driver-verification` Supabase Storage bucket. Applicants can upload only their own four fixed document paths. SAFAR admins can view pending documents through short-lived signed URLs. Never make this bucket public or put a Supabase service-role key in the app.

## Passenger contact with an assigned driver

Run `supabase/migrations/20261121000000_safar_driver_whatsapp_contact.sql` in the SAFAR project's SQL Editor. It adds a single contact RPC; existing table access policies stay intact. Only the passenger who owns an accepted ride can read that ride's approved driver's name and phone. Open, cancelled, and completed rides, other passengers, and unauthenticated callers do not receive contact details. The function never returns identity documents or CNIC/licence numbers.

The accepted ride card shows **Contact driver on WhatsApp** after the contact loads. It opens a `wa.me` chat with a pickup/destination draft; the passenger presses Send in WhatsApp. The driver's registration phone must be registered on WhatsApp. New applications validate the number and save it in international format; existing Pakistani `03xx` numbers are normalized when opening the chat. WhatsApp account availability cannot be verified by a click-to-chat link. Reload / refresh contact if a network request fails.

Check the phone formatting and ride-state guards with `node --test scripts/driver-contact.test.mjs` on Node 24.

To give an account access to the Admin verification screen, first sign up with that account, then run the admin promotion SQL above in the SAFAR Supabase SQL Editor. The SAFAR home screen will show the admin entry after the account reloads. The admin can inspect the four photos, CNIC and licence details, vehicle, and selected driving areas, then approve or reject with a note.

Set and publish a privacy notice and document retention policy before onboarding real drivers. Replaced files use the same private storage path; deleting an Auth account does not automatically remove its Storage files, so an admin must delete those files as part of account removal.

## Live ride matching

The live rides migration creates `ride_requests` and private driver presence records. It also adds the five ride classes: Bike, Mini, Car with AC, Cargo, and Rent a car. Passengers set pickup with GPS or a map pin, type a destination label and pin its exact point on the map, then send a fare offer. Matching verified drivers who are online and within 8 km receive the request over Supabase Realtime. Driver locations shown to passengers are rounded to roughly 100 m and expire if the driver's app stops updating for 60 seconds.

Driver location is shared only while the driver is online and SAFAR is open in the foreground. Background push notifications and background location tracking are not configured yet. Route alternatives currently use the public OSRM demo server; use a routing provider you operate or have permission to use before a public launch. Set `EXPO_PUBLIC_ROUTING_URL` to that server's OSRM-compatible base URL, then rebuild/restart the app.

Map tiles are served by OpenFreeMap and include map attribution. The Web map loads MapLibre GL JS from its official CDN; it needs internet access.

## Moving to Google Maps

The current app still uses OpenFreeMap/MapLibre with OSRM routes. Creating a Google API key alone does not switch these components to Google Maps.

For the browser app, select the Google Cloud project and link billing for a standard Maps Platform key, then enable **Maps JavaScript API** (map and driver markers), **Places API (New)** (shop/address autocomplete), and **Routes API** (Google route alternatives). Create a key under **Google Maps Platform > Keys & Credentials**, restrict it to these APIs, and add website restrictions for `http://127.0.0.1:8081/*`, `http://localhost:8081/*`, and the deployed website when available. A Google sign-in OAuth client ID/secret is different from a Maps API key.

Implementation then needs to replace `SafarMap.web.tsx` with the Google Maps JavaScript renderer, connect Places selections to pickup/destination coordinates, and replace OSRM route loading with the Google Routes library. Keep the existing Supabase driver matching and approval checks. Android and iOS builds need their platform SDKs and separately restricted keys. Street and shop coverage depends on Google's available data.

Official setup references: [Maps and key restrictions](https://developers.google.com/maps/documentation/javascript/get-api-key), [Places autocomplete](https://developers.google.com/maps/documentation/javascript/place-autocomplete-new), [Routes setup](https://developers.google.com/maps/documentation/javascript/routes/start).
