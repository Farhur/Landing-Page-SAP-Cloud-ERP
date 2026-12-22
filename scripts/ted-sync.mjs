// Holt aktuelle Ausschreibungen von TED (ted.europa.eu) und schreibt app/data/ted.json.
// Aufruf: node scripts/ted-sync.mjs            (Suche + Merkliste)
//         node scripts/ted-sync.mjs 99468-2024  (zusätzlich diese Bekanntmachungen)
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { themen, STICHWORTE } from './themen.mjs';
const isIT = cpv => cpv.some(c => /^(48|72)/.test(c));
// Thema muss im Titel/der Beschreibung stehen; ohne IT-CPV sogar im Titel
const themeOf = n => isIT(n.cpv) ? themen(n.t + ' ' + n.txt) : themen(n.t);


const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'app/data/ted.json');
const WATCH = join(ROOT, 'scripts/ted-watchlist.txt');
const API = 'https://api.ted.europa.eu/v3/notices/search';

// ERP-, Software- und IT-Dienstleistungs-CPVs
const CPV = ['48000000', '48100000', '48400000', '48440000', '48443000', '48450000', '48451000', '48490000',
  '72000000', '72200000', '72210000', '72212451', '72220000', '72227000', '72260000', '72261000', '72263000',
  '72265000', '72266000', '72267000', '72500000'];
const COUNTRIES = ['DEU', 'AUT'];
const DAYS_BACK = 90;
const FIELDS = ['publication-number', 'internal-identifier-proc', 'notice-title', 'title-proc', 'buyer-name', 'buyer-country', 'organisation-city-buyer',
  'classification-cpv', 'deadline-receipt-tender-date-lot', 'deadline-receipt-request', 'estimated-value-proc',
  'estimated-value-lot', 'estimated-value-cur-lot', 'publication-date', 'notice-type', 'procedure-type',
  'description-proc', 'description-lot', 'place-of-performance', 'contract-nature-main-proc',
  'identifier-lot', 'framework-agreement-lot', 'duration-period-value-lot', 'duration-period-unit-lot', 'selection-criterion-lot',
  'selection-criterion-description-lot', 'award-criterion-type-lot', 'maximum-candidates-lot', 'buyer-legal-type', 'document-url-lot'];

const ymd = d => d.toISOString().slice(0, 10).replace(/-/g, '');
const pick = (o, langs = ['deu', 'eng']) => {
  if (!o) return '';
  if (typeof o === 'string') return o;
  for (const l of langs) if (o[l]) return Array.isArray(o[l]) ? o[l][0] : o[l];
  const v = Object.values(o)[0];
  return Array.isArray(v) ? v[0] : v || '';
};
const PROC = { open: 'Offenes Verfahren', restricted: 'Nichtoffenes Verfahren', 'neg-w-call': 'Verhandlungsverfahren mit Teilnahmewettbewerb',
  'neg-wo-call': 'Verhandlungsverfahren ohne Teilnahmewettbewerb', 'comp-dial': 'Wettbewerblicher Dialog', 'innovation': 'Innovationspartnerschaft' };

async function search(query, limit = 250) {
  const out = [];
  let page = 1;
  while (out.length < 1000) {
    const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, fields: FIELDS, limit, page }) });
    if (!r.ok) throw new Error(`TED ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const d = await r.json();
    out.push(...(d.notices || []));
    if (!d.notices?.length || out.length >= d.totalNoticeCount) break;
    page++;
  }
  return out;
}

// Angaben für die Angebotsbewertung: Lose, Rahmenvertrag, Laufzeit, Eignung, Zuschlagskriterien, Bewerberzahl
const MON = { MONTH: 1, YEAR: 12, DAY: 1 / 30, WEEK: 0.25 };
function details(n) {
  const sel = n['selection-criterion-lot'] || [], aw = n['award-criterion-type-lot'] || [];
  const lots = new Set(n['identifier-lot'] || []).size || 1;
  const cnt = k => sel.filter(x => x === k).length / lots;
  const dv = (n['duration-period-value-lot'] || []).map(Number), du = n['duration-period-unit-lot'] || [];
  const dur = dv.length ? Math.round(Math.max(...dv.map((v, i) => v * (MON[du[i]] || 1)))) : 0;
  const sd = n['selection-criterion-description-lot'];
  return { btype: (n['buyer-legal-type'] || [])[0] || '', lots, fa: (n['framework-agreement-lot'] || []).some(x => x && x !== 'none'), dur,
    sel: { sui: Math.round(cnt('sui-act')), ef: Math.round(cnt('ef-stand')), tp: Math.round(cnt('tp-abil')), oth: Math.round(cnt('other')) },
    qual: aw.includes('quality'), maxc: Number((n['maximum-candidates-lot'] || [])[0]) || 0,
    seltxt: [...new Set((sd && (sd.deu || sd.eng || Object.values(sd)[0])) || [])].join(' ').replace(/\s+/g, ' ').slice(0, 1200) };
}
function map(n, watched) {
  const dls = [...(n['deadline-receipt-tender-date-lot'] || []), ...(n['deadline-receipt-request'] || [])].map(s => s.slice(0, 10)).sort();
  const dl = dls.find(d => d >= new Date().toISOString().slice(0, 10)) || dls.at(-1) || null;
  const vol = Number(n['estimated-value-proc'] || (n['estimated-value-lot'] || []).reduce((a, v) => a + Number(v || 0), 0)) || 0;
  const title = pick(n['title-proc']) || pick(n['notice-title']).split(' – ').slice(2).join(' – ') || pick(n['notice-title']);
  const desc = [pick(n['description-proc']), ...((n['description-lot'] && (n['description-lot'].deu || n['description-lot'].eng)) || [])]
    .filter(Boolean).join(' ').replace(/\s+/g, ' ').slice(0, 900);
  const nr = n['publication-number'];
  return {
    id: nr, src: 'TED', ref: pick(n['internal-identifier-proc']) || '', t: title, org: pick(n['buyer-name']), city: pick(n['organisation-city-buyer']) || '',
    country: (n['buyer-country'] || [])[0] || '', nuts: [...new Set((n['place-of-performance'] || []).filter(p => p.length > 3))],
    cpv: [...new Set(n['classification-cpv'] || [])], deadline: dl, published: (n['publication-date'] || '').slice(0, 10),
    vol, typ: PROC[n['procedure-type']] || n['procedure-type'] || '', nature: n['contract-nature-main-proc'] || '',
    txt: desc, url: `https://ted.europa.eu/de/notice/-/detail/${nr}`, docs: (n['document-url-lot'] || []).find(u => /^https:\/\//.test(u)) || '', watched: !!watched, ...details(n)
  };
}

const today = new Date();
const from = new Date(today); from.setDate(from.getDate() - DAYS_BACK);
const q = `classification-cpv IN (${CPV.join(' ')}) AND buyer-country IN (${COUNTRIES.join(' ')}) ` +
  `AND notice-type IN (cn-standard cn-social cn-desg) AND publication-date>=${ymd(from)} AND (deadline-receipt-tender-date-lot>=${ymd(today)} OR deadline-receipt-request>=${ymd(today)})`;

const watch = new Set([
  ...(existsSync(WATCH) ? readFileSync(WATCH, 'utf8').split(/\s+/).filter(s => /^\d+-\d{4}$/.test(s)) : []),
  ...process.argv.slice(2).map(s => (s.match(/(\d+-\d{4})/) || [])[1]).filter(Boolean)
]);

const found = await search(q);
const byId = new Map(found.map(n => [n['publication-number'], map(n, watch.has(n['publication-number']))]));
// Volltextsuche nach Themen-Stichworten (auch außerhalb der IT-CPVs), danach strenger lokaler Abgleich
const base = `buyer-country IN (${COUNTRIES.join(' ')}) AND notice-type IN (cn-standard cn-social cn-desg) AND publication-date>=${ymd(from)} AND (deadline-receipt-tender-date-lot>=${ymd(today)} OR deadline-receipt-request>=${ymd(today)})`;
let ft = 0;
for (let i = 0; i < STICHWORTE.length; i += 12) {
  const terms = STICHWORTE.slice(i, i + 12).map(k => `FT~"${k.replace(/"/g, '')}"`).join(' OR ');
  for (const n of await search(`(${terms}) AND ${base}`)) {
    const id = n['publication-number'];
    if (byId.has(id)) continue;
    const m = map(n, watch.has(id));
    if (themeOf(m).length) { byId.set(id, m); ft++; }
  }
}
for (const n of byId.values()) n.th = themeOf(n);
// Leadsignale: Vorinformationen und Aufrufe zur Interessenbekundung (PIN als Aufruf zum Wettbewerb) der letzten 180 Tage
const pinFrom = new Date(today); pinFrom.setDate(pinFrom.getDate() - 180);
const pinBase = `buyer-country IN (${COUNTRIES.join(' ')}) AND notice-type IN (pin-only pin-buyer pin-rtl pin-cfc-standard pin-cfc-social) AND publication-date>=${ymd(pinFrom)}`;
let pins = 0;
const addPin = (n, needTheme) => {
  const id = n['publication-number'];
  if (byId.has(id)) return;
  const m = { ...map(n, false), pin: true, deadline: null };
  const nt = [].concat(n['notice-type'] || []).join(' ');
  m.lead = /cfc/.test(nt) ? 'Aufruf zur Interessenbekundung' : 'Vorinformation';
  m.th = themeOf(m);
  if (needTheme && !m.th.length) return;
  byId.set(id, m); pins++;
};
for (const n of await search(`classification-cpv IN (${CPV.join(' ')}) AND ${pinBase}`)) addPin(n, false);
for (let i = 0; i < STICHWORTE.length; i += 12) {
  const terms = STICHWORTE.slice(i, i + 12).map(k => `FT~"${k.replace(/"/g, '')}"`).join(' OR ');
  for (const n of await search(`(${terms}) AND ${pinBase}`)) addPin(n, true);
}
const missing = [...watch].filter(id => !byId.has(id));
if (missing.length) for (const n of await search(`publication-number IN (${missing.join(' ')})`, 50)) byId.set(n['publication-number'], map(n, true));

const notices = [...byId.values()].sort((a, b) => (a.deadline || '9').localeCompare(b.deadline || '9'));
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ fetched: today.toISOString(), query: q, count: notices.length, notices }, null, 0) + '\n');
console.log(`TED: ${found.length} über IT-CPVs, ${ft} zusätzlich über Themen-Volltext, ${pins} Vorinformationen, ${missing.length} von Merkliste nachgeladen -> ${notices.length} in app/data/ted.json`);
