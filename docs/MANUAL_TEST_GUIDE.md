# Manual Testing Guide — AY Events & Programmes

Use this guide to test the app locally in a browser (desktop and mobile viewport) against the Product & Technical Specification v1.1 and Styling System v1.0.

---

## 1. Local Setup & Seeding

1. **Apply local D1 migrations:**
   ```bash
   npm run db:migrate:local
   ```
2. **Seed sample units, users, leaders, and events:**
   ```bash
   npm run db:seed:local
   ```
3. **Start the Worker API and Vite dev server** (in two terminals):
   ```bash
   npm run dev:worker
   ```
   ```bash
   npm run dev
   ```
4. Open `http://localhost:5173` in your browser.

---

## 2. Signing In Locally

- **Super Admin:** Check `.dev.vars` for `SUPER_ADMIN_EMAIL` (or sign in with that email).
- **Seeded accounts** (created by `scripts/seed-local.sql`):
  - `admin@awnm.test` — Mission Admin
  - `district@awnm.test` — Kubwa District Leader
  - `member@awnm.test` — Regular Member (Kubwa Central)
- If Brevo is not configured locally, check the Worker terminal output or use Google sign-in if configured in `.dev.vars`.

---

## 3. Manual Test Checklist

### A. Calendar Rendering (Mobile `< 768px` & Desktop `>= 768px`)
1. **Desktop (`>= 768px`):**
   - Open `/` at `1280×800`.
   - Confirm FullCalendar renders with borders, readable text, and **Saturday** column highlighted in Sabbath gold (`#FFF3D1` light / `#2F2815` dark).
   - Switch between **Month**, **Week**, and **Agenda** tabs; confirm Week view renders a time grid and previous/next buttons shift by 7 days.
   - Click a day or event; confirm the right-hand side panel updates with that day's events.
2. **Mobile (`360×800` and `320×568`):**
   - Confirm no horizontal scrolling.
   - Confirm **Month** view shows a 7-column grid with Sunday first, **Saturday column gold from header to last row**, category dots (up to 3 + `+`), and selected day's events below.
   - Switch to **Week** view; confirm 7-day strip has gold Saturday, category dots, and 7-day prev/next navigation.
   - Switch OS/DevTools to **Dark mode**; confirm contrast and Saturday gold remain legible.

### B. Discovery & Filtering (`/discover`)
1. Search `"Kubwa"` or `"Camp"` — confirm results update as you type.
2. Test **Category**, **State**, **Town**, **Zone/District**, and **Organiser** filter sheets; confirm active chips show the selected name (or count when multiple).
3. Test **Date** -> **Custom range** (> 186 days shows validation error).
4. Toggle **Include past** and **Clear filters**.

### C. Event Page & Export (`/e/{slug}-{code}`)
1. Open **Weekly AY Programme** (`AY27WK`).
   - Confirm recurrence summary ("Every Saturday") and exception date (`2027-01-23` at `5:00 pm`).
   - Test **Add to calendar** (`.ics` download and Google Calendar link) and **Share**.
   - Test **Remind me** (follow/unfollow).

### D. Registration, Group & Tickets (`/register/{code}`)
1. **Guest free registration:** Register on **Kubwa District Youth Rally** (`RLY27K`) without signing in. Confirm ticket card + QR code renders and **Save as image** downloads a light-theme PNG.
2. **Paid registration:** Register on **Mission Youth Camp Meeting 2027** (`CMP27A`, ₦2,500).
   - Confirm **Pending payment** status, `NOT YET CONFIRMED` band, bank details, and hold expiry.
   - Open `/m/{token}` -> submit sender name + transaction reference/receipt -> status becomes **Proof submitted**.
3. **Group registration (signed in as `member@awnm.test`):**
   - Register a group of 2+ people (include an under-18 Pathfinder with guardian details).
   - Confirm collapsible attendee cards work.
   - On `/m/{token}`, test **Cancel [attendee]** for one person and confirm unpaid `totalDueKobo` recalculates.
4. **Find my ticket (`/find-ticket`):** Look up a guest ticket using registration number + phone/email.

### E. Leader Management (`/manage`)
1. Sign in as `district@awnm.test`.
2. **Create/Edit Event:**
   - Save a draft, then test **Delete draft**.
   - Test **Monthly** recurrence inputs (`monthly_date` / `monthly_nth`).
   - Publish a Saturday afternoon event that overlaps `Weekly AY Programme` -> confirm **Clash warning** appears with `Change date` and `Publish anyway`.
   - On a published series, switch between **Whole series**, **This occurrence only** (edit or cancel single date), and **This and following** (split series).
3. **Registrations (`/manage/events/{id}/registrations`):**
   - Confirm card layout on mobile and **table layout from `768px`**.
   - Filter by status, search by name/number, download **CSV**, and test **Approve** / **Reject** (requires note) / **Undo** / **Cancel**.
4. **Leaders (`/manage/leaders`):** Invite a church leader, copy/WhatsApp link, revoke an invitation, and remove a leader (with confirmation dialog).

### F. Mission Admin (`/admin`)
1. Sign in as `admin@awnm.test`.
2. Check **Usage** meters, **Units** (Add unit, Edit unit, Import CSV, Deactivate/Activate), **Categories** (Add, Edit name/colour/active), and **Audit log**.
3. On an event editor, test **Hide event** / **Unhide event**.

### G. Offline & PWA
1. Toggle **Offline** in DevTools Network tab.
2. Confirm the `Offline. Last updated ...` banner appears, and Calendar, Discover, cached Event pages, and saved Tickets (with QR codes) still open.
