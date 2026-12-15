# LK Link Unlocker

Sequential link-unlocking platform. Vanilla HTML/CSS/JS frontend (GitHub Pages) + Firebase Auth, Firestore and Cloud Functions.

## Project structure

```
index.html            ← the whole frontend (public unlocker, login, admin dashboard) – routed by query string
admin.html            ← redirect → index.html?view=admin   (noindex)
login.html            ← redirect → index.html?view=login   (noindex)
404.html              ← friendly not-found page
public/robots.txt
functions/            ← Cloud Functions (trackEvent, grantAdminRole, deleteCampaign) + scripts/grant-admin.js
firestore.rules       ← security rules (deny by default)
firestore.indexes.json
firebase.json
vite.config.js, package.json
.github/workflows/deploy.yml   ← auto-deploy to GitHub Pages on push to main
```

URLs: public page `…/?page=slug` · privacy `…/?view=privacy` · admin `…/admin.html` (or `?view=admin`).

> The frontend is intentionally one self-contained `index.html` (HTML + CSS + ES modules, no framework). Firebase SDK modules load from Google's CDN.

## 1. Firebase setup

1. <https://console.firebase.google.com> → **Add project**. Upgrade to the **Blaze** plan (required for Cloud Functions; free quota is generous).
2. **Build → Authentication → Get started → Email/Password → Enable.** Do **not** build any public sign-up UI (there is none).
3. **Build → Firestore Database → Create database** (production mode, choose a region).
4. **Project settings → Your apps → Web app (`</>`)** → copy the config and paste it into `FIREBASE_CONFIG` at the top of the `<script type="module">` in `index.html`.
   If you deploy functions to a region other than `us-central1`, change `FUNCTIONS_REGION` in `index.html` **and** `REGION` in `functions/index.js`.
5. Authentication → Settings → **Authorized domains**: add `YOUR_USER.github.io` (or your custom domain).

### Deploy rules, indexes and functions
```bash
npm install -g firebase-tools
firebase login
firebase use --add            # choose your project
cd functions && npm install && cd ..
firebase deploy --only firestore:rules,firestore:indexes,functions
```
Optional but recommended – **TTL policies** (Firestore → Indexes → TTL) on field `expireAt` for collection groups `rateLimits`, `visitorEvents` and `dailyVisitors` so temporary data cleans itself up.

## 2. Create the first administrator

1. Firebase console → Authentication → **Users → Add user** (your email + a strong password).
2. Firebase console → Project settings → **Service accounts → Generate new private key**. Keep the JSON **private** (it is git-ignored; never put it in the frontend).
3. Run:
```bash
cd functions
export GOOGLE_APPLICATION_CREDENTIALS=/absolute/path/to/serviceAccountKey.json
node scripts/grant-admin.js you@example.com
```
4. Open `…/admin.html`, sign in. (If you were already signed in, sign out and in again so the new claim loads.)
More admins can later be added from **Account Settings → Add another administrator** (secure callable function).

## 3. GitHub repository & Pages

```bash
git init && git add . && git commit -m "LK Link Unlocker"
git branch -M main
git remote add origin https://github.com/YOUR_USER/YOUR_REPO.git
git push -u origin main
```
GitHub repo → **Settings → Pages → Build and deployment → Source: GitHub Actions**.
Each push to `main` runs `.github/workflows/deploy.yml` (Vite build → Pages). Vite uses `base: "./"` so it works under `https://USER.github.io/REPO/`.
Local dev: `npm install && npm run dev`.

## 4. Creating and publishing an unlocker page

1. Admin → **Create New Page**. Enter a title (slug is generated; it is permanent).
2. **Links** tab: add links (title, http/https URL, optional label, description, countdown). Reorder by drag-and-drop or arrows.
3. **Design** tab: choose a preset / customise, or leave it on the global design. A live preview updates as you type.
4. Set **Status → Published** and **Save page**. Share `https://USER.github.io/REPO/?page=your-slug`.
Unpublished pages return “not available” to visitors; admins can still preview them.
After every enabled link’s countdown completes, visitors see a **Link Unlocked** button for the last website. You can set a different final destination and button label in the page’s **Completion** settings.

## 5. Adding Adsterra (or other) ads

1. In Adsterra create an ad unit (e.g. Banner 300×250 / 728×90 / Native Banner) and copy its code.
2. Admin → **Advertisement Manager → Add placement**. The tool supports Smartlink (as a clearly labelled click-through), Popunder, Native/Responsive, Social Bar, custom HTML/JS, and common banner sizes. Paste the code, choose a position and scope. Popunder/Social Bar default to *Inline*; Adsterra `/1/` and `/14/` scripts are also detected automatically. Banner formats default to an isolated frame and use the height declared in `atOptions` or the selected size.
3. Activate it. Ads load only on public unlocker pages, labelled “Advertisement”, never in the admin. Per page you can switch ads off or exclude placements in the editor’s **Ads** tab.
4. If you use Adsterra's service-worker ad format, place its `sw.js` in `public/sw.js`. Published pages register it automatically; the built file is deployed at the site root.
If a placement reports “Advertisement unavailable,” check that the network script URL and zone are currently active. Follow your network’s policies: no auto-clicks, fake buttons, hidden redirects or layouts that provoke accidental clicks. Make sure your privacy policy mentions third-party ads.

## How unlocking & tracking work

* The countdown for a link starts **when the visitor clicks the button** (the destination opens in a new tab). Start timestamps are kept in `localStorage`, so progress survives refreshes and later visits in the same browser profile. Progress is not shared across devices or browser profiles. The next link never unlocks early.
* **Limitation:** browsers cannot verify what happens on another website. This is a transparent waiting period, not proof of engagement – the UI says so.
* If a pop-up is blocked, a manual “Open the link manually” link is offered and the countdown starts when it is clicked. The countdown continues if the destination tab is closed; visitors can reopen it while the timer runs. Browsers cannot reliably detect when another website’s tab closes.
* Analytics go through the `trackEvent` Cloud Function: input validation, published-page check, per-visitor and per-(salted, hashed) network rate limits, and Firestore **transactions** for counters. Raw IPs are not stored. “Unique visitors” are anonymous browser IDs (localStorage), not verified humans.
* Data model: `campaigns/{slug}`, `settings/global`, `advertisements/{id}`, `campaignStats/{slug}` (totals), `analytics/{slug_YYYY-MM-DD}` (daily), `visitorEvents/{id}`, `users/{uid}`; server-only: `rateLimits`, `campaigns/*/visitors`, `analytics/*/dailyVisitors`.

## Security notes
* Admin = custom claim `admin: true` set only via Admin SDK. Rules enforce it server-side; hiding buttons is not relied on.
* Public can read only *published* campaigns, global settings and *active* ads. Stats/events are admin-read-only and function-write-only.
* Ad code is trusted admin input; it is rendered only on public pages (sandboxed iframe by default).
* The Firebase web config is public by design; protection comes from rules + claims. Consider enabling **App Check** for the `trackEvent` function.

## Testing checklist
- [ ] Open `?page=demo` before configuring Firebase – demo works (no tracking).
- [ ] After setup: sign in at `admin.html`; non-admin accounts get “Access denied”; wrong password shows an error; password reset email arrives.
- [ ] Create a page with 3 links (different countdowns); preview updates live; invalid URLs are rejected.
- [ ] Publish → open public URL in a private window: only link 1 is ready; click opens a new tab and starts the countdown; link 2 slides open after it ends.
- [ ] Refresh during a countdown – it continues; switch tabs – it stays accurate; block pop-ups – manual link appears.
- [ ] Finish all links – completion card shows; progress bar 100%.
- [ ] Unpublish → public URL shows “not available”; admin still previews.
- [ ] Duplicate, copy URL, search/filter/sort/paginate, delete (confirm dialog) work.
- [ ] Add a global ad and a page-specific ad; verify they appear only on public pages in the chosen positions; disable one.
- [ ] Dashboard/Analytics numbers increase after visits, clicks and completions (a few seconds delay); a second visit from the same browser doesn’t raise unique visitors.
- [ ] Design presets, global design and per-page override apply; mobile layout (≈390px) looks right.
- [ ] Try writing to Firestore from a non-admin (rules emulator / console) – denied.
