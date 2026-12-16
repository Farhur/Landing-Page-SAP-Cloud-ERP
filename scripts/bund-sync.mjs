// Holt nationale Ausschreibungen und Zuschläge vom Datenservice Öffentlicher Einkauf (oeffentlichevergabe.de),
// inkl. Bekanntmachungen von DTVP, evergabe-online, subreport u. a., und schreibt app/data/bund.json.
// Aufruf: node scripts/bund-sync.mjs [TageZurück=21]
import { writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseEforms, parseAward, dedupe, ymd } from './eforms.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'app/data/bund.json');
const DAYS = Number(process.argv[2] || 21);
const today = ymd(new Date());

const tmp = mkdtempSync(join(tmpdir(), 'bund-'));
const byId = new Map(), awards = [];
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
      const n = parseEforms(doc, { src: 'Bund', prefix: 'DE-', country: 'DEU', today });
      if (n) { if (!byId.has(n.uuid) || byId.get(n.uuid).published < n.published) byId.set(n.uuid, n); continue; }
      const a = parseAward(doc, { src: 'Bund', country: 'DEU' });
      if (a) awards.push(a);
    }
  }
} finally { rmSync(tmp, { recursive: true, force: true }); }

const notices = dedupe(byId.values());
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ fetched: new Date().toISOString(), days: DAYS, exports: days, count: notices.length, notices, awards }) + '\n');
console.log(`Bund: ${days} Tagesexporte gelesen, ${notices.length} offene IT/Portfolio-Ausschreibungen, ${awards.length} Zuschläge -> app/data/bund.json`);
const hosts = {}; notices.forEach(n => hosts[n.host] = (hosts[n.host] || 0) + 1);
console.log(Object.entries(hosts).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([h, c]) => `${h || '(kein Link)'}: ${c}`).join(', '));
