// Holt britische Ausschreibungen und Zuschläge von Find a Tender (OCDS, ohne Schlüssel) und schreibt app/data/uk.json.
// Aufruf: node scripts/uk-sync.mjs [TageZurück=90]
// Der stages-Filter der API liefert nur einen Teil; daher alle Releases lesen und selbst nach tag trennen.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { themen } from './themen.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'app/data/uk.json');
const API = 'https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages';
const DAYS = Number(process.argv[2] || 90);
const GBP = 1.17; // grober Umrechnungskurs in EUR, nur für Volumen-Vergleich und Score
const CORE = /^(484|4844|4845|4849|48311|48312|486|722124|7226|72227|72220)/;
const iso = d => d.toISOString().slice(0, 19);
const ago = n => { const d = new Date(); d.setDate(d.getDate() - n); return d; };
const today = new Date().toISOString().slice(0, 10);

async function* releases(days) {
  let url = `${API}?updatedFrom=${iso(ago(days))}&limit=100`;
  for (let p = 0; url && p < 1500; p++) {
    let d, last;
    for (let i = 0; i < 5 && !d; i++) {
      try { const r = await fetch(url); last = r.status; if (r.ok) d = await r.json(); else if (r.status !== 429 && r.status < 500) break; }
      catch (e) { last = e.message; }
      if (!d) await new Promise(s => setTimeout(s, 5000 * (i + 1)));
    }
    if (!d) { console.warn(`UK: Abbruch nach Seite ${p} (${last}), Teilergebnis wird gespeichert`); return; }
    yield* d.releases || [];
    url = d.links?.next;
  }
}
const cpvs = r => [...new Set([r.tender?.classification?.id, ...(r.tender?.items || []).flatMap(i => (i.additionalClassifications || []).map(c => c.id))].filter(Boolean))];
const isIT = c => c.some(x => /^(48|72)/.test(x));
const theme = (c, t, txt) => isIT(c) ? themen(t + ' ' + txt) : themen(t);
const party = (r, id) => (r.parties || []).find(p => p.id === id) || {};

const notices = new Map(), awards = new Map();
let seen = 0;
for await (const r of releases(DAYS)) {
  seen++;
  const tag = (r.tag || []).join();
  if (/award|contract/.test(tag)) { award(r); continue; }
  if (/planning/.test(tag) && !/tender/.test(tag)) { planning(r); continue; }
  if (!/^tender/.test(tag) || /Cancellation/.test(tag)) continue;
  const tn = r.tender || {}, c = cpvs(r), t = tn.title || '', txt = (tn.description || '').replace(/\s+/g, ' ').slice(0, 900);
  const th = theme(c, t, txt);
  if (!isIT(c) && !th.length) continue;
  const deadline = (tn.tenderPeriod?.endDate || '').slice(0, 10) || null;
  if (!deadline || deadline < today || tn.status === 'cancelled') continue;
  const b = party(r, r.buyer?.id), amt = tn.value?.amount || 0;
  notices.set(r.ocid, { id: 'UK-' + r.id, src: 'UK', t, org: r.buyer?.name || b.name || '', city: b.address?.locality || '', country: 'GBR',
    nuts: [], cpv: c.slice(0, 6), deadline, published: (r.date || '').slice(0, 10), vol: Math.round(amt * (tn.value?.currency === 'GBP' ? GBP : 1)),
    cur: tn.value?.currency || 'GBP', typ: tn.procurementMethodDetails || tn.procurementMethod || '', nature: tn.mainProcurementCategory || '',
    txt, th, url: `https://www.find-tender.service.gov.uk/Notice/${r.id}` });
}
// Leadsignale: Markterkundung (Preliminary market engagement, RFI) und geplante Vergaben (Planned procurement)
function planning(r) {
  const tn = r.tender || {}, pl = r.planning || {}, c = cpvs(r), t = tn.title || pl.rationale || '', txt = (tn.description || pl.rationale || '').replace(/\s+/g, ' ').slice(0, 900);
  if (!t || (notices.has(r.ocid) && !notices.get(r.ocid).pin)) return;
  const th = theme(c, t, txt);
  if (!th.length) return; // Leadsignale nur mit FINK-Thema, sonst zu viel Rauschen
  const b = party(r, r.buyer?.id), amt = tn.value?.amount || 0;
  const eng = /engagement|market/i.test(JSON.stringify(pl).slice(0, 4000) + (r.description || '')) || (pl.milestones || []).some(m => /engagement/i.test(m.type || m.title || ''));
  notices.set(r.ocid, { id: 'UK-' + r.id, src: 'UK', t, org: r.buyer?.name || b.name || '', city: b.address?.locality || '', country: 'GBR',
    nuts: [], cpv: c.slice(0, 6), deadline: null, pin: true, lead: eng ? 'Markterkundung (RFI)' : 'Geplante Vergabe', published: (r.date || '').slice(0, 10),
    vol: Math.round(amt * (tn.value?.currency === 'GBP' ? GBP : 1)), cur: tn.value?.currency || 'GBP', typ: '', nature: tn.mainProcurementCategory || '',
    txt, th, url: `https://www.find-tender.service.gov.uk/Notice/${r.id}` });
}
function award(r) {
  const tn = r.tender || {}, c = cpvs(r), t = tn.title || (r.awards || [])[0]?.title || '';
  if (!isIT(c)) return;
  const th = theme(c, t, (tn.description || '').slice(0, 900));
  if (!th.length && !c.some(x => CORE.test(x))) return;
  const winners = [...new Set((r.awards || []).filter(a => a.status !== 'cancelled').flatMap(a => (a.suppliers || []).map(s => s.name?.trim())).filter(Boolean))].slice(0, 6);
  if (!winners.length) return;
  const b = party(r, r.buyer?.id);
  const value = (r.awards || []).reduce((s, a) => s + (a.value?.amount || 0), 0) || tn.value?.amount || 0;
  awards.set(r.ocid, { src: 'UK', id: r.id, buyer: r.buyer?.name || b.name || '', city: b.address?.locality || '', country: 'GBR', t, th,
    cpv: c.slice(0, 4), winners, value: Math.round(value * GBP), date: (r.date || '').slice(0, 10), url: `https://www.find-tender.service.gov.uk/Notice/${r.id}` });
}
if (!seen) { console.error('UK: keine Releases erhalten, bestehende Datei bleibt stehen'); process.exit(1); }
for (const k of awards.keys()) notices.delete(k);
const n = [...notices.values()].sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999'));
const a = [...awards.values()].sort((x, y) => y.date.localeCompare(x.date));
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ fetched: new Date().toISOString(), count: n.length, notices: n, awards: a }) + '\n');
console.log(`UK: ${seen} Releases gelesen, ${n.length} offene IT-/Portfolio-Ausschreibungen, ${a.length} Zuschläge -> app/data/uk.json`);
