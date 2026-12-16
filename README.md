# Mumbai State of Walking
 
An interactive map and audit tool for rating how walkable Mumbai's streets are. Volunteers audit a road stretch, score it on nine weighted parameters, and the site shows median walkability scores across the Mumbai Metropolitan Region (MMR). Built by the **Walking Project**.
 
## Features
 
- **Overview / Map:** audited roads on a Leaflet map, coloured 0-100 from red to green, with a road inspector and timing-slot and score filters.
- **Submit Audit:** draw a route (2+ waypoints inside the MMR), choose zoning and density, then rate each parameter.
- **Rate this road:** add a rating to an existing road with its details and route locked.
- **Submissions:** review saved audits; signed-in users can edit them.
- **Analytics:** road and slot medians and score spreads.
- **Walkability Report Card:** download a PDF with the score, route map, parameter breakdown and all submissions for the road.
- Responsive on phones, tablets and desktops.
 
## Scoring
 
Each parameter is scored 0-100; the total is the weighted sum. Roads with several audits use the median.
 
| Parameter | Weight |
|---|---|
| Footpath width (from a width x density matrix) | 17% |
| Continuity & Kerb Ramps | 13% |
| Surface & Obstacles | 8% |
| Crossing Safety | 13% |
| Accessibility | 10% |
| Shade & Seating | 10% |
| Personal Safety, Eyes on Street & Lighting | 12% |
| Cleanliness | 12% |
| Noise Levels | 5% |
 
Bands: Good 70-100, Moderate 40-69.9, Poor below 40.
 
## Files
 
| File | Purpose |
|---|---|
| `index.html` | The whole site |
| `tailwind.css` | Compiled Tailwind styles (keep next to `index.html`) |
| `tailwind.config.js`, `input.css`, `package.json` | Only needed to rebuild the styles |
 
Libraries loaded from CDNs: Leaflet, Supabase, jsPDF (on download) and Google Fonts. The report card map uses Esri tiles.
 
## Run and deploy
 
- **Locally:** `python3 -m http.server 8000`, then open `http://localhost:8000`.
- **GitHub Pages:** put `index.html` and `tailwind.css` in the root of the branch Pages serves. After a change, upload what changed, wait a minute or two, then hard-refresh.
- **New Tailwind classes:** run `npm install` once, then `npm run build:css`, and commit the new `tailwind.css`. Edits using classes already in the page need no rebuild. Don't build class names from pieces in code (like `"text-" + colour`).
 
## Supabase
 
Audits are saved in the browser first and synced to a `road_audits` table. If Supabase is unreachable the site keeps working from the browser.
 
Columns: `id` (primary key), `road_id`, `road_name`, `locality`, `zoning`, `density`, `personal_safety`, `accessibility`, `safety_eyes`, `safety_lighting`, `audit_date`, `timing_slot`, `overall_median`, `audit_json` (the full submission) and `updated_at`.
 
To add the accessibility column to an existing table:
 
```sql
alter table public.road_audits
  add column if not exists accessibility numeric;
```
 
If a column is missing, the site falls back to saving `id`, `road_id`, `road_name` and `audit_json` only. Check your row-level security policies, because the anon key is visible to anyone.
 
## Known limits
 
- The PDF uses Helvetica, so non-Latin text (for example Devanagari) prints as `?`.
- If Esri tiles are blocked, the report card shows the route on a plain grid.
 
## Licence
 
Add your licence here.
 
