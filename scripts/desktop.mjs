// Baut app/Signalwerk-Desktop.html: die ganze App als EINE Datei mit allen Daten, zum Öffnen per Doppelklick.
// Enthält interne Daten (Team, Referenzen, HubSpot) und wird deshalb NICHT eingecheckt (.gitignore).
// Aufruf: node scripts/desktop.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const APP = join(dirname(fileURLToPath(import.meta.url)), '../app');
const names = ['ted', 'bund', 'simap', 'themen', 'at', 'uk', 'ted-awards', 'fink-intern', 'module', 'freelance'];
const data = {};
for (const n of names) { const f = join(APP, 'data', n + '.json'); if (existsSync(f)) data[n] = JSON.parse(readFileSync(f, 'utf8')); }
let html = readFileSync(join(APP, 'index.html'), 'utf8');
const old = "const getJ=u=>fetch(u).then(r=>r.ok?r.json():null).catch(()=>null);";
if (!html.includes(old)) throw new Error('getJ nicht gefunden');
html = html.replace(old, "const getJ=u=>{const k=u.split('/').pop().replace('.json','');return window.__DATA&&k in window.__DATA?Promise.resolve(window.__DATA[k]):fetch(u).then(r=>r.ok?r.json():null).catch(()=>null)};");
const json = JSON.stringify(data).replace(/</g, '\\u003c').split(String.fromCharCode(0x2028)).join('\\u2028').split(String.fromCharCode(0x2029)).join('\\u2029');
html = html.replace('<script>', `<script>window.__DATA=${json};</script>\n<script>`);
html = html.replace(/<title>([^<]*)<\/title>/, '<title>$1 (Desktop, Stand ' + new Date().toLocaleDateString('de-DE') + ')</title>');
const out = join(APP, 'Signalwerk-Desktop.html');
writeFileSync(out, html);
console.log(out, Math.round(html.length / 1024) + ' KB', Object.keys(data).join(', '));
