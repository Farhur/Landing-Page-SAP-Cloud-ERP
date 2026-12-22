// Holt österreichische Ausschreibungen aus den Kerndaten-Quellen (KDQ) nach BVergG 2018 und schreibt app/data/at.json.
// Die großen Plattformen decken den Großteil der nationalen Vergaben ab, auch unterhalb der EU-Schwelle.
// Aufruf: node scripts/at-sync.mjs [TageZurück=90]
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEforms, parseAward, dedupe, ymd } from './eforms.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'app/data/at.json');
const DAYS = Number(process.argv[2] || 90);
const QUELLEN = [
  ['ANKÖ / auftrag.at', 'https://ogd.ankoe.at/api/v1/notices'],
  ['vemap', 'https://bekanntmachungen.vemap.com/vemap-kdq-01.xml'],
  ['Bundesbeschaffung (BBG)', 'https://opendata.bbg.gv.at/kerndaten/bbg_kerndaten_viii-2-1.xml'],
  ['ÖBB (ProVia)', 'https://www.provia.at/bieterportal/ExternalProViaOpenDataService/KerndatenQuelle/oebb'],
  ['ASFINAG (ProVia)', 'https://www.provia.at/bieterportal/ExternalProViaOpenDataService/KerndatenQuelle/asfinag'],
  ['ausschreibung.at', 'https://www.ausschreibung.at/OpenData/kdq?id=87BA5ED1'],
  ['eVergabe.at', 'https://evergabe.at/NetServer/kerndaten']
];
const today = ymd(new Date());
const from = new Date(); from.setDate(from.getDate() - DAYS);
const since = ymd(from);

async function text(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url.replace(/^http:/, 'https:'));
      if (r.ok) return await r.text();
      if (r.status < 500 && r.status !== 429) return null;
    } catch { /* Netzwerkfehler: erneut versuchen */ }
    await new Promise(s => setTimeout(s, 1000 * (i + 1)));
  }
  return null;
}

const found = [], awards = [];
const stats = [];
for (const [name, url] of QUELLEN) {
  const kdq = await text(url);
  if (!kdq) { stats.push(`${name}: nicht erreichbar`); continue; }
  const items = [...kdq.matchAll(/<item[^>]*?lastmod="([^"]+)"[^>]*>\s*<url>([^<]+)<\/url>/g)]
    .filter(m => m[1].slice(0, 10) >= since).map(m => m[2].trim().replace(/&amp;/g, '&'));
  let ok = 0, hits = 0;
  for (let i = 0; i < items.length; i += 10) {
    const docs = await Promise.all(items.slice(i, i + 10).map(text));
    for (const x of docs) {
      if (!x) continue;
      ok++;
      const n = parseEforms(x, { src: 'AT', prefix: 'AT-', country: 'AUT', today, ignoreHosts: /(ted\.europa|vergabekontrolle|kerndaten)/i });
      if (n) { n.platform = name; found.push(n); hits++; continue; }
      const a = parseAward(x, { src: 'AT', country: 'AUT' });
      if (a) awards.push(a);
    }
  }
  stats.push(`${name}: ${items.length} neue Kerndaten, ${ok} gelesen, ${hits} Treffer`);
}

const notices = dedupe(found);
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ fetched: new Date().toISOString(), days: DAYS, count: notices.length, notices, awards }) + '\n');
console.log(`AT: ${notices.length} offene IT- und Portfolio-Ausschreibungen, ${awards.length} Zuschläge -> app/data/at.json\n  ` + stats.join('\n  '));
