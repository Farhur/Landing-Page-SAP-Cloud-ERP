// Holt passende Freelancer-Projekte von experten.darize.com (öffentliche Projektliste, laut robots.txt erlaubt)
// und schreibt app/data/darize.json. Ein einziger Abruf pro Lauf.
// Gespeichert werden nur Titel, Ort, Start, Laufzeit, ein kurzer Auszug und der Link zum Projekt.
// Namen, E-Mail und Telefon der Recruiter werden bewusst NICHT übernommen.
// Aufruf: node scripts/darize-sync.mjs
import { writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { themen } from './themen.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'app/data/darize.json');
const BASE = 'https://experten.darize.com';
const AUS = new RegExp(JSON.parse(readFileSync(join(ROOT, 'app/data/module.json'), 'utf8')).ausschluss.titel, 'iu');
const unesc = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
// Astro serialisiert Props als [Typ, Wert]: 0 = Wert, 1 = Liste von [Typ, Wert]
const dec = v => Array.isArray(v) && v.length === 2 && typeof v[0] === 'number'
  ? (v[0] === 1 ? v[1].map(dec) : dec(v[1]))
  : (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, dec(x)])) : v);
const slug = t => t.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');

const r = await fetch(`${BASE}/projekte`, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Signalwerk-Projektradar/1.0)', Accept: 'text/html' } });
if (!r.ok) { console.error(`darize ${r.status}, alte Daten bleiben stehen.`); process.exit(1); }
const h = await r.text();
// Detail-Links aus der Sitemap: id -> Pfad
const links = new Map();
try {
  const sm = await (await fetch(`${BASE}/sitemap.xml`)).text();
  for (const m of sm.matchAll(/\/projektangebot-details\/[^<]*_(\d+)</g)) links.set(m[1], m[0].slice(0, -1));
} catch {}
let list = null;
for (const m of h.matchAll(/<astro-island[^>]*props="([^"]*)"/g)) {
  if (!m[1].includes('publishEndAt')) continue;
  const p = dec(JSON.parse(unesc(m[1])));
  list = Object.values(p).find(Array.isArray);
  if (list) break;
}
if (!list?.length) { console.error('Projektliste nicht gefunden (Seitenaufbau geändert?), alte Daten bleiben stehen.'); process.exit(1); }

const heute = new Date().toISOString().slice(0, 10);
const projects = [];
for (const p of list) {
  const txt = String(p.description || '').replace(/\s+/g, ' ').trim().slice(0, 900);
  const th = themen(`${p.title} ${txt}`);
  if (!th.length || AUS.test(p.title || '')) continue;
  const loc = String(p.location || '').trim();
  projects.push({
    id: 'DZ-' + p.id, t: p.title, org: 'darize GmbH', city: loc,
    country: /schweiz|switzerland|zürich|basel|bern/i.test(loc) ? 'CHE' : /österreich|austria|wien/i.test(loc) ? 'AUT' : 'DEU',
    published: heute, start: p.startDate || '', dur: p.duration || '',
    remote: /remote/i.test(loc) ? 100 : null, endkunde: false, typ0: 'contracting',
    deadline: p.publishEndAt || '', url: BASE + (links.get(String(p.id)) || `/projektangebot-details/${slug(p.title)}_${p.id}`),
    txt, q: 'darize'
  });
}
// Ersterfassungsdatum aus dem letzten Lauf übernehmen
try {
  const alt = new Map(JSON.parse(readFileSync(OUT, 'utf8')).projects.map(x => [x.id, x.published]));
  for (const x of projects) if (alt.has(x.id)) x.published = alt.get(x.id);
} catch {}
writeFileSync(OUT, JSON.stringify({ fetched: new Date().toISOString(), quelle: 'experten.darize.com', count: projects.length, projects }, null, 1));
console.log(`darize: ${projects.length} passende von ${list.length} Projekten`);
