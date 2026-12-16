// Holt Schweizer Ausschreibungen von simap.ch (öffentliche API) und schreibt app/data/simap.json.
// Aufruf: node scripts/simap-sync.mjs [TageZurück=60]
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { themen, STICHWORTE } from './themen.mjs';
const isIT = cpv => cpv.some(c => /^(48|72)/.test(c));
// Thema muss im Titel/der Beschreibung stehen; ohne IT-CPV sogar im Titel
const themeOf = n => isIT(n.cpv) ? themen(n.t + ' ' + n.txt) : themen(n.t);


const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'app/data/simap.json');
const API = 'https://www.simap.ch/api/publications';
const DAYS = Number(process.argv[2] || 60);
const CPV = ['48000000', '72000000'];
const PROC = { open: 'Offenes Verfahren', selective: 'Selektives Verfahren', invitation: 'Einladungsverfahren', direct: 'Freihändige Vergabe' };

const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const tr = o => (o && (o.de || o.fr || o.it || o.en)) || '';
const strip = h => tr(h).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const today = ymd(new Date());
const from = new Date(); from.setDate(from.getDate() - DAYS);

async function get(url) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url, { headers: { Accept: 'application/json' } });
    if (r.ok) return r.json();
    if (r.status < 500 && ![403, 429].includes(r.status)) throw new Error(`simap ${r.status} ${url}`);
    await new Promise(s => setTimeout(s, 1500 * (i + 1)));
  }
  throw new Error('simap nicht erreichbar');
}

// 1. Projekte suchen (rollierende Paginierung): IT-CPVs plus Freitextsuche je Themen-Stichwort
const seen = new Map(), viaCpv = new Set();
async function searchAll(extra, mark) {
  let last = '';
  for (let page = 0; page < 50; page++) {
    const p = new URLSearchParams({ newestPubTypes: 'tender', newestPublicationFrom: ymd(from), ...extra });
    if (last) p.set('lastItem', last);
    let d;
    try { d = await get(`${API}/v2/project/project-search?${p}`); } catch { return; }
    for (const pr of d.projects) {
      if (mark) viaCpv.add(pr.id);
      if (!seen.has(pr.id)) seen.set(pr.id, pr);
    }
    if (!d.projects.length || !d.pagination?.lastItem || d.pagination.lastItem === last) break;
    last = d.pagination.lastItem;
  }
}
await searchAll({ cpvCodes: CPV.join(',') }, true);
for (const k of STICHWORTE.filter(k => k.length >= 3)) await searchAll({ search: k });
// Freitext-Treffer nur, wenn das Thema im Titel steht (spart Detailabrufe und Rauschen)
const projects = [...seen.values()].filter(p => viaCpv.has(p.id) || themen(tr(p.title)).length);

// 2. Details je Publikation (Frist, Beschreibung, CPV)
let errors = 0;
const notices = [];
for (let i = 0; i < projects.length; i += 5) {
  const batch = await Promise.all(projects.slice(i, i + 5).map(async p => {
    try {
      const d = await get(`${API}/v1/project/${p.id}/publication-details/${p.publicationId}`);
      const deadline = (d.dates?.offerDeadline || '').slice(0, 10) || null;
      if (!deadline || deadline < today) return null;
      const cpv = [d.base?.cpvCode?.code, ...(d.base?.additionalCpvCodes || []).map(c => c.code)].filter(Boolean);
      const a = p.orderAddress || {};
      const t = tr(p.title).replace(/^\d{4}-\d{3}\s+/, ''), txt = strip(d.procurement?.orderDescription).slice(0, 900);
      const it = viaCpv.has(p.id) || isIT(cpv);
      const th = it ? themen(t + ' ' + txt) : themen(t);
      if (!it && !th.length) return null;
      return {
        id: 'CH-' + p.publicationNumber, src: 'simap', t, th,
        org: tr(p.procOfficeName), city: tr(a.city), canton: a.cantonId || '', country: 'CHE', nuts: [], cpv,
        deadline, published: p.publicationDate, vol: 0, typ: PROC[p.processType] || p.processType || '',
        txt,
        url: `https://www.simap.ch/de/project-detail/${p.id}`, host: 'simap.ch', ted: !!d['project-info']?.publicationTed
      };
    } catch (e) { errors++; return null; }
  }));
  notices.push(...batch.filter(Boolean));
}

notices.sort((a, b) => a.deadline.localeCompare(b.deadline));
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ fetched: new Date().toISOString(), days: DAYS, count: notices.length, notices }) + '\n');
console.log(`simap: ${seen.size} Projekte gesichtet, ${projects.length} Kandidaten geprüft, ${notices.length} mit offener Frist -> app/data/simap.json${errors ? ` (${errors} Detailabrufe fehlgeschlagen)` : ''}`);
