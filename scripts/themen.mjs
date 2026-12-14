// Gemeinsame Themen-Erkennung (FINK-Portfolio) für alle Sync-Skripte. Die Liste steht in app/data/themen.json.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const THEMEN = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../app/data/themen.json'), 'utf8'));
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Kurze Abkürzungen (SAP, CRM, BPM, EAM, DMS, ECM) nur als ganzes Wort in Großbuchstaben, sonst Wortanfang ohne Groß/klein.
const rx = k => /^[A-Z0-9/]{2,5}$/.test(k) ? new RegExp(`(^|[^\\p{L}\\d])${esc(k)}(?![\\p{L}\\d])`, 'u') : new RegExp(`(^|[^\\p{L}\\d])${esc(k)}`, 'iu');
const RX = Object.fromEntries(Object.entries(THEMEN).map(([t, ks]) => [t, ks.map(rx)]));
export const themen = text => Object.keys(RX).filter(t => RX[t].some(r => r.test(text || '')));
// Alle Stichworte (für Volltextsuchen der Plattformen)
export const STICHWORTE = [...new Set(Object.values(THEMEN).flat())];
