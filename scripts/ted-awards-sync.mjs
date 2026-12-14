// Holt Zuschlagsbekanntmachungen (wer hat was gewonnen?) von TED für DE und AT und schreibt app/data/ted-awards.json.
// Behalten werden Zuschläge zu FINK-Portfolio-Themen und zu ERP-/Software-Kern-CPVs.
// Aufruf: node scripts/ted-awards-sync.mjs [MonateZurück=12]
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { themen, STICHWORTE } from './themen.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'app/data/ted-awards.json');
const API = 'https://api.ted.europa.eu/v3/notices/search';
const MONTHS = Number(process.argv[2] || 12);
// ERP, Geschäftssoftware, Dokumentenmanagement, CRM, Implementierung und Beratung
const KERN = ['48400000', '48440000', '48443000', '48450000', '48451000', '48490000', '48311000', '48312000', '48600000',
  '72212451', '72212443', '72212440', '72263000', '72265000', '72266000', '72267000', '72227000', '72220000'];
const FIELDS = ['publication-number', 'notice-title', 'title-proc', 'buyer-name', 'buyer-country', 'organisation-city-buyer',
  'classification-cpv', 'winner-name', 'organisation-name-tenderer', 'result-value-notice', 'tender-value',
  'publication-date', 'description-proc'];
const ymd = d => d.toISOString().slice(0, 10).replace(/-/g, '');
const pick = o => { if (!o) return ''; if (typeof o === 'string') return o; for (const l of ['deu', 'eng']) if (o[l]) return [].concat(o[l])[0]; return [].concat(Object.values(o)[0] || '')[0]; };
const list = o => { if (!o) return []; if (Array.isArray(o)) return o; return o.deu || o.eng || Object.values(o)[0] || []; };
const isIT = cpv => cpv.some(c => /^(48|72)/.test(c));

async function search(query) {
  const out = [];
  for (let page = 1; page <= 40; page++) {
    let d;
    for (let i = 0; i < 3; i++) {
      const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, fields: FIELDS, limit: 250, page }) });
      if (r.ok) { d = await r.json(); break; }
      if (i === 2) throw new Error(`TED ${r.status}: ${(await r.text()).slice(0, 300)}`);
      await new Promise(s => setTimeout(s, 2000 * (i + 1)));
    }
    out.push(...(d.notices || []));
    if (!d.notices?.length || out.length >= d.totalNoticeCount) break;
  }
  return out;
}

const from = new Date(); from.setMonth(from.getMonth() - MONTHS);
const base = `buyer-country IN (DEU AUT) AND notice-type IN (can-standard can-social) AND publication-date>=${ymd(from)}`;
const byId = new Map();
function add(n, needTheme) {
  const nr = n['publication-number'];
  if (byId.has(nr)) return;
  const cpv = [...new Set(n['classification-cpv'] || [])];
  const t = pick(n['title-proc']) || pick(n['notice-title']).split(' – ').slice(2).join(' – ') || pick(n['notice-title']);
  const txt = pick(n['description-proc']).replace(/\s+/g, ' ');
  const th = isIT(cpv) ? themen(t + ' ' + txt) : themen(t);
  if (needTheme && !th.length) return;
  const winners = [...new Set([...list(n['winner-name']), ...list(n['organisation-name-tenderer'])].map(s => String(s).trim()).filter(Boolean))].slice(0, 6);
  if (!winners.length) return;
  const value = Math.max(0, ...[].concat(n['result-value-notice'] || [], n['tender-value'] || []).map(Number).filter(v => v > 0));
  byId.set(nr, { src: 'TED', id: nr, buyer: pick(n['buyer-name']), city: pick(n['organisation-city-buyer']),
    country: (n['buyer-country'] || [])[0] || '', t, th, cpv: cpv.slice(0, 4), winners, value: value > 0 ? value : 0,
    date: (n['publication-date'] || '').slice(0, 10), url: `https://ted.europa.eu/de/notice/-/detail/${nr}` });
}

for (const n of await search(`classification-cpv IN (${KERN.join(' ')}) AND ${base}`)) add(n, false);
const kern = byId.size;
for (let i = 0; i < STICHWORTE.length; i += 12) {
  const terms = STICHWORTE.slice(i, i + 12).map(k => `FT~"${k.replace(/"/g, '')}"`).join(' OR ');
  for (const n of await search(`(${terms}) AND ${base}`)) add(n, true);
}
const awards = [...byId.values()].sort((a, b) => b.date.localeCompare(a.date));
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ fetched: new Date().toISOString(), months: MONTHS, count: awards.length, awards }) + '\n');
console.log(`TED-Zuschläge: ${kern} über ERP-/Software-CPVs, ${awards.length - kern} über Themen-Volltext -> ${awards.length} in app/data/ted-awards.json`);
