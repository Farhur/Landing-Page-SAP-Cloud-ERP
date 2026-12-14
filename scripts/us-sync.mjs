// USA: Zuschläge der US-Bundesbehörden (USAspending.gov, ohne Schlüssel) und, falls erreichbar, offene Ausschreibungen
// von SAM.gov (Schlüssel kommt als X-Api-Key über den Proxy bzw. als Umgebungsvariable SAM_API_KEY). Schreibt app/data/us.json.
// Aufruf: node scripts/us-sync.mjs [MonateZuschläge=12]
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { THEMEN, themen } from './themen.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'app/data/us.json');
const MONTHS = Number(process.argv[2] || 12);
const USD = 0.92; // grober Umrechnungskurs in EUR, nur für Volumen-Vergleich und Score
const d10 = d => d.toISOString().slice(0, 10);
const from = new Date(); from.setMonth(from.getMonth() - MONTHS);
// Englische, eindeutige Suchbegriffe je Thema (Freitext der Vertragsbeschreibung)
const SUCHE = {
  SAP: ['SAP', 'S/4HANA', 'SuccessFactors', 'SAP Ariba'],
  OpenText: ['OpenText', 'Documentum', 'Enterprise Content Management', 'Records Management'],
  Fuhrparksoftware: ['Fleet Management System', 'Fleet Management Software'],
  CRM: ['Customer Relationship Management', 'Salesforce', 'Dynamics 365 CRM'],
  BPM: ['Business Process Management', 'Signavio', 'Process Mining'],
  EAM: ['Enterprise Asset Management', 'Maximo', 'CMMS'],
  'KI-Telefonassistenz': ['Conversational AI', 'Voice Assistant', 'Contact Center as a Service', 'Virtual Agent']
};
const FIELDS = ['Award ID', 'Recipient Name', 'Award Amount', 'Awarding Agency', 'Awarding Sub Agency', 'Description',
  'Start Date', 'generated_internal_id', 'Place of Performance State Code'];

async function post(body) {
  for (let i = 0; i < 4; i++) {
    const r = await fetch('https://api.usaspending.gov/api/v2/search/spending_by_award/', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    if (r?.ok) return r.json();
    await new Promise(s => setTimeout(s, 3000 * (i + 1)));
  }
  return { results: [] };
}

const awards = new Map();
for (const [thema, terms] of Object.entries(SUCHE)) {
  for (const term of terms) {
    for (let page = 1; page <= 2; page++) {
      const d = await post({ filters: { keywords: [term], award_type_codes: ['A', 'B', 'C', 'D'],
        time_period: [{ start_date: d10(from), end_date: d10(new Date()) }] }, fields: FIELDS, limit: 100, page,
        sort: 'Award Amount', order: 'desc' });
      for (const a of d.results || []) {
        const desc = (a.Description || '').replace(/\s+/g, ' ').trim();
        const th = themen(desc);
        if (!th.length || awards.has(a.generated_internal_id)) continue;
        awards.set(a.generated_internal_id, { src: 'US', id: a['Award ID'], buyer: [a['Awarding Agency'], a['Awarding Sub Agency']].filter(Boolean).join(' / '),
          city: a['Place of Performance State Code'] || '', country: 'USA', t: desc.slice(0, 160), th, cpv: [],
          winners: [a['Recipient Name']].filter(Boolean), value: Math.round((a['Award Amount'] || 0) * USD), date: a['Start Date'] || '',
          url: `https://www.usaspending.gov/award/${a.generated_internal_id}` });
      }
      if (!d.page_metadata?.hasNext) break;
    }
  }
}

// SAM.gov: offene Ausschreibungen (nur wenn der Schlüssel funktioniert)
const notices = [], today = new Date();
const mdY = d => `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`;
const posted = new Date(); posted.setDate(posted.getDate() - 60);
let sam = 'nicht erreichbar';
for (const term of Object.values(SUCHE).flat()) {
  const q = new URLSearchParams({ postedFrom: mdY(posted), postedTo: mdY(today), limit: '100', title: term, ptype: 'o,k,p' });
  if (process.env.SAM_API_KEY) q.set('api_key', process.env.SAM_API_KEY);
  const r = await fetch('https://api.sam.gov/opportunities/v2/search?' + q).catch(() => null);
  if (!r?.ok) { sam = `nicht erreichbar (${r?.status || 'Netzwerk'})`; break; }
  sam = 'ok';
  for (const o of (await r.json()).opportunitiesData || []) {
    const deadline = (o.responseDeadLine || '').slice(0, 10);
    const th = themen(o.title || '');
    if (!th.length || !deadline || deadline < d10(today) || notices.some(n => n.id === 'US-' + o.noticeId)) continue;
    notices.push({ id: 'US-' + o.noticeId, src: 'US', t: o.title, org: o.fullParentPathName || o.department || '', city: o.placeOfPerformance?.city?.name || '',
      country: 'USA', nuts: [], cpv: [], naics: o.naicsCode || '', deadline, published: (o.postedDate || '').slice(0, 10), vol: 0,
      typ: o.type || '', nature: '', txt: '', th, url: o.uiLink || `https://sam.gov/opp/${o.noticeId}/view` });
  }
}
if (!awards.size && !notices.length) { console.error('US: keine Daten erhalten, bestehende Datei bleibt stehen'); process.exit(1); }
const a = [...awards.values()].sort((x, y) => y.value - x.value);
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ fetched: new Date().toISOString(), months: MONTHS, sam, count: notices.length, notices, awards: a }) + '\n');
console.log(`US: ${a.length} Zuschläge (USAspending), SAM.gov ${sam}: ${notices.length} offene Ausschreibungen -> app/data/us.json`);
