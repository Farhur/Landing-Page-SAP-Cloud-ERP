// Holt nationale Ausschreibungen vom Datenservice Öffentlicher Einkauf (oeffentlichevergabe.de),
// inkl. Bekanntmachungen von DTVP, evergabe-online, subreport u. a., und schreibt app/data/bund.json.
// Aufruf: node scripts/bund-sync.mjs [TageZurück=21]
import { writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { themen } from './themen.mjs';
const isIT = cpv => cpv.some(c => /^(48|72)/.test(c));
// Thema muss im Titel/der Beschreibung stehen; ohne IT-CPV sogar im Titel
const themeOf = n => isIT(n.cpv) ? themen(n.t + ' ' + n.txt) : themen(n.t);


const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'app/data/bund.json');
const DAYS = Number(process.argv[2] || 21);
const CPV = /^(48|72)/; // Software und IT-Dienste
const PROC = { open: 'Offenes Verfahren', restricted: 'Nichtoffenes Verfahren', 'neg-w-call': 'Verhandlungsverfahren mit Teilnahmewettbewerb',
  'neg-wo-call': 'Verhandlungsverfahren ohne Teilnahmewettbewerb', 'comp-dial': 'Wettbewerblicher Dialog', oth: 'Sonstiges Verfahren',
  'oth-single': 'Sonstiges einstufiges Verfahren', 'oth-mult': 'Sonstiges mehrstufiges Verfahren' };

const unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const one = (x, re) => { const m = x.match(re); return m ? unesc(m[1].trim()) : ''; };
const all = (x, re) => [...x.matchAll(re)].map(m => unesc(m[1].trim()));
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = ymd(new Date());

function parse(x) {
  const type = one(x, /<cbc:NoticeTypeCode[^>]*>([^<]+)</);
  if (!type.startsWith('cn')) return null;
  const cpv = [...new Set(all(x, /<cbc:ItemClassificationCode listName="cpv">(\d+)</g))];
  const dls = [...all(x, /<cac:TenderSubmissionDeadlinePeriod>[\s\S]*?<cbc:EndDate>([\d-]{10})/g),
    ...all(x, /<cac:ParticipationRequestReceptionPeriod>[\s\S]*?<cbc:EndDate>([\d-]{10})/g)].sort();
  const deadline = dls.find(d => d >= today) || dls.at(-1) || null;
  if (!deadline || deadline < today) return null;
  const proj = (x.match(/<cac:ProcurementProject>([\s\S]*?)<\/cac:ProcurementProject>/) || [])[1] || '';
  const org = (x.match(/<efac:Organization>([\s\S]*?)<\/efac:Organization>/) || [])[1] || '';
  const uris = all(x, /<cbc:URI>([^<]+)</g).filter(u => /^https?:/.test(u));
  const t = one(proj, /<cbc:Name[^>]*>([^<]+)</), txt = one(proj, /<cbc:Description[^>]*>([\s\S]*?)<\/cbc:Description>/).replace(/\s+/g, ' ').slice(0, 900);
  const th = themeOf({ cpv, t, txt });
  if (!isIT(cpv) && !th.length) return null;
  const portal = uris.find(u => !/(oeffentlichevergabe|ted\.europa|vergabekammer|bundeskartellamt)/i.test(u)) || '';
  const id = one(x, /<cbc:ID schemeName="notice-id">([^<]+)</);
  return {
    id: 'DE-' + id.slice(0, 8), uuid: id, src: 'Bund', t, th,
    org: one(org, /<cac:PartyName>\s*<cbc:Name[^>]*>([^<]+)</), city: one(org, /<cbc:CityName>([^<]+)</),
    country: one(org, /<cbc:IdentificationCode[^>]*>([^<]+)</) || 'DEU',
    nuts: [one(org, /<cbc:CountrySubentityCode[^>]*>([^<]+)</)].filter(Boolean), cpv, deadline,
    published: one(x, /<cbc:IssueDate>([\d-]{10})/), vol: Number(one(x, /<cbc:EstimatedOverallContractAmount[^>]*>([\d.]+)</)) || 0,
    typ: PROC[one(x, /<cbc:ProcedureCode listName="procurement-procedure-type">([^<]+)</)] || '',
    txt,
    portal, host: (portal.match(/^https?:\/\/([^/]+)/) || [])[1] || '',
    url: portal
  };
}

const tmp = mkdtempSync(join(tmpdir(), 'bund-'));
const byId = new Map();
let days = 0;
try {
  for (let i = 0; i < DAYS; i++) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const r = await fetch(`https://oeffentlichevergabe.de/api/notice-exports?pubDay=${ymd(d)}&format=eforms.zip`);
    if (!r.ok) continue; // Wochenende/Feiertag: kein Export
    const zip = join(tmp, 'x.zip');
    writeFileSync(zip, Buffer.from(await r.arrayBuffer()));
    let xml;
    try { xml = execFileSync('unzip', ['-p', zip], { maxBuffer: 1 << 30 }).toString('utf8'); } catch { continue; }
    days++;
    for (const doc of xml.split(/(?=<(?:ContractNotice|PriorInformationNotice|ContractAwardNotice) xmlns)/)) {
      const n = parse(doc);
      if (n && n.t && (!byId.has(n.uuid) || byId.get(n.uuid).published < n.published)) byId.set(n.uuid, n);
    }
  }
} finally { rmSync(tmp, { recursive: true, force: true }); }

const dedup = new Map();
for (const n of byId.values()) {
  const k = (n.org + '|' + n.t).toLowerCase().replace(/\s+/g, ' ');
  if (!dedup.has(k) || dedup.get(k).published < n.published) dedup.set(k, n);
}
const notices = [...dedup.values()].sort((a, b) => a.deadline.localeCompare(b.deadline));
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ fetched: new Date().toISOString(), days: DAYS, exports: days, count: notices.length, notices }) + '\n');
console.log(`Bund: ${days} Tagesexporte gelesen, ${notices.length} offene IT/Software-Ausschreibungen -> app/data/bund.json`);
const hosts = {}; notices.forEach(n => hosts[n.host] = (hosts[n.host] || 0) + 1);
console.log(Object.entries(hosts).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([h, c]) => `${h || '(kein Link)'}: ${c}`).join(', '));
