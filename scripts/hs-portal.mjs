// Sucht für offene CRM-Deals ohne Portal-Link die passende Bekanntmachung in TED
// und trägt TED-Nummer (ted) und Vergabeunterlagen (docs) in die Deal-Liste ein.
//
//   node scripts/hs-portal.mjs <pfad/zur/datei.json>           nur anzeigen
//   node scripts/hs-portal.mjs <pfad/zur/datei.json> --write   eintragen
//
// Erwartet { hubspot: { deals: [{ id, n, ph, portal?, ted?, docs?, cr? }] } }.
// Treffer-Reihenfolge: 1. Vergabenummer aus dem Deal-Namen (in Klammern) = Vergabenummer der Bekanntmachung,
// 2. Auftraggeber und mindestens zwei Titelwörter. Nur eindeutige Treffer werden eingetragen.
import { readFileSync, writeFileSync } from 'node:fs';

const [file, flag] = process.argv.slice(2);
if (!file) { console.error('Pfad zur Deal-Datei fehlt'); process.exit(1); }
const write = flag === '--write';
const data = JSON.parse(readFileSync(file, 'utf8'));
const deals = data.hubspot?.deals || [];

const API = 'https://api.ted.europa.eu/v3/notices/search';
const FIELDS = ['publication-number', 'notice-title', 'buyer-name', 'internal-identifier-proc', 'document-url-lot', 'publication-date'];
const STOP = new Set('und der die das für von mit im in zur zum des den auf bei eines einer sowie über ausschreibung beschaffung leistungen dienstleistungen gmbh'.split(' '));

async function ted(query) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, fields: FIELDS, limit: 20 }) });
    if (r.ok) return (await r.json()).notices || [];
    await new Promise(res => setTimeout(res, 1500 * (i + 1)));
  }
  return [];
}
const first = v => Array.isArray(v) ? v[0] : v && typeof v === 'object' ? first(v.deu || v.eng || Object.values(v)[0]) : v || '';
const flat = v => Array.isArray(v) ? v.flatMap(flat) : v && typeof v === 'object' ? Object.values(v).flatMap(flat) : v ? [v] : [];
const norm = v => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const words = s => [...new Set(String(s).toLowerCase().split(/[^a-zäöüß0-9/]+/).filter(w => w.length >= 5 && !STOP.has(w)))];
const q = s => s.replace(/["\\]/g, ' ').trim();
const docsOf = n => (n['document-url-lot'] || []).find(u => /^https:\/\//.test(u)) || '';

let changed = 0;
for (const d of deals) {
  if (d.ph !== 'aktiv' || d.portal || d.ted) continue;
  const nr = (d.n.match(/\(([^)]+)\)\s*$/) || [])[1] || '';
  const [org, ...rest] = d.n.replace(/\s*\([^)]*\)\s*$/, '').split(/\s+[–-]\s+/);
  const title = rest.join(' ');
  const since = (d.cr ? new Date(new Date(d.cr) - 400 * 864e5) : new Date(Date.now() - 400 * 864e5)).toISOString().slice(0, 10).replace(/-/g, '');
  let hit = null, how = '';
  if (nr && norm(nr).length >= 4) {
    const L = await ted(`internal-identifier-proc="${q(nr)}" AND publication-date>=${since}`);
    const exact = L.filter(n => flat(n['internal-identifier-proc']).some(x => norm(x) === norm(nr)));
    if (exact.length) { hit = exact.sort((a, b) => String(b['publication-date']).localeCompare(a['publication-date']))[0]; how = 'Vergabenummer ' + nr; }
  }
  if (!hit && org && title) {
    const tw = words(title);
    const L = await ted(`buyer-name~"${q(org)}" AND publication-date>=${since}`);
    const sc = L.map(n => ({ n, s: tw.filter(w => first(n['notice-title']).toLowerCase().includes(w)).length })).filter(x => x.s >= Math.min(2, tw.length));
    const best = sc.sort((a, b) => b.s - a.s)[0];
    if (best && sc.filter(x => x.s === best.s && norm(first(x.n['notice-title'])) !== norm(first(best.n['notice-title']))).length === 0) { hit = best.n; how = `Auftraggeber und ${best.s} Titelwörter`; }
  }
  if (!hit && title.length >= 12) {
    // 3. gleicher Titel (Auftraggeber oft nur als Kürzel im CRM, z. B. BMI)
    const L = await ted(`notice-title~"${q(title)}" AND publication-date>=${since}`);
    const tn = norm(title), same = L.filter(n => norm(first(n['notice-title'])).includes(tn));
    const ids = new Set(same.map(n => flat(n['internal-identifier-proc'])[0] || n['publication-number']));
    if (same.length && ids.size === 1) { hit = same.sort((a, b) => String(a['publication-date']).localeCompare(b['publication-date']))[0]; how = 'gleicher Titel'; }
    else if (same.length && new Set([...ids].map(x => String(x).replace(/\s*:\s*\d+$/, ''))).size === 1)
      console.log(`? ${d.n}: ein Verfahren mit ${ids.size} Losen, Los bitte selbst wählen: ${[...new Set(same.map(n => n['publication-number']))].slice(0, 8).join(', ')}`);
  }
  if (!hit) { console.log(`– ${d.n}: kein eindeutiger TED-Treffer`); continue; }
  const nrT = hit['publication-number'], docs = docsOf(hit);
  console.log(`✓ ${d.n}\n    TED ${nrT} (${how}) ${first(hit['notice-title']).slice(0, 90)}\n    Unterlagen: ${docs || '–'}`);
  d.ted = nrT; if (docs && !d.docs) d.docs = docs; changed++;
}
if (write && changed) { writeFileSync(file, JSON.stringify(data, null, 1)); console.log(`${changed} Deal(s) eingetragen.`); }
else console.log(`${changed} Treffer${write ? '' : ' (nur angezeigt, mit --write eintragen)'}.`);
