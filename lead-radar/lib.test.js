const test = require('node:test'), a = require('node:assert/strict');
const R = require('./lib.js');
const NOW = new Date('2026-12-23T09:00:00');

test('Domains', () => {
  a.equal(R.normDomain('https://www.Frosta.de/jobs?x=1'), 'frosta.de');
  a.equal(R.normDomain('max@lely.com'), 'lely.com');
  a.equal(R.normDomain('max@gmail.com'), '');
  a.equal(R.normDomain('keine domain'), '');
});
test('Firmennamen', () => {
  a.equal(R.normName('FRoSTA AG'), 'frosta');
  a.equal(R.normName('Müller GmbH & Co. KG'), 'mueller');
  a.equal(R.normName('Fink IT-Solutions'), 'fink-it-solutions');
});
const unit = i => R.classify([i]).unit;
test('Zuordnung über Formular', () => {
  a.equal(unit({form: 'OpenText, AI & Digitalisierung - Fink IT-Solutions: Fink IT | Dokumentenmanagement & ECM | FORM | Kontakt DE'}), 'it');
  a.equal(unit({form: 'Kontakt | Fink Digital - DE: Fink Digital | Global | FORM | Kontakt DE'}), 'digital');
  a.equal(unit({form: 'Meetings Link: kiumars/fink-digital-discovery-call'}), 'digital');
  a.equal(unit({form: 'FITS - Form - Atlassian - Webseite und Ads'}), 'it');
  a.equal(unit({form: 'x: Fink IT | KI & Automatisierung | FORM'}), 'beide');
});
test('Zuordnung über Themen', () => {
  a.equal(unit({signal: 'KI-Wissensmanagement in der Instandhaltung mit SAP Joule'}), 'beide');
  a.equal(unit({signal: 'KI- & Prozessmanager (m/w/d)'}), 'digital');
  a.equal(unit({signal: 'VS Möbel E-Rechnung Anfrage'}), 'it');
  a.equal(unit({title: 'Head of Project Management'}), 'offen');
  a.equal(unit({signal: 'Skizze Main Kita'}), 'offen');
});
test('Dubletten: Domain, Name, Konflikt, Reihenfolge', () => {
  const m = R.mergeLeads([
    {src: 'jobs', name: 'FRoSTA AG', domain: ''}, {src: 'csv', name: 'Frosta', domain: 'https://frosta.de'},
    {src: 'csv', name: 'Alpha GmbH', domain: 'alpha.de'}, {src: 'csv', name: 'Alpha AG', domain: 'alpha.at'}, {src: 'jobs', name: 'Alpha', domain: ''},
    {src: 'hubspot', name: 'Privat 1', domain: 'a@gmail.com'}, {src: 'hubspot', name: 'Privat 2', domain: 'b@gmail.com'},
    {src: 'csv', name: '', domain: ''}, {src: 'csv', name: 'Fink', domain: 'fink-its.de'}]);
  a.equal(m.length, 6);
  const f = m.find(x => x.domain === 'frosta.de');
  a.deepEqual(f.sources, ['jobs', 'csv']);
  a.ok(f.keys.includes('n-frosta'));
});
test('Score ist die Summe seiner Gründe', () => {
  const [l] = R.mergeLeads([
    {src: 'crossbeam', name: 'A', domain: 'a.de', partners: ['X']},
    {src: 'jobs', name: 'A', domain: 'a.de', signal: 'SAP Consultant', date: '2026-12-20', title: ''},
    {src: 'hubspot', name: 'A', domain: 'a.de', stage: 'qualified', title: 'Director IT'}]);
  const s = R.scoreLead(l, NOW);
  a.equal(s.score, Math.min(100, s.why.reduce((n, w) => n + w[1], 0)));
  a.equal(s.score, 100);
  a.equal(R.scoreLead(R.mergeLeads([{src: 'csv', name: 'B', domain: 'b.de'}])[0], NOW).score, 0);
});
test('Alter zählt', () => {
  const s = d => R.scoreLead(R.mergeLeads([{src: 'csv', name: 'B', date: d}])[0], NOW).score;
  a.deepEqual(['2026-12-10', '2026-10-15', '2026-07-15', '2025-01-01', 'quatsch'].map(s), [20, 12, 5, 0, 0]);
});
test('CSV aus Excel', () => {
  const r = R.parseCsv('\uFEFFFirma;Webseite;Vorname;Nachname;Position\r\n"Müller; Söhne";www.mueller.de;Eva;Lang;"IT ""Lead"""\r\n\r\nB AG;;"A\nB";;\r\n');
  a.equal(r.length, 3);
  const m = R.mapCsv(r, 'amplemarket');
  a.equal(m.rows[0].name, 'Müller; Söhne');
  a.equal(m.rows[0].domain, 'mueller.de');
  a.equal(m.rows[0].contact, 'Eva Lang');
  a.equal(m.rows[0].title, 'IT "Lead"');
  a.equal(m.rows[0].src, 'amplemarket');
});
test('CSV englisch, Mail als Domain, fehlende Spalten', () => {
  const m = R.mapCsv(R.parseCsv('Account Name,Partner,Email\nAcme,OpenText,x@acme.com'), 'crossbeam');
  a.deepEqual([m.rows[0].name, m.rows[0].domain, m.rows[0].partners], ['Acme', 'acme.com', ['OpenText']]);
  a.throws(() => R.mapCsv(R.parseCsv('foo,bar\n1,2'), 'csv'), /Firma/);
  a.throws(() => R.mapCsv(R.parseCsv(''), 'csv'), /leer/);
});
test('Crossbeam: bekannte Formen, unbekannte Form meldet sich', () => {
  const r = R.mapCrossbeam({data: [{account_name: 'A', domain: 'a.de', partners: [{name: 'OpenText'}]}], pagination: {}});
  a.deepEqual([r[0].name, r[0].domain, r[0].partners], ['A', 'a.de', ['OpenText']]);
  a.equal(R.mapCrossbeam({accounts: []}).length, 0);
  a.throws(() => R.mapCrossbeam({status: 'RetryLater', retry_after_seconds: 5}), /5 Sekunden/);
  a.throws(() => R.mapCrossbeam({foo: 1}), /Format/);
  a.throws(() => R.mapCrossbeam({data: [{foo: 1}]}), /Format/);
});
test('Kopieren entschärft Formeln', () => a.equal(R.toTsv([['=1+1', 'a\tb']]), "'=1+1\ta b"));
test('Amplemarket-Listen liefern das Thema', () => {
  const u = list => R.mergeLeads([{src: 'amplemarket', name: 'A', list}])[0].auto.unit;
  a.deepEqual(['SAP Cloud ERP', 'E-invoicing', 'Archiving & DMS', 'IAM', 'Neptune Warmcalling', 'Atlassian', 'SAP VIM', 'BPM'].map(u), ['it', 'it', 'it', 'it', 'it', 'it', 'it', 'digital']);
});
test('Einschätzung: Kunde schlägt Score, Aufhänger schlägt Stelle', () => {
  const [l] = R.mergeLeads([{src: 'amplemarket', name: 'A', contact: 'E', title: 'Head of IT', list: 'Neptune', hook: 'Keyuser-Team', date: '2026-12-01'}, {src: 'jobs', name: 'A', signal: 'SAP Consultant'}]);
  a.equal(R.assess(l, {customer: true}, NOW).level, 'bestand');
  a.equal(R.assess(l, {deals: 2}, NOW).level, 'bestand');
  a.deepEqual([R.assess(l, {}, NOW).level, R.assess(l, {}, NOW).next], ['heiss', 'Aufhänger: Keyuser-Team']);
  const [k] = R.mergeLeads([{src: 'csv', name: 'B'}]);
  a.deepEqual([R.assess(k, {}, NOW).level, R.assess(k, {}, NOW).next], ['kalt', 'Zuerst den richtigen Ansprechpartner finden.']);
});
test('Themen passen zur Ansicht', () => {
  const [l] = R.mergeLeads([{src: 'jobs', name: 'A', signal: 'KI-Manager SAP', form: 'Fink IT | Global'}]);
  a.deepEqual([R.topics(l, 'it'), R.topics(l, 'digital')], [['SAP allgemein'], ['KI & Automatisierung']]);
});
test('Aktivitätenfeed: nur frische Reaktionen, stärkste zuerst', () => {
  a.equal(R.mapActivity({company: 'A', hs_sales_email_last_replied: '2024-01-01T00:00:00Z'}, NOW), null);
  const act = R.mapActivity({company: 'A', hs_email_domain: 'a.de', firstname: 'Eva', lastname: 'Lang', hs_sales_email_last_replied: '2026-12-17T11:00:00Z', hs_sales_email_last_opened: '2026-12-22T11:00:00Z',
    hs_analytics_last_url: 'https://blog.fink-its.de/sap-cloud-erp-de/x/?utm=hubspot', recent_conversion_event_name: 'Fink Digital | FORM', recent_conversion_date: '2024-01-01'}, NOW);
  a.deepEqual([act.date, act.form, act.page], ['2026-12-22', '', 'sap cloud erp de x']);
  const [l] = R.mergeLeads([act]), s = R.assess(l, {}, NOW);
  a.equal(l.auto.unit, 'it');
  a.equal(s.next, 'Eva Lang hat geantwortet (17.12.). Jetzt nachfassen.');
  a.equal(s.score, 60);
});
test('Clay ergänzt Kontakte, ohne Bedarf vorzutäuschen', () => {
  const [l] = R.mergeLeads([{src: 'csv', name: 'A', domain: 'a.de'}, {src: 'clay', name: 'A', domain: 'a.de', contact: 'B', title: 'Head of AI'}]);
  a.deepEqual([l.auto.unit, l.people[0].name, R.scoreLead(l, NOW).score], ['offen', 'B', 10]);
});
test('Lösungen: stärkste zuerst, SAP allgemein nur als Rest, Handauswahl gewinnt', () => {
  const lead = (...signals) => R.mergeLeads(signals.map(signal => ({src: 'csv', name: 'A', signal})))[0];
  a.equal(R.solution(lead('SAP Consultant'), 'it'), 'SAP allgemein');
  a.equal(R.solution(lead('SAP VIM', 'SAP Archivierung', 'S/4HANA'), 'it'), 'OpenText & Dokumentenmanagement');
  a.deepEqual(R.topics(lead('SAP S/4HANA', 'SAP BTP'), 'it'), ['SAP Cloud ERP & S/4HANA', 'SAP BTP, Apps & Portale']);
  a.equal(R.solution(lead('HubSpot'), 'it'), R.OPEN);
  a.equal(R.solution(lead('HubSpot'), 'digital'), 'HubSpot & CRM');
  a.equal(R.solution(lead('HubSpot'), 'digital', 'Prozessmanagement'), 'Prozessmanagement');
  a.equal(R.solution(lead('HubSpot'), 'digital', 'Identity & Access'), 'HubSpot & CRM');
  a.equal(R.solution(lead('Head of ERP'), 'it'), 'SAP Cloud ERP & S/4HANA');
  a.equal(R.solution(lead('x'), 'offen'), R.OPEN);
  const list = l => R.solution(R.mergeLeads([{src: 'amplemarket', name: 'A', list: l}])[0], l === 'BPM' ? 'digital' : 'it');
  a.deepEqual(['SAP Cloud ERP', 'E-invoicing', 'Archiving & DMS', 'IAM', 'Neptune Warmcalling', 'Atlassian', 'SAP VIM', 'BPM'].map(list),
    ['SAP Cloud ERP & S/4HANA', 'E-Rechnung & Compliance', 'OpenText & Dokumentenmanagement', 'Identity & Access', 'SAP BTP, Apps & Portale', 'Atlassian & Lizenzen', 'OpenText & Dokumentenmanagement', 'Prozessmanagement']);
});
test('Apollo', () => {
  const r = R.mapApollo({people: [{first_name: 'Eva', last_name_obfuscated: 'L.', title: 'Chief Digital Officer', organization: {name: 'A GmbH & Co. KG'}}, {first_name: 'X'}]});
  a.deepEqual([r.length, r[0].contact, R.mergeLeads(r)[0].auto.unit], [1, 'Eva L.', 'digital']);
  a.throws(() => R.mapApollo({}), /Format/);
  a.equal(R.mergeLeads([{src: 'apollo', name: 'Fink IT-Solutions GmbH'}]).length, 0);
});
test('Größe: alle Schreibweisen, Rangfolge, Handauswahl', () => {
  a.deepEqual(['501-1000 employees', '10001+ employees', '630', 8200, '1.001 - 5.000', {min: 10001, max: null}, {min: null, max: 5}, [201, 500], '', null, '0', 'k. A.'].map(R.parseSize),
    [[501, 1000], [10001, null], [630, 630], [8200, 8200], [1001, 5000], [10001, null], null, [201, 500], null, null, null, null]);
  const [l] = R.mergeLeads([{src: 'apollo', name: 'A', size: [201, 500]}, {src: 'amplemarket', name: 'A', size: '1001-5000 employees'}]);
  const s = (...x) => { const r = R.size(l, ...x); return [r.cls, r.from, r.staff]; };
  a.deepEqual(s(), ['gross', 'amplemarket', '1.001 bis 5.000']);
  a.deepEqual(s('200'), ['klein', 'hubspot', '200']);
  a.deepEqual(s('1000'), ['mittel', 'hubspot', '1.000']);
  a.deepEqual(s('200', 'gross'), ['gross', 'hubspot', '200']);
  const u = R.size(R.mergeLeads([{src: 'csv', name: 'B'}])[0]);
  a.deepEqual([u.cls, u.label, u.staff, u.min], ['', '', '', 0]);
  a.equal(R.size(l, {min: 10001, max: null}).staff, 'über 10.000');
  a.equal(R.mapCsv(R.parseCsv('Firma;Mitarbeiter\nA;1.200'), 'csv').rows[0].size, '1.200');
});
test('SAP-Einsatz: Beleg schlägt Interesse schlägt anderes ERP', () => {
  const e = (items, sw, man) => { const r = R.erp(R.mergeLeads(items.map(i => ({name: 'A', domain: 'a.de', ...i})))[0], sw, man); return [r.cls, r.note]; };
  a.deepEqual(e([{src: 'csv'}]), ['', 'noch nicht geprüft']);
  a.deepEqual(e([{src: 'csv'}], 'OTX VIM; S/4HANA'), ['sap', 'HubSpot: OTX VIM; S/4HANA']);
  a.equal(e([{src: 'csv'}], 'Neptune DXP')[0], '');
  a.deepEqual(e([{src: 'apollo', title: 'Leiter SAP', contact: 'E'}]), ['sap', 'Kontakt: Leiter SAP']);
  a.equal(e([{src: 'apollo', title: 'Head of ERP', contact: 'E'}])[0], '');
  // Unsere eigenen Listen- und Leadnamen belegen nichts
  a.equal(e([{src: 'amplemarket', list: 'SAP Cloud ERP'}, {src: 'hubspot', signal: 'SAP Migration'}])[0], '');
  a.deepEqual(e([{src: 'hubspot', want: 'S/4HANA'}]), ['sucht', 'Interesse: S/4HANA']);
  a.equal(e([{src: 'hubspot', want: 'E-Rechnung'}])[0], '');
  a.equal(e([{src: 'feed', form: 'Seite SAP: Fink IT | SAP Cloud ERP'}])[0], 'sucht');
  a.equal(e([{src: 'hubspot', want: 'S/4HANA'}, {src: 'jobs', signal: 'SAP Consultant'}])[0], 'sap');
  a.equal(e([{src: 'jobs', signal: 'Projektleiter Einführung SAP S/4HANA', topics: 'SAP'}])[0], 'sucht');
  a.equal(e([{src: 'jobs', signal: 'Controller', topics: 'Excel, SAP'}])[0], 'sap');
  a.equal(e([{src: 'jobs', signal: 'Controller', topics: 'Microsoft Dynamics CRM'}])[0], '');
  a.deepEqual(e([{src: 'csv', title: 'ERP Manager Microsoft Dynamics 365'}])[0], 'anderes');
  a.deepEqual(e([{src: 'csv'}], '', 'sucht'), ['sucht', 'Von Hand gesetzt']);
  a.equal(e([{src: 'csv', title: 'Sapiens Informationsmanager'}])[0], '');
});
test('Clay-Prüfung: Fund, kein Fund, unbekannt; ohne neue Firma oder Quelle', () => {
  const rows = R.mapCheck({companies: {'a.de': {size: '1,001-5,000 employees'}, 'b.de': {}}, contacts: [{companyIdentifier: 'a.de', latest_experience_title: 'Team Lead SAP'}, {companyIdentifier: 'a.de', latest_experience_title: 'Solution Lead (Data)'}]},
    [{name: 'A', domain: 'a.de'}, {name: 'B', domain: 'b.de'}, {name: 'C', domain: 'c.de'}]);
  a.deepEqual(rows.map(r => [r.known, r.roles]), [[true, ['Team Lead SAP']], [true, []], [false, []]]);
  a.equal(R.mergeLeads(rows).length, 0);
  const ls = R.mergeLeads([...['a', 'b', 'c'].map(d => ({src: 'csv', name: d, domain: d + '.de'})), ...rows]);
  a.deepEqual(ls.map(l => R.erp(l).note), ['Mitarbeiter: Team Lead SAP', 'geprüft, nichts gefunden', 'Clay kennt die Firma nicht']);
  a.deepEqual([ls[0].sources, ls[0].people, ls[0].auto.unit, R.size(ls[0]).staff], [['csv'], [], 'offen', '1.001 bis 5.000']);
  a.throws(() => R.mapCheck({}, []), /Format/);
});
test('Profil: Entscheider und Nutzer getrennt, IT-Nähe zuerst, ohne Doppelte', () => {
  const c = (name, t, d = 'a.de', url = name) => ({name, latest_experience_title: t, companyIdentifier: d, url});
  const p = R.people({contacts: [c('A', 'CEO'), c('B', 'Head of ERP / SAP Department'), c('B2', 'Head of ERP / SAP Department', 'a.de', 'B'), c('C', 'SAP-Projektleiter'), c('D', 'Teamleitung Arbeitsvorbereitung (PP/DS)'), c('E', 'IT-Leiter'), c('X', 'CIO', 'b.de'), c('F', 'SAP SD Consultant'), c('G', 'Headhunter')]}, 'a.de');
  a.deepEqual([p.boss.map(x => x.name), p.user.map(x => x.name)], [['B', 'E', 'A'], ['C', 'D', 'F', 'G']]);
  a.throws(() => R.people({}, 'a.de'), /Format/);
  a.equal(R.firm({companies: {'a.de': {description: 'Macht Riemen.\n\nDisclaimer:\nx'}}}, 'a.de').text, 'Macht Riemen.');
  a.equal(R.firm({companies: {}}, 'a.de'), null);
});
test('Stellen: passende zuerst, je Bereich', () => {
  const j = R.jobs({nextCursor: 'x', job_openings: ['Produktionsplaner', 'Manager ERP SAP Basis', 'CRM Manager'].map(title => ({title, url: 'https://a.de', first_seen_at: '2026-12-05T1'}))});
  a.deepEqual([j.count, j.more, j.jobs.at(-1).title], [3, true, 'Produktionsplaner']);
  a.equal(R.jobsFor(j.jobs, 'it')[0].title, 'Manager ERP SAP Basis'); a.equal(R.jobsFor(j.jobs, 'digital')[0].title, 'CRM Manager');
  a.deepEqual(R.jobsFor(undefined, 'offen'), []);
});
test('Dienstleister nur mit Quelle aus den Suchtreffern', () => {
  const w = (d, s = [{url: 'https://www.c.de/ref/opti/'}, {url: 'https://b.de/x'}]) => R.readWeb('Hier:\n```json\n' + JSON.stringify({geschaeft: 'Baut Riemen.', dienstleister: d}) + '\n```', s);
  const r = w([{name: 'Alt', jahr: '2014', url: 'https://b.de/x?utm=1'}, {name: 'Erfunden', url: 'https://c.de'}, {name: 'Neu', leistung: 'Einführung', jahr: 2025, url: 'http://c.de/ref/opti'}, {url: 'https://b.de/x'}]);
  a.deepEqual([r.business, r.provider.map(d => [d.name, d.year, d.link]), r.dropped], ['Baut Riemen.', [['Neu', '2025', 'https://www.c.de/ref/opti/'], ['Alt', '2014', 'https://b.de/x']], 1]);
  a.deepEqual(w([{name: 'Z', url: 'javascript:alert(1)'}], [{url: 'javascript:alert(1)'}]).provider, []);
  a.deepEqual(w(null).provider, []); a.throws(() => R.readWeb('Nichts gefunden', []), /unvollständig/);
});
test('Profil belegt SAP-Einsatz über Stelle und Referenz', () => {
  const l = R.mergeLeads([{src: 'csv', name: 'A', domain: 'a.de'}])[0], e = p => { const r = R.erp({...l, profile: p}); return [r.cls, r.note]; };
  a.deepEqual(e({jobs: [{title: 'Gärtner'}, {title: 'Manager ERP SAP Basis'}]}), ['sap', 'Stelle: Manager ERP SAP Basis']);
  a.deepEqual(e({provider: [{name: 'Consilio', what: 'Einführung SAP', year: '2014'}]}), ['sap', 'Referenz von Consilio, 2014']);
  a.equal(e({jobs: [], provider: []})[0], '');
});
