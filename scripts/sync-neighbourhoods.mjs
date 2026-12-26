// Adds neighbourhood names approved by admins (Supabase table neighbourhood_suggestions) to
// neighbourhoods.json. Run by .github/workflows/sync-neighbourhoods.yml; safe to run by hand:
//   node scripts/sync-neighbourhoods.mjs
// Approved names are public to read, so only the publishable key is needed.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://mqnvywdmmgcgphtautur.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_KEY || 'sb_publishable_t4pgl5-Yiom3KE3oB2v0Cw_A9ImXn8L';
const FILE = new URL('../neighbourhoods.json', import.meta.url);
const ADDED_GROUP = 'Added by admins';

// Same spelling rules as the site: case, brackets and "Mumbai" ignored
export function neighbourhoodKey(raw) {
  return String(raw || '').toLowerCase().replace(/[(),]/g, ' ').replace(/\bmumbai\b/g, ' ').replace(/\s+/g, ' ').trim();
}

// Returns the names that were added; changes data in place
export function mergeApproved(data, approved) {
  const groups = data.groups;
  const known = new Set();
  groups.forEach(g => {
    (g.names || []).forEach(n => known.add(neighbourhoodKey(n)));
    (g.eastWest || []).forEach(n => { known.add(neighbourhoodKey(`${n} (East)`)); known.add(neighbourhoodKey(`${n} (West)`)); });
  });
  const added = [];
  approved.forEach(row => {
    const name = String(row.name || '').trim().replace(/\s+/g, ' ');
    const key = neighbourhoodKey(name);
    if (!key || known.has(key)) return;
    const groupName = String(row.area_group || '').trim() || ADDED_GROUP;
    let g = groups.find(x => x.group === groupName);
    if (!g) { g = { group: groupName, names: [] }; groups.push(g); }
    if (!Array.isArray(g.names)) g.names = [];
    g.names.push(name);
    known.add(key);
    added.push(`${name} (${groupName})`);
  });
  return added;
}

async function main() {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/neighbourhood_suggestions?select=name,area_group&status=eq.approved&order=created_at.asc`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` }
  });
  if (!res.ok) throw new Error(`Supabase answered ${res.status}: ${await res.text()}`);
  const approved = await res.json();
  const data = JSON.parse(await readFile(FILE, 'utf8'));
  const added = mergeApproved(data, approved);
  if (!added.length) { console.log(`No new names (${approved.length} approved, all already in the file).`); return; }
  await writeFile(FILE, JSON.stringify(data, null, 2) + '\n');
  console.log(`Added ${added.length} name(s):\n  ${added.join('\n  ')}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(err => { console.error(err.message || err); process.exit(1); });
}
