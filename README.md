# Mumbai State of Walking

An interactive map and audit tool for rating how walkable Mumbai's streets and how safe its junctions are. Volunteers audit a road stretch on ten weighted parameters or a junction on about eight crossing-safety questions, and the site shows scores across the Mumbai Metropolitan Region, in English, Marathi and Hindi. Built by the **Walking Project**.

## What it does

- **Overview / Map:** audited roads coloured 0–100 from red to green, with a road inspector and filters. When zoomed in (zoom 16+), every rated road shows two thin lines, one per footpath; ratings for "both sides similar" count towards both, so the lines share a colour until someone rates a side on its own. Zoomed out, each road is one line. Street map tiles come from OpenStreetMap; the satellite view from Esri.
- **Submit rating:** choose a street or a junction. Streets: place A and B pins (tap or search), describe the road, pick the footpath if the two sides differ, rate it, and optionally rate the opposite footpath before submitting. One rated stretch can be at most 1 km long: tracing stops at 1 km and a searched route is cut there. Zoning choices explain themselves on hover. No account needed; signed-in people are the reviewer automatically (the name box is locked to their username).
- **Junctions:** a three-step form. **Where:** the pin (or "I'm at the junction: use my location"), a name and the neighbourhood. **About the junction:** footpaths (every corner, some, none), traffic control (signals, no signals, roundabout, traffic police), flyover or metro viaduct, roads meeting (3 (T or Y), 4 (X), 5 or more) and time of day; unanswered questions are marked "Still to pick". **Rate:** 8 questions in walking order (getting to the corner, waiting to cross, crossing, all around), each marked "Still to pick" until answered:

  | Question | Weight | How it is answered |
  |---|---|---|
  | Obstructions at corners | 10% | Tick what blocks the corners (vendors, stands, parking, poles or junction boxes, bollards, debris, guard rails with no opening) or "None of these", then how many corners |
  | Waiting space at kerbs | 7% | One choice; scores 0 automatically with no footpaths |
  | Blind spots and sightlines | 10% | One choice |
  | Road markings and desire lines | 13% | Zebra crossings + desire line vs where people actually cross (with a "What's a desire line?" drawing) |
  | Crossing distance and refuge islands | 11% | Distance in one go + refuges (refuges only on crossings wider than two lanes, including "Informal refuge, open to U-turns") |
  | Signals for people on foot (signalised) | 15% | Waiting time + time to cross, plus optional measured seconds; "No walk signal at all" also fills in "No walk phase" and ticks "Vehicles eat into the walk time" |
  | Vehicles slowing for people on foot (other types) | 15% | Do vehicles slow down + traffic calming + does it need signals |
  | Corners and turning speed | 13% | One choice combining kerb curve size and how fast vehicles turn |
  | Accessibility | 10% | Checklist (flush kerb ramps, ramps lined up, tactile paving, smooth crossings, refuges you can roll onto, and at signals a push button, a beeping or talking signal and a countdown) or "None of these"; the score is the share present |
  | Lighting at night | 6% | Asked only on evening and night visits |
  | Surface and drainage | 5% | Asked only for ratings dated in the monsoon (1 Jun – 15 Oct) |

  Questions that don't apply are left out and the rest are rescaled. A question with parts scores the average of its parts; "can't tell" or "not needed" is left out. Unscored problems are ticked under "Anything else you saw?" (vehicles stop on the zebra, jump the red light, eat into the walk time, no shade where people wait). Part answers are saved in `audit_json.parts`, part scores in `audit_json.subScores`, ticks in `audit_json.cornerItems` / `accessItems` / `issues`, measured seconds in `audit_json.timing`. Ratings are stored in `junction_audits` and shown on the map as an X icon in the score colour. A junction's score is the median of its ratings from the last two years, kept separate from the city street score. Each junction rating has a PDF report card, counts on the leaderboard and dashboards, and can be edited by admins and moderators.
- **Roles:** contributors submit; moderators can edit any street or junction rating (including routes) and mark flags fixed or dismissed, and their flags go to the top of the queue; admins can also delete ratings, merge roads and set roles.
- **Monsoon conditions:** ratings dated 1 Jun–15 Oct (streets and junctions) also ask about rain, waterlogging, how long water stays, where it collects (footpath, road shoulder, carriageway, or the whole road edge to edge), slippery surfaces, shelter from rain and hazards. These give a separate monsoon score (water 45%, slipperiness 30%, shelter from rain 10%, hazards 15%) and never change the walkability score. They're saved in `audit_json.monsoon` and shown in the review, map popups, road details and the Seasons card.
- **Submissions:** search and filter every audit; **Inspect** shows the route on a map.
- **Manage (admins and moderators):** a tab in Submissions with one table of street and junction ratings: search, date range and filters (area, account, score band, side, monsoon, problems), sortable columns, a problem finder (possible duplicates, odd routes, odd dates, ratings far from the road's other ratings, flagged), per-row Edit, Map, PDF, Rename reviewer and flags, and bulk Export CSV, Download PDFs and Delete. Moderators get everything except deleting.
- **Leaderboard:** a tab in the top bar (a trophy button on phones). City stats with "+N this week", a city goal bar (set `CITY_GOAL` in `app.js`), your rank with how far you are from the next person, a weekly streak, and a "Share my rank" button. Rankings can be all time or this month, by roads, kilometres, ratings or junctions. Neighbourhood champions (who has rated each area most) and areas that need ratings (few or old ratings, and neighbourhoods with none).
- **Sponsor banners:** a full-width banner just below the leaderboard heading, always 3 : 1 (1200 × 400 px), so it looks the same on every screen. Admins add, switch off, reorder and remove banners, with a link and optional dates, in Admin tools › Sponsors; the image size is checked on upload. With no banner, a "Your ad here" card shows. Needs `supabase-sponsors.sql`.
- **Walking feed:** on the leaderboard page. Signed-in people post up to 300 characters, optionally about a road or junction they rated; others can like it, say thanks, reply, or report it. "I'd walk this" on a street counts how many people want to walk there. Ratings and milestones can be liked too. Ratings show their score, route and strongest and weakest parts; the feed also has one-tap post starters, a street of the week and filters. New ratings, milestones and neighbourhood counts appear in the feed by themselves. The database refuses links, offensive words, more than 5 posts an hour, and posts from muted people. Admins and moderators hide posts and clear reports in Admin tools › Feed; admins can also mute people. Needs `supabase-feed.sql`.
- **Account panel and admin tools:** the account button opens a slide-in panel with your account, Admin tools (admins and moderators), About, Add to home screen and the language choice. Admin tools has its own page with tabs: Overview, Manage ratings, Flags, Overlapping roads, Nearby junctions (pins under 60 m apart, with merge and keep both), Neighbourhood names, Feed, Sponsors, People & roles, and Activity (who changed what, written by the database). Moderators get every tab except Sponsors, People & roles and Activity. Tabs show a red count when something is waiting, and the account button shows a red dot when flags, names or reported posts are waiting.
- **Add to home screen:** a web app manifest, icons and a small service worker let the site be installed on Android and iPhone.
- **Analysis:** two tabs. **Streets:** road, time-of-day and season medians (monsoon 1 Jun–15 Oct, winter 16 Oct–15 Mar, summer 16 Mar–31 May), score spreads, strengths and gaps, neighbourhoods, access and lighting, temporal personal safety, change over time and the road ranking. **Junctions:** city junction safety, biggest gaps, by traffic control, time of day and seasons, signals in numbers, problems seen, junctions that need signals, unsafe refuges, free left turns, flyovers, viaducts and corners, neighbourhoods with the safest junctions, streets and junctions side by side, mismatches, and a sortable junction ranking.
- **Accounts (optional):** username, email and password, confirmed by an emailed link (see *Accounts and email* below). Sign-up and password reset offer **Suggest a strong password** (16 random characters without look-alikes, with Copy) and Show password. Contributors get a dashboard of roads and kilometres reviewed, rank and milestones, plus a shareable 1080 × 1350 certificate (PNG or JPEG).
- **Header:** a language switch (English · मराठी · हिन्दी, shortened to EN · मरा · हिं on small screens), and the ☰ menu with Leaderboard and About. First-time visitors can also pick the language in the welcome popup.
- **Leaderboard:** its own page (from the ☰ menu), ranking by roads, kilometres, audits or junctions. Tap a name to see a map of everything that person has rated. Shows usernames only; people can opt out on their Account page.
- **Flags:** anyone can flag an audit as wrong; admins review open flags under Account > Admin tools.
- **Overlapping roads:** a warning appears when a new route runs along a road that is already rated, and one tap keeps only the new part. Admins and moderators can trim the shared part off a road (preview first, Undo after), merge overlapping roads or keep both under Account > Admin tools. They can also merge any two roads by picking them on the map. Trims and merges can be undone from "Recent changes".
- **Admins:** edit and delete entries, and grant admin or moderator access to others.
- **Report Card:** a one-page A4 PDF for each street or junction rating, in the site's current language. English cards have selectable text; Marathi and Hindi cards (and cards with names typed in Devanagari) are drawn in the browser and saved as a high-resolution page image, because PDFs can't reliably shape Devanagari.

## Scoring

Each parameter is scored 0–100; the total is the weighted sum. Each part of a road blends the ratings that cover it: ratings up to 150 m count fully and longer ones less (150 ÷ length), each person counts once per part, the two footpaths count equally, and ratings over a year old fade out by two years. A road's score is the length-weighted average of its parts. The line goes from faded to solid as more people rate the same spot (v2.0; median before that). Junctions use the median. Bands: Good 70+, Moderate 40–69.9, Poor below 40.

| Parameter | Weight | Parts |
|---|---|---|
| Footpath width | 17% | Width band, scored against density |
| Clear Path | 10% | Gaps in the footpath and things in the way. Optional checklist of what gets in the way (not scored; saved as `pathObstructions` in `audit_json`) |
| Level & Step-free | 8% | On the footpath (steps, high edges, dips or property ramp obstructions at property entrances) + kerb ramps where you cross, averaged. "Nothing to cross" leaves the ramps out |
| Crossing Safety | 13% | First: where do people cross? At a junction: how safe the junction is. Mid-block: how safe it is to get across the road. Both: the average. No crossing: 0 if people want to cross but can't, left out of the score if there is no need to. One-lane roads are asked only how safe it is to cross. Before v1.25 the junction part was asked about side streets on the way |
| Personal Safety | 12% | Eyes on street + lighting, averaged |
| Cleanliness | 12% | |
| Shade & Seating | 10% | Shade + places to rest, averaged |
| Surface Quality | 8% | |
| Accessibility | 5% | Room on wheels or with a walking aid + with little or no sight, averaged |
| Noise Levels | 5% | |

Ratings made before a parameter existed or was split keep their scores; the overall score uses whichever parameters a rating has.

### Walk it live (GPS)

On Submit rating, the route can be drawn three ways: tap the map, search addresses, or **Walk it (GPS)**. In GPS mode the reviewer taps Start, walks the stretch with the screen on, and taps Stop. Readings less accurate than 35 m, steps under 6 m and jumps faster than 4 m/s are skipped; recording starts once GPS is accurate to about 25 m, can be paused, and stops at 1 km. The walk is saved in the browser while it is in progress, so a reload offers to continue it. On Stop, the trace is cleaned (spikes that jut out and come straight back are dropped, then it is smoothed with more weight on accurate readings and simplified) and snapped onto the road network with Ola Maps' snap-to-road, or OSRM's map matching. It is then matched to the road centre line in pieces of about 200 m using the same routing as the address search (Ola Maps, then OSRM). A piece where the centre line doesn't follow the walk uses the snapped road instead, and keeps the cleaned GPS line only if neither works. The screen is kept awake with the Wake Lock API where the browser supports it.

For junctions, **I'm at the junction: use my location** places the pin at the phone's position (waiting up to 20 s for about 15 m accuracy) and snaps to an already rated junction if one is close.

### Keeping text respectful

Every text box (road and junction names, area, start and stop names, reviewer name, notes, usernames, flag notes) is checked for abusive words in English, Hindi and Marathi, in Latin and Devanagari script, including spellings such as `f.u.c.k` or `sh1t`. A note appears under the box as you type, and the rating, username or flag can't be saved until it's removed. Short words only match a whole word, so names like Shitladevi or Gandhi Nagar aren't caught. The word lists are in `profanity-words.json` (served with the site), so they can be edited without touching the code: `exact` words only match a whole word, `prefix` words also match the start of a longer word and letters spelt out with dots or spaces. The site loads the file when a page opens, checks for a newer copy each time, and keeps the last copy in the browser in case a later load fails. The database rule in `supabase-moderation.sql` has its own copy of the list. For the same check in the database itself (so text sent straight to the API is refused too), run `supabase-moderation.sql` once in the Supabase SQL editor; it also lists any existing ratings that would now be refused.

### Scores in Supabase

Every parameter score and every part score has its own column in `road_audits`, so they can be queried directly. Run `supabase-scores.sql` once in the Supabase SQL editor to add the columns and fill them in for ratings already saved; it is safe to run again.

| Column | What it holds |
|---|---|
| `score_footpath`, `score_clear_path`, `score_level`, `score_surface`, `score_crossing`, `score_shade`, `score_cleanliness`, `score_noise`, `personal_safety`, `accessibility` | Parameter scores, 0 to 100 |
| `safety_eyes`, `safety_lighting_score` | Personal Safety parts |
| `crossing_across`, `crossing_along` | Crossing Safety parts: across the road mid-block, and at the junction (side streets, before v1.25) |
| `shade_cover`, `shade_rest` | Shade & Seating parts |
| `level_ramps`, `level_path` | Level & Step-free parts |
| `access_wheels`, `access_sight` | Accessibility parts |
| `crossing_where` | Where people cross: junction, midblock, both or none (empty on one-lane roads) |
| `access_checked` | Who access was checked for (asked until v1.24) |
| `surface_unpaved` | No footpath, and the road edge is bare soil or gravel |

A part is empty when it was marked "none" or "can't tell", or the rating was made before the split. The same numbers are also saved in `audit_json.subScores`, so nothing is lost if the columns haven't been added yet.

The same script adds columns to `junction_audits`: `junction_type`, `arms`, `footpaths`, `viaduct`, `locality`; a `score_…` column per question (`score_corners`, `score_waiting`, `score_visibility`, `score_markings`, `score_distance`, `score_signal`, `score_calming`, `score_turning`, `score_access`, `score_lighting`, `score_surface`); one per part (`corners_spread`, `markings_zebra`, `markings_desire`, `distance_lanes`, `distance_refuge`, `signal_wait`, `signal_green`, `calming_yield`, `calming_calm`, `calming_needs`); the ticks `corner_items` and `access_items`; and the measured `wait_seconds` and `walk_seconds`. Columns from earlier versions of the questions (such as `score_ramps`, `score_shade`, `ramps_rails`, `distance_corners`, `signal_access`) stay for older ratings and are empty for new ones.

## Files

| File | Purpose |
|---|---|
| `index.html` | Page layout and content |
| `app.js` | All the site's code |
| `i18n.js` | Language switcher (English, मराठी, हिन्दी) and the code that swaps the text |
| `i18n-mr.js`, `i18n-hi.js` | Marathi and Hindi translations, one entry per English sentence |
| `logo.png` | Walking Project logo (also drawn on certificates) |
| `tailwind.css` | Compiled styles |
| `neighbourhoods.json` | The neighbourhood list (approved suggestions are added nightly) |
| `profanity-words.json` | Words refused in text boxes |
| `CHANGELOG.md` | What changed in each version |
| `og-image.png` | The picture shown when a link to the site is shared (1200 × 630); the map uses DataMeet's BMC ward and MMR boundaries (CC BY-SA 2.5 India) and Natural Earth land outlines |
| `supabase-setup.sql` | Database tables, roles and access rules (safe to re-run); includes the files below |
| `supabase-scores.sql` | Score columns for road and junction ratings (safe to re-run) |
| `supabase-moderation.sql` | Refuses abusive text in the database (safe to re-run) |
| `supabase-activity.sql` | The admin activity log: who changed what, recorded by the database (safe to re-run) |
| `supabase-junction-pairs.sql` | Remembers nearby junction pins that admins or moderators chose to keep separate (safe to re-run) |
| `supabase-moderators.sql` | Switches on the moderator role and gives moderators their Admin tools (safe to re-run) |
| `supabase-sponsors.sql` | Sponsor banners and their image storage; only admins can add or remove them (safe to re-run) |
| `supabase-feed.sql` | The walking feed: posts, replies, reactions, reports and mutes, with their rules (safe to re-run) |
| `supabase-neighbourhoods.sql` | Neighbourhood suggestions table and its access rules (safe to re-run) |
| `scripts/sync-neighbourhoods.mjs`, `.github/workflows/sync-neighbourhoods.yml` | Nightly copy of approved neighbourhood names into `neighbourhoods.json` |
| `email-templates/` | Branded sign-up, password reset and change-email messages to paste into Supabase |
| `CNAME` | Custom domain for GitHub Pages (`sow.walkingproject.org`), added by GitHub |
| `tailwind.config.js`, `input.css`, `package.json` | Only needed to rebuild the styles |

Libraries load from CDNs: Leaflet, Supabase, jsPDF and Google Fonts.

After changing `app.js` or `tailwind.css`, bump the `?v=` number where `index.html` loads them, so browsers fetch the new copy.

## Languages

The switch in the header (and in the welcome popup) changes between English, Marathi and Hindi; the choice is remembered in the browser. The site is written in English and `i18n.js` swaps each English sentence for its translation as the page draws it. Each translation file is loaded only when someone picks that language.

- **To correct a translation:** open `i18n-mr.js` or `i18n-hi.js`, find the English sentence on the left and change the text on the right. Keep every `{0}`, `{1}`…: they stand for numbers and month names.
- **New text in the site:** add the English sentence and its translation to both files. Text with no entry stays in English, so nothing breaks.
- **Road, junction and neighbourhood names:** looked up from OpenStreetMap's `name:mr` and `name:hi` tags (Overpass API) and kept in the browser for 30 days. Names made only of common words and initials (SV Road, LBS Marg) are written in Devanagari automatically. Anything else stays in English; to add a name, put it in `i18n-mr.js` / `i18n-hi.js` like any other entry (for example `"Carter Road": "कार्टर रोड"`). The road and junction sidebars show the English name under a translated one, to match signboards.
- **Finding untranslated text:** switch to Marathi or Hindi, use the site, then type `sowI18n.missing()` in the browser console. It lists every piece of English text that was shown without a translation, and where.
- **What stays in English:** reviewer names and notes people type, and the admin Manage tab and admin tools. Report cards follow the chosen language.
- The current translations are a first draft and should be checked by native speakers.

## Development

- **Run locally:** `python3 -m http.server 8000`, then open `http://localhost:8000`.
- **Deploy:** put the site files in the root of the GitHub Pages branch, then hard-refresh.
- **Styles:** after adding new Tailwind classes, run `npm install` once, then `npm run build:css`. Don't build class names from pieces (like `"text-" + colour`).
- **Base map:** OpenStreetMap standard tiles (no key, attribution shown on the map), real detail up to zoom 19, enlarged to zoom 20. The satellite view uses Esri World Imagery. Report-card maps use the same OpenStreetMap tiles.
- **Database:** street audits are saved to the `road_audits` table and junction audits to `junction_audits` in Supabase (the full submission is in `audit_json`). Address search and routes use Ola Maps (key in `app.js`), falling back to OpenStreetMap. Access rules live in `supabase-setup.sql`; the anon key in the page is public by design.

## Domain

The site is served by GitHub Pages at **https://sow.walkingproject.org**.

| Where | Setting |
|---|---|
| name.com, DNS for `walkingproject.org` | `CNAME` record: host `sow` → `mangrove-leghair.github.io` |
| GitHub repo → Settings → Pages | Custom domain `sow.walkingproject.org`, **Enforce HTTPS** ticked |

Don't use name.com URL forwarding for this domain: it has no HTTPS and breaks sign-in.

## Accounts and email

Sign-in uses Supabase Auth. New accounts confirm their email by clicking a link before they can sign in; the site shows a "check your email" screen with a resend button meanwhile. Emails are sent through **Brevo** (custom SMTP), because Supabase's built-in mailer only sends a couple of emails an hour and only to the project's own team.

### Supabase → Authentication

| Page | Setting |
|---|---|
| Sign In / Providers → Email | **Confirm email** on |
| URL Configuration | Site URL `https://sow.walkingproject.org`; Redirect URLs include `https://sow.walkingproject.org/**` (and the old github.io address) |
| Emails → SMTP Settings | **Enable custom SMTP** on (values below) |
| Rate Limits | Rate limit for sending emails: `100` per hour (only adjustable once custom SMTP is on) |
| Emails → Templates | The three files in `email-templates/`, with the subjects below |

**SMTP settings**

| Field | Value |
|---|---|
| Sender email | `no-reply@walkingproject.org` |
| Sender name | `Walking Project` |
| Host | `smtp-relay.brevo.com` |
| Port | `587` |
| Minimum interval per user | `60` seconds |
| Username | the **Login** on Brevo → Settings → SMTP & API → SMTP (looks like `…@smtp-brevo.com`) |
| Password | a Brevo **SMTP key** (not an API key). Keep it in Supabase only; never commit it here |

**Email templates** (paste each file's HTML into the matching template; leave the `{{ .ConfirmationURL }}`-style placeholders as they are)

| Supabase template | Subject | File |
|---|---|---|
| Confirm signup | Confirm your email for Mumbai State of Walking | `email-templates/1-confirm-signup.html` |
| Reset password | Reset your Mumbai State of Walking password | `email-templates/2-reset-password.html` |
| Change email address | Confirm your new email address | `email-templates/3-change-email.html` |

The templates load the logo from `raw.githubusercontent.com/Mangrove-Leghair/state_of_walking_mumbai/main/logo.png`, so keep `logo.png` on the `main` branch.

### Brevo

- **Senders, Domains & Dedicated IPs → Domains:** `walkingproject.org` authenticated, with DKIM and DMARC both green.
- **Senders:** `no-reply@walkingproject.org` ("Walking Project"). Don't send from a Gmail or other free address; Brevo marks those non-compliant.
- **Transactional → Logs:** every sign-up and reset email should appear here. If one doesn't, Supabase didn't send it through Brevo (check the SMTP settings, then Supabase → Logs → Auth).

### DNS records for email (name.com, `walkingproject.org`)

| Type | Host | Value |
|---|---|---|
| TXT | *(blank)* | `brevo-code:…` (from Brevo) |
| CNAME / TXT | `brevo1._domainkey`, `brevo2._domainkey` | DKIM values from Brevo |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:rua@dmarc.brevo.com` |

Keep exactly **one** `_dmarc` record and one SPF (`v=spf1 …`) record; add new senders to the existing ones instead of creating duplicates.

### If emails don't arrive

| Symptom | Likely cause |
|---|---|
| Nothing in Brevo's logs | Custom SMTP is off or not saved, or the address was already registered (Supabase sends nothing to existing accounts) |
| Supabase log shows `535` / authentication failed | Wrong SMTP login or key |
| Email lands in Spam | DKIM or DMARC not verified yet in Brevo |
| "email rate limit exceeded" | Hourly limit reached; raise it under Rate Limits |
| Link opens github.io instead of the domain | Site URL not set to `https://sow.walkingproject.org` |
| New account has no row in `profiles` | The sign-up trigger is missing: re-run `supabase-setup.sql` |

## Versions

The site shows its version in the footer and at the bottom of the account panel (for example **v1.0**). It is set in one place, `SITE_VERSION` at the top of `app.js`, and each release gets a line in `CHANGELOG.md`.

- **Small update** (a fix, a wording change, a small tweak): add 0.01, so 1.0 → 1.01 → 1.02.
- **Larger update** (a new feature or a redesigned page): add 0.1 and drop the hundredths, so 1.02 → 1.1.
- **Major update** (a big change to how the site works): go to the next whole number, so 1.4 → 2.0.

## Backups

Two small apps copy the database to a computer, by hand or on a schedule: **State of Walking Backup** (a web page that can be installed as a desktop app) and **SoWBackup.exe** (Windows, with a tray icon and Task Scheduler support). An admin signs in; each copy holds road ratings, junction ratings, accounts, flags, overlap decisions and neighbourhood names, plus a restore script to paste into the Supabase SQL editor. Rows that already exist are left alone on restore, and links to accounts that no longer exist are cleared. A table that hasn't been set up yet is skipped.

To start again from an empty database during testing, `supabase-clear-ratings.sql` (kept outside the repository) backs up the ratings into `backup_…` tables, then deletes all road and junction ratings, flags and overlap decisions; accounts and neighbourhood names stay.

## Licence

Add your licence here.

## Neighbourhood names

The list of neighbourhoods lives in `neighbourhoods.json`. Road and junction ratings both have a neighbourhood (a junction's starts from the nearest rated road or an earlier rating of the same junction). When someone uses a neighbourhood that is not on the list, the rating saves with the name they typed, and the name goes to admins as a suggestion (table `neighbourhood_suggestions`, created by `supabase-neighbourhoods.sql`). In **Account → Admin tools → Neighbourhood names**, admins can:

- **Approve** a name: it joins the list for everyone, under the area group chosen.
- **Merge** it into an existing name: it is treated as that name from then on, and its ratings move there.
- **Reject** it: it is not added; ratings keep the name until moved.
- **Move ratings to another neighbourhood**: move every road and junction rating filed under one name to another, e.g. a misspelling into the listed name.

Approved names are copied into `neighbourhoods.json` every night by the GitHub workflow `.github/workflows/sync-neighbourhoods.yml` (script: `scripts/sync-neighbourhoods.mjs`), which commits the file only when something new was approved. It can also be run by hand from the Actions tab. For an update right away, the admin section has **Download updated neighbourhoods.json**; upload that file to GitHub in place of the old one.

In **Submissions → Manage**, ratings whose neighbourhood is not on the list show the problem "Neighbourhood not on the list".
