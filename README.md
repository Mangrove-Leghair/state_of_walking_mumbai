# Mumbai State of Walking

An interactive map and audit tool for measuring how walkable Mumbai's streets are. Volunteers audit a stretch of road, score it on nine weighted parameters, and the site shows median walkability scores for every audited road across the Mumbai Metropolitan Region (MMR).

Built by the **Walking Project**.

## Features

- **Overview / Map:** a Leaflet map of audited roads, coloured from red (poor) to green (good) on a 0-100 scale, with a road inspector sidebar and filters for timing slot and score band.
- **Submit Audit:** draw a route (at least two waypoints, inside the MMR), enter the road details, choose zoning and density, then rate each parameter.
- **Rate this road:** add a new rating to a road that already exists. The route and road details are prefilled and locked.
- **Submissions:** review saved audits. Signed-in users can edit saved entries.
- **Analytics:** road and slot medians and score distributions.
- **Walkability Report Card (PDF):** after submitting, download a printable report with the score, route map, parameter breakdown and all submissions on that road.
- **Responsive:** works on phones, tablets and desktops.
- **Unsaved-changes guard** and keyboard/screen-reader accessibility (focus handling, Escape to close panels).

## How scoring works

Each audit scores nine parameters from 0 to 100. The total is the weighted sum, on a 0-100 scale.

| Parameter | Weight |
|---|---|
| Footpath width | 17% |
| Continuity & Kerb Ramps | 13% |
| Surface & Obstacles | 8% |
| Crossing Safety | 13% |
| Shade & Seating | 10% |
| Cleanliness | 12% |
| Noise Levels | 5% |
| Personal Safety & Eyes on Street | 12% |
| Accessibility | 10% |
| **Total** | **100%** |

- **Footpath width** is scored from a lookup matrix of width band against the street's density level (Low, Medium or High).
- **Bands:** Good 70-100, Moderate 40-69.9, Poor below 40.
- **Roads with several audits** use the median, so one outlier does not distort the result.
- **Accessibility** was added after the first audits. An audit with no Accessibility score counts it as 0.

## Tech stack

- A single `index.html` with inline JavaScript, no framework
- [Tailwind CSS](https://tailwindcss.com/) 3.4, compiled to `tailwind.css`
- [Leaflet](https://leafletjs.com/) 1.9.4 for the map (loaded from unpkg)
- [Supabase](https://supabase.com/) for storage and sign-in (loaded from jsDelivr)
- [jsPDF](https://github.com/parallax/jsPDF) 2.5.1 for the PDF report card (loaded from cdnjs when needed)
- Google Fonts (Open Sans)
- Esri street tiles for the report card's route map

## Project files

| File | Purpose |
|---|---|
| `index.html` | The whole site |
| `tailwind.css` | Compiled Tailwind styles (must sit next to `index.html`) |
| `tailwind.config.js` | Tailwind settings: Open Sans and the `audit-*` colours |
| `input.css` | Tailwind entry file |
| `package.json` | The `build:css` script |

## Running locally

Open `index.html` in a browser. Some features, such as Supabase sync, work best from a local server:

```bash
python3 -m http.server 8000
# then visit http://localhost:8000
```

## Changing styles

If you add a new Tailwind class to `index.html`, rebuild the stylesheet and commit the result:

```bash
npm install        # once
npm run build:css  # regenerates tailwind.css
```

Edits that use only classes already in the page do not need a rebuild. Do not build class names from pieces in code (for example `"text-" + colour`), because the build will not find them.

## Deploying to GitHub Pages

1. Put `index.html` and `tailwind.css` in the root of the branch Pages serves.
2. In the repository, open Settings, then Pages, and pick that branch.
3. After a change, upload only the files that changed, wait a minute or two, then hard-refresh the site.

## Supabase setup

Audits are saved in the browser first and synced to a Supabase table named `road_audits`. The page's configuration is in the "Supabase configuration" section of `index.html`. If Supabase is unreachable, the site tells you and keeps working with what is in the browser.

Columns the site reads and writes:

| Column | Notes |
|---|---|
| `id` | Primary key (the review ID, e.g. `REV-...`) |
| `road_id`, `road_name`, `locality` | Road identity |
| `zoning`, `density` | Road details |
| `personal_safety`, `accessibility` | Copied out of the audit for querying |
| `audit_date`, `timing_slot` | When the audit was done |
| `overall_median` | Latest road median |
| `audit_json` | The full submission, including all scores |
| `updated_at` | Last change |

To add the `accessibility` column to an existing table:

```sql
alter table public.road_audits
  add column if not exists accessibility numeric;
```

If a column is missing, the site falls back to saving just `id`, `road_id`, `road_name` and `audit_json`, so audits still save.

Review your Supabase row-level security policies so the table allows only what you intend. The anon key is visible to anyone who opens the page.

## Known limits

- The PDF report card uses built-in Helvetica, so non-Latin characters (for example Devanagari) print as `?`.
- The report card's route map depends on Esri tiles loading. If they are blocked, the PDF shows the route on a plain grid labelled "Basemap unavailable".
- jsPDF is loaded from the internet when someone clicks Download, so the button needs a connection.

## Licence and credits

Add your licence here.

Developed by the Walking Project.
