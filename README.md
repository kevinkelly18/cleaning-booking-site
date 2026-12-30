# Kristally Klean website

Three parts, each with its own sign-in:

| Who | Page | What they can do |
|---|---|---|
| **Customers** | `index.html` (book) and `my.html` (My bookings) | Book a cleaning with no account. Later, sign in with just their email to see upcoming and past cleanings and ask to cancel or change one. They never see anyone else's data. |
| **Cleaners** | `team.html` | See only the jobs they're assigned to (address, entry notes, call/text/directions), mark jobs done, clock in and out, and see their own hours and pay. |
| **Owner / office** | `admin.html` | Everything: schedule, clients, team, pay, payments, Money reports, settings, and who has access. |

Give a cleaner access in the owner dashboard: **Team & Time → their name → Edit → Team app email**.
Office/co-owner access: **Team & Time → Staff access → Give access**.

It runs on two free services:

- **Firebase** (Google) holds the data and handles staff sign-in. The free "Spark" plan is plenty for a small business.
- **GitHub Pages** hosts the website for free.

## One-time setup (about 20 minutes)

### 1. Create the Firebase project
1. Go to <https://console.firebase.google.com> and sign in with your Google account.
2. **Create a project** → name it (e.g. `sparkle-cleaning`) → you can turn Google Analytics off → **Create**.
3. On the project home page click the **Web** icon (`</>`) to add a web app. Give it a nickname, leave "Firebase Hosting" unticked, click **Register app**.
4. You'll see a block of code with `const firebaseConfig = { apiKey: ..., authDomain: ..., projectId: ..., appId: ... }`. Copy those four values into **`js/config.js`** in this repository (replace the `PASTE_...` text). These values are safe to be public.

### 2. Turn on the database
1. In the left menu: **Build → Firestore Database → Create database**.
2. Pick a location close to you, choose **Start in production mode**, click **Create**.
3. Open the **Rules** tab, delete what's there, paste the whole contents of **`firestore.rules`** from this repository, and click **Publish**. Do this again whenever `firestore.rules` changes.

### 3. Turn on staff sign-in
1. **Build → Authentication → Get started → Sign-in method → Google → Enable**, choose your support email, **Save**.
2. Also on **Sign-in method**: **Add new provider → Email/Password**, turn on **Email link (passwordless sign-in)**, **Save**. This lets staff with Hotmail, Outlook, Yahoo or other non-Google emails sign in with a link sent to their inbox.
3. Still in Authentication, open **Settings → Authorized domains → Add domain** and add `YOUR-GITHUB-USERNAME.github.io`.

### 4. Make yourself the owner
1. **Firestore Database → Data → Start collection**. Collection ID: `staff`.
2. Document ID: **the owner's email address in lowercase** (e.g. `you@gmail.com` or `you@hotmail.com`). Gmail addresses sign in with Google; any other email signs in with an emailed link.
3. Add a field: name `role`, type string, value `owner`. **Save**.

You only do this once. After that you add staff from inside the app (Team & Time → Staff access).

### 5. Publish the website
1. In this GitHub repository: **Settings → Pages**.
2. Under "Build and deployment", Source: **Deploy from a branch**, Branch: **main**, folder **/(root)** → **Save**.
3. After a minute your site is live at `https://YOUR-GITHUB-USERNAME.github.io/REPOSITORY-NAME/`.
   - Customers book at that address.
   - You sign in at `.../admin.html`.

### 6. Fill in your business details
Sign in to `admin.html`, then:
1. **Settings** (next to the business name): name, phone, email, service area, booking hours, travel time between jobs, how much notice customers must give, and your **services with hours and starting prices**.
2. **Team & Time → Add team member** for each cleaner, with the days and hours they work. Only their first name is shown to customers.
3. **Open online booking:** the public calendar stays closed (call/text/email fallback card) until at least one cleaner is published. In **Team & Time**, add each cleaner (or open their name → Edit), tick the days they work, set their available hours, make sure **Currently working for us** is ticked, and Save. Saving syncs them to the public site (first name and hours only). Reload the booking site — services, days, times, and cleaners should now be selectable. If the fallback card still shows, no cleaner is active yet.
4. Make a test booking with a clearly labelled name (for example "Test — please ignore"). It appears at the top of **Today** under "New online bookings". Click **Confirm** (adds them as a client) or **Decline** (frees the time), then delete the test client/job so it does not skew your numbers.

## Using your own domain (optional)
Buy a domain (e.g. from Namecheap or Cloudflare), then follow GitHub's guide: Settings → Pages → Custom domain. Add the same domain under Firebase Authentication → Authorized domains.

## Analytics and Search Console (optional, off by default)

Nothing is tracked until the owner fills these in. Both live in **`js/config.js`**:

- **Google Analytics 4:** create a GA4 property for the site, copy its measurement ID (looks like `G-XXXXXXXXXX`), and set `window.GA_MEASUREMENT_ID` to it. The public page then loads Google's tag; leave it empty (`""`) for no tracking at all.
- **Google Search Console:** add the site as a URL-prefix property, choose the **HTML tag** verification method, and copy only the `content="..."` token into `window.GOOGLE_SITE_VERIFICATION`. The page adds the verification meta tag when it is set. Then submit `sitemap.xml` in Search Console.

After changing `js/config.js`, publish the site again and check the live page.

## Good to know
- **Privacy:** customers can only see business info, cleaners' first names and which times are taken. They can't see other customers, bookings, pay rates or timesheets. Only people on your staff list can.
- **Spam:** anyone with the link can make a booking, the same as any online booking form. You confirm every online booking before it counts, and declining one frees the time. If spam becomes a problem, Firebase App Check (reCAPTCHA) can be added.
- **Notifications:** the dashboard shows new bookings live while it's open, and the **Today** tab can turn on browser notifications for new online bookings while that page stays open in the browser. It still doesn't send texts or emails, and nothing alerts you when the dashboard is closed — check **Today** each morning. A Firebase "Trigger Email" extension or a Zapier hookup can add email alerts later (needs the paid Blaze plan for extensions).
- **Lead source:** the booking form asks "How did you hear about us?" (optional). The answer shows on the new online booking and is saved on the client record when you confirm, so you can see whether Google, referrals, or anything else is bringing people in.
- **Review asks:** the **Today** tab lists recent finished-and-paid clients with a one-tap text that thanks them, links the Google review page (set in `js/config.js`), and asks for referrals. Tapping marks the job as asked so nobody gets asked twice by accident. Reviews only appear on the public site once real ones are added — never invent them.
- **Homepage reviews:** the public Reviews section stays hidden until a real review exists. Add, edit, or remove reviews on **Today → Homepage reviews**. That saves only the `reviews` list on `public/settings` and leaves the other business settings alone. You can also add real reviews in `js/config.js` under `window.SITE_REVIEWS`. Optional fields are area, date, and stars (1 to 5, only if the customer actually gave a rating). Never add sample or placeholder reviews.
- **Backup:** **Money → Download full backup (JSON)** saves clients, team, jobs, time entries, and business settings in one file. It contains personal data (names, addresses, entry notes) — store it somewhere private and never email it around. Do this monthly, and before any big change. (The dashboard loads the most recent 1,000 jobs and time entries, so the backup covers what is loaded.)
- **Money numbers:** "Business keeps" is finished-job revenue minus cleaner pay only. Supplies, travel, fees, and tax are not subtracted, so it is not profit.
- **Payments** aren't collected online; prices are estimates you confirm.

## For developers
Plain HTML/JS, no build step. Firebase SDK files are in `vendor/`.

```
npm install
npm test        # booking math + security-rule tests (needs Java for the Firestore emulator)
npm run e2e     # browser test of the full booking flow (needs Playwright)
```
Open either page with `?emulator` to point it at local emulators (`npx firebase emulators:start --project demo-crew`).
