# AY Events & Programmes — Updated Testing & Verification Guide

## 1. Environment & Local Setup

### 1.1 `.dev.vars`
Create `.dev.vars` in the project root (never commit it):

```ini
SUPER_ADMIN_EMAIL=superadmin@aytest.local
BETTER_AUTH_SECRET=local-dev-better-auth-secret-change-me-32chars
TOKEN_SECRET=local-dev-hmac-token-secret-change-me-32chars
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
BREVO_API_KEY=
VAPID_PUBLIC_KEY=BKzcZmWl7ESOZ1qiRCupVi2JOeZwqOaoLW1EAfWaO9SXOf8cfrKhE3fiK2C33OARNX_VaU_FzpZ35OXuH15Mhy0
VAPID_PRIVATE_KEY=
# Cloudflare's always-pass Turnstile test secret for local registration & find-ticket tests:
TURNSTILE_SECRET=1x0000000000000000000000000000000AA
```

> **Note:** With the `isLocalDev` bypass in `src/worker/index.ts`, `src/worker/routes/registration.ts`, and `src/worker/routes/tickets.ts`, OTP, guest registration, and Find My Ticket also work offline on `localhost` / `127.0.0.1` without calling `challenges.cloudflare.com`. In addition, temporarily use Cloudflare's always-pass test site key 1x00000000000000000000AA when testing locally (and restore the real one before deploying).

### 1.2 Build & Reset Workflow (Important Order)
Because `CatalogueDO` caches the catalogue in memory and Durable Object SQLite, and `wrangler dev` serves `./dist` for static assets:

1. **Stop** `wrangler dev` (`Ctrl+C`) if it is running.
2. **Build** the frontend (needed for `/e/:slugCode` OG tag tests and UI):
   ```bash
   npm run build
   ```
3. **Reset & seed** D1 + clear `.wrangler/state/v3`:
   ```bash
   node scripts/reset-seed.mjs
   ```
4. **Start** the Worker with cron testing enabled:
   ```bash
   npx wrangler dev --test-scheduled
   ```

---

## 2. Automated API Verification (`scripts/verify-api.mjs`)

Run in a second terminal while `wrangler dev` is running:

```bash
node scripts/verify-api.mjs
```

It verifies:
- `GET /api/catalogue` returns `200` with `ETag`, and `If-None-Match` returns `304`.
- Draft (`DRFT01`), hidden (`HIDN01`), and >90-day past (`PAST01`) events are excluded from the catalogue; cancelled (`CANC01`) is included.
- `GET /api/events/past` returns `PAST01`.
- `LAST01` starts with `placesLeft: 1` (pre-flight check).
- Guest registering >1 person is rejected (`400`).
- **Concurrent last-spot race:** two simultaneous `POST /api/events/LAST01/registrations` calls yield one `201` and one `409 EVENT_FULL`.
- **Idempotency replay:** retrying the winner's `Idempotency-Key` returns `200` (`replayed: true`) with the same `submissionId`.
- **QR token scope:** `viewToken` can `GET /api/tickets/:token`, but gets `403` on `/cancel` and `/proof`.
- **Auth & file guards:** `MEMB01` returns `401` for guests; `/api/files/receipt%2F...` returns `403`; `/e/:slugCode` injects OG tags for published events and hides them for hidden events.

> After `verify-api.mjs` passes, `LAST01` will be full (`3/3`). If you want `1` spot left again for manual UI testing, stop `wrangler dev`, run `node scripts/reset-seed.mjs`, and restart `npx wrangler dev --test-scheduled`.

---

## 3. Seeded Accounts & Events Reference

### Accounts (OTP prints in `wrangler dev` terminal as `[DEV OTP] <email> -> <code>`)

| Email | Role / State | Primary Use |
| --- | --- | --- |
| `superadmin@aytest.local` | Super Admin | Assign/remove Mission Admins, full `/admin` |
| `missionadmin@aytest.local` | Mission Admin (`Abuja West Nigeria Mission`) | Mission/Union/Division/GC events, Units, Categories, Hide/Unhide, Audit, Usage, Orphaned Zuba Church |
| `zonal@aytest.local` | Zonal Leader (`Gwagwalada Zone`) | Zonal events (`MEMB01`) |
| `district@aytest.local` | District Leader (`Gwagwalada Central District`) | District events (`LAST01`, `CLSH01`), Church Leader assignment |
| `church.a@aytest.local` | Church Leader (`Gwagwalada Central SDA Church`) | `FREE01`, `AYWK01`, `CHUA01`, `DRFT01` |
| `church.b@aytest.local` | Church Leader (`Dagiri SDA Church`) | Cross-unit isolation checks, `HIDN01` |
| `multi@aytest.local` | Church Leader (`Lugbe Phase 1`) + District Leader (`Lugbe District`) | "Publishing as" unit selector |
| `member@aytest.local` | Member (no leader role) | Self/group reg, `AYxx-PEND01` (pending), `AYxx-SERS01` (series) |
| `newuser@aytest.local` | Incomplete profile | First-time 18+ & consent onboarding, account deletion |
| `invited.leader@aytest.local` | Pending invite (`inv-test-token-1234`) | Sign in via `/sign-in?invite=inv-test-token-1234` |

### Key Seeded Events

| Code | Title | Unit | Purpose |
| --- | --- | --- | --- |
| `FREE01` | Pathfinder Investiture Day | Gwagwalada Central Church | Free public reg, guest/member/group, under-18 guardian |
| `LAST01` | District Leadership Clinic | Gwagwalada Central District | Capacity `3`, `2` seeded -> `1` spot left |
| `CAMP26` | AWNM Youth Camp Meeting | Abuja West Nigeria Mission | Paid (₦2,500), 48h hold, pending/duplicate `txRef`/expired states |
| `AYWK01` | Weekly Saturday AY Programme | Gwagwalada Central Church | Weekly series with 1 moved Sunday, 1 cancelled Sat, 1 live reg |
| `CLSH01` | Gwagwalada District Youth Rally | Gwagwalada Central District | Clash target for Church A |
| `CHUA01` | Church A Youth Choir Rehearsal | Gwagwalada Central Church | Non-clash test for Church B & boundary test |
| `MEMB01` | Zonal Online Week of Prayer | Gwagwalada Zone | Members-only, online-only |
| `LEDR01` | Mission AY Leaders Council | Abuja West Nigeria Mission | Leaders-only |
| `ALLD01` | Global Youth Day | Northern Nigeria Union | All-day event |
| `GCTZ01` | GC Global Youth Townhall | General Conference | Custom timezone (`America/New_York`) dual-time display |
| `DRFT01` | Youth Sports Day (Draft) | Gwagwalada Central Church | Draft visibility & deletion |
| `HIDN01` | Dagiri Youth Retreat (Hidden) | Dagiri Church | Hidden event behaviour |
| `CANC01` | Lugbe Youth Summit | Lugbe District | Cancelled event label |
| `ORPH01` | Zuba Orphaned-Unit Fellowship | Zuba Church (no leader) | Mission Admin orphaned-unit access |
| `PAST01` | Historical Mission Camporee | Abuja West Nigeria Mission | >90 days old (`Include past` pagination) |

---

## 4. Manual UI & Acceptance Checklist

Test in Chrome DevTools at **360 × 800** (mobile) and **≥ 768 px** (desktop).

### Phase 1: Sign-In, Profiles & Invitations
1. Open `/sign-in`: verify Google button is primary (when configured), email OTP shows spam tip, 5 wrong OTP attempts lock out, and requesting another code within 60s is rate-limited.
2. Sign in as `newuser@aytest.local`: verify `/me` requires Full Name, Phone (`+234...`), District, Church (or *"My church is not listed"*), **18+ confirmation**, and unticked **Privacy consent**. Verify email is read-only.
3. Open `/sign-in?invite=inv-test-token-1234` and sign in as `invited.leader@aytest.local` -> verify **Manage** tab appears for `Kubwa Phase 4 SDA Church`.

### Phase 2: Calendar & Feed Filtering (`/`)
1. **Signed out:** verify GC/Division/Union/Mission events show; local church events do not until added via **Add units** (persists across reload).
2. **Signed in as `member@aytest.local`:** verify church, district, zone, and Mission+ events show automatically.
3. **Signed in as `district@aytest.local`:** toggle **"Include units under mine"** -> Dagiri and Zuba events appear.
4. **Responsive views:** at `360px`, verify custom Month (max 3 dots then `+`), Week (7-day strip + list), and Agenda (60-day batches) with zero horizontal scroll. At `≥ 768px`, verify FullCalendar lazy-loads and navigation switches to a side rail.

### Phase 3: Discovery & Past Events (`/discover`)
1. Search `"pathfinder"` -> matches `FREE01`.
2. Filter by Category, State, Zone/District (`Gwagwalada Zone` includes sub-units), and Organiser (exact unit only).
3. Verify `AYWK01` appears **once** with its next non-cancelled date (the moved Sunday).
4. Toggle **"Include past"** -> loads `PAST01` via `/api/events/past`.
5. Search nonsense text -> verify **Clear filters** resets results.

### Phase 4: Event Page, Export & Sharing (`/e/:slugCode`)
1. On `FREE01`: test **"Open in Maps"**, Call/WhatsApp links, and external link `rel="noopener noreferrer"`.
2. On `GCTZ01`: verify both `America/New_York` and `Africa/Lagos` times display.
3. On `AYWK01`: click **Add to calendar** -> test **This date** vs **Whole series** `.ics` download (`TZID=Africa/Lagos`, `RRULE` with `WKST=SU`, `EXDATE`, `RECURRENCE-ID`) and confirm the export notice is shown.
4. Toggle **Remind me** as guest and as member.

### Phase 5: Registration (`/register/:code`)
1. **Guest free (`FREE01`):** register an under-18 (`Pathfinder`) -> verify guardian name, phone, and consent are required; confirm instant `Confirmed` ticket, `AYxx-XXXXXX`, QR code, **"Save as image"**, and `/m/{token}` link.
2. **Capacity & Group (`LAST01`):** signed in as `member@aytest.local`, try a **group of 2** -> rejected whole (`EVENT_FULL`). Register **1 person** -> succeeds, places left becomes `0` ("Full").
3. **Duplicate check:** re-register same name + phone/email on `FREE01` -> rejected (`409`).
4. **Eligibility:** `MEMB01` requires sign-in; `LEDR01` rejects `member@aytest.local` (`403`) and accepts `church.a@aytest.local`.

### Phase 6: Tickets, QR Scope & Find My Ticket
1. Open QR target `/t/{viewToken}`: verify **NOT YET CONFIRMED** badge on `AYxx-PEND01`, "Last checked" timestamp, and **no** proof-upload or cancel actions.
2. Open `/find-ticket` (signed out): enter `AYxx-PEND01` + `member@aytest.local` -> allows proof upload, **not** cancellation.
3. Open a guest `/m/{token}` while signed in as `member@aytest.local` -> click **"Add to my account"** and confirm it appears in `/tickets`.

### Phase 7: Payments & Organiser Review (`/manage/events/ev-paid-camp/registrations`)
1. As `member@aytest.local` on `/tickets`, open `AYxx-PEND01`: check bank details, Copy button, payment ref, hold countdown, and upload proof (sender name + JPEG/PDF or `txRef`) -> status becomes `Proof submitted`.
2. Check `AYxx-EXPR01` via `/find-ticket` -> shows `Expired`, proof upload blocked.
3. As `missionadmin@aytest.local`, open `/manage/events/ev-paid-camp/registrations`:
   - Verify bank-statement warning banner and **duplicate `txRef` warning** on `AYxx-PRUF01` / `AYxx-PRUF02` (`NIP-99887766`).
   - Test **Approve**, **Reject** (requires reason -> fresh hold), **Confirm without proof** (requires note), **Undo**, **Reinstate** (on `AYxx-EXPR01`), and **Download CSV** (UTF-8 BOM, `234 ...` phone formatting).

### Phase 8: Leader Publishing, Clashes & Series Edits (`/manage`)
1. **Cross-unit isolation:** as `church.b@aytest.local`, verify `ev-free-pub` is inaccessible in UI and `PUT /api/manage/events/ev-free-pub` returns `403`.
2. **Optimistic locking:** open the same event in 2 tabs as `church.a@aytest.local`, save Tab 1, then save Tab 2 -> refused with *"changed by someone else"*.
3. **Clash detection:**
   - Church A overlapping `CLSH01` -> direct clash warning; **Publish anyway** logs `clash_override` in Audit Log.
   - Church B overlapping `CHUA01` -> **No clash**.
   - Church A starting at `CHUA01` end time -> **No clash**.
   - Mission Admin multi-day event overlapping weekly Saturday AY -> summarised below-unit clash (expandable) + leader overlap notice.
4. **Series split & exceptions (`ev-weekly-ay`):**
   - Cancel one date -> registrant `member@aytest.local` gets alert in `/alerts`; other dates unchanged.
   - Try **"This and following"** moving weekday before `satPlus2` (`AYxx-SERS01`) -> blocked until that date is cancelled.
   - Run **"This and following"** preserving `satPlus2` -> splits series, keeps `/e/weekly-ay-programme-AYWK01`, migrates `AYxx-SERS01`.

### Phase 9: Leaders & Admin (`/manage/leaders`, `/admin`)
1. As `district@aytest.local`: assign/remove Church Leaders only in `Gwagwalada Central District`.
2. As `missionadmin@aytest.local`:
   - Manage `ev-orphan` registrations (`Zuba SDA Church`) -> logged in Audit Log.
   - Test **Units** (add/deactivate, CSV import), **Categories** (rename/recolour), **Hide/Unhide** `FREE01`, **Audit Log**, and **Usage Panel**.
   - Verify only `superadmin@aytest.local` can assign/remove `mission_admin`.

### Phase 10: Cron, Offline & Account Deletion
1. **Cron (`SenderDO`):**
   ```bash
   curl "http://127.0.0.1:8787/__scheduled?cron=*%2F5+*+*+*+*"
   ```
   Verify expired holds (`AYxx-EXPR01`) transition to `expired` in D1 and queued emails/reminders process without duplicates.
2. **Offline mode:** load `/` and `/tickets` online, switch DevTools Network to **Offline**, reload -> `"Offline. Last updated ..."` banner appears; Calendar, Discover, cached event pages, and saved tickets/QR codes still work; submitting a form keeps unsent values on screen.
3. **Account deletion:** as `newuser@aytest.local`, register for `FREE01`, then delete account in `/me` -> preview lists future registration, deletion cancels future regs, anonymises past regs, removes roles, and preserves unit events.