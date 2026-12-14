// Signalwerk Morgen-Mail: neueste Ausschreibungen zu FINK-Themen als HTML.
// Aufruf: node scripts/digest.mjs [Tage]  -> schreibt digest.json mit {subject, html, text, count}
// Ohne Tagesangabe: seit gestern, montags seit Freitag.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const APP = 'https://claude.ai/artifact/RvhEjQRbZTyNseSLBZo4fU';
const dir = new URL('../app/data/', import.meta.url);
const J = n => existsSync(new URL(n + '.json', dir)) ? JSON.parse(readFileSync(new URL(n + '.json', dir))) : null;

const now = new Date(), iso = d => d.toISOString().slice(0, 10);
const days = +process.argv[2] || (now.getUTCDay() === 1 ? 3 : 1);
const since = iso(new Date(now - days * 864e5)), today = iso(now);

const themen = J('themen') || {};
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const rxEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const RX = Object.entries(themen).map(([t, ks]) => [t, ks.filter(Boolean).map(k => /^[A-Z0-9/]{2,5}$/.test(k)
  ? new RegExp(`(^|[^\\p{L}\\d])${rxEsc(k)}(?![\\p{L}\\d])`, 'u') : new RegExp(`(^|[^\\p{L}\\d])${rxEsc(k)}`, 'iu'))]);
const thOf = x => RX.filter(([, rs]) => rs.some(r => r.test(x))).map(([t]) => t);

const SRC = { ted: 'TED', bund: 'National', simap: 'simap.ch', at: 'Österreich', uk: 'UK' };
const seen = new Set(), L = [];
for (const [f, lab] of Object.entries(SRC)) {
  for (const n of J(f)?.notices || []) {
    if (!n.published || n.published < since) continue;
    const th = thOf(`${n.t} ${n.txt || ''}`);
    if (!th.length) continue;
    if (!n.pin && (!n.deadline || n.deadline < today)) continue;
    const k = (n.t + '|' + n.org).toLowerCase().replace(/\W+/g, ' ').slice(0, 120);
    if (seen.has(k)) continue; seen.add(k);
    const frist = n.deadline ? Math.round((new Date(n.deadline) - new Date(today)) / 864e5) : null;
    const tnw = /verhandlung|teilnahme|restricted|negotiat|nicht offen/i.test(n.typ || '');
    // Kurzbewertung wie im Radar: Themen, Frist, Volumen
    const spec = th.filter(x => x !== 'SAP').length;
    let s = Math.min(40, th.length * 15 + spec * 10) + (n.pin ? 10 : frist >= 21 ? 20 : frist >= 10 ? 14 : frist >= 5 ? 6 : 0) + (n.vol >= 1e6 ? 20 : n.vol >= 2e5 ? 14 : n.vol ? 8 : 10) + 20;
    s = Math.min(100, s);
    const amp = n.pin ? ['#c25400', 'Beobachten'] : frist !== null && frist < 5 ? ['#d4160f', 'Frist knapp'] : s >= 70 ? ['#0a7a3f', 'Bieten prüfen'] : ['#c25400', 'Prüfen'];
    L.push({ ...n, th, frist, tnw, s, amp, lab: n.pin ? 'Frühindikator' : lab, link: n.url || n.portal || '' });
  }
}
L.sort((a, b) => (a.pin - b.pin) || b.s - a.s || (a.frist ?? 999) - (b.frist ?? 999));
const open = L.filter(x => !x.pin), pins = L.filter(x => x.pin);
const de = d => d ? new Date(d + 'T00:00').toLocaleDateString('de-DE') : 'offen';
const eur = v => v ? (v >= 1e6 ? (v / 1e6).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' Mio. €' : Math.round(v / 1e3).toLocaleString('de-DE') + ' Tsd. €') : '';

const row = x => `<tr><td style="padding:8px;vertical-align:top"><span style="display:inline-block;width:12px;height:12px;border-radius:50%;background:${x.amp[0]}" title="${x.amp[1]}"></span></td>
<td style="padding:8px;vertical-align:top"><a href="${esc(x.link)}" style="color:#0b3d91;font-weight:600;text-decoration:none">${esc(x.t)}</a><br>
<span style="color:#555;font-size:13px">${esc(x.org)}${x.city ? ', ' + esc(x.city) : ''} · ${esc(x.lab)}${x.tnw ? ' · TNW' : ''}${x.vol ? ' · ' + eur(x.vol) : ''}</span><br>
<span style="font-size:12px;color:#0a7a3f">${x.th.map(esc).join(' · ')}</span></td>
<td style="padding:8px;vertical-align:top;white-space:nowrap;font-size:13px">${x.pin ? 'geplant' : 'Frist ' + de(x.deadline)}<br><b>FINK ${x.s}</b> · ${x.amp[1]}</td></tr>`;

const zeitraum = days === 1 ? 'seit gestern' : `der letzten ${days} Tage`;
const subject = `Signalwerk: ${open.length} neue Ausschreibungen${pins.length ? ` und ${pins.length} Frühindikatoren` : ''} zu FINK-Themen (${de(today)})`;
const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:760px;color:#1d1d1f">
<h2 style="margin:0 0 4px">Guten Morgen, Vertrieb!</h2>
<p style="margin:0 0 14px">Signalwerk hat ${open.length ? `<b>${open.length} neue Ausschreibungen</b>` : 'keine neuen offenen Ausschreibungen'} ${zeitraum} zu Ihren FINK-Themen gefunden${pins.length ? `, dazu <b>${pins.length} Frühindikatoren</b> (Vorinformationen, bevor die Ausschreibung erscheint)` : ''}. Die besten stehen oben.</p>
<p style="margin:0 0 14px;font-size:13px"><span style="color:#0a7a3f">●</span> Bieten prüfen &nbsp; <span style="color:#c25400">●</span> Prüfen oder beobachten &nbsp; <span style="color:#d4160f">●</span> Frist knapp</p>
${open.length ? `<table style="border-collapse:collapse;width:100%">${open.slice(0, 25).map(row).join('')}</table>${open.length > 25 ? `<p>… und ${open.length - 25} weitere im Radar.</p>` : ''}` : ''}
${pins.length ? `<h3 style="margin:18px 0 6px">Frühindikatoren: jetzt Kontakt aufnehmen</h3><table style="border-collapse:collapse;width:100%">${pins.slice(0, 10).map(row).join('')}</table>` : ''}
<p style="margin:18px 0 0"><a href="${APP}" style="background:#0b3d91;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Im Signalwerk-Radar bewerten</a></p>
<p style="color:#777;font-size:12px;margin-top:16px">Kurzbewertung aus Thema, Frist und Volumen. Bietstrategie, Partner, Referenzen und Berater stehen im Radar. Quellen: TED, Datenservice Öffentlicher Einkauf, simap.ch, Kerndaten Österreich, Find a Tender.</p></div>`;
const text = [`${subject}`, '', ...open.slice(0, 25).map(x => `- ${x.t} | ${x.org} | Frist ${de(x.deadline)} | FINK ${x.s} | ${x.link}`), ...(pins.length ? ['', 'Frühindikatoren:', ...pins.slice(0, 10).map(x => `- ${x.t} | ${x.org} | ${x.link}`)] : []), '', `Radar: ${APP}`].join('\n');
writeFileSync('digest.json', JSON.stringify({ subject, html, text, count: open.length, pins: pins.length, since }, null, 1));
console.log(subject);
