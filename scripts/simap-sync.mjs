// Holt Schweizer Ausschreibungen von simap.ch (öffentliche API) und schreibt app/data/simap.json.
// Aufruf: node scripts/simap-sync.mjs [TageZurück=60]
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
    if (r.status < 500 && r.status !== 429) throw new Error(`simap ${r.status} ${url}`);
    await new Promise(s => setTimeout(s, 1500 * (i + 1)));
  }
  throw new Error('simap nicht erreichbar');
}

// 1. Projekte suchen (rollierende Paginierung)
const projects = [];
let last = '';
for (let page = 0; page < 50; page++) {
  const p = new URLSearchParams({ cpvCodes: CPV.join(','), newestPubTypes: 'tender', newestPublicationFrom: ymd(from) });
  if (last) p.set('lastItem', last);
  const d = await get(`${API}/v2/project/project-search?${p}`);
  projects.push(...d.projects);
  if (!d.projects.length || !d.pagination?.lastItem || d.pagination.lastItem === last) break;
  last = d.pagination.lastItem;
}

// 2. Details je Publikation (Frist, Beschreibung, CPV)
const notices = [];
for (let i = 0; i < projects.length; i += 5) {
  const batch = await Promise.all(projects.slice(i, i + 5).map(async p => {
    try {
      const d = await get(`${API}/v1/project/${p.id}/publication-details/${p.publicationId}`);
      const deadline = (d.dates?.offerDeadline || '').slice(0, 10) || null;
      if (!deadline || deadline < today) return null;
      const cpv = [d.base?.cpvCode?.code, ...(d.base?.additionalCpvCodes || []).map(c => c.code)].filter(Boolean);
      const a = p.orderAddress || {};
      return {
        id: 'CH-' + p.publicationNumber, src: 'simap', t: tr(p.title).replace(/^\d{4}-\d{3}\s+/, ''),
        org: tr(p.procOfficeName), city: tr(a.city), canton: a.cantonId || '', country: 'CHE', nuts: [], cpv,
        deadline, published: p.publicationDate, vol: 0, typ: PROC[p.processType] || p.processType || '',
        txt: strip(d.procurement?.orderDescription).slice(0, 900),
        url: `https://www.simap.ch/de/project-detail/${p.id}`, host: 'simap.ch', ted: !!d['project-info']?.publicationTed
      };
    } catch { return null; }
  }));
  notices.push(...batch.filter(Boolean));
}

notices.sort((a, b) => a.deadline.localeCompare(b.deadline));
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ fetched: new Date().toISOString(), days: DAYS, count: notices.length, notices }) + '\n');
console.log(`simap: ${projects.length} Projekte gefunden, ${notices.length} mit offener Frist -> app/data/simap.json`);
