# Mumbai State of Walking

An interactive map and audit tool for rating how walkable Mumbai's streets are. Volunteers audit a road stretch, score it on nine weighted parameters, and the site shows median walkability scores across the Mumbai Metropolitan Region. Built by the **Walking Project**.

## What it does

- **Overview / Map:** audited roads coloured 0–100 from red to green, with a road inspector and filters. Roads rated by side show two thin lines, one per footpath.
- **Submit rating:** choose a street or a junction. Streets: place A and B pins (tap or search), describe the road, pick the footpath if the two sides differ, rate it, and optionally rate the opposite footpath before submitting. No account needed.
- **Junctions:** 10 crossing-safety parameters (crossings 10, desire lines 10, signal 15, distance and refuges 15, turning speed 15, ramps 10, visibility 10, clear corners 5, lighting 5, shade 5), plus unscored problems such as vehicles stopping on the zebra crossing, stored in the `junction_audits` table and shown on the map as concentric circles above the roads. Junction scores are kept separate from the city street score. Each junction rating has a PDF report card, counts on the leaderboard and dashboards, and can be edited by admins.
- **Roles:** contributors submit; moderators can edit any street or junction rating (including routes) and mark flags fixed or dismissed, and their flags go to the top of the queue; admins can also delete ratings, merge roads and set roles.
- **Monsoon conditions:** ratings dated 1 Jun–15 Oct (streets and junctions) also ask about rain, waterlogging, how long water stays, where it collects (footpath, road shoulder, carriageway, or the whole road edge to edge), slippery surfaces, shelter from rain and hazards. These give a separate monsoon score (water 45%, slipperiness 30%, shelter from rain 10%, hazards 15%) and never change the walkability score. They're saved in `audit_json.monsoon` and shown in the review, map popups, road details and the Seasons card.
- **Submissions:** search and filter every audit; **Inspect** shows the route on a map.
- **Analysis:** road, time-of-day and season medians (monsoon 1 Jun–15 Oct, winter 16 Oct–15 Mar, summer 16 Mar–31 May), score spreads, temporal personal safety, junctions, and change over time on the same stretch.
- **Accounts (optional):** username, email and password. Contributors get a dashboard of roads and kilometres reviewed, rank and milestones, plus a shareable 1080 × 1350 certificate (PNG or JPEG).
- **Leaderboard:** public ranking by roads, kilometres or audits (Analysis tab). Shows usernames only; people can opt out on their Account page.
- **Flags:** anyone can flag an audit as wrong; admins review open flags under Account > Admin tools.
- **Overlapping roads:** a warning appears when a new route runs along a road that is already rated; admins can merge overlapping roads or keep both under Account > Admin tools.
- **Admins:** edit and delete entries, and grant admin access to others.
- **Report Card:** a downloadable PDF for each road.

## Scoring

Each parameter is scored 0–100; the total is the weighted sum. Roads with several audits use the median. Bands: Good 70+, Moderate 40–69.9, Poor below 40.

| Parameter | Weight |
|---|---|
| Footpath width | 17% |
| Continuity & Kerb Ramps | 13% |
| Crossing Safety | 13% |
| Personal Safety, Eyes on Street & Lighting | 12% |
| Cleanliness | 12% |
| Accessibility | 10% |
| Shade & Seating | 10% |
| Surface & Obstacles | 8% |
| Noise Levels | 5% |

## Files

| File | Purpose |
|---|---|
| `index.html` | Page layout and content |
| `app.js` | All the site's code |
| `logo.png` | Walking Project logo (also drawn on certificates) |
| `tailwind.css` | Compiled styles |
| `neighbourhoods.json` | Neighbourhood suggestions |
| `supabase-setup.sql` | Database tables, roles and access rules (safe to re-run) |
| `tailwind.config.js`, `input.css`, `package.json` | Only needed to rebuild the styles |

Libraries load from CDNs: Leaflet, Supabase, jsPDF and Google Fonts.

After changing `app.js` or `tailwind.css`, bump the `?v=` number where `index.html` loads them, so browsers fetch the new copy.

## Development

- **Run locally:** `python3 -m http.server 8000`, then open `http://localhost:8000`.
- **Deploy:** put the site files in the root of the GitHub Pages branch, then hard-refresh.
- **Styles:** after adding new Tailwind classes, run `npm install` once, then `npm run build:css`. Don't build class names from pieces (like `"text-" + colour`).
- **Database:** street audits are saved to the `road_audits` table and junction audits to `junction_audits` in Supabase (the full submission is in `audit_json`). Address search and routes use Ola Maps (key in `app.js`), falling back to OpenStreetMap. Access rules live in `supabase-setup.sql`; the anon key in the page is public by design.

## Licence

Add your licence here.
