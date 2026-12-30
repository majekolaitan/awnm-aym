# Setup & Run Guide — AY Events & Programmes (AWNM)

This guide covers everything needed before running the app locally or deploying to Cloudflare Workers.

---

## 1. Prerequisites

- **Node.js** 20+ and **npm**
- A **Cloudflare** account (free plan — no payment card required)
- A **Google Cloud** project (for Google Sign-In)
- A **Brevo** account (free plan — 300 emails/day, for 6-digit email codes and transactional emails)
- A **Cloudflare Turnstile** site & secret key (free)
- **VAPID keys** for Web Push notifications

---

## 2. Install Dependencies

From the project root:

```bash
npm install
```

> **Note:** All packages in `package.json` are pinned to exact versions. If `npm install` reports a peer-dependency mismatch between `better-auth` (`1.7.32`) and `@better-auth/drizzle-adapter` (`1.7.31`), you can align `@better-auth/drizzle-adapter` to `1.7.32` or pass `--legacy-peer-deps`.

---

## 3. Configure External Services

### 3.1 Cloudflare D1 & Workers KV
Log in to Wrangler and create the database and KV namespace:

```bash
npx wrangler login
npx wrangler d1 create ay-events-db
npx wrangler kv namespace create FILES
```

Copy the returned `database_id` and KV `id` into `wrangler.jsonc`:
- `d1_databases[0].database_id`
- `kv_namespaces[0].id`

### 3.2 Google OAuth (Sign-In)
1. Open [Google Cloud Console](https://console.cloud.google.com/) → **APIs & Services** → **Credentials**.
2. Create an **OAuth 2.0 Client ID** (Web application).
3. Set **User type** to **External** and publish status to **In production** (scopes: `openid`, `email`, `profile`).
4. Add authorized redirect URIs:
   - Local: `http://localhost:8787/api/auth/callback/google`
   - Production: `https://ay-events.<your-subdomain>.workers.dev/api/auth/callback/google`
5. Put the Client ID in `wrangler.jsonc` (`GOOGLE_CLIENT_ID`) and keep the Client Secret for `wrangler secret put`.

### 3.3 Brevo (Email)
1. Create a Brevo account using the Mission email address and get it approved for sending.
2. Verify the Mission sender email in Brevo.
3. Under **Security → Authorized IPs**, turn **OFF** "Block unknown IP addresses" (Cloudflare Workers do not have static IPs).
4. Create an API key for `BREVO_API_KEY`.

### 3.4 Cloudflare Turnstile (Bot Check)
1. In the Cloudflare Dashboard → **Turnstile** → **Add site**.
2. Add `localhost` (for local dev) and `ay-events.<your-subdomain>.workers.dev`.
3. Put the **Site Key** in `wrangler.jsonc` (`TURNSTILE_SITE_KEY`) and save the **Secret Key** for `TURNSTILE_SECRET`.

### 3.5 VAPID Keys (Web Push)
Generate a VAPID keypair (for example with `npx web-push generate-vapid-keys`):
- Put the **Public Key** in `wrangler.jsonc` (`VAPID_PUBLIC_KEY`).
- Save the **Private Key** for `VAPID_PRIVATE_KEY`.

---

## 4. Update `wrangler.jsonc` & Launch Inputs

In `wrangler.jsonc`, replace the placeholder values under `vars`:
- `MISSION_EMAIL`: Mission Gmail/email used as sender & reply-to
- `PRIVACY_CONTACT_NAME`, `PRIVACY_CONTACT_EMAIL`, `PRIVACY_CONTACT_PHONE`: NDPA 2023 privacy contact
- `TURNSTILE_SITE_KEY`, `GOOGLE_CLIENT_ID`, `VAPID_PUBLIC_KEY`, `VAPID_SUBJECT`

In `migrations/0001_initial.sql` (or via the `/admin` screen after launch), verify the top-level unit names (`unit-gc`, `unit-division`, `unit-union`, `unit-mission`).

---

## 5. Set Secrets

### Local Development (`.dev.vars`)
Create a `.dev.vars` file in the project root (never commit this file):

```env
SUPER_ADMIN_EMAIL=your-super-admin@example.com
BETTER_AUTH_SECRET=replace-with-32-plus-char-random-string
TOKEN_SECRET=replace-with-32-plus-char-random-string
GOOGLE_CLIENT_SECRET=your-google-client-secret
BREVO_API_KEY=your-brevo-api-key
VAPID_PRIVATE_KEY=your-vapid-private-key
TURNSTILE_SECRET=your-turnstile-secret
```

### Production (Cloudflare)
Set each secret on the Worker:

```bash
npx wrangler secret put SUPER_ADMIN_EMAIL
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put TOKEN_SECRET
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put BREVO_API_KEY
npx wrangler secret put VAPID_PRIVATE_KEY
npx wrangler secret put TURNSTILE_SECRET
```

---

## 6. Apply Database Migrations

Apply the D1 schema locally:

```bash
npm run db:migrate:local
```

For production:

```bash
npm run db:migrate:remote
```

---

## 7. Run Locally

1. **Typecheck:**
   ```bash
   npm run typecheck
   ```
2. **Build the Preact PWA:**
   ```bash
   npm run build
   ```
3. **Start the Worker + static assets locally:**
   ```bash
   npm run dev:worker
   ```
   Open `http://localhost:8787`.

> For fast frontend-only iteration with HMR, you can run `npm run dev` (Vite on `http://localhost:5173`, proxying `/api` to `http://localhost:8787`) alongside `npm run dev:worker`.

---

## 8. Deploy to Production

1. Rasterize PNG app icons (`192x192`, `512x512`, `maskable 512x512`, `180x180` Apple touch, and `1200x630` OG share image) into `public/icons/` and update `public/manifest.webmanifest` / `index.html` if needed.
2. Build and deploy:
   ```bash
   npm run deploy
   ```
3. Sign in with `SUPER_ADMIN_EMAIL`, complete your profile, and open `/admin` to:
   - Import zones, districts, and churches from your `zone,district,church` CSV.
   - Assign the first Mission admins in `/manage/leaders`.
