# AY Events & Programmes: Look, Theme and Styling System

Version 1.0, 29 December 2026. Companion to the Product and Technical Specification v1.1.

## 1. Direction

The look is called **Sabbath closes the week**. The calendar already starts on Sunday, so every week ends on a gold Saturday. That gold column is the one memorable element. Everything else is calm navy, white and plain text.

Four principles settle any question this document does not cover:

1. **Readable outdoors on a cheap phone.** Use strong contrast, solid surfaces and no thin grey text.
2. **Light on data.** Use system fonts, inline icons and no decorative images.
3. **One main action per screen.** Register, Submit proof or Publish is the only filled button in view.
4. **Words carry meaning.** Colour supports a label and never replaces it.

### Choices made

| Area | Choice | Why |
| --- | --- | --- |
| Primary colour | Deep navy `#14376B` | Calm and trustworthy, and darker than the blue of the AY Programme category |
| Accent | Sabbath gold `#F5B82E` | Marks Saturday and the brand. Never used as text on a light surface |
| Type | System fonts | Required by the spec, with no download and a familiar feel |
| Theme | Light and dark, following the device | Required by the spec. There is no in-app switch |
| Shape | Small radius on controls, larger on cards and sheets | Shape shows what kind of thing it is |
| Depth | Borders first, shadows only for floating layers | Stays crisp in sunlight and in dark mode |
| Lists | Flat rows with dividers, not a stack of cards | More events per screen |
| Icons | Lucide, 24 px, 2 px stroke, copied in one by one as SVG | Small, consistent and allowed by the content security policy |
| Motion | Only in response to a tap | Saves battery and never delays a task |

## 2. Colour

Components use role names only. Raw colour values live in `tokens.css`.

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `bg` | `#F4F6FA` | `#0E1422` | Page background |
| `surface` | `#FFFFFF` | `#161E30` | Cards, bars, sheets, inputs |
| `surface-2` | `#E9EDF5` | `#212B42` | Pressed rows, skeletons, neutral badges |
| `text` | `#131A2A` | `#E8ECF5` | Main text |
| `muted` | `#4A5468` | `#AAB4CA` | Secondary text |
| `line` | `#D5DBE7` | `#2C3750` | Dividers (decorative only) |
| `line-strong` | `#6F7A91` | `#7785A3` | Input and outline button borders |
| `primary` | `#14376B` | `#9DBDFF` | Main actions, links, selection |
| `on-primary` | `#FFFFFF` | `#0B1C3D` | Text on primary |
| `primary-soft` | `#E3EBF9` | `#1F3158` | Selected chip, active navigation |
| `sabbath` | `#F5B82E` | `#F5C451` | Saturday marker, app icon bar |
| `sabbath-soft` | `#FFF3D1` | `#2F2815` | Saturday background |
| `focus` | `#2563EB` | `#7FA8FF` | Keyboard focus ring |

### Status colours

| Tone | Light text on fill | Dark text on fill |
| --- | --- | --- |
| Success | `#146C37` on `#E1F4E8` | `#7FD6A0` on `#143323` |
| Warning | `#854708` on `#FFF0DC` | `#F6C177` on `#3A2A12` |
| Danger | `#B3261E` on `#FDE8E7` | `#FFAAA3` on `#421F1F` |
| Info | `#1D4E9E` on `#E5EEFB` | `#9DC1FF` on `#1A2D50` |

### Measured contrast

| Pair | Light | Dark | Needed |
| --- | --- | --- | --- |
| Text on surface | 17.4 : 1 | 14.1 : 1 | 4.5 |
| Muted text on background | 7.0 : 1 | 8.8 : 1 | 4.5 |
| Label on primary button | 11.7 : 1 | 8.9 : 1 | 4.5 |
| Lowest status pair | 5.6 : 1 | 7.5 : 1 | 4.5 |
| Input border, lowest case | 4.0 : 1 | 4.5 : 1 | 3 |
| Focus ring, lowest case | 4.8 : 1 | 7.1 : 1 | 3 |

## 3. Category colours

The spec fixes 13 stored values. Six of them fall below 3 : 1 on the dark surface, so each needs a dark partner. The database keeps the light value, and CSS swaps it in dark mode.

| Category | Stored and light | Dark |
| --- | --- | --- |
| AY Programme | `#1D4ED8` | `#93B4FF` |
| Camp Meeting | `#15803D` | `#6FD391` |
| Retreat | `#7C3AED` | `#B79CFF` |
| Convention/Congress | `#B45309` | `#F0A860` |
| Camporee | `#4D7C0F` | `#A9D65C` |
| Leaders’ Meeting | `#0F766E` | `#5ED3C6` |
| Training | `#0369A1` | `#6CC4F0` |
| Evangelism & Outreach | `#BE123C` | `#FF8FA6` |
| Week of Prayer | `#6D28D9` | `#C7A6FF` |
| Special Sabbath | `#A16207` | `#E3BE55` |
| Investiture | `#C2410C` | `#FF9D6B` |
| Sports & Social | `#047857` | `#4FD1A5` |
| Other | `#4B5563` | `#B3BCCB` |

- Show the colour as a dot, or as a 4 px bar at the start of an event row. The category name sits beside it in normal text colour.
- On the large-screen calendar, event blocks may be filled with it. Use white text in light mode and `#0E1422` text in dark mode.
- Several greens, purples and oranges look alike, especially as small dots. The text label is what tells them apart.

## 4. Typography

- **Text:** `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`
- **Codes:** `ui-monospace, "SF Mono", "Roboto Mono", Menlo, Consolas, monospace`, only for registration numbers, references and account numbers, which people copy or read aloud

| Token | Size | Weight | Use |
| --- | --- | --- | --- |
| `fs-2xl` | 28 px | 700 | Event title, date numeral on a ticket |
| `fs-xl` | 22 px | 700 | Screen title |
| `fs-lg` | 18 px | 600 | Section heading, account number |
| `fs-base` | 16 px | 400 | Body text, inputs, buttons (600) |
| `fs-sm` | 14 px | 400 | Event row details, help text |
| `fs-xs` | 13 px | 600 | Badges, navigation labels, weekday names |

Sizes are set in `rem` so that the phone’s text size setting works. Line height is 1.5 for body text and 1.25 for headings. Use tabular figures for times and money. Text is left aligned. Use sentence case, except the spec’s required **NOT YET CONFIRMED**.

## 5. Space, shape, depth and motion

| Group | Values |
| --- | --- |
| Spacing | 4, 8, 12, 16, 24, 32, 48 px |
| Screen edge | 16 px on phones, 24 px from 768 px |
| Radius | Badges 6 px, buttons and inputs 10 px, cards and sheets 16 px, filter chips fully round |
| Shadow | Sheets, dialogs and toasts only |
| Motion | 120 ms press, 200 ms sheet and dialog, `ease-out` |

Every tappable item has a hit area of at least 48 × 48 px, even when it looks smaller. With reduced motion on, all transitions are removed.

## 6. Layout and navigation

| Width | Layout |
| --- | --- |
| 320 to 767 px | One column, app header, bottom bar |
| 768 px and up | Side rail 88 px wide, full calendar |
| 1100 px and up | Selected-day panel 360 px wide |

Reading pages stop at 640 px wide and forms at 480 px. The bottom bar is 64 px plus the device’s safe area. Its active item has a soft navy pill behind the icon and a bolder label. Leaders see a fifth item, Manage.

### Calendar on a phone

```
 January 2027      < >    bell
 [Month] [Week] [Agenda]
 Sun Mon Tue Wed Thu Fri |Sat|
                      1  | 2 |
  3   4   5   6   7   8  |(9)|
                         |•••|
 -----------------------------
 Saturday 9 January
 | 4:00 pm  AY Programme
 | District youth rally
 | Church hall, Kubwa
 -----------------------------
 Calendar Discover Tickets Me
```

The event names and venues in these sketches are samples. The Saturday column uses `sabbath-soft` from the header to the last row. Today has a 2 px navy ring. The selected day has a filled navy circle. Dots sit under the number, up to three and then “+”.

### Event page

```
 < Back                  Share
 [ Flyer in a 4:5 box        ]
 District youth rally
 • AY Programme
 Sat 9 Jan 2027, 4:00 pm
 Church hall, Kubwa  Open in Maps
 Organised by ... District
 Description, contact
 -----------------------------
 ₦2,500  12 places [Register]
```

- The flyer box keeps a fixed 4:5 shape and fits the whole image inside, so no wording is cut off and the page does not jump.
- The Register bar stays above the bottom bar. The header scrolls away to save height.
- Remind me and Add to calendar are outline buttons in the page body.

## 7. Components

### Buttons

| Type | Look | Use |
| --- | --- | --- |
| Primary | Navy fill | The one main action |
| Secondary | `line-strong` border, navy text | Remind me, Add to calendar, Copy |
| Quiet | Navy text only | Cancel a form, Clear filters |
| Danger | Danger text and border; filled only inside the confirmation step | Cancel event, Hide, Delete account, Reject payment |

Buttons are 48 px high and full width on phones. While sending, the label changes (“Registering…”) and the button cannot be tapped again.

The Google sign-in button is first and largest, and follows Google’s own branding rules for its logo and colours.

### Forms

- The label sits above the field. Inputs are 48 px high with 16 px text, which stops iPhones zooming in.
- Errors appear under the field with an icon and a plain instruction. After a failed submit, focus moves to the first error.
- Consent boxes start unticked, and the whole sentence is tappable.
- Group registration shows each attendee as a collapsible block with their name as its title. “Add person” shows the number of places left.

### Event row

A 4 px category bar, then time, title (two lines at most), venue and organising unit. The whole row is one link. Agenda groups rows under a date heading, and Saturday headings have the gold background.

### Chips and sheets

Discovery filters are chips in a wrapping row. Each opens a bottom sheet with large checkboxes and a “Show results” button. A chosen chip uses `primary-soft` and names the choice.

### Status badges

| Status | Tone | Icon |
| --- | --- | --- |
| Confirmed | Success | Circle check |
| Pending payment | Warning | Clock |
| Proof submitted | Info | File check |
| Expired | Neutral | Timer off |
| Cancelled | Danger | Circle x |
| Draft | Neutral | Pencil |
| Hidden | Neutral | Eye off |

### Ticket

```
 District youth rally
 Sat 9 Jan 2027, 4:00 pm
 Church hall, Kubwa
 - - - - - - - - - - - - - - -
          [ QR CODE ]
         AY27-7K3M9Q
    Ada Obi      [Confirmed]
```

- A dashed tear line separates the event from the pass.
- The QR code is always black on white with a four-module margin, including in dark mode.
- An unconfirmed ticket carries a full-width warning band reading **NOT YET CONFIRMED** above the QR code.
- “Save as image” always renders the light theme.

### Payment panel

The amount comes first and large. Bank, account name, account number and reference follow, one per line. Account number and reference each have a Copy button that changes to “Copied”. A hold shows its exact end date and time, not only a countdown.

### Messages and states

| Situation | Treatment |
| --- | --- |
| Offline | Neutral band under the header: “Offline. Last updated \[date and time\].” |
| Update ready | Band with a Reload button |
| Clash warning | Warning panel listing the clashes, with Change date and Publish anyway |
| Success | Toast for 4 seconds, above the bottom bar |
| Error | Stays on screen, says what happened, offers Try again |
| Loading | Still grey blocks in the shape of the content, with no shimmer |
| Empty | One sentence and one action, such as Clear filters |
| Destructive action | Dialog that names the item and the effect |
| Usage panel | Warning tone at 70% of a limit, danger at 90%, with the percentage written |

### Leader and admin screens

These use the same parts. Registrations appear as rows on phones and as a table from 768 px. The receipt review screen keeps the warning that a screenshot alone is not proof next to the Approve button.

## 8. Words and formats

- Buttons say what happens: “Publish event”, then “Event published”.
- Dates read “Sat 9 Jan 2027, 4:00 pm”. Money reads “₦2,500”, or “Free” when zero.
- Use “places left”, not “capacity remaining”.
- Errors do not apologise or show codes. Example: “This event is full. No registration was made.”

## 9. Brand assets

| Asset | Specification |
| --- | --- |
| Temporary app icon | White “AY” on navy with a short gold bar below, inside the central 80% for masking |
| Manifest | `theme_color` `#14376B`, `background_color` `#F4F6FA` |
| Browser bar | Two `theme-color` tags: `#FFFFFF` for light and `#161E30` for dark |
| Share image without a flyer | 1200 × 630, navy, app name in white, gold bar |
| Email | White background, navy button, system fonts, readable without images |

This palette is an original proposal and is not presented as an official Adventist Youth standard. Before launch, the Mission should check it, and any use of the AY emblem, against current church brand guidance.

## 10. Accessibility

The target is WCAG 2.2 AA.

- Show a 3 px `focus` outline with a 2 px gap on keyboard focus, and never remove it.
- Give every icon-only button a text name. Read a calendar day as, for example, “Saturday 9 January, 3 events, selected”.
- Keep layouts usable at 200% text size and 320 px width.
- Make sticky bars leave focused fields visible.
- Announce toasts, errors and search result counts to screen readers.

**One exception to the spec.** Seven calendar columns cannot each be 48 px wide on a 320 px screen. Day cells are 48 px high and run edge to edge with no gaps, giving 45.7 px of width at 320 px and 51 px at 360 px. This meets the WCAG 2.2 AA minimum of 24 px. The spec’s 48 px rule should record this exception.

## 11. Implementation

This fits the spec’s stack: CSS variables and CSS Modules, with no framework or web fonts, inside the 20 KB first-load budget.

```
src/styles/tokens.css    values only
src/styles/base.css      reset, type, focus, safe areas
src/components/*.module.css
```

### tokens.css

```css
:root {
  color-scheme: light dark;

  --bg:#F4F6FA; --surface:#FFFFFF; --surface-2:#E9EDF5;
  --text:#131A2A; --muted:#4A5468;
  --line:#D5DBE7; --line-strong:#6F7A91;
  --primary:#14376B; --on-primary:#FFFFFF; --primary-soft:#E3EBF9;
  --sabbath:#F5B82E; --sabbath-soft:#FFF3D1; --focus:#2563EB;
  --ok:#146C37; --ok-soft:#E1F4E8;
  --warn:#854708; --warn-soft:#FFF0DC;
  --danger:#B3261E; --danger-soft:#FDE8E7;
  --info:#1D4E9E; --info-soft:#E5EEFB;

  --font:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  --mono:ui-monospace,"SF Mono","Roboto Mono",Menlo,Consolas,monospace;
  --fs-xs:.8125rem; --fs-sm:.875rem; --fs-base:1rem;
  --fs-lg:1.125rem; --fs-xl:1.375rem; --fs-2xl:1.75rem;

  --s1:4px; --s2:8px; --s3:12px; --s4:16px; --s6:24px; --s8:32px; --s12:48px;
  --r-badge:6px; --r-control:10px; --r-card:16px; --r-pill:999px;
  --touch:48px; --nav-h:64px; --rail-w:88px;
  --shadow:0 8px 24px rgb(19 26 42 / .18);
  --fast:120ms; --base:200ms;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg:#0E1422; --surface:#161E30; --surface-2:#212B42;
    --text:#E8ECF5; --muted:#AAB4CA;
    --line:#2C3750; --line-strong:#7785A3;
    --primary:#9DBDFF; --on-primary:#0B1C3D; --primary-soft:#1F3158;
    --sabbath:#F5C451; --sabbath-soft:#2F2815; --focus:#7FA8FF;
    --ok:#7FD6A0; --ok-soft:#143323;
    --warn:#F6C177; --warn-soft:#3A2A12;
    --danger:#FFAAA3; --danger-soft:#421F1F;
    --info:#9DC1FF; --info-soft:#1A2D50;
    --shadow:0 8px 24px rgb(0 0 0 / .5);
  }
}

[data-cat="1D4ED8"]{--cat:#1D4ED8} [data-cat="15803D"]{--cat:#15803D}
[data-cat="7C3AED"]{--cat:#7C3AED} [data-cat="B45309"]{--cat:#B45309}
[data-cat="4D7C0F"]{--cat:#4D7C0F} [data-cat="0F766E"]{--cat:#0F766E}
[data-cat="0369A1"]{--cat:#0369A1} [data-cat="BE123C"]{--cat:#BE123C}
[data-cat="6D28D9"]{--cat:#6D28D9} [data-cat="A16207"]{--cat:#A16207}
[data-cat="C2410C"]{--cat:#C2410C} [data-cat="047857"]{--cat:#047857}
[data-cat="4B5563"]{--cat:#4B5563}

@media (prefers-color-scheme: dark) {
  [data-cat="1D4ED8"]{--cat:#93B4FF} [data-cat="15803D"]{--cat:#6FD391}
  [data-cat="7C3AED"]{--cat:#B79CFF} [data-cat="B45309"]{--cat:#F0A860}
  [data-cat="4D7C0F"]{--cat:#A9D65C} [data-cat="0F766E"]{--cat:#5ED3C6}
  [data-cat="0369A1"]{--cat:#6CC4F0} [data-cat="BE123C"]{--cat:#FF8FA6}
  [data-cat="6D28D9"]{--cat:#C7A6FF} [data-cat="A16207"]{--cat:#E3BE55}
  [data-cat="C2410C"]{--cat:#FF9D6B} [data-cat="047857"]{--cat:#4FD1A5}
  [data-cat="4B5563"]{--cat:#B3BCCB}
}
```

### base.css

```css
*, *::before, *::after { box-sizing: border-box; }
body {
  margin: 0; background: var(--bg); color: var(--text);
  font: 400 var(--fs-base)/1.5 var(--font);
}
h1, h2, h3 { line-height: 1.25; }
button, input, select, textarea { font: inherit; color: inherit; }
:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
.tabular { font-variant-numeric: tabular-nums; }
.bottom-nav {
  min-height: var(--nav-h);
  padding-bottom: env(safe-area-inset-bottom, 0px);
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation: none !important; transition: none !important;
  }
}
```

### Rules for developers

- The viewport tag includes `viewport-fit=cover`, so safe areas work on iPhone.
- No colour values outside `tokens.css`. Add a lint check for this.
- Set category colour with `data-cat` and the stored hex without `#`. This avoids inline styles under the content security policy.
- Do not ship native CSS nesting or `light-dark()` unless the build converts them, because iOS 16.4 does not support them.
- Load FullCalendar’s style changes with its lazy bundle, and map its colour settings to these tokens.

## 12. Acceptance checks

1. At 320, 360 and 768 px, no screen scrolls sideways.
2. Every screen is checked in light and dark, including loading, empty, offline and error states.
3. Saturday is marked the same way in month, week and agenda views.
4. A low-cost Android phone stays readable outdoors at half brightness.
5. A QR code scans from a dark-mode phone and from a saved image.
6. Keyboard and screen reader users can register and open a ticket.
7. First-load CSS is 20 KB or less compressed, and Lighthouse accessibility is 90 or higher.
