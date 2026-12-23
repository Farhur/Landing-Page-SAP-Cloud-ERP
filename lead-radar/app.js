{
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const chunk = (a, n) => Array.from({length: Math.ceil(a.length / n)}, (_, i) => a.slice(i * n, i * n + n));
const UNITS = {it: 'FINK IT', digital: 'FINK Digital', offen: 'Noch offen'};
const HASH = {'fink-it': 'it', 'fink-digital': 'digital', 'noch-offen': 'offen'};
const LEVEL = {heiss: 'Heiß', warm: 'Warm', kalt: 'Beobachten', bestand: 'Kunde oder Deal'};
const SRC = {hubspot: 'HubSpot-Lead', feed: 'HubSpot-Aktivität', amplemarket: 'Amplemarket', crossbeam: 'Crossbeam', apollo: 'Apollo', clay: 'Clay', jobs: 'Stellenanzeige', csv: 'CSV-Liste'};
const YES = 'Weiterverfolgen', NO = 'Nicht weiterverfolgen', STATUS = ['Neu', YES, 'Kontaktiert', NO], OLD = {Vorgemerkt: YES, 'Kein Fit': NO};
// Das Urteil gilt je Bereich: Was FINK IT aussortiert, bleibt bei FINK Digital sichtbar
const statusKey = u => u === 'offen' ? 'status' : 'status_' + u;
const statusOf = (l, u = unit) => { const s = l.dec[statusKey(u)] || l.dec.status || 'Neu'; return OLD[s] || s; };
const ACT = {antwort: 'Antwort', formular: 'Formular', klick: 'Klick', besuch: 'Website-Besuch', geoeffnet: 'E-Mail geöffnet'};
const HS = 'https://app-eu1.hubspot.com/contacts/9421648/record/0-2/';
const PAGE = 10;

const live = {hubspot: [], feed: [], amplemarket: []};
const src = {
  hubspot: {msg: 'Leads, die nicht disqualifiziert sind', acts: [['load-hubspot', 'Neu laden']]},
  feed: {msg: 'Antworten, Formulare, Klicks, Besuche und Öffnungen der letzten 30 Tage', acts: [['load-feed', 'Neu laden']]},
  amplemarket: {msg: 'Leads aus euren Themenlisten', acts: [['load-amplemarket', 'Neu laden']]},
  crossbeam: {msg: 'Kunden eurer Partner in Deutschland, Österreich und der Schweiz', acts: [['load-crossbeam', 'Laden']]},
  apollo: {msg: 'Entscheider in deutschen Unternehmen mit 201 bis 5.000 Mitarbeitern. Nachnamen kürzt Apollo.', acts: [['apollo-it', '60 SAP-Entscheider'], ['apollo-digital', '60 Digital-Entscheider']]},
  check: {msg: 'Sucht über Mitarbeiterrollen, ob SAP oder ein anderes ERP läuft. Startet mit den besten ungeklärten Firmen im gewählten Bereich.', acts: [['check-erp', '30 Firmen prüfen']]},
  profile: {msg: 'Recherchiert je Firma Geschäft, SAP-Dienstleister, offene Stellen, Entscheider und Nutzer. Nimmt die nächsten 10 Firmen ohne fertiges Profil aus deiner aktuellen Auswahl. Für die Websuche gehen nur Firmenname, Webadresse, Ort und Selbstbeschreibung an Claude.', acts: [['profile-10', '10 Profile erstellen']]},
  jobs: {msg: 'Unternehmen, die in Deutschland gerade suchen. 25 Hirebase-Einheiten pro Klick.', acts: [['jobs-sap', '25 SAP-Stellen'], ['jobs-ki', '25 KI-Stellen']]}};
let mcp = null, sample = null, db = null, profiles = {}, busy = new Set(), imports = [], decisions = {}, crm = {}, crmName = null, leads = [], open = new Set(), shown = {}, unit = HASH[location.hash.slice(1)] || 'it', undo = null;

for (const u of ['it', 'digital']) $('sol').insertAdjacentHTML('beforeend', Radar.SOLUTIONS[u].map(s => `<option data-u="${u}">${esc(s)}</option>`).join(''));
try { const f = JSON.parse(localStorage.leadRadar || '{}'); for (const k of ['q', 'view', 'level', 'size', 'erp', 'sort']) if (f[k]) $(k).value = f[k]; } catch {}
const F = () => ({q: $('q').value.trim().toLowerCase(), view: $('view').value, level: $('level').value});

// ---------- Connectoren ----------
function explain(e, name) {
  const m = String(e?.message || e);
  if (/credit limit/i.test(m)) return `Das ${name}-Kontingent ist aufgebraucht. Kontingent erhöhen lassen oder den CSV-Export unten nutzen.`;
  return ({needs_reauth: `${name} ist abgemeldet. Bitte in den claude.ai-Einstellungen unter Connectors neu verbinden.`,
    server_not_connected: `${name} ist nicht verbunden. Bitte in den claude.ai-Einstellungen unter Connectors verbinden.`,
    selection_required: `Es gibt mehrere ${name}-Zugänge. Bitte einen auswählen und neu laden.`,
    not_in_manifest: `${name} ist für diese Seite nicht erlaubt.`, consent_required: `${name} ist für diese Seite nicht erlaubt.`,
    approval_required: `${name} braucht deine Zustimmung. Bitte erneut versuchen.`, blocked_by_policy: `Diese ${name}-Funktion ist für dich nicht verfügbar.`,
    server_unavailable: `${name} antwortet gerade nicht. Bitte gleich noch einmal versuchen.`})[e?.code] || `${name}: ${m.slice(0, 220)}`;
}
async function call(server, tool, input, read = true) {
  if (!mcp) throw new Error('Connectoren sind in dieser Ansicht nicht verfügbar. Bitte die Seite in claude.ai öffnen.');
  for (let n = 0; ; n++) try {
    const r = await mcp.callTool(server, tool, input);
    if (typeof r.payload === 'string') { if (/credit limit|error/i.test(r.payload)) throw new Error(r.payload); return JSON.parse(r.payload); }
    return r.payload;
  } catch (e) {
    if (!read || !e.retryable || n) throw e;
    await new Promise(ok => setTimeout(ok, e.retryAfterMs || 800 + Math.random() * 800));
  }
}
const hs = (tool, input) => call('HubSpot', tool, tool === 'search_crm_objects' ? {...input, chatInsights: {userIntent: 'Show open leads and matching companies in an internal lead overview', satisfaction: 'NEUTRAL'}} : input);
const crmOf = c => ({id: c.id, customer: c.properties.lifecyclestage === 'customer', deals: +c.properties.hs_num_open_deals || 0, size: c.properties.numberofemployees,
  software: [c.properties.eingesetzte_software, c.properties.einsatzbereich_software_fits].filter(Boolean).join('; ')});
const saveCrm = c => { const d = Radar.normDomain(c.properties.domain); if (d) crm[d] = crmOf(c); };
const CP = ['name', 'domain', 'lifecyclestage', 'hs_num_open_deals', 'numberofemployees', 'eingesetzte_software', 'einsatzbereich_software_fits'];

async function fetchHubspot() {
  const rows = [];
  for (let offset = 0; ;) {
    const p = await hs('search_crm_objects', {objectType: 'LEAD', limit: 200, ...(offset && {offset}), sorts: [{propertyName: 'hs_createdate', direction: 'DESCENDING'}],
      properties: ['hs_lead_name', 'hs_pipeline_stage', 'hs_createdate', 'hs_primary_company_id', 'hs_primary_contact_id'],
      filterGroups: [{filters: [{propertyName: 'hs_pipeline_stage', operator: 'NEQ', value: 'unqualified-stage-id'}]}]});
    rows.push(...p.results);
    if (!p.results.length || rows.length >= p.total) break;
    offset = p.offset;
  }
  const byId = async (objectType, prop, properties) => {
    const ids = [...new Set(rows.map(r => +r.properties[prop]).filter(Boolean))], out = {};
    for (const c of chunk(ids, 100)) for (const o of (await hs('get_crm_objects', {objectType, objectIds: c, properties})).objects) out[o.id] = o;
    return out;
  };
  const co = await byId('COMPANY', 'hs_primary_company_id', CP);
  const pe = await byId('CONTACT', 'hs_primary_contact_id', ['firstname', 'lastname', 'jobtitle', 'company', 'email', 'phone', 'hs_email_domain', 'recent_conversion_event_name', 'eingesetzte_software', 'thema', 'welche_themen_sind_interessant_fur_sie_']);
  Object.values(co).forEach(saveCrm);
  return rows.map(r => {
    const p = r.properties, c = co[p.hs_primary_company_id]?.properties || {}, k = pe[p.hs_primary_contact_id]?.properties || {};
    const contact = [k.firstname, k.lastname].filter(Boolean).join(' ');
    return {src: 'hubspot', name: c.name || k.company || p.hs_lead_name, domain: c.domain || k.hs_email_domain, contact, title: k.jobtitle, email: k.email, phone: k.phone, size: c.numberofemployees,
      // „Vorname Nachname 2026-12“ ist kein Thema
      signal: /\s\d{4}-\d\d$/.test(p.hs_lead_name || '') || p.hs_lead_name === contact ? '' : p.hs_lead_name, form: k.recent_conversion_event_name,
      // Am Kontakt heißt „eingesetzte_software“ in HubSpot „Thema der Kontaktaufnahme“: Interesse, kein Einsatz
      topics: [k.eingesetzte_software, k.thema, k.welche_themen_sind_interessant_fur_sie_].filter(Boolean).join(' '), want: [k.eingesetzte_software, k.thema, k.welche_themen_sind_interessant_fur_sie_].filter(Boolean).join('; '), date: (p.hs_createdate || '').slice(0, 10),
      stage: p.hs_pipeline_stage === 'qualified-stage-id' ? 'qualified' : 'active', companyId: co[p.hs_primary_company_id]?.id};
  });
}
async function fetchFeed() {
  const since = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10), rows = [];
  const any = ['hs_last_sales_activity_timestamp', 'hs_analytics_last_visit_timestamp', 'recent_conversion_date', 'hs_email_last_click_date'];
  for (let offset = 0; ;) {
    const p = await hs('search_crm_objects', {objectType: 'CONTACT', limit: 200, ...(offset && {offset}), filterGroups: any.map(propertyName => ({filters: [{propertyName, operator: 'GTE', value: since}]})),
      properties: ['firstname', 'lastname', 'company', 'jobtitle', 'email', 'phone', 'hs_email_domain', 'hs_analytics_last_url', 'hs_analytics_last_visit_timestamp', 'recent_conversion_date', 'recent_conversion_event_name', 'eingesetzte_software',
        'hs_email_last_open_date', 'hs_email_last_click_date', 'hs_sales_email_last_opened', 'hs_sales_email_last_clicked', 'hs_sales_email_last_replied']});
    rows.push(...p.results);
    if (!p.results.length || rows.length >= p.total) break;
    offset = p.offset;
  }
  return rows.map(r => Radar.mapActivity(r.properties)).filter(Boolean);
}
// Clay füllt fehlende Ansprechpartner; Ergebnis je Firma gespeichert
async function findContacts(l) {
  const roles = {it: ['Head of IT', 'IT-Leiter', 'CIO', 'Leiter SAP', 'SAP Manager'], digital: ['Head of Digital', 'Chief Digital Officer', 'Leiter Digitalisierung', 'Prozessmanager', 'Marketingleiter', 'Vertriebsleiter']}[unit === 'digital' ? 'digital' : 'it'];
  const p = await call('Clay', 'search-contacts', {companyIdentifiers: [l.domain], intent: 'Find the responsible decision maker at a company',
    dslQuery: `select from people where experiences.any(is_current = true and job_title is_similar_to (${roles.map(r => `"${r}"`).join(', ')})) limit 5`});
  const rows = (p.contacts || []).map(c => ({src: 'clay', name: l.name, domain: l.domain, contact: c.name, title: c.latest_experience_title, link: c.url}));
  if (rows.length) await saveImport('clay', 'Kontakte aus Clay', rows, 'clay', 'clay-' + safe(l.domain));
  return rows.length;
}
async function checkErp(list) {
  const p = await call('Clay', 'search-contacts', {companyIdentifiers: list.map(l => l.domain), intent: 'Check which ERP system companies run by looking at employee roles',
    dslQuery: 'select from people where experiences.any(is_current = true and job_title contains ("SAP", "ABAP", "S/4HANA", "Navision", "Dynamics", "proALPHA", "abas", "Infor", "NetSuite", "Odoo")) limit 3 by clay_company_id'});
  const rows = Radar.mapCheck(p, list);
  await saveImport('check', 'SAP-Prüfung über Clay', rows, 'check', 'check-' + Date.now().toString(36));
  return rows;
}
// ---------- Firmenprofil ----------
const DACH = 'location_country in ("Germany", "Austria", "Switzerland")';
const BOSSES = ['CEO', 'CFO', 'CIO', 'CDO', 'CTO', 'COO', 'Geschäftsführer', 'Geschäftsführerin', 'Geschäftsführung', 'Vorstand', 'Managing Director', 'Head of IT', 'IT-Leiter', 'IT Leiter', 'Leiter IT', 'Leitung IT', 'IT Director', 'IT-Manager', 'IT Manager', 'Head of ERP', 'Head of SAP', 'Leiter SAP', 'Head of Digital', 'Leiter Digitalisierung', 'Kaufmännischer Leiter'];
const USERS = ['SAP', 'ERP', 'ABAP', 'Key User', 'Keyuser', 'Key-User', 'Prozessmanager', 'Process Manager', 'CRM', 'Digitalisierung', 'Anwendungsbetreuer', 'Application Manager'];
const staff = (domains, titles) => call('Clay', 'search-contacts', {companyIdentifiers: domains, intent: 'Find decision makers and key users for ERP and digital topics',
  dslQuery: `select from people where ${DACH} and experiences.any(is_current = true and job_title contains (${titles.map(t => `"${t}"`).join(', ')})) limit 8 by clay_company_id`});
async function openJobs(domain) {
  try {
    return Radar.jobs(await call('Amplemarket', 'list_company_job_openings', {domain, page_size: 100, intent: 'The user builds company profiles in an internal lead overview page and wants to see which positions each company is currently hiring for before the sales team decides whom to contact.'}));
  } catch (e) { if (/not found/i.test(e?.message || e)) return {count: 0, more: false, jobs: [], unknown: true}; throw e; }
}
async function askClaude(l, f) {
  if (!sample) throw new Error('Claude ist in dieser Ansicht nicht verfügbar.');
  if (!(await sample.limits()).webSearch) throw new Error('Die Websuche ist in dieser Ansicht nicht verfügbar.');
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), 240000);
  try { const r = await sample(Radar.askWeb(l, f), {webSearch: true, signal: stop.signal}); return Radar.readWeb(r.text, r.sources); } finally { clearTimeout(t); }
}
const webFail = e => ({not_granted: 'Claude wurde für diese Seite nicht freigegeben.', rate_limited: 'Dein Claude-Limit ist gerade erreicht. Bitte später weitermachen.'})[e?.code] || (e?.name === 'AbortError' ? 'Die Websuche hat zu lange gedauert.' : String(e?.message || e).slice(0, 200));
// Bis zu drei Firmen gleichzeitig. Fällt eine Quelle aus, bleibt der letzte Stand dieses Teils erhalten.
async function research(list) {
  let halt = '';
  list.forEach(l => busy.add(l.key)); render();
  try {
    const domains = list.map(l => l.domain).filter(Boolean);
    const [boss, user] = await Promise.all([BOSSES, USERS].map(t => domains.length ? staff(domains, t).catch(e => ({fail: explain(e, 'Clay')})) : null));
    const done = await Promise.all(list.map(async l => {
      const old = l.profile || {}, p = {...old, name: l.name, domain: l.domain || '', at: Date.now(), gaps: []};
      if (!l.domain) p.gaps.push('Ohne Webadresse der Firma sind Stellen, Entscheider und Nutzer nicht abrufbar.');
      else {
        if (boss.fail || user.fail) p.gaps.push(boss.fail || user.fail);
        else try {
          const a = Radar.people(boss, l.domain), b = Radar.people(user, l.domain), both = {contacts: [...boss.contacts, ...user.contacts]}, x = Radar.people(both, l.domain);
          p.boss = x.boss; p.user = [...b.user, ...a.user.filter(u => !b.user.some(v => v.name === u.name))].slice(0, 6);
          p.firm = Radar.firm(boss, l.domain) || Radar.firm(user, l.domain); p.roles = Radar.mapCheck(both, [l])[0].roles;
        } catch (e) { p.gaps.push(explain(e, 'Clay')); }
        try { const j = await openJobs(l.domain); p.jobs = j.jobs; p.jobCount = j.count; p.jobMore = j.more; p.jobUnknown = !!j.unknown; } catch (e) { p.gaps.push(explain(e, 'Amplemarket')); }
      }
      try { const w = await askClaude(l, p.firm); p.business = w.business; p.provider = w.provider; p.dropped = w.dropped; } catch (e) { p.gaps.push('Websuche: ' + webFail(e)); if (/not_granted|rate_limited/.test(e?.code) || !sample) halt = webFail(e); }
      const got = p.firm || p.boss || p.jobs || p.provider;
      if (got) { const doc = JSON.parse(JSON.stringify(p)), id = safe(l.key); profiles[id] = doc; if (db) await db.doc('profiles/' + id).set(doc).catch(() => toast('Profil nicht gespeichert. Dir fehlt vermutlich das Schreibrecht.')); }
      return {l, p, ok: !!got};
    }));
    return {done, halt};
  } finally { list.forEach(l => busy.delete(l.key)); rebuild(); }
}
async function fetchAmplemarket() {
  const intent = 'The user opens an internal lead overview page that merges sales leads from several tools; this call reads existing topic lead lists so their companies and contacts can be displayed there today.';
  const lists = [];
  for (let after; ;) {
    const p = await call('Amplemarket', 'list_lead_lists', {page_size: 20, intent, ...(after && {after})});
    lists.push(...p.lead_lists);
    if (!p._pagination?.has_next || !p.lead_lists.length) break;
    after = p.lead_lists.at(-1).id;
  }
  const use = lists.filter(l => l.status === 'completed' && !/datenabgleich|abgleich \d/i.test(l.name)), out = [], cut = [], failed = [];
  for (const group of chunk(use, 3)) await Promise.all(group.map(async l => {
    try {
      for (let after, n = 0; ; n++) {
        const {leads: got = []} = await call('Amplemarket', 'get_lead_list', {id: l.id, page_size: 100, intent, ...(after && {after})});
        for (const x of got) out.push({src: 'amplemarket', name: x.company_name, domain: x.company_domain, contact: [x.first_name, x.last_name].filter(Boolean).join(' '), title: x.title, email: x.email,
          // „1-10“ bei 0 geschätzten Köpfen ist bei Amplemarket ein Platzhalter, keine Größe
          size: x.data?.company_estimated_number_of_employees === 0 && /^1-10\b/.test(x.data.company_size) ? '' : x.data?.company_size, phone: x.data?.phone_number, list: l.name, hook: x.data?.aufhaenger, question: x.data?.frage, date: l.created_at.slice(0, 10), link: x.linkedin_url});
        if (got.length < 100) break;
        if (n === 4) { cut.push(l.name); break; }
        after = got.at(-1).id;
      }
    } catch (e) { failed.push(l.name); if (failed.length === use.length) throw e; }
  }));
  return {rows: out, note: `${use.length} Themenlisten` + (cut.length ? `; nur die ersten 500 aus: ${cut.join(', ')}` : '') + (failed.length ? `; nicht geladen: ${failed.join(', ')}` : '')};
}
async function fetchCrossbeam() {
  const a = Radar.mapCrossbeam(await call('Crossbeam', 'find_new_accounts', {countries: ['DE', 'AT', 'CH'], limit: 100}));
  const b = Radar.mapCrossbeam(await call('Crossbeam', 'find_overlapping_accounts_and_leads', {limit: 100, our_segments: ['prospects', 'open_opportunities'], partners: {segments: ['customers']}}));
  return [...a, ...b];
}
// Jeder Klick innerhalb einer Woche holt die nächste Seite
const nextPage = kind => 1 + new Set(imports.filter(i => i.kind === kind && i.at > Date.now() - 7 * 864e5).map(i => i.group)).size;
async function fetchApollo(kind) {
  // Apollo nennt keine Größe, filtert aber danach: eine Abfrage je Klasse
  const page = nextPage(kind);
  return (await Promise.all([[201, 500], [501, 1000], [1001, 5000]].map(async size => Radar.mapApollo(await call('Apollo.io', 'apollo_mixed_people_api_search', {per_page: 20, page, person_locations: ['Germany'],
    person_titles: kind === 'apollo-it' ? ['Leiter SAP', 'Head of SAP', 'SAP Manager', 'Leiter ERP', 'Head of ERP'] : ['Leiter Digitalisierung', 'Head of Digitalization', 'Chief Digital Officer', 'Leiter Prozessmanagement', 'Head of AI', 'Head of CRM'],
    organization_num_employees_ranges: [size.join()], not_organization_naics_codes: ['5415', '5416', '5613'], _model: 'unknown', _effort: 'unknown'}), size)))).flat();
}
async function fetchJobs(kind) {
  const page = nextPage(kind);
  const p = await call('Hirebase', 'search_jobs', {job_titles: kind === 'jobs-sap' ? ['SAP'] : ['KI', 'AI Manager', 'Prozessmanager', 'Digitalisierung', 'HubSpot', 'CRM Manager'],
    locations: [{country: 'Germany'}], days_ago: 30, job_types: ['Full Time'], limit: 25, page, detail: 'full',
    industries: ['Manufacturing', 'Consumer Goods', 'Energy & Mining', 'Retail & Wholesale', 'Transportation & Logistics', 'Healthcare', 'Construction']}, false);
  return {left: p.usage?.remaining, rows: p.rows.map(j => ({src: 'jobs', name: j.company_name, domain: Radar.normDomain(j.company_link), signal: j.job_title, topics: (j.technologies || []).slice(0, 12).join(', '), date: j.date_posted, link: j.application_link, size: j.company_data?.size_range}))};
}
async function lookupCrm() {
  if (!crmName) { // Alle Kunden und offenen Deals, damit auch Leads ohne Domain über den Namen erkannt werden
    const names = {};
    for (let offset = 0, n = 0; ;) {
      const p = await hs('search_crm_objects', {objectType: 'COMPANY', limit: 200, ...(offset && {offset}), properties: CP,
        filterGroups: [{filters: [{propertyName: 'lifecyclestage', operator: 'EQ', value: 'customer'}]}, {filters: [{propertyName: 'hs_num_open_deals', operator: 'GT', value: '0'}]}]});
      p.results.forEach(c => { saveCrm(c); const k = Radar.normName(c.properties.name); if (k) names[k] = crmOf(c); });
      n += p.results.length;
      if (!p.results.length || n >= p.total) break;
      offset = p.offset;
    }
    crmName = names;
  }
  const need = () => [...new Set(leads.map(l => l.domain).filter(d => d && !(d in crm)))].slice(0, 100);
  for (let c; (c = need()).length;) {
    if (crmState !== 'pending') { crmState = 'pending'; render(); }
    const p = await hs('search_crm_objects', {objectType: 'COMPANY', limit: 200, properties: CP, filterGroups: [{filters: [{propertyName: 'domain', operator: 'IN', values: c}]}]});
    p.results.forEach(saveCrm);
    c.forEach(d => crm[d] ??= {});
  }
}
let crmState = 'pending', looking = false;
async function check() {
  if (looking || !mcp) return;
  looking = true;
  try { await lookupCrm(); crmState = 'ok'; } catch (e) { crmState = explain(e, 'HubSpot'); }
  looking = false; rebuild();
}
async function run(act) {
  const k = act.startsWith('profile') ? 'profile' : act.startsWith('check') ? 'check' : act.startsWith('jobs') ? 'jobs' : act.startsWith('apollo') ? 'apollo' : act.slice(5), s = src[k];
  if (s.busy) return;
  s.busy = true; s.err = ''; renderSources();
  try {
    if (k === 'hubspot') { live.hubspot = await fetchHubspot(); s.msg = `${live.hubspot.length} offene oder qualifizierte Leads geladen`; }
    if (k === 'feed') { live.feed = await fetchFeed(); s.msg = `${live.feed.length} Kontakte mit Reaktion in den letzten 30 Tagen`; }
    if (k === 'amplemarket') { const r = await fetchAmplemarket(); live.amplemarket = r.rows; s.msg = `${r.rows.length} Leads aus ${r.note}`; }
    if (k === 'crossbeam') { const rows = await fetchCrossbeam(); if (rows.length) await saveImport('crossbeam', 'Crossbeam', rows); s.msg = `${rows.length} Firmen geladen`; }
    if (k === 'apollo') { const rows = await fetchApollo(act); if (rows.length) await saveImport(act, act === 'apollo-it' ? 'Apollo: SAP-Entscheider' : 'Apollo: Digital-Entscheider', rows); s.msg = `${rows.length} Entscheider geladen`; }
    if (k === 'profile') {
      const todo = filtered().filter(l => !l.profile?.provider).sort((a, b) => !!a.profile - !!b.profile).slice(0, 10), done = [];
      let halt = '';
      const say = () => s.msg = todo.length ? `${done.filter(d => d.ok).length} von ${todo.length} Profilen erstellt, bei ${done.filter(d => d.p.provider?.length).length} einen SAP-Dienstleister gefunden` : 'In deiner Auswahl hat jede Firma schon ein Profil.';
      for (const part of chunk(todo, 3)) { say(); renderSources(); const r = await research(part); done.push(...r.done); halt = r.halt; if (halt || !r.done.some(d => d.ok)) { halt ||= r.done[0].p.gaps[0]; break; } }
      say(); if (halt) s.err = `${s.msg}. Angehalten: ${halt}`;
    }
    if (k === 'check') {
      const todo = leads.filter(l => l.domain && !l.erp.cls && !l.erp.checked && inUnit(l, unit) && inView(l, 'neu')).sort((a, b) => b.score - a.score).slice(0, 30), done = [];
      const say = () => { const n = done.filter(r => r.roles.length).length; s.msg = todo.length ? `${done.length} Firmen geprüft, bei ${n} ein ERP gefunden` : 'In diesem Bereich ist keine ungeklärte Firma mit Domain mehr offen.'; };
      for (const part of chunk(todo, 10)) { done.push(...await checkErp(part)); say(); renderSources(); }
      say();
    }
    if (k === 'jobs') { const r = await fetchJobs(act); if (r.rows.length) await saveImport(act, act === 'jobs-sap' ? 'SAP-Stellen' : 'KI-Stellen', r.rows); s.msg = `${r.rows.length} Stellen geladen` + (r.left != null ? `, noch ${r.left} Hirebase-Einheiten` : ''); }
  } catch (e) { s.err = explain(e, k === 'jobs' ? 'Hirebase' : k === 'check' ? 'Clay' : k === 'feed' || k === 'hubspot' ? 'HubSpot' : SRC[k]); }
  s.busy = false; rebuild(); check();
}

// ---------- Speicher ----------
const safe = k => k.replace(/[^a-z0-9._-]/g, c => '~' + c.charCodeAt(0));
async function saveImport(kind, label, rows, group = Date.now().toString(36), base = group) {
  const at = Date.now();
  for (const [n, part] of chunk(rows, 250).entries()) {
    const doc = {kind, label, group, at, rows: JSON.parse(JSON.stringify(part))}, id = `${base}-${n}`;
    if (db) await db.doc('imports/' + id).set(doc); else imports = [...imports.filter(i => i.id !== id), {id, ...doc}];
  }
}
async function removeImport(group) {
  const ids = imports.filter(i => i.group === group).map(i => i.id);
  if (db) for (const id of ids) await db.doc('imports/' + id).delete(); else { imports = imports.filter(i => i.group !== group); rebuild(); }
}
const queue = {};
function decide(l, patch, silent) {
  const id = safe(l.key), before = l.dec, next = {...before, ...patch, at: Date.now()};
  decisions[id] = next; l.dec = next; l.unit = next.unit || l.auto.unit; l.size = Radar.size(l, l.crm.size, next.size); l.erp = Radar.erp(l, l.crm.software, next.erp);
  if (db) queue[id] = (queue[id] || Promise.resolve()).then(() => db.doc('decisions/' + id).set(next)).catch(() => toast('Nicht gespeichert. Dir fehlt vermutlich das Schreibrecht.'));
  const verdict = Object.entries(patch).find(([k]) => k.startsWith('status'))?.[1];
  if (!silent) toast(`${l.name}: ${verdict || 'gespeichert'}`, () => decide(l, Object.fromEntries(Object.keys(patch).map(k => [k, before[k] || ''])), true));
  if (Object.keys(patch).some(k => /^(sol_|status|size|erp)/.test(k))) render(); else { renderTabs(); renderRow(l); }
}

// ---------- Liste ----------
function rebuild() {
  const all = [...live.hubspot, ...live.feed, ...live.amplemarket, ...imports.flatMap(i => i.rows),
    ...Object.values(profiles).filter(p => p.roles).map(p => ({src: 'check', name: p.name, domain: p.domain, known: !!p.firm, size: p.firm?.size, roles: p.roles}))];
  leads = Radar.mergeLeads(all).map(l => {
    const byDomain = crm[l.domain] || {}, byName = crmName?.[Radar.normName(l.name)];
    const c = byDomain.customer || byDomain.deals || !byName ? byDomain : byName, dec = l.keys.map(k => decisions[safe(k)]).find(Boolean) || {};
    l.profile = l.keys.map(k => profiles[safe(k)]).find(Boolean);
    return {...l, crm: {...c, id: c.id || l.items.find(i => i.companyId)?.companyId}, dec, unit: dec.unit || l.auto.unit, size: Radar.size(l, c.size, dec.size), erp: Radar.erp(l, c.software, dec.erp), ...Radar.assess(l, c)};
  });
  render();
}
const inUnit = (l, u) => l.unit === u || (l.unit === 'beide' && u !== 'offen');
const inView = (l, v, u) => {
  const s = statusOf(l, u);
  if (v === 'alle') return true;
  if (s === NO) return v === 'raus';
  if (v === 'ja') return s !== 'Neu';
  return l.level === 'bestand' ? v === 'bestand' : v === 'neu' || (v === 'offen' && s === 'Neu');
};
const labels = l => { const t = Radar.topics(l, unit); return t.length ? t : Radar.topics(l, ''); };
const solOf = l => Radar.solution(l, unit, l.dec['sol_' + unit]);
const listNames = l => [...new Set(l.items.map(i => i.list).filter(Boolean))];
function filtered() {
  const f = F();
  const order = $('sort').value === 'size' ? (a, b) => b.size.min - a.size.min || b.score - a.score : $('sort').value === 'date' ? (a, b) => b.date.localeCompare(a.date) || b.score - a.score : (a, b) => b.score - a.score || b.date.localeCompare(a.date) || a.name.localeCompare(b.name, 'de');
  const sol = $('sol').value;
  return [...leads].sort(order).filter(l => inUnit(l, unit) && (!sol || solOf(l) === sol) && inView(l, f.view) && (!f.level || l.level === f.level) && (!$('size').value || (l.size.cls || 'unbekannt') === $('size').value) && (!$('erp').value || (l.erp.cls || 'offen') === $('erp').value) &&
    (!f.q || [l.name, l.domain, ...l.people.flatMap(p => [p.name, p.title]), ...labels(l), ...listNames(l), l.dec.note, l.dec.provider, l.profile?.business, ...(l.profile?.provider || []).map(d => d.name), ...(l.profile?.jobs || []).map(j => j.title)].join(' ').toLowerCase().includes(f.q)));
}
function setSolutions() { $('sol').value = ''; $('sol').hidden = unit === 'offen'; [...$('sol').options].forEach(o => o.hidden = o.disabled = !!o.dataset.u && o.dataset.u !== unit); }
function renderTabs() {
  $('tabs').innerHTML = Object.entries(HASH).map(([h, u]) => {
    const xs = leads.filter(l => inUnit(l, u) && inView(l, 'neu', u)), hot = xs.filter(l => l.level === 'heiss').length, todo = xs.filter(l => statusOf(l, u) === 'Neu').length;
    return `<a href="#${h}" ${u === unit ? 'aria-current="page"' : ''}><b>${UNITS[u]}</b><strong>${xs.length}</strong><small>${u === 'offen' ? 'zuzuordnen' : `Neugeschäft, davon ${hot} heiß. Noch ${todo} zu bewerten.`}</small></a>`;
  }).join('');
}
const link = (u, t) => /^https:\/\//.test(u || '') ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a>` : esc(t);
const providerOf = l => l.dec.provider ? {text: l.dec.provider, note: 'von Hand eingetragen'} : l.profile?.provider?.length ? {text: l.profile.provider.map(d => d.name).join(', '), note: l.profile.provider[0].year ? 'Quelle von ' + l.profile.provider[0].year : 'Quelle ohne Datum'} : l.profile?.provider ? {text: '', note: 'keine öffentliche Referenz gefunden'} : null;
const jobLine = l => { const n = l.profile?.jobCount, j = Radar.jobsFor(l.profile?.jobs, unit)[0]; return n && j ? `Sucht: ${j.title}${n > 1 ? ` und ${l.profile.jobMore ? 'mehr als ' : ''}${n - 1} weitere` : ''}` : ''; };
function profileHtml(l) {
  const p = l.profile, run = busy.has(l.key), li = (xs, none) => `<ul>${xs.join('') || `<li>${esc(none)}</li>`}</ul>`;
  const btn = `<button data-a="profile" ${run ? 'disabled' : ''}>${run ? 'Recherche läuft …' : p ? 'Profil neu recherchieren' : 'Firmenprofil erstellen'}</button>`;
  const who = (xs, none) => li((xs || []).map(x => `<li><b>${link(x.link, x.name)}</b>${esc(x.title)}</li>`), xs ? none : 'Noch nicht abgerufen');
  if (!p) return `<div class="prof"><h3>Firmenprofil</h3><p class="mute">Geschäft, SAP-Dienstleister, offene Stellen, Entscheider und Nutzer. Claude sucht dafür auch im Web.</p>${btn}</div>`;
  const js = Radar.jobsFor(p.jobs, unit);
  return `<div class="prof"><h3>Firmenprofil</h3><p>${esc(p.business || p.firm?.text || 'Geschäft noch nicht ermittelt.')}</p><p class="mute">${esc([p.firm?.industry, p.firm?.place, `Stand ${new Date(p.at).toLocaleDateString('de-DE')}`].filter(Boolean).join(' · '))}</p>
<div class="cols"><div><h3>SAP-Dienstleister</h3>${li((p.provider || []).map(d => `<li><b>${esc(d.name)}</b>${esc(d.what)}<br>${link(d.link, d.year ? `Quelle von ${d.year}` : 'Quelle, ohne Datum')}</li>`), p.provider ? 'Keine öffentliche Referenz gefunden' : 'Noch nicht abgerufen')}${p.provider?.length ? '<small>Referenzen zeigen, wer dort gearbeitet hat. Ob das heute noch gilt, klärt nur das Gespräch.</small>' : ''}${p.dropped ? `<small>${p.dropped === 1 ? 'Ein Hinweis' : p.dropped + ' Hinweise'} ohne prüfbare Quelle verworfen.</small>` : ''}</div>
<div><h3>Offene Stellen${p.jobCount ? ` (${p.jobMore ? 'über ' : ''}${p.jobCount})` : ''}</h3>${li(js.slice(0, 6).map(j => `<li>${link(j.link, j.title)}</li>`), !p.jobs ? 'Noch nicht abgerufen' : p.jobUnknown ? 'Amplemarket kennt die Firma nicht' : 'Keine bei Amplemarket erfasst')}</div>
<div><h3>Entscheider</h3>${who(p.boss, 'Clay findet niemanden in passender Rolle')}</div>
<div><h3>Nutzer und Betreuer</h3>${who(p.user, 'Clay findet niemanden in passender Rolle')}</div></div>
${(p.gaps || []).map(g => `<p class="err">${esc(g)}</p>`).join('')}${btn}</div>`;
}
function rowHtml(l) {
  const boss = l.profile?.boss?.[0], pv = providerOf(l), jl = jobLine(l), p = l.people[0], id = esc(l.key), isOpen = open.has(l.key), sig = l.items.find(i => i.signal)?.signal, names = listNames(l), st = statusOf(l), rest = labels(l).filter(t => t !== solOf(l) && !(t === 'SAP allgemein' && Radar.SOLUTIONS.it.includes(solOf(l))));
  let h = `<tr data-k="${id}"><td data-l="Unternehmen"><b>${esc(l.name)}</b><small>${esc([l.domain, l.sources.map(s => SRC[s]).join(' + ')].filter(Boolean).join(' · '))}</small>${l.profile?.business ? `<div class="biz">${esc(l.profile.business)}</div>` : ''}<small>${l.size.cls ? `<span class="lvl">${l.size.label}</span> ${l.size.staff ? l.size.staff + ' Mitarbeiter' : ''}` : 'Größe unbekannt'}</small>
<small>${l.erp.cls ? `<span class="lvl">${esc(l.erp.label)}</span> ${esc(l.erp.note)}` : `SAP-Einsatz: ${esc(l.erp.note)}`}</small>${pv ? `<small>SAP-Dienstleister: ${pv.text ? `<b class="in">${esc(pv.text)}</b>, ` : ''}${esc(pv.note)}</small>` : ''}</td>
<td data-l="Kontakt">${p ? `<b>${esc(p.name)}</b><small>${esc(p.title)}</small>${l.people.length > 1 ? `<small>und ${l.people.length - 1} weitere</small>` : ''}` : boss ? `<b>${esc(boss.name)}</b><small>${esc(boss.title)}</small><small>aus dem Firmenprofil</small>` : '<span class="mute">Noch kein Kontakt</span>'}</td>
<td data-l="Thema"><b>${esc(solOf(l) === Radar.OPEN ? names.join(', ') || 'Offen' : solOf(l))}</b>${rest.length ? `<small>Auch: ${esc(rest.join(', '))}</small>` : ''}<small>${esc(sig || (names.length ? 'Liste: ' + names.join(', ') : ''))}</small>${jl ? `<small>${esc(jl)}</small>` : ''}</td>
<td data-l="Einschätzung"><span class="lvl ${l.level}">${LEVEL[l.level]} · ${l.score}</span> ${st === 'Kontaktiert' ? '<span class="lvl">Kontaktiert</span>' : ''}<div>${esc(l.next)}</div><div class="vote" role="group" aria-label="${esc(l.name)} bewerten"><button data-a="yes" aria-pressed="${st === YES || st === 'Kontaktiert'}">Weiterverfolgen</button><button data-a="no" aria-pressed="${st === NO}">Nicht weiter</button></div><button class="more" data-a="open" aria-expanded="${isOpen}">${isOpen ? 'Schließen' : 'Details und Zuordnung'}</button></td></tr>`;
  if (!isOpen) return h;
  const opt = (v, t, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(t)}</option>`;
  return h + `<tr class="det" data-k="${id}"><td colspan="4">${profileHtml(l)}<div class="cols">
<div><label>Zuordnung<select data-a="unit">${opt('', `Automatisch (${{it: 'FINK IT', digital: 'FINK Digital', beide: 'Beide', offen: 'offen'}[l.auto.unit]})`, l.dec.unit || '')}${opt('it', 'FINK IT', l.dec.unit)}${opt('digital', 'FINK Digital', l.dec.unit)}${opt('beide', 'Beide', l.dec.unit)}</select></label>
${unit === 'offen' ? '' : `<label>Lösung<select data-a="sol_${unit}">${opt('', `Automatisch (${Radar.solution(l, unit)})`, l.dec['sol_' + unit] || '')}${Radar.SOLUTIONS[unit].map(s => opt(s, s, l.dec['sol_' + unit])).join('')}</select></label>`}
<label>Größe<select data-a="size">${opt('', `Automatisch (${Radar.SIZES[l.size.auto] || 'unbekannt'}${l.size.from ? ' laut ' + (l.size.from === 'hubspot' ? 'HubSpot' : SRC[l.size.from]) : ''})`, l.dec.size || '')}${opt('klein', 'Klein, bis 200', l.dec.size)}${opt('mittel', 'Mittel, 201 bis 1.000', l.dec.size)}${opt('gross', 'Groß, über 1.000', l.dec.size)}</select></label>
<label>SAP-Einsatz<select data-a="erp">${opt('', `Automatisch (${Radar.ERPS[l.erp.auto] || 'ungeklärt'})`, l.dec.erp || '')}${Object.entries(Radar.ERPS).map(([k, t]) => opt(k, t, l.dec.erp)).join('')}</select></label>
<label>SAP-Dienstleister<input data-a="provider" maxlength="120" placeholder="Aus dem Gespräch eintragen" value="${esc(l.dec.provider)}"></label>
<label>Status<select data-a="status">${STATUS.map(s => opt(s, s, st)).join('')}</select></label>
<label>Notiz<textarea data-a="note" rows="2" maxlength="2000">${esc(l.dec.note)}</textarea></label></div>
<div><h3>Kontakte</h3><ul>${l.people.slice(0, 6).map(p => `<li><b>${esc(p.name)}</b>${esc([p.title, p.email, p.phone].filter(Boolean).join(' · '))}</li>`).join('') || '<li>Keine bekannt</li>'}</ul>${l.domain && !l.sources.includes('clay') ? '<button data-a="clay" style="margin-top:8px">Ansprechpartner in Clay suchen</button>' : ''}
${l.question ? `<h3 style="margin-top:12px">Einstiegsfrage</h3><p>${esc(l.question)}</p>` : ''}</div>
<div><h3>So entsteht der Score</h3><ul>${l.why.map(w => `<li>${esc(w[0])}<span class="pts">+${w[1]}</span></li>`).join('') || '<li>Noch keine Signale</li>'}</ul>
${l.erp.why.length || !l.erp.checked && l.domain ? `<h3 style="margin-top:12px">Hinweise zum SAP-Einsatz</h3><ul>${l.erp.why.slice(0, 5).map(w => `<li>${esc(w)}</li>`).join('')}</ul>${!l.erp.checked && l.domain ? '<button data-a="check">SAP-Einsatz in Clay prüfen</button>' : ''}` : ''}
<h3 style="margin-top:12px">Signale</h3><ul>${l.items.filter(i => i.src !== 'check').slice(0, 6).map(i => `<li>${SRC[i.src]}: ${link(i.link, i.signal || i.list || (i.events || []).map(e => ACT[e.kind]).join(', ') || (i.src === 'clay' && `Profil ${i.contact}`) || (i.partners || []).join(', ') || 'Eintrag')}${i.date ? `, ${new Date(i.date + 'T12:00').toLocaleDateString('de-DE')}` : ''}</li>`).join('')}</ul>
<p style="margin-top:12px">${l.crm.id ? link(HS + l.crm.id, 'In HubSpot öffnen') : crmState === 'ok' ? '<button data-a="create">In HubSpot anlegen</button>' : '<small>HubSpot-Abgleich steht noch aus</small>'}</p></div></div></td></tr>`;
}
function renderRow(l) {
  const old = [...$('rows').children].filter(r => r.dataset.k === l.key);
  if (!old.length) return;
  const f = document.activeElement?.closest('[data-k]')?.dataset.k === l.key && document.activeElement.dataset.a;
  const t = document.createElement('tbody'); t.innerHTML = rowHtml(l);
  const fresh = [...t.children]; old[0].before(...fresh); old.forEach(r => r.remove());
  if (f) fresh.map(r => r.querySelector(`[data-a="${f}"]`)).find(Boolean)?.focus();
}
function render() {
  renderTabs(); renderSources();
  const xs = filtered(), a = document.activeElement;
  $('empty').hidden = !!xs.length;
  $('empty').textContent = $('view').value === 'offen' && leads.some(l => inUnit(l, unit) && inView(l, 'neu')) ? 'Keine offene Bewertung in dieser Auswahl.' : Object.values(src).some(s => s.busy) ? 'Leads werden geladen …' : leads.length ? 'Keine Treffer. Filter lockern oder den Bereich wechseln.' : 'Noch keine Leads. Lade unten eine Quelle oder eine CSV-Datei.';
  // Während jemand tippt, bleibt die Liste stehen
  if (!['note', 'provider'].includes(a?.dataset?.a)) {
    const k = $('rows').contains(a) && a.closest('[data-k]')?.dataset.k, n = a?.dataset?.a;
    const keys = () => [...new Set([...$('rows').children].map(r => r.dataset.k).filter(Boolean))], pos = keys().indexOf(k);
    const groups = new Map([...(Radar.SOLUTIONS[unit] || []), Radar.OPEN].map(s => [s, []]));
    xs.forEach(l => groups.get(solOf(l)).push(l));
    $('rows').innerHTML = [...groups].filter(([, g]) => g.length).map(([s, g]) => {
      const max = shown[unit + s] || PAGE, hot = g.filter(l => l.level === 'heiss').length;
      return `<tr class="grp"><th colspan="4" scope="rowgroup"><h2>${esc(s)}</h2><span>${g.length} ${g.length === 1 ? 'Firma' : 'Firmen'}${hot ? `, davon ${hot} heiß` : ''}</span></th></tr>` + g.slice(0, max).map(rowHtml).join('') +
        (g.length > max ? `<tr class="grp-more"><td colspan="4"><button data-more="${esc(unit + s)}">Weitere anzeigen (${g.length - max})</button></td></tr>` : '');
    }).join('');
    // Ist die bewertete Firma aus der Liste gefallen, geht der Fokus zur nächsten
    const at = keys().includes(k) ? k : keys()[pos];
    if (k) [...$('rows').children].filter(r => r.dataset.k === at).map(r => r.querySelector(`[data-a="${n}"]`)).find(Boolean)?.focus({preventScroll: true});
  }
  $('state').textContent = `${leads.length} Firmen aus ${new Set(leads.flatMap(l => l.sources)).size} Quellen. ` + (crmState === 'ok' ? 'Bestandskunden und offene Deals sind mit HubSpot abgeglichen.' : crmState === 'pending' ? 'Der Abgleich mit Bestandskunden läuft noch.' : 'Achtung: Bestandskunden konnten nicht abgeglichen werden. ' + crmState);
  $('state').classList.toggle('err', !['ok', 'pending'].includes(crmState));
}
function renderSources() {
  $('srcs').innerHTML = Object.entries(src).map(([k, s]) => `<div class="src"><div><b>${k === 'jobs' ? 'Stellenanzeigen' : k === 'check' ? 'SAP-Prüfung über Clay' : k === 'profile' ? 'Firmenprofile' : k === 'hubspot' ? 'HubSpot-Leads' : k === 'feed' ? 'HubSpot-Aktivitätenfeed' : SRC[k]}</b><small class="${s.err ? 'err' : ''}">${esc(s.busy ? (k === 'profile' ? s.msg + ' …' : 'Lädt …') : s.err || s.msg)}</small></div><div>${s.acts.map(([a, t]) => `<button data-run="${a}" ${s.busy ? 'disabled' : ''}>${t}</button>`).join('')}</div></div>`).join('');
  const g = new Map(); for (const i of imports) { const x = g.get(i.group) || {...i, n: 0}; x.n += i.rows.length; g.set(i.group, x); }
  $('imports').innerHTML = [...g.values()].sort((a, b) => b.at - a.at).map(i => `<div class="src"><div><b>${esc(i.label)}</b><small>${i.n} Einträge, geladen am ${new Date(i.at).toLocaleDateString('de-DE')}</small></div><div><button data-del="${esc(i.group)}">Entfernen</button></div></div>`).join('');
}
let tt;
function toast(text, back) { undo = back || null; $('toast').firstElementChild.textContent = text; $('toast').lastElementChild.hidden = !back; $('toast').hidden = false; clearTimeout(tt); tt = setTimeout(() => $('toast').hidden = true, 7000); }

// ---------- HubSpot-Freigabe ----------
let pending = null;
function ask(l) {
  pending = l; $('dlge').textContent = ''; $('yes').disabled = false;
  $('dlgd').innerHTML = [['Firma', l.name], ['Domain', l.domain || 'unbekannt'], ['Lifecycle-Phase', 'Lead']].map(([a, b]) => `<dt>${a}</dt><dd>${esc(b)}</dd>`).join('');
  $('dlg').showModal();
}
async function create() {
  const l = pending; $('yes').disabled = true; $('dlge').textContent = '';
  const find = () => hs('search_crm_objects', {objectType: 'COMPANY', limit: 5, properties: CP, filterGroups: [{filters: [l.domain ? {propertyName: 'domain', operator: 'EQ', value: l.domain} : {propertyName: 'name', operator: 'EQ', value: l.name}]}]});
  const done = (c, text) => { if (l.domain) saveCrm(c); $('dlg').close(); rebuild(); const x = leads.find(y => y.key === l.key); if (x) { x.crm.id = c.id; renderRow(x); } toast(text); };
  try {
    const hit = (await find()).results[0];
    if (hit) return done(hit, `${l.name} gibt es schon in HubSpot. Nichts angelegt.`);
    await call('HubSpot', 'manage_crm_objects', {confirmationStatus: 'CONFIRMED', createRequest: {objects: [{objectType: 'COMPANY', properties: {name: l.name, ...(l.domain && {domain: l.domain}), lifecyclestage: 'lead'}}]}}, false);
  } catch (e) { $('dlge').textContent = explain(e, 'HubSpot') + ' Bitte in HubSpot prüfen, bevor du es erneut versuchst.'; $('yes').disabled = false; return; }
  // Die HubSpot-Suche kennt neue Firmen erst nach einigen Sekunden
  let made; try { made = (await find()).results[0]; } catch {}
  if (made) done(made, `${l.name} ist in HubSpot angelegt.`);
  else { $('dlg').close(); l.crm.id = ''; toast(`${l.name} wurde an HubSpot übergeben. Der Link erscheint nach dem nächsten Laden.`); }
}

// ---------- Bedienung ----------
const find = e => leads.find(l => l.key === e.target.closest('[data-k]')?.dataset.k);
$('rows').addEventListener('click', e => { const m = e.target.closest('[data-more]')?.dataset.more; if (m) { shown[m] = (shown[m] || PAGE) + 50; render(); return; }
  const a = e.target.closest('button')?.dataset.a, l = a && find(e); if (!l) return;
  if (a === 'yes' || a === 'no') { if (e.detail > 1) return; const v = a === 'yes' ? YES : NO, on = e.target.closest('button').getAttribute('aria-pressed') === 'true'; decide(l, {[statusKey(unit)]: on ? 'Neu' : v}); return; }
  if (a === 'open') { open.has(l.key) ? open.delete(l.key) : open.add(l.key); renderRow(l); } if (a === 'create') ask(l);
  if (a === 'profile') { if (busy.has(l.key)) return;
    research([l]).then(({done: [d]}) => toast(!d.ok ? `${l.name}: ${d.p.gaps[0]}` : d.p.gaps.length ? `${l.name}: Profil mit Lücken erstellt` : `${l.name}: Firmenprofil erstellt`), x => toast(explain(x, 'Recherche'))); }
  if (a === 'check') { const b = e.target.closest('button'); b.disabled = true; b.textContent = 'Clay prüft …';
    checkErp([l]).then(([r]) => { rebuild(); toast(r.roles.length ? `${l.name}: ${r.roles[0]}` : `${l.name}: kein Hinweis auf ein ERP gefunden`); }, x => { toast(explain(x, 'Clay')); renderRow(l); }); }
  if (a === 'clay') { const b = e.target.closest('button'); b.disabled = true; b.textContent = 'Clay sucht …';
    findContacts(l).then(n => { toast(n ? `${n} Kontakte für ${l.name} gefunden` : `Clay kennt bei ${l.name} niemanden in passender Rolle.`); if (n) rebuild(); else renderRow(l); }, x => { toast(explain(x, 'Clay')); renderRow(l); }); } });
$('rows').addEventListener('change', e => { const l = find(e), a = e.target.dataset.a; if (l && (a === 'unit' || a === 'status' || a === 'size' || a === 'erp' || a === 'provider' || a?.startsWith('sol_'))) decide(l, {[a === 'status' ? statusKey(unit) : a]: e.target.value.trim()}); });
let nt; const typed = e => { if (e.target.dataset.a !== 'note') return; const l = find(e), v = e.target.value; clearTimeout(nt); const save = () => { if (l && v !== (l.dec.note || '')) { const n = {...l.dec, note: v, at: Date.now()}, id = safe(l.key); l.dec = decisions[id] = n; if (db) queue[id] = (queue[id] || Promise.resolve()).then(() => db.doc('decisions/' + id).set(n)).catch(() => toast('Notiz nicht gespeichert.')); } }; e.type === 'change' ? save() : nt = setTimeout(save, 900); };
$('rows').addEventListener('input', typed); $('rows').addEventListener('change', typed);
for (const id of ['q', 'view', 'level', 'size', 'erp', 'sort', 'sol']) $(id).addEventListener('input', () => { shown = {}; try { localStorage.leadRadar = JSON.stringify({q: $('q').value, view: $('view').value, level: $('level').value, size: $('size').value, erp: $('erp').value, sort: $('sort').value}); } catch {} render(); });
$('sources').addEventListener('click', e => { const b = e.target.closest('button'); if (b?.dataset.run) run(b.dataset.run); if (b?.dataset.del) removeImport(b.dataset.del).catch(() => toast('Entfernen hat nicht geklappt.')); });
$('toast').lastElementChild.onclick = () => { $('toast').hidden = true; undo?.(); };
$('no').onclick = () => $('dlg').close(); $('yes').onclick = create;
$('csvbtn').onclick = () => $('file').click();
$('file').onchange = async () => {
  const f = $('file').files[0]; $('file').value = ''; if (!f) return;
  try {
    if (f.size > 5e6) throw new Error('Die Datei ist größer als 5 MB.');
    const buf = await f.arrayBuffer(); let text;
    try { text = new TextDecoder('utf-8', {fatal: true}).decode(buf); } catch { text = new TextDecoder('windows-1252').decode(buf); }
    const {rows, skipped} = Radar.mapCsv(Radar.parseCsv(text), $('csvsrc').value);
    if (!rows.length) throw new Error('Keine Zeile mit Firma oder Domain gefunden.');
    await saveImport('csv', f.name.slice(0, 80), rows);
    $('csvinfo').className = ''; $('csvinfo').textContent = `${f.name}: ${rows.length} Einträge übernommen` + (skipped ? `, ${skipped} ohne Firma übersprungen` : '') + '.';
    rebuild(); check();
  } catch (e) { $('csvinfo').className = 'err'; $('csvinfo').textContent = e.message || 'Die Datei konnte nicht gespeichert werden.'; }
};
$('copy').onclick = async () => {
  const xs = filtered(), t = Radar.toTsv([['Unternehmen', 'Domain', 'Größe', 'Mitarbeiter', 'SAP-Einsatz', 'Beleg', 'SAP-Dienstleister', 'Stand Dienstleister', 'Quelle Dienstleister', 'Geschäft', 'Offene Stellen', 'Entscheider', 'Nutzer', 'Kontakt', 'Position', 'Lösung', 'Weitere Themen', 'Einschätzung', 'Score', 'Empfehlung', 'Status', 'Notiz'], ...xs.map(l => [l.name, l.domain, l.size.label, l.size.staff, l.erp.label || 'Ungeklärt', l.erp.note, providerOf(l)?.text, providerOf(l)?.note, l.dec.provider ? '' : l.profile?.provider?.[0]?.link, l.profile?.business, Radar.jobsFor(l.profile?.jobs, unit).map(j => j.title).join('; '), ...['boss', 'user'].map(k => (l.profile?.[k] || []).map(x => `${x.name} (${x.title})`).join('; ')), l.people[0]?.name, l.people[0]?.title, solOf(l), labels(l).filter(t => t !== solOf(l)).join(', '), LEVEL[l.level], l.score, l.next, statusOf(l), l.dec.note])]);
  try { await navigator.clipboard.writeText(t); toast(`${xs.length} Zeilen kopiert. In Excel einfach einfügen.`); } catch { toast('Der Browser hat das Kopieren abgelehnt.'); }
};
addEventListener('hashchange', () => { unit = HASH[location.hash.slice(1)] || 'it'; shown = {}; setSolutions(); render(); });

setSolutions(); render();
(async () => {
  const use = n => Promise.resolve(window.claude?.use(n)).catch(() => null);
  use('mcp').then(m => { mcp = m || null; if (mcp) { run('load-hubspot'); run('load-feed'); run('load-amplemarket'); check(); } else { crmState = 'Connectoren sind in dieser Ansicht nicht verfügbar.'; render(); } });
  use('sample').then(s => sample = s || null);
  db = await use('db') || null;
  if (!db) { toast('Speichern ist in dieser Ansicht nicht möglich. Änderungen gelten nur bis zum Schließen.'); return; }
  const slow = setTimeout(() => toast('Gespeicherte Zuordnungen sind noch nicht geladen.'), 10000);
  const lost = () => { clearTimeout(slow); toast('Gespeicherte Daten sind gerade nicht erreichbar.'); };
  db.collection('imports').onSnapshot(s => { imports = s.docs.map(d => ({id: d.id, ...d.data()})); rebuild(); check(); }, lost);
  db.collection('profiles').onSnapshot(s => { if (s.metadata.hasPendingWrites) return; profiles = Object.fromEntries(s.docs.map(d => [d.id, d.data()])); rebuild(); }, lost);
  db.collection('decisions').onSnapshot(s => { clearTimeout(slow); if (s.metadata.hasPendingWrites) return; decisions = Object.fromEntries(s.docs.map(d => [d.id, d.data()])); rebuild(); }, lost);
})();
}
