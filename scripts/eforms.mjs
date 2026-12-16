// Gemeinsamer Parser für eForms-Bekanntmachungen (eForms-DE und eForms-AT / Kerndaten).
import { themen } from './themen.mjs';

export const isIT = cpv => cpv.some(c => /^(48|72)/.test(c));
// Thema muss im Titel/der Beschreibung stehen; ohne IT-CPV sogar im Titel
export const themeOf = n => isIT(n.cpv) ? themen(n.t + ' ' + n.txt) : themen(n.t);
export const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const PROC = { open: 'Offenes Verfahren', restricted: 'Nichtoffenes Verfahren', 'neg-w-call': 'Verhandlungsverfahren mit Teilnahmewettbewerb',
  'neg-wo-call': 'Verhandlungsverfahren ohne Teilnahmewettbewerb', 'comp-dial': 'Wettbewerblicher Dialog', oth: 'Sonstiges Verfahren',
  'oth-single': 'Sonstiges einstufiges Verfahren', 'oth-mult': 'Sonstiges mehrstufiges Verfahren', innovation: 'Innovationspartnerschaft' };
const Q = `["']`;
const unesc = s => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#13;/g, '').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
const one = (x, re) => { const m = x.match(re); return m ? unesc(m[1].trim()) : ''; };
const all = (x, re) => [...x.matchAll(re)].map(m => unesc(m[1].trim()));
const re = (s, f = '') => new RegExp(s.replace(/'Q'/g, Q), f);

/**
 * Wandelt eine eForms-Bekanntmachung in einen Signalwerk-Datensatz.
 * Liefert null für alles, was keine offene Ausschreibung (cn-*) mit IT-CPV oder Portfolio-Thema ist.
 */
export function parseEforms(x, { src, prefix, country, today, ignoreHosts = /(oeffentlichevergabe|ted\.europa|vergabekammer|bundeskartellamt)/i }) {
  x = x.replace(/<(\/?)[a-z]+:(ContractNotice|ContractAwardNotice|PriorInformationNotice)\b/g, '<$1$2');
  const type = one(x, /<cbc:NoticeTypeCode[^>]*>([^<]+)</);
  // Vorinformationen ohne Aufruf zum Wettbewerb = Frühindikator (geplante Ausschreibung)
  const pin = /^pin-(only|buyer|rtl|tran)/.test(type);
  if (!type.startsWith('cn') && !type.startsWith('pin-cfc') && !pin) return null;
  const cpv = [...new Set(all(x, re(`<cbc:ItemClassificationCode listName='Q'cpv'Q'>(\\d+)<`, 'g')))];
  const dls = [...all(x, /<cac:TenderSubmissionDeadlinePeriod>[\s\S]*?<cbc:EndDate>([\d-]{10})/g),
    ...all(x, /<cac:ParticipationRequestReceptionPeriod>[\s\S]*?<cbc:EndDate>([\d-]{10})/g)].sort();
  const deadline = pin ? null : dls.find(d => d >= today) || dls.at(-1) || null;
  if (!pin && (!deadline || deadline < today)) return null;
  const proj = (x.match(/<cac:ProcurementProject>([\s\S]*?)<\/cac:ProcurementProject>/) || [])[1] || '';
  const org = (x.match(/<efac:Organization>([\s\S]*?)<\/efac:Organization>/) || [])[1] || '';
  const t = one(proj, /<cbc:Name[^>]*>([^<]+)</);
  const txt = one(proj, /<cbc:Description[^>]*>([\s\S]*?)<\/cbc:Description>/).replace(/\s+/g, ' ').slice(0, 900);
  if (!t) return null;
  const th = themeOf({ cpv, t, txt });
  if (!isIT(cpv) && !th.length) return null;
  const uris = all(x, /<cbc:URI>([^<]+)</g).filter(u => /^https?:/.test(u));
  const portal = uris.find(u => !ignoreHosts.test(u)) || '';
  const docs = [...x.matchAll(/<cac:CallForTendersDocumentReference>([\s\S]*?)<\/cac:CallForTendersDocumentReference>/g)]
    .map(m => (m[1].match(/<cbc:URI>(https:[^<]+)</) || [])[1]).find(Boolean)?.replace(/&amp;/g, '&') || '';
  const id = one(x, re(`<cbc:ID schemeName='Q'notice-id'Q'>([^<]+)<`));
  return {
    id: prefix + id.slice(0, 8), uuid: id, src, ref: one(proj, /<cbc:ID[^>]*>([^<]+)</), t, th,
    org: one(org, /<cac:PartyName>\s*<cbc:Name[^>]*>([^<]+)</), city: one(org, /<cbc:CityName>([^<]+)</),
    country: one(org, /<cbc:IdentificationCode[^>]*>([^<]+)</) || country,
    nuts: [one(org, /<cbc:CountrySubentityCode[^>]*>([^<]+)</)].filter(Boolean), cpv, deadline,
    published: one(x, /<cbc:IssueDate>([\d-]{10})/), vol: Number(one(x, /<cbc:EstimatedOverallContractAmount[^>]*>([\d.]+)</)) || 0,
    typ: PROC[one(x, re(`<cbc:ProcedureCode listName='Q'procurement-procedure-type'Q'>([^<]+)<`))] || '',
    pin, txt, portal, host: (portal.match(/^https?:\/\/([^/]+)/) || [])[1] || '', url: portal, docs, ...details(x)
  };
}

/** Angaben für die Angebotsbewertung: Lose, Rahmenvertrag, Laufzeit, Eignungskriterien, Zuschlagskriterien, Bewerberzahl */
const MON = { MONTH: 1, ANN: 12, YEAR: 12, DAY: 1 / 30, WEEK: 0.25 };
function details(x) {
  const lots = (x.match(/<cac:ProcurementProjectLot>/g) || []).length || 1;
  const sel = all(x, /<efac:SelectionCriteria>[\s\S]*?<cbc:CriterionTypeCode[^>]*>([^<]+)</g);
  const cnt = k => Math.round(sel.filter(v => v === k).length / lots);
  const durs = [...x.matchAll(/<cbc:DurationMeasure unitCode=["']([A-Z]+)["']>([\d.]+)</g)].map(m => +m[2] * (MON[m[1]] || 1));
  const seltxt = [...new Set([...x.matchAll(/<efac:SelectionCriteria>([\s\S]*?)<\/efac:SelectionCriteria>/g)]
    .map(m => one(m[1], /<cbc:Description[^>]*>([\s\S]*?)<\/cbc:Description>/)).filter(Boolean))].join(' ').replace(/\s+/g, ' ').slice(0, 1200);
  return { btype: one(x, re(`<cbc:PartyTypeCode listName='Q'buyer-legal-type'Q'>([^<]+)<`)), lots, fa: all(x, re(`<cbc:ContractingSystemTypeCode listName='Q'framework-agreement'Q'>([^<]+)<`, 'g')).some(v => v !== 'none'),
    dur: durs.length ? Math.round(Math.max(...durs)) : 0, sel: { sui: cnt('sui-act'), ef: cnt('ef-stand'), tp: cnt('tp-abil'), oth: cnt('other') },
    qual: all(x, /<cbc:AwardingCriterionTypeCode[^>]*>([^<]+)</g).includes('quality'),
    maxc: Number(one(x, /<cac:EconomicOperatorShortList>[\s\S]*?<cbc:MaximumQuantity>(\d+)</)) || 0, seltxt };
}

/** Entfernt Dubletten (gleicher Auftraggeber + Titel), behält die jüngste Fassung. */
export function dedupe(list) {
  const m = new Map();
  for (const n of list) {
    const k = (n.org + '|' + n.t).toLowerCase().replace(/\s+/g, ' ');
    if (!m.has(k) || m.get(k).published < n.published) m.set(k, n);
  }
  return [...m.values()].sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999'));
}

/** Organisationen einer Bekanntmachung: ID (ORG-0001) -> Name */
function orgs(x) {
  const m = new Map();
  for (const b of x.matchAll(/<efac:Organization>([\s\S]*?)<\/efac:Organization>/g)) {
    const id = one(b[1], /<cbc:ID[^>]*>(ORG-\d+)</), name = one(b[1], /<cac:PartyName>\s*<cbc:Name[^>]*>([^<]+)</);
    if (id) m.set(id, { name, city: one(b[1], /<cbc:CityName>([^<]+)</), country: one(b[1], /<cbc:IdentificationCode[^>]*>([^<]+)</) });
  }
  return m;
}

/**
 * Zuschlagsbekanntmachung (can-*) -> { buyer, t, th, cpv, winners, value, date }.
 * Nur IT-CPV oder Portfolio-Thema, sonst null.
 */
export function parseAward(x, { src, country }) {
  x = x.replace(/<(\/?)[a-z]+:(ContractNotice|ContractAwardNotice|PriorInformationNotice)\b/g, '<$1$2');
  const type = one(x, /<cbc:NoticeTypeCode[^>]*>([^<]+)</);
  if (!type.startsWith('can')) return null;
  const cpv = [...new Set(all(x, re(`<cbc:ItemClassificationCode listName='Q'cpv'Q'>(\\d+)<`, 'g')))];
  const proj = (x.match(/<cac:ProcurementProject>([\s\S]*?)<\/cac:ProcurementProject>/) || [])[1] || '';
  const t = one(proj, /<cbc:Name[^>]*>([^<]+)</);
  const txt = one(proj, /<cbc:Description[^>]*>([\s\S]*?)<\/cbc:Description>/).replace(/\s+/g, ' ').slice(0, 400);
  if (!t) return null;
  const th = themeOf({ cpv, t, txt });
  if (!isIT(cpv) && !th.length) return null;
  const o = orgs(x);
  const tp = new Map();
  for (const b of x.matchAll(/<efac:TenderingParty>([\s\S]*?)<\/efac:TenderingParty>/g)) {
    const ids = all(b[1], /<(?:efac|cac):Tenderer>\s*<cbc:ID[^>]*>(ORG-\d+)</g);
    tp.set(one(b[1], /<cbc:ID[^>]*>(TPA-\d+)</), ids);
  }
  const winners = [...new Set([...tp.values()].flat().map(id => o.get(id)?.name).filter(Boolean))];
  if (!winners.length) return null;
  const buyerId = one(x, /<cac:ContractingParty>[\s\S]*?<cbc:ID[^>]*>(ORG-\d+)</);
  const buyer = o.get(buyerId) || [...o.values()][0] || {};
  const value = Number(one(x, /<cbc:TotalAmount[^>]*>([\d.]+)</)) || Number(one(x, /<cbc:PayableAmount[^>]*>([\d.]+)</)) || 0;
  return { src, buyer: buyer.name || '', city: buyer.city || '', country: buyer.country || country, t, th, cpv: cpv.slice(0, 4),
    winners, value, date: one(x, /<cbc:IssueDate>([\d-]{10})/) };
}
