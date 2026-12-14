// Holt passende Freelancer-Projekte von freelancermap.de (öffentliche Projektsuche, laut robots.txt erlaubt)
// und schreibt app/data/freelance.json. Schonend: eine Ergebnisseite je Suchbegriff, Pause zwischen den Abrufen.
// Gespeichert werden nur Titel, Anbieter, Ort, Start, Laufzeit, ein kurzer Auszug und der Link zum Projekt.
// GULP und freelance.de untersagen automatisches Auslesen und werden deshalb NICHT abgefragt.
// Aufruf: node scripts/freelance-sync.mjs [TageZurück=21]
import { writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { themen } from './themen.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'app/data/freelance.json');
const DAYS = Number(process.argv[2] || 21);
const BASE = 'https://www.freelancermap.de';
const QUERIES = ['SAP FI', 'SAP CO', 'SAP S/4HANA', 'SAP VIM', 'SAP DRC', 'E-Rechnung SAP', 'SAP BTP', 'SAP Integration Suite', 'SAP CPI',
  'SAP PM', 'SAP Archivierung', 'SAP ABAP', 'OpenText', 'Atlassian Jira', 'HubSpot', 'Neptune DXP', 'Signavio', 'SAP Basis'];
const AUS = new RegExp(JSON.parse(readFileSync(join(ROOT, 'app/data/module.json'), 'utf8')).ausschluss.titel, 'iu');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const strip = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const since = Date.now() - DAYS * 864e5;

async function page(q) {
  const r = await fetch(`${BASE}/projekte?query=${encodeURIComponent(q)}`, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Signalwerk-Projektradar/1.0)', Accept: 'text/html' } });
  if (!r.ok) throw new Error(`freelancermap ${r.status} für "${q}"`);
  const h = await r.text();
  const m = h.match(/data-component-name="ProjectSearch"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error('Projektliste nicht gefunden (Seitenaufbau geändert?)');
  return JSON.parse(m[1])?.initialState?.result?.projects || [];
}

const seen = new Map();
let ok = 0;
for (const q of QUERIES) {
  try {
    for (const p of await page(q)) {
      const cr = Date.parse(p.created);
      if (!cr || cr < since || seen.has(p.id)) continue;
      const txt = strip(p.description).slice(0, 900);
      const th = themen(`${p.title} ${txt}`);
      if (!th.length) continue;
      if ((p.projectContractType?.type || 'contracting') !== 'contracting' || AUS.test(p.title)) continue;
      const rem = p.projectContractType?.remoteInPercent;
      seen.set(p.id, {
        id: 'FM-' + p.id, t: p.title, org: p.company || 'Projektanbieter (anonym)', city: p.city || p.locations?.[0]?.name || '',
        country: p.country?.iso2 === 'CH' ? 'CHE' : p.country?.iso2 === 'AT' ? 'AUT' : 'DEU',
        published: p.created.slice(0, 10), start: p.beginningText || (p.beginningMonth ? `${p.beginningMonth}/${p.beginningYear}` : ''),
        dur: p.durationText || '', remote: typeof rem === 'number' ? rem : null, endkunde: !!p.endcustomer,
        typ0: p.projectContractType?.type || '',
        url: BASE + (p.links?.project || '/projekt/' + p.slug), txt, q
      });
    }
    ok++;
  } catch (e) { console.warn(String(e.message || e)); }
  await sleep(2500);
}
if (!ok) { console.error('Keine Suche erfolgreich, alte Daten bleiben stehen.'); process.exit(1); }
const projects = [...seen.values()].sort((a, b) => b.published.localeCompare(a.published));
writeFileSync(OUT, JSON.stringify({ fetched: new Date().toISOString(), quelle: 'freelancermap.de', days: DAYS, count: projects.length, projects }, null, 1));
console.log(`freelancermap: ${projects.length} passende Projekte aus ${ok} Suchen`);
