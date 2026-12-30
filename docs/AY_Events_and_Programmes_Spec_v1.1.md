# AY Events & Programmes: Product and Technical Specification

Adventist Youth Ministries, Abuja West Nigeria Mission · Version 1.1, final for build · 29 December 2026

## 1. Scope and conventions

Release 1 is a mobile-first, installable web app (PWA) for Youth Events and Programmes, with offline viewing, run at zero cost.

**In scope:** public calendar and discovery; publishing by Mission, Zone, District and local church leaders (plus Union, Division and General Conference entries); recurring programmes; clash warnings; individual, guest and group registration; manual bank-transfer confirmation; tickets; reminders and notifications; offline viewing; calendar export; sharing; leader role management.

**Out of scope:** payment gateways and in-app refunds, attendance check-in, membership records, fee tiers and discounts, waiting lists, custom registration questions, approval workflows, SMS or WhatsApp messaging services, calendar subscription feeds, native apps, languages other than English.

**Conventions**

- Every statement of behaviour here is a release requirement. Anything not described is out of scope.
- Times are West Africa Time (Africa/Lagos, UTC+1), written like “Sat 9 Jan 2027, 4:00 pm”. Money is naira, stored as whole kobo.
- A **member** is a signed-in account with a verified email and a completed profile. A **leader** is a member with an active leadership assignment.
- Free-plan figures were checked on 29 December 2026 (see Sources). Check them again before launch.

## 2. Decisions that change or extend the brief

| # | Decision | Reason |
| --- | --- | --- |
| D1 | Deploy one Cloudflare Worker with static assets instead of Cloudflare Pages. | Reminders and payment expiry need scheduled jobs, which Pages lacks. Cloudflare now points new full-stack apps to Workers. |
| D2 | Sign-in uses Google or a 6-digit email code. There are no passwords. | No password storage or reset flows, and less processing on the free plan. |
| D3 | Email goes through Brevo’s free plan (300 a day) and is never the only copy of anything. | There is no domain at zero cost. Brevo replaces a Gmail sender address with its own, and some mail may land in spam. |
| D4 | Receipts and flyers are stored in Workers KV. | Cloudflare R2 may require a payment card, and D1 is a poor file store. |
| D5 | Add Hono (API), Drizzle (database), Durable Objects, KV and Turnstile (bot check) to the stack. | Needed to deliver D1 to D4 safely. |
| D6 | Accounts are for people aged 18 and over. Under-18s browse freely and are registered as guests or in a group, with guardian consent. | Nigerian law requires guardian consent for a child’s data. Adult-only accounts avoid verifying it at sign-up. |
| D7 | Group registration needs an account. A guest registers one person at a time. | Protects capacity from anonymous bulk sign-ups. |
| D8 | Viewing is always public. Registration is open to anyone unless the organiser limits it to members or leaders. | Reconciles “anyone can register” with the registration requirements. |
| D9 | Mission admins can hide any event, but cannot edit another unit’s event. | With no approval step, a takedown is needed. |
| D10 | A Division level sits between the Union and the General Conference (GC). | Division youth programmes would otherwise have no home. |
| D11 | Small additions: drafts, CSV export, “Find my ticket” and overlap notices to affected leaders. | Needed to run the flows in the brief. |
| D12 | The device expands, searches and clash-checks one cached catalogue. | Fits the free CPU limit, works offline and saves mobile data. |
| D13 | Phones use light custom calendar views; FullCalendar loads only from 768 px. | Smaller, faster phone app. |
| D14 | The front end is Preact. | Small download with a familiar component model. |

## 3. Organisation, roles and permissions

### Hierarchy

GC → Division → Union → Mission → Zone → District → Local Church

There is one GC, Division, Union and Mission unit. Every unit has a name, level, parent, optional saved bank account and an active flag. Units are deactivated, never deleted. **Events belong to the unit, not to the person who created them**, so they survive changes of officers.

### Roles

| Role | Obtained by |
| --- | --- |
| Guest | No account. |
| Member | Signing up and picking a district and church. This is self-declared, not proof of church membership. |
| Church leader | Assigned by that district’s leader or a Mission admin. |
| District leader, Zonal leader | Assigned by a Mission admin. |
| Mission admin (Mission AYM leadership) | Assigned by the Super admin. |
| Super admin (system owner) | Email listed in a server secret. Has every Mission admin right. |

A person may hold several assignments, each with an optional title. Their permissions add up.

### Permission matrix

| Action | Church leader | District leader | Zonal leader | Mission admin |
| --- | --- | --- | --- | --- |
| Create, edit, cancel events | Own church | Own district | Own zone | Mission, Union, Division, GC |
| See registrations, confirm payments | Own church’s events | Own district’s events | Own zone’s events | Mission, Union, Division, GC events |
| Edit a saved bank account | Own church | Own district | Own zone | Mission, Union, Division, GC |
| Assign or remove leaders | No | Church leaders in own district | No | Zone, district and church leaders |
| Manage zones, districts, churches, categories | No | No | No | Yes |
| Hide any event; view audit log | No | No | No | Yes |

- A leader cannot create or edit events for any other unit, **including units below their own**.
- Mission admins enter Union, Division and GC programmes by hand.
- A leader of several units chooses “Publishing as” on the event form.
- Leaders are assigned by email. An existing account gets the role at once. Otherwise an invitation, valid 14 days, applies when that email is verified. The invite link can be copied into WhatsApp.
- The server checks permissions from the database on every write, so removal takes effect immediately.
- When a unit has no active leader, or is deactivated, Mission admins may view its registrations, confirm payments and cancel its events. Each such action is logged.
- Whoever may assign a role may remove it. Only the Super admin removes Mission admins.
- Units are first loaded from a CSV file. Every church has a district, every district a zone, and every zone the Mission.

## 4. Accounts and sign-in

- Google or email sign-in code. A matching verified email means one account. Google is the first and largest button.
- A code expires after 10 minutes or 5 wrong tries. A new one can be requested after 60 seconds and replaces the old one. Requesting a code needs a Turnstile check.
- Sign-up collects full name, email, phone, district, church (or “My church is not listed”), confirmation of age 18 or over, and privacy consent. Google users complete the missing fields on first sign-in.
- The verification screen tells people to check spam and offers Google sign-in.
- Sessions last 30 days, extended by use, in HttpOnly, Secure, SameSite=Lax cookies.
- Sign-in allows 5 attempts a minute per email and IP address, counted in the database.
- Google blocks its sign-in inside Facebook, Instagram and similar in-app browsers, so the app shows “Open in Chrome or Safari” for Google there. Email codes still work.
- Members can change name, phone, district and church. The email address cannot be changed.
- Members can delete their account after seeing a list of what will be cancelled. Future registrations they made, including groups, are cancelled; past ones are anonymised; roles are removed. Their events stay with the unit.

## 5. Events and programmes

### Fields

| Field | Rule |
| --- | --- |
| Organising unit | Required. A unit the author leads. |
| Title | Required, 3–100 characters. The page link is made from the first title plus a 6-character code and never changes. |
| Category | Required. |
| Description | Optional, up to 5,000 characters, plain text with clickable links. |
| Start and end | Required. Timed or all-day, end after start, at most 31 days. |
| Time zone | Africa/Lagos. A one-off event may use another zone, and both times are then shown. |
| Venue, town, state | Venue up to 120 characters, town up to 60, street up to 200. Required unless “Online only” is ticked (then a link is required). State: the 36 states, FCT or “Outside Nigeria”. Street address optional. |
| Online link | Optional, https. |
| Contact name and phone | Required. |
| Flyer | Optional image, converted in the browser to JPEG, at most 1,200 px on the longest side and 200 KB. |
| Repeat | Optional (section 6). |
| Registration | Section 10. |
| Reminders | Any of 7 days, 1 day, 3 hours, 1 hour before. Default: 1 day and 1 hour. |
| Notify members | Tick box, on by default for new events. |

**Seed categories:** AY Programme, Camp Meeting, Retreat, Convention/Congress, Camporee, Leaders’ Meeting, Training, Evangelism & Outreach, Week of Prayer, Special Sabbath, Investiture, Sports & Social, Other. Mission admins can add, rename, recolour and deactivate them.

**Category colours**, in seed order: `#1D4ED8`, `#15803D`, `#7C3AED`, `#B45309`, `#4D7C0F`, `#0F766E`, `#0369A1`, `#BE123C`, `#6D28D9`, `#A16207`, `#C2410C`, `#047857`, `#4B5563`. Mission admins choose only from these.

### Status

| Status | Visible to | Behaviour |
| --- | --- | --- |
| Draft | Organising unit’s leaders | Can be deleted. |
| Published | Everyone | Immediate, with no approval. |
| Cancelled | Everyone, labelled | Registrations are cancelled and people told. |
| Hidden | Unit leaders and Mission admins, with reason | Only Mission admins hide or unhide. Registration and proof upload close, and reminders and payment holds pause. Holders keep tickets marked “Event hidden”. Unhiding gives unpaid registrations a new full hold. |

- A published event cannot be deleted, only cancelled, so shared links keep working.
- Past events are read-only. A cancellation cannot be reversed. A published one-off cannot become a series, or a series a one-off.
- “Notify members” sends once, at first publication.
- Moving a date or venue keeps registrations and notifies people. Changing eligibility, capacity or fee never alters existing registrations.
- If two leaders edit at once, the second save is refused with “changed by someone else”.

### Event page

Flyer, title, status, date and time (with an “Every Saturday” style summary for a series), venue with “Open in Maps”, organising unit, category, description, contact (Call and WhatsApp), registration block (who, fee, places left, closing time), and the actions Register, Remind me, Add to calendar and Share.

## 6. Recurring programmes

**Patterns:** every N days (1–30); every N weeks (1–4) on chosen weekdays; monthly on a date (months without it are skipped) or on the first, second, third, fourth or last weekday. A series ends never, on a date, or after up to 520 occurrences. Series use Africa/Lagos only.

**Storage:** one row holds the rule, and changed or cancelled dates are exception rows. Occurrences are calculated, never stored. One shared function, `expand(series, exceptions, from, to)`, serves app and server, over at most 186 days per call. Calendar views request only what they show.

Each occurrence has an **occurrence key**: its original local start (such as `2027-01-09T16:00`), or `single` for a one-off event. Registrations, exceptions and reminders use event ID plus occurrence key.

**Editing or cancelling a series** always asks:

- **This occurrence only:** change its time, venue, title or description, or cancel it with a reason (“No AY this week: Camp Meeting”).
- **This and following:** ends the old series before that date and starts a linked new one. On the first occurrence, this edits the whole series.

Moving “This occurrence only” may choose any future date; its occurrence key stays the same. Weekly intervals count weeks from Sunday.

Past occurrences never change. Followers and future registrations move to the new series, matched by calendar date, and their occurrence keys are updated. Existing exceptions carry over to dates that still exist. Both parts keep the same public link; the page shows the date asked for, or else the next one. If a change would remove a date that has live registrations, saving is blocked until those dates are cancelled one by one, which notifies the people affected.

## 7. Calendar

### What shows by default

- Everyone, including guests: GC, Division, Union and Mission events.
- Members also: their church, district and zone.
- Leaders also: every unit they lead and the units above it.
- “Include units under mine” adds everything below a leader’s units.
- “Add units” lets anyone add any zone, district or church, and the device remembers it.

This is filtering only. All published events are public.

### Views

| View | Phone (under 768 px) | Tablet and desktop |
| --- | --- | --- |
| Month (default) | Split view: compact grid with category dots, selected day’s events below | Full grid with titles, selected day in a side panel |
| Week | Seven-day strip, then a list by day | Time grid |
| Agenda | Upcoming events by date, 60 days at a time | Same |

Phone views are the app’s own components. From 768 px, FullCalendar’s free (MIT) package loads on demand. Weeks start on Sunday, so Sabbath closes the week. Category colour always has a text label. A phone day cell shows up to 3 dots, then “+”. View, date and filters are kept in the web address.

## 8. Discovery

- Searches **all** units, not only the default feed.
- Text search covers title, description, venue and town. It is case-insensitive and takes 2–40 characters.
- Filters: date (Today, This week, This month, Next 3 months, custom), state, town, district or zone (includes everything under it), organiser (that unit only) and category. Different filters combine with AND; several values within one filter combine with OR.
- Results are ordered by next start. A series appears once, with its next matching date. Past events show only with “Include past”.
- Search and filters run on the device over the catalogue, ignoring accents, and update as the person types. A custom date range covers at most 186 days. An empty result offers **Clear filters**.

## 9. Clash detection

Two occurrences clash when their times overlap (each starts before the other ends) **and** their units are the same or one is above the other. All-day events cover 00:00 to 24:00.

| New event | Existing event | Clash? |
| --- | --- | --- |
| Church A, Sat 2–5 pm | Church A’s district, Sat 4–6 pm | Yes |
| Church A, Sat 2–5 pm | Church B, Sat 2–5 pm | No |
| Church A, Sat 10 am–12 noon | Church A, Sat 12–1 pm | No |
| District A, Sat 2–5 pm | District B, Sat 2–5 pm | No |
| Mission camp meeting, 8–11 April 2027 | Church A’s weekly Saturday AY | Yes, summarised |

- Checked on publishing, on changing the date, time or repeat rule, and on moving one occurrence. Series are checked 180 days ahead.
- Drafts, hidden and cancelled items, and the event itself, are ignored.
- Clashes at the same level or above are listed one by one. Those below are summarised (“14 programmes in 9 churches”) and can be expanded.
- It only warns: **Change date** or **Publish anyway**. The override is logged.
- Leaders of affected units below get an in-app notice with a shortcut to cancel that one date.
- The browser refreshes the catalogue, then runs the shared `findClashes` function on it. Publishing therefore needs a connection.
- After publishing, the server runs the same function to find the leaders to notify.

## 10. Registration

### Settings per event

| Setting | Values |
| --- | --- |
| Registration | Off (default) or on. |
| Who may register | **Public** (default): anyone, no account. **Members**: any member. **Leaders**: any active leader at any level. |
| Capacity | Blank is unlimited. Counts people, not submissions. |
| Window | One-off: opens at publish and closes at start; both editable, closing no later than the event’s end. Series: opens N days (1–60, default 7) before each date and closes at start. |
| Fee per person | ₦0 by default. Whole naira, at most ₦1,000,000. |
| Payment hold | Paid events: off, or 1–168 hours. Default 48 when capacity is set, otherwise off. A hold never runs past the event’s start. |
| Group registration | On by default. 30 people per group, adjustable up to 50. |
| Bank account | The event’s own, or copied from the unit’s saved account. Required when there is a fee. |

For a series, these apply to each occurrence separately.

### What is collected

| Who registers | Fields |
| --- | --- |
| Member, for self | Name, phone, email and church (prefilled), gender, age group |
| Guest | Name, gender, age group, at least one of phone or email, church (optional), Turnstile check |
| Group (member only) | Submitter and church, then for each attendee: name, gender, age group, phone (optional for under-18s) |

- Age groups: Adventurer (6–9), Pathfinder (10–15), Ambassador (16–21), Young Adult (22 and over), Other.
- Under-18 is automatic for Adventurers and Pathfinders, “no” for Young Adults, and asked for Ambassadors and Other.
- Gender is Male or Female. A member registering themselves chooses Ambassador, Young Adult or Other, and is recorded as 18 or over.
- When a guest is under 18, the guardian fills in the form and the contact details are the guardian’s.
- Every under-18 needs a guardian’s name, phone and a ticked guardian-consent statement.
- Everyone accepts the privacy notice. Phone numbers are stored in international form (+234…).
- For a group, the submitter is responsible for every attendee meeting the eligibility rule.

### Rules

- Capacity is enforced in one database transaction, so it cannot be oversold. A group is accepted whole or not at all.
- A live registration with the same name (ignoring case and extra spaces) on the same occurrence, with the same phone, email or guardian phone, is rejected as a duplicate.
- Each submission carries an idempotency key, so retrying on a poor network never registers twice.
- Registering needs a connection. An unsent form, including a long group list, stays on the device.

### Numbers and tickets

- Each attendee gets a unique number such as `AY27-7K3M9Q`: the event year, then six random characters without I, L, O or U.
- A group also gets a reference such as `GRP27-4HD2XA`. The **payment reference** is this for a group, otherwise the registration number.
- Each attendee’s ticket shows name, event, date, venue, number, status and a QR code. Scanning it opens the live status. Unpaid or unreviewed tickets say **NOT YET CONFIRMED**.
- Random characters use the 32-symbol set `0123456789ABCDEFGHJKMNPQRSTVWXYZ`; a collision generates a new number.

### Without an account

- The confirmation screen shows the numbers, saves the tickets on the device, offers “Save as image”, and gives a private management link (upload proof, cancel) that can be sent to WhatsApp. The link is also emailed if an email was given.
- **Find my ticket** takes a registration number plus the phone or email used. It opens and saves the ticket and allows proof upload, but not cancellation. It is rate limited and uses Turnstile.
- A guest registration joins an account when the same email is verified, or through “Add to my account” on the private link.
- Links carry signed tokens that cannot be guessed.

### Registration status

The three **live** statuses are Pending payment, Proof submitted and Confirmed.

| From | Action | To | Who |
| --- | --- | --- | --- |
| New, free | Register | Confirmed | Registrant |
| New, paid | Register | Pending payment | Registrant |
| Pending payment | Submit proof | Proof submitted | Registrant or organiser |
| Pending payment | Hold runs out | Expired | System |
| Pending payment | Confirm without proof (note required) | Confirmed | Organiser |
| Proof submitted | Approve | Confirmed | Organiser |
| Proof submitted | Reject (reason required) | Pending payment, new hold | Organiser |
| Confirmed in error | Undo | Previous status, with a new hold if unpaid | Organiser |
| Expired | Reinstate, if there is space | Pending payment, new hold | Organiser |
| Any live status | Cancel | Cancelled | Registrant before start; organiser any time |

- All live statuses count toward capacity, from the moment of registration.
- **Only Pending payment can expire.** Proof awaiting review never does.
- Expiry applies at the stated time even if the scheduled job is late. An expired registration takes no proof; the person contacts the organiser or registers again.
- A single attendee can be cancelled, and the amount due is recalculated while unpaid. Refunds are arranged offline.

## 11. Payments

There is no payment provider.

1. The registrant sees bank, account name, account number (with Copy), amount and payment reference, and is asked to put the reference in the transfer narration.
2. They submit the **sender’s account name and at least one of: a receipt (image or PDF) or the bank’s transaction reference.** Images are compressed in the browser to at most 200 KB; PDFs may be up to 500 KB.
   Images become JPEG. Proof can be replaced until it is reviewed.
3. The organiser checks the **bank statement** before confirming. The review screen says that a receipt or alert screenshot alone is not proof.

- A transaction reference already used on another registration raises a warning.
- Only the submitter and the organising unit’s leaders can open a receipt. Receipts are deleted 90 days after the event.
- If file storage is full, a transaction reference alone is still accepted.
- Account numbers must be 10 digits. An event keeps its own copy of the account, so editing a unit’s saved account does not change existing events.
- Cancelled paid registrations are marked “Refund to arrange” for the organiser.
- Changing a bank account is logged and notifies Mission admins. Registrants see the event’s current account, and those yet to pay are told if it changes.
- Organisers filter registrations by status and download a CSV: name, gender, age group, phone, church, number, status, amount.

## 12. Notifications and reminders

Channels are **in-app** (members), **push** (any device that opts in, including guests) and **email** (sent through Brevo, with the Mission’s Gmail as reply-to).

| Trigger | To | In-app | Push | Email |
| --- | --- | --- | --- | --- |
| New event with “Notify members” ticked | Members whose default feed includes the unit | Yes | Yes | No |
| Reminder | Registrants and followers | Yes | Yes | No |
| Date, time or venue changed, or cancelled | Registrants and followers | Yes | Yes | Registrants |
| Registration received | Registrant | Yes | No | Yes |
| Proof submitted | Organising unit’s leaders | Yes | Yes | No |
| Payment confirmed or rejected | Registrant | Yes | Yes | Yes |
| Hold ends in 12 hours (holds of 24 hours or more), or has expired | Registrant | Yes | Yes | No |
| A higher unit’s event now overlaps | Affected leaders | Yes | No | No |
| Role assigned or invitation sent | That person | Yes | No | Yes |
| Bank account changed | Mission admins | Yes | No | No |
| Account on an event changed | Registrants yet to pay | Yes | Yes | Yes |
| Event hidden or unhidden | Unit leaders | Yes | No | Yes |
| Registration cancelled by organiser, or reinstated | Registrant | Yes | Yes | Yes |

- **Remind me** works on any event or series, with or without registration. Guests use it by allowing push. Tapping it again stops the reminders.
- A follower of a series is reminded of every date; a registrant only of the registered date. Someone who is both gets one reminder.
- “In-app” reaches members only. Guests get push and email where they gave permission or an address.
- All-day events are reminded at 6:00 pm the day before (if 1 day, 3 hours or 1 hour is chosen), and at 6:00 pm 7 days before if chosen. An offset already past at publishing is skipped.
- Push permission is requested only after “Remind me” or registering.
- iPhone and iPad need iOS 16.4 or later and the app added to the Home Screen. The app shows how.
- Members can switch reminders, new events, changes and payment updates on or off. All start on. The switches control push; in-app messages are always kept, and registration and payment emails are always sent.
- A scheduled job every 5 minutes wakes a sender (a Durable Object) that expires holds, creates due reminders and sends push and email in batches of up to 40. Dead push addresses are deleted. No reminder is sent twice.
- Daily email caps, counted by UTC day: sign-in codes may use all 300; payment, ticket and invitation emails stop once 250 have been sent; all other email stops at 200. Held emails are retried the next day and dropped after 72 hours. Sign-in codes are sent immediately; other email goes through the queue.
- One in-app record is stored per message, not per recipient, and kept 90 days. A message is unread if it is newer than the person’s last visit to Alerts.

## 13. Screens and navigation

Phones have a bottom bar: **Calendar, Discover, Tickets, Me**, plus **Manage** for leaders. A bell in the header opens Alerts and shows an unread dot. From 768 px the same items form a side rail.

| Address | Screen |
| --- | --- |
| `/` | Calendar |
| `/discover` | Search and filters |
| `/e/{slug}-{code}` (`?d=YYYY-MM-DD` for one date of a series) | Event page |
| `/register/{code}` | Registration and payment |
| `/tickets`, `/find-ticket` | My tickets, Find my ticket |
| `/t/{token}` | Live ticket status (view only) |
| `/m/{token}` | Manage a guest registration |
| `/alerts`, `/me`, `/sign-in`, `/privacy` | Alerts, profile and settings, sign-in, privacy notice |
| `/manage`, `/manage/events/{id}`, `/manage/events/{id}/registrations`, `/manage/leaders` | Leader screens |
| `/admin` | Units, categories, audit log, usage (Mission admins only) |

The **usage** panel shows emails sent today, stored file size, catalogue size and failed jobs. It turns amber at 70% of a limit and red at 90%.

Every screen has a loading, empty, offline and error state. Errors say what happened and offer **Try again**. Cancel, hide, delete account and reject payment need an in-page confirmation step.

## 14. Offline use and installation

**One public catalogue** drives the calendar, discovery, event pages and clash checks on the device.

- It holds units, categories, and every published or cancelled event (with descriptions and series exceptions) that is upcoming, ongoing, or ended within the last 90 days. It holds no registrations, bank details, drafts or hidden items.
- The device keeps it in IndexedDB and shows the stored copy at once. It then revalidates with `If-None-Match` when the app opens or returns to the foreground, at most once a minute. An unchanged catalogue costs a short 304 reply.
- Older past events load from the server, 50 at a time, only when “Include past” is on.

| Works offline | Needs a connection |
| --- | --- |
| Calendar, discovery, event pages in the catalogue, saved tickets and their QR codes, the last 30 flyers viewed, unsent forms | Sign-in, register, upload proof, places left, leader and admin screens, calendar export |

- Offline screens show “Offline. Last updated [date and time].” Ticket status is labelled with the time it was last checked.
- Writes are never queued and replayed. The form is kept and the person presses Submit again.
- Signing out deletes that account’s personal data from the device. Guest tickets stay until removed.
- The app asks the browser for persistent storage. Guests are also told to use “Save as image”.

**Installation:** manifest name “AY Events & Programmes”, short name “AY Events”, standalone display, 192 px, 512 px and maskable 512 px icons, and a 180 px Apple touch icon. Android shows an **Install app** button after the second visit or after registering. iPhone shows “Share, then Add to Home Screen”. A dismissed prompt stays away for 30 days. A new version shows “Update available: Reload” and never reloads by itself.

## 15. Calendar export and sharing

**Add to calendar**

- On a series, the person first chooses **This date** or **Whole series**.
- **Apple, Outlook and others:** the server returns an `.ics` file (RFC 5545) with `TZID=Africa/Lagos`, or date values for all-day events. A series uses `RRULE` (`WKST=SU`), `EXDATE` for cancelled dates and `RECURRENCE-ID` entries for changed dates. Series split by “This and following” export each part.
- **Google Calendar:** a prefilled link for one date. Whole series uses the `.ics` file.
- Exports are copies. The screen says “Later changes will not update your calendar. Tap Remind me to be told.”

**Share**

- Uses the device share sheet with title, date, venue and link. Without one, offers **WhatsApp** and **Copy link**.
- The Worker writes the event’s title, date, venue and flyer into the page’s Open Graph tags, so WhatsApp shows a preview. Without a flyer it uses the app image. Hidden and draft events show only the app name.

## 16. Architecture and stack

| Part | Choice |
| --- | --- |
| Language | TypeScript throughout; one repository, shared types and rules |
| App | Preact, Vite, preact-iso routing, vite-plugin-pwa (custom service worker) |
| Styling | CSS Modules and CSS variables; system fonts; no CSS framework or web fonts |
| Calendar | Own components on phones; FullCalendar 7 (standard MIT package) lazy-loaded from 768 px |
| Dates | date-fns and @date-fns/tz |
| Validation | Valibot, same schemas on device and server |
| API | Hono on one Cloudflare Worker with static assets |
| Database | Cloudflare D1 with Drizzle |
| Sign-in | Better Auth: Google and email-code plugins, D1 storage |
| Files | Workers KV |
| Background work | One Cron Trigger (every 5 minutes) and two Durable Objects (SQLite): `Catalogue` and `Sender` |
| Push | Web Push with VAPID, `@block65/webcrypto-web-push` |
| Email | Brevo HTTP API |
| QR codes | `uqr`, drawn on the device |
| Tests and delivery | Vitest, Playwright, GitHub Actions |

**Staying inside 10 ms of CPU and 50 queries per request**

- The device does the calendar expansion, search, filtering and clash checks.
- `Catalogue` rebuilds and stores the catalogue after any public change, and serves it.
- `Sender` does notifications, email queues, expiry and overlap notices. After each batch of up to 40 sends it sets an alarm one second later until the queue is empty. The cron job only wakes it, so reminders may be up to 5 minutes late.
- Before each batch, `Sender` saves its position. A crash can lose part of a batch but cannot send it twice.
- A group is inserted with one statement that reads a JSON list (`json_each`), never one query per person.
- **Capacity:** D1 has no interactive transactions, so registration uses one atomic `batch()`. The first statement inserts the submission only if live attendees (not counting holds past their expiry) plus the new ones do not exceed capacity. The second inserts attendees only if that submission exists.
- If sign-in exceeds the CPU limit in the first build step (section 23), its routes move into a Durable Object.

Times are stored as UTC instants. Series rules and occurrence keys use Lagos local time.

## 17. Data model

Every table has an ID and created and updated times unless a key is shown.

| Table | Main fields |
| --- | --- |
| `units` | level, name, parent_id, bank name, account name, account number (10 digits), active |
| `profiles` | user_id (key), full name, phone, district_id, church_id or church_other, consent version and time, alerts_seen_at, preferences |
| Better Auth tables | user, session, account, verification, rate limit |
| `assignments`, `invitations` | unit_id, role, title, user_id or email, expiry, created_by |
| `categories` | name, colour, active |
| `event_families` | code (unique), slug. The shared public link for one event or a split series |
| `events` | family_id, unit_id, every field in section 5, rule, status, hidden reason, registration settings, version |
| `exceptions` | event_id and occurrence_key (key), cancelled, reason, changed start, end, venue, title, description |
| `submissions` | event_id, occurrence_key, user_id, idempotency_key (unique), payment_ref (unique), email, phone, church, status, fee, hold expiry, sender name, transaction reference, receipt key, reason or note |
| `attendees` | submission_id, number (unique), name, normalised name, gender, age group, under 18, phone, guardian name and phone, cancelled_at |
| `push_subscriptions`, `follows` | endpoint and keys; family_id with user or device |
| `notifications` | audience type and ID (unit feed, event date, unit leaders, person), type, title, body, link |
| `jobs`, `email_queue` | dedupe key (unique), type, payload, run time, position, done time |
| `audit_log`, `usage_counters` | actor, action, target, time; day, counter, value |

Index at least: events by unit, status and start; submissions by event, occurrence and status; attendees by submission and normalised name.

Status is held on the submission. Each attendee inherits it unless cancelled.

## 18. API

JSON under `/api`. Errors are `{ "error": { "code", "message", "fields" } }` using 400, 401, 403, 404, 409 (conflict, full or duplicate), 429 and 503.

| Route | Access |
| --- | --- |
| `GET /catalogue`, `GET /events/past`, `GET /events/{code}`, `GET /events/{code}/calendar.ics` | Public |
| `/auth/*` | Public, rate limited |
| `POST /events/{code}/registrations` | Eligibility rule of the event |
| `POST /tickets/find`, `GET /tickets/{token}`, `POST /tickets/{token}/proof`, `POST /tickets/{token}/cancel` | Signed token; Find is rate limited |
| `GET`, `PATCH`, `DELETE /me`; `GET /me/tickets`, `GET /me/alerts` | Member |
| `POST`, `DELETE /follows`, `/push-subscriptions` | Member or device |
| `/manage/*` (events, exceptions, registrations, payments, CSV, leaders, bank accounts, files) | Leader of the unit |
| `/admin/*` (units, categories, hide, audit, usage) | Mission admin |

Registration and proof routes accept an `Idempotency-Key` header.

## 19. Security and privacy

**Security**

- Every write is validated and permission-checked on the server, and must carry the app’s own `Origin`.
- Content Security Policy allows only the app’s own scripts and Turnstile. User text is never inserted as HTML. External links use `rel="noopener noreferrer"`.
- Uploads are checked by file signature (JPEG or PDF) and size. Receipts are sent as downloads with `nosniff` and `Cache-Control: private, no-store`.
- Tokens are HMAC-SHA256 signed, carry one purpose (view, proof or manage) and expire 90 days after the event. A ticket QR code carries **view** only, showing name, event, date, number and status.
- CSV files are UTF-8 with BOM. Cells beginning `=`, `+`, `-` or `@` are prefixed with an apostrophe; phone numbers are written as `234 803 123 4567`.
- Secrets are Worker secrets: super admin email, auth and token keys, Google client, Brevo key, VAPID keys and Turnstile secret.
- Rate limits: email codes 1 per 60 seconds and 5 per hour per email, 30 per hour per IP address; guest registrations 20 per hour per IP; Find my ticket 10 per 10 minutes per IP. IP limits are generous because many Nigerian mobile users share one address.
- Audited actions: leader and unit changes, bank account changes, hide and unhide, clash override, payment confirm, reject and undo, event cancellation and CSV download.

**Privacy (Nigeria Data Protection Act 2023)**

The Act treats religious belief as sensitive personal data, and this app’s records can reveal it. Every sign-up and registration therefore needs this unticked box, with a link to the privacy notice:

> I consent to Adventist Youth Ministries using these details, which may show my religious affiliation, to manage my account and event registration.

For an under-18:

> I am this child’s parent or legal guardian, and I consent to these details being used to register them.

For a group, the submitter also ticks: “Everyone I am listing has agreed, and I have each child’s guardian’s permission.” The guardian’s name and phone are stored with each under-18 attendee.

The privacy notice states who is responsible and how to contact them, what is collected and why, who sees it, that Cloudflare, Brevo and Google process data outside Nigeria, how long it is kept, how to access, correct, delete or withdraw consent, and how to complain to the Nigeria Data Protection Commission (NDPC).

| Data | Kept |
| --- | --- |
| Receipts | 90 days after the event |
| Attendee and guardian details | Anonymised 12 months after the event; counts and amounts remain |
| In-app notifications | 90 days |
| Audit log | 24 months |
| Flyers | 12 months after the last date |
| Unused push subscriptions and follows | Removed when the push address is dead |

A personal-data breach is assessed at once and, where the Act requires, reported to the NDPC within 72 hours. Before launch, the Mission must have the notice and consent wording checked, and confirm whether it must register with the NDPC or appoint a Data Protection Officer.

## 20. Mobile performance and accessibility

Test profile: 360 × 800 screen, slow 4G, 4× CPU slowdown.

| Measure | Budget |
| --- | --- |
| First-load JavaScript, compressed | 120 KB or less |
| First-load CSS, compressed | 20 KB or less |
| Catalogue, compressed | 150 KB or less; above this, cut its past window from 90 to 30 days |
| Largest Contentful Paint | 2.5 s or less |
| Interaction to Next Paint | 200 ms or less |
| Cumulative Layout Shift | 0.1 or less |
| Lighthouse mobile performance and accessibility | 90 or higher |

- Widths from 320 px, with no sideways scrolling. Touch targets at least 48 px.
- Manage, admin, registration and the large-screen calendar load only when opened.
- Flyers load lazily with fixed dimensions.
- WCAG 2.2 AA. Light and dark follow the device.
- Supported: Chrome, Edge and Samsung Internet releases from the last two years, and Safari on iOS 16.4 or later.

## 21. Free-plan limits

| Service | Free limit | Guard and behaviour at the limit |
| --- | --- | --- |
| Worker requests | 100,000 a day | Static files do not count. If API calls fail, the app shows stored data and “Try later”. |
| Worker CPU | 10 ms a request | Section 16 design |
| Subrequests; D1 queries | 50 each per request | Batches of 40; set-based SQL |
| D1 | 5 million rows read and 100,000 written a day; 500 MB a database | Catalogue cache; retention rules |
| Durable Objects | SQLite only; 100,000 requests a day | Two objects only |
| Workers KV | 1 GB; 100,000 reads and 1,000 writes a day | Receipt uploads stop at 900 MB (reference only still works); flyer uploads stop at 950 MB |
| Brevo | 300 emails a day | Priority caps (section 12) |

Daily Cloudflare limits reset at 00:00 UTC (1:00 am WAT). No paid plan or payment card is added anywhere. If limits are reached regularly, the Mission decides whether to pay.

## 22. Operations

- **Address:** `ay-events.{account-subdomain}.workers.dev`. Choose the account subdomain once. Changing address later breaks shared links, installed apps and push subscriptions.
- **Ownership:** Cloudflare, Google Cloud, Brevo and GitHub accounts belong to a Mission email address, with two-step verification and recovery codes held by two officers.
- **Google sign-in:** External, published “In production”, with only `openid`, `email` and `profile` scopes. Without brand verification, the consent screen does not show the app’s name or logo.
- **Brevo:** get the account approved for sending before launch, verify the Mission sender, and turn **off** “Block unknown IP addresses” (Workers have no fixed address). Unused API keys are deactivated after 90 days. Free emails carry a Brevo footer.
- **Backups:** D1 Time Travel covers 7 days. A weekly GitHub Actions job exports D1 at night, encrypts it with an `age` public key and stores it in a private repository for 28 days. The private key is held offline by the two officers. Files in KV are not backed up. A test restore is done before launch and every 6 months.
- **Releases:** changes merge to `main` only when tests pass; GitHub Actions applies database migrations, then deploys. Development runs locally.
- **Monitoring:** Workers Logs and the usage panel. Logs never contain codes, tokens or personal details.

## 23. Build order

1. **Proof of limits.** Deploy email-code sign-in, a 50-person registration and a 40-message push batch. All must run on the free plan without CPU errors.
2. Units, roles, sign-in, profiles.
3. Events, recurrence, catalogue, calendar, discovery, clash warnings.
4. Registration, tickets, payments, CSV.
5. Notifications, reminders, offline, installation, export, sharing.
6. Privacy, performance and accessibility checks; test restore; pilot with one district for two weeks; launch.

## 24. Release acceptance

All must pass on a real low-cost Android phone and an iPhone.

1. A guest opens a shared link and registers for a free event without an account.
2. Two people taking the last place at once yields one registration and one “Full” message.
3. A group larger than the places left is rejected as a whole.
4. Retrying a submission after a dropped connection creates no duplicate.
5. A paid registration goes Pending, Proof submitted, Confirmed, and the ticket updates.
6. An unpaid hold expires on time; submitted proof never expires.
7. A church leader cannot edit another unit’s event, even by calling the API directly.
8. Every row of the clash table in section 9 gives the stated result.
9. Cancelling one date of a series notifies its registrants and leaves other dates unchanged.
10. A date moved or cancelled by exception shows correctly in calendar, search and `.ics`.
11. In airplane mode, the calendar and a saved ticket open.
12. A reminder arrives within 5 minutes of its time, once, on Android and on an installed iPhone app.
13. A QR scan cannot cancel a registration or upload proof.
14. With the email cap reached, sign-in by Google still works and unsent mail is queued.
15. The budgets in section 20 are met.

## 25. Inputs needed before launch

These are data, not design choices. The build can start without them.

| Input | Form |
| --- | --- |
| Official names of the Union and Division | Text |
| Zones, districts and churches | CSV with columns `zone,district,church` |
| Super admin email and first Mission admins | Email addresses |
| Mission email for account ownership and reply-to | Email address |
| Privacy contact | Name, email, phone |
| App icon | Square PNG, at least 512 px (until then, “AY” on a plain background) |

## Sources

Checked on 29 December 2026. Some Cloudflare figures were also compared with third-party summaries. Check again before launch.

- [Workers limits](https://developers.cloudflare.com/workers/platform/limits)
- [Workers, KV and D1 pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- [D1 limits](https://developers.cloudflare.com/d1/platform/limits/index.md)
- [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits)
- [Brevo IP security](https://developers.brevo.com/docs/ip-security.md) and [API key troubleshooting](https://help.brevo.com/hc/en-us/articles/40154654965778)
- [Brevo pricing summary (third party)](https://yamm.com/blog/brevo-pricing/)
- [Google OAuth publishing states](https://developers.google.com/identity/protocols/oauth2/production-readiness/overview)
- [Nigeria Data Protection Act 2023](https://cert.gov.ng/ngcert/resources/Nigeria_Data_Protection_Act_2023.pdf)
- [FullCalendar documentation](https://fullcalendar.io/docs/getting-started)

## Appendix: changes from the 28 December draft

- Repaired the incomplete D2 row.
- Added sections 13 to 25, which the draft did not contain.
- Calendar, search and clash checks now run on the device from one cached catalogue. This also removes the conflict between the 62-day expansion limit and the longer search and clash periods.
- FullCalendar is used only from 768 px.
- Payment hold now defaults to 48 hours when capacity is limited.
- Mission admins can handle registrations for a unit that has no active leader.
- Added explicit consent for religious data, retention periods, and member age-group limits.
- Added missing notifications for bank account changes, hidden events and organiser cancellations, with fixed email caps.
- Defined hidden-event behaviour, series splits, account deletion and code expiry.
