# Mumbai State of Walking

An interactive map and audit tool for rating how walkable Mumbai's streets are. Volunteers audit a road stretch, score it on nine weighted parameters, and the site shows median walkability scores across the Mumbai Metropolitan Region. Built by the **Walking Project**.

## What it does

- **Overview / Map:** audited roads coloured 0–100 from red to green, with a road inspector and filters.
- **Submit Audit:** draw a route, choose zoning and density, and rate each parameter. No account needed.
- **Submissions:** search and filter every audit; **Inspect** shows the route on a map.
- **Analysis:** road and time-of-day medians, score spreads and temporal personal safety.
- **Accounts (optional):** username, email and password. Contributors get a dashboard of roads and kilometres reviewed, rank and milestones, plus a shareable 1080 × 1350 certificate (PNG or JPEG).
- **Leaderboard:** public ranking by roads, kilometres or audits (Analysis tab). Shows usernames only; people can opt out on their Account page.
- **Flags:** anyone can flag an audit as wrong; admins review open flags under Account > Admin tools.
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
- **Database:** audits are saved to the `road_audits` table in Supabase (the full submission is in `audit_json`). Access rules live in `supabase-setup.sql`; the anon key in the page is public by design.

## Licence

Add your licence here.
