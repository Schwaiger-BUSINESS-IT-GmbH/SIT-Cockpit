// Firewall-Liste: Versionsvergleich, Abgleich mit Hinweisen, Kundenzuordnung, Verhalten bei Ausfällen
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.DEMO = '1';
process.env.PORT = '3394';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-fw-'));
const { config, unifiKeysFrom } = await import('../server/config.js');
const { securityMock } = await import('../server/mock/security.js');
const { ateraMock } = await import('../server/mock/atera.js');
const { firewallMock, sentMails } = await import('../server/mock/firewalls.js');
const { weclappMock } = await import('../server/mock/weclapp.js');
const R = await import('../server/firewall-rules.js');
const { addContracts, firewallParties } = await import('../server/firewall-contracts.js');
const fw = await import('../server/firewalls.js');
const fm = await import('../server/firewall-mail.js');

let server, broken = null;
before(async () => {
  const app = express();
  app.use('/__mock/security', securityMock());
  app.use('/__mock/atera/api/v3', ateraMock());
  app.use('/__mock/weclapp', (req, res, next) => (broken?.test(`/weclapp${req.path}`) ? res.status(403).json({ title: 'Forbidden' }) : next()), weclappMock());
  app.use('/__mock/firewalls', (req, res, next) => (broken?.test(req.path) ? res.status(503).end() : next()), firewallMock());
  await new Promise((r) => { server = app.listen(3394, r); });
});
after(() => server.close());

const psirt = (affected, fix, extra = {}) => ({ id: 'FG-IR-26-001', source: 'psirt', vendor: 'Fortinet', title: 'Test', cves: ['CVE-2026-1'], cvss: 9.1, published: Date.now(), fortios: { affected, fix }, ...extra });

test('Versionen lesen und numerisch vergleichen', () => {
  assert.deepEqual(R.parseVersion('v7.4.12 build2829'), [7, 4, 12]);
  assert.deepEqual(R.parseVersion('UDMPRO.v5.1.26'), [5, 1, 26]);
  assert.equal(R.parseVersion('unbekannt'), null);
  assert.equal(R.parseVersion(null), null);
  assert.equal(R.cmpVersion('7.4.9', '7.4.10'), -1);
  assert.equal(R.cmpVersion('7.10.0', '7.9.9'), 1);
  assert.equal(R.cmpVersion('7.4', '7.4.0'), 0);
});

test('FortiOS-Bereiche in den Schreibweisen von Fortinet', () => {
  const f = R.fortiosRange('FortiOS >=7.4.0|<=7.4.12');
  assert.deepEqual(['7.4.0', '7.4.12', '7.4.13', '7.2.5'].map(f), [true, true, false, false]);
  assert.equal(R.fortiosRange('FortiOS 7.2 all versions')('7.2.99'), true);
  assert.equal(R.fortiosRange('FortiOS 7.2 all versions')('7.20.1'), false);
  assert.equal(R.fortiosRange('FortiOS 8.0.0')('8.0.1'), false);
  assert.equal(R.fortiosRange('FortiOS 7.4 some models'), null);
  assert.equal(R.isFortiosEntry('FortiOS-6K7K 7.0 all versions'), false);
  assert.equal(R.isFortiosEntry('FortiOS 7.0 all versions'), true);
});

test('Fortinet: betroffen nur, wenn belegt – sonst nicht prüfbar', () => {
  const a = psirt(['FortiOS >=7.4.0|<=7.4.12'], ['FortiOS 7.6: Not Applicable', 'FortiOS 7.4: Upgrade to 7.4.13 or above']);
  assert.equal(R.checkFortinet(a, '7.4.12').verdict, 'affected');
  assert.equal(R.checkFortinet(a, '7.4.12').fix.version, '7.4.13');
  assert.equal(R.checkFortinet(a, '7.4.13').verdict, 'not_affected');
  assert.equal(R.checkFortinet(a, '7.6.1').verdict, 'not_affected');
  assert.equal(R.checkFortinet(a, '6.4.1').verdict, 'unknown'); // Zweig nicht genannt
  assert.equal(R.checkFortinet(a, null).verdict, 'unknown');
  assert.equal(R.checkFortinet({ ...a, fortios: null }, '7.4.1').verdict, 'unknown');
  assert.equal(R.checkFortinet(psirt(['FortiOS 7.4 some models'], a.fortios.fix), '7.4.1').verdict, 'unknown');
  assert.equal(R.checkFortinet(psirt(a.fortios.affected, a.fortios.fix, { fortios: { ...a.fortios, partial: true } }), '7.4.13').verdict, 'unknown');
  const f = R.fortiosFixes(['FortiOS 7.2: Upgrade to upcoming  7.2.15 or above', 'FortiOS 7.0: Migrate to a fixed release']);
  assert.equal(f['7.2'].upcoming, true);
  assert.equal(f['7.0'].migrate, true);
});

test('NVD: Bereiche, Kombinationen und unlesbare Grenzen', () => {
  const cpe = (x, v = '*') => ({ vulnerable: true, criteria: `cpe:2.3:o:fortinet:fortios:${v}:*:*:*:*:*:*:*`, ...x });
  const row = (id, cpeMatch, cfg = {}) => ({ cve: { id, published: '2025-01-01', references: [{ url: `https://fortiguard.fortinet.com/psirt/FG-IR-25-${id.slice(-3)}` }], metrics: { cvssMetricV31: [{ type: 'Primary', cvssData: { baseScore: 9.8 } }] }, configurations: [{ nodes: [{ operator: 'OR', cpeMatch }], ...cfg }] } });
  const [a, b, c, d] = R.parseNvdFortios([
    row('CVE-2025-101', [cpe({ versionStartIncluding: '7.2.0', versionEndExcluding: '7.4.9' })]),
    row('CVE-2025-102', [cpe({ versionStartIncluding: '7.4.0', versionEndExcluding: '7.4.9' })], { operator: 'AND' }),
    row('CVE-2025-103', [cpe({ versionStartIncluding: '7', versionEndIncluding: '7.4.2' })]),
    row('CVE-2025-104', [cpe({}, '7.4.1')]),
  ]);
  assert.equal(a.id, 'FG-IR-25-101');
  assert.equal(R.checkNvd(a, '7.4.8').fix.version, '7.4.9');
  assert.equal(R.checkNvd(a, '7.4.9').verdict, 'not_affected');
  assert.equal(R.checkNvd(a, '7.2.14').fix.migrate, true); // im Zweig 7.2 keine Korrektur
  assert.equal(R.checkNvd(b, '7.4.1').verdict, 'unknown');
  assert.equal(R.checkNvd(c, '7.4.1').verdict, 'unknown');
  assert.equal(R.checkNvd(d, '7.4.1').verdict, 'affected');
  assert.equal(R.checkNvd(d, '7.4.2').verdict, 'not_affected');
});

test('Firmware-RSS: neueste Version je Zweig, FIPS-Sonderstände zählen nicht', () => {
  const item = (t) => `<item><title>${t}</title><pubDate>Tue, 22 Dec 2026 21:22:58 GMT</pubDate></item>`;
  const f = R.parseFortinetFirmware(['FortiOS 7.4.4-FIPS-CC b9563', 'FortiOS 7.4.9', 'FortiOS 7.4.14', 'FortiProxy 7.4.16', 'FortiOS 7.6.9'].map(item).join(''));
  assert.deepEqual(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.version])), { 7.4: '7.4.14', 7.6: '7.6.9' });
  // Fix-Versionen aus Hinweisen ergänzen, angekündigte nicht
  const l = R.latestByBranch(f, [psirt([], ['FortiOS 7.2: Upgrade to 7.2.14 or above', 'FortiOS 7.6: Upgrade to upcoming 7.6.10 or above'])]);
  assert.equal(l['7.2'], '7.2.14');
  assert.equal(l['7.6'], '7.6.9');
});

test('UniFi: Modelle erkennen, Produktfamilien und Kurznamen im Bulletin', () => {
  assert.equal(R.unifiGateway({ model: 'UDM SE', shortname: 'UDMPROSE' }).code, 'UDMSE');
  assert.equal(R.unifiGateway({ model: 'UCG Ultra', shortname: 'UDRULT' }).code, 'UCGULTRA');
  assert.equal(R.unifiGateway({ model: 'UAP BeaconHD', shortname: 'UDMB' }), null); // Access Point, kein Gateway
  assert.equal(R.unifiGateway({ model: 'USW 24 PoE', shortname: 'USL24P' }), null);
  assert.equal(R.unifiGateway({ model: 'UCG Neu', shortname: 'UCGNEU' }).code, null); // neues Modell: anzeigen, nicht bewerten

  const xml = `<rss><channel><item><title><![CDATA[Security Advisory Bulletin 1]]></title><description><![CDATA[
    <p><strong>Summary 1 of 2</strong></p><p>Text</p><p><strong>Affected Products:</strong><br>Dream Machines, Cloud Gateways, and Dream Wall (Version 5.1.26 and earlier)<br>Express (Version 4.0.20 and earlier)<br>Express 7 (Version 5.1.19 and earlier)<br>&nbsp;</p><p><strong>Mitigation:</strong><br>Update your Dream Machines, Cloud Gateways, and Dream Wall to Version 5.1.31 or later.<br>Update your Express to Version 4.0.21 or later.<br>Update your Express 7 to Version 5.1.31 or later.</p><p><strong>Impact:</strong><br><strong>Base Score: </strong>7.5 High<br>CVE-2026-1001</p>
    <p><strong>Summary 2 of 2</strong></p><p>Text</p><p><strong>Affected Products:</strong><br>UniFi Network Application (Version 10.4.57 and earlier)</p><p><strong>Mitigation:</strong><br>Update your UniFi Network Application to Version 10.5.67 or later.</p><p><strong>Impact:</strong><br><strong>Base Score: </strong>10.0 Critical<br>CVE-2026-1002</p>]]></description><link>https://community.ui.com/x</link><pubDate>Tue, 22 Sep 2026 17:44:36 GMT</pubDate></item></channel></rss>`;
  const [b] = R.parseUnifiBulletins(xml);
  const dev = (model, version) => ({ ...R.unifiGateway({ model }), version });
  const udm = R.checkUnifi(b, dev('UDM Pro', '5.1.26'));
  assert.equal(udm.verdict, 'affected');
  assert.equal(udm.fix.version, '5.1.31');
  assert.equal(udm.cvss, 7.5); // nur die Abschnitte, die das Gerät treffen – nicht die 10.0 der Network-Anwendung
  assert.deepEqual(udm.cves, ['CVE-2026-1001']);
  assert.equal(R.checkUnifi(b, dev('UX7', '5.1.20')).verdict, 'unknown'); // Gerät ok, Network-Version unbekannt
  assert.equal(R.checkUnifi(b, dev('UX', '4.0.20')).fix.version, '4.0.21');
  assert.equal(R.checkUnifi(b, dev('UXG Lite', '4.0.1')).verdict, 'irrelevant');
  assert.equal(R.checkUnifi(b, dev('UCG Neu', '5.0.0')).verdict, 'unknown');
});

test('Patchstand: ohne Version oder ohne Hinweise nie „aktuell“', () => {
  const ctx = { advisories: [], latest: { 7.4: '7.4.14', 7.6: '7.6.9' }, eol: { '7.0': '2025-09-30' }, kev: new Map(), feeds: { fortinet: true } };
  const rate = (version, c = {}) => R.rateFirewall({ vendor: 'Fortinet', version }, { ...ctx, ...c });
  assert.equal(rate(null).patch, 'unknown');
  assert.equal(rate('7.4.14').patch, 'ok');
  assert.equal(rate('7.4.14', { feeds: {} }).patch, 'unknown');
  assert.equal(rate('7.4.13').patch, 'outdated');
  assert.equal(rate('7.3.1').patch, 'unknown'); // Zweig unbekannt
  assert.equal(rate('7.0.17').patch, 'eol');
  assert.equal(rate('7.0.17').target, '7.4.14');
  const a = { ...psirt(['FortiOS 7.4 all versions'], ['FortiOS 7.4: Migrate to a fixed release'], { cvss: 5 }), key: 'psirt:x' };
  assert.equal(rate('7.4.14', { advisories: [a] }).target, '7.6.9');
  assert.equal(rate('7.4.13', { advisories: [a] }).target, '7.4.14'); // erst im Zweig aktualisieren
  // SSL-VPN: gewarnt wird auch, wenn der Zweigwechsel erst der zweite Schritt ist
  assert.equal(rate('7.4.14', { advisories: [a] }).vpn.version, '7.6.9');
  assert.equal(rate('7.4.13', { advisories: [a] }).vpn.version, '7.6.9');
  assert.equal(rate('7.4.13').vpn, null);
  assert.equal(rate('7.4.14', { advisories: [a], kev: new Map([['CVE-2026-1', {}]]) }).patch, 'critical');
});

test('Empfehlung nur in Zweigen, die das Modell unterstützt', () => {
  assert.equal(R.lastBranch({ model: 'FortiGate-60E' }), '7.4');
  assert.equal(R.lastBranch({ model: 'FortiWiFi 60E-DSL' }), '7.4');
  assert.equal(R.lastBranch({ model: 'FortiWiFi-60D' }), '6.0');
  assert.equal(R.lastBranch({ model: 'FortiGate', serial: 'FG100ETK18000000' }), '7.2'); // Modell nur aus der Seriennummer
  for (const model of ['FortiGate-60F', 'FortiGate-200E', 'FortiGate-VM64', 'FortiGateRugged-90D', '', null]) assert.equal(R.lastBranch({ model }), null, String(model));

  const gap = (branches, cvss = 5) => ({ ...psirt(branches.map((b) => `FortiOS ${b} all versions`), branches.map((b) => `FortiOS ${b}: Migrate to a fixed release`), { cvss }), key: 'psirt:x' });
  const ctx = { advisories: [], latest: { 7.2: '7.2.14', 7.4: '7.4.14', 7.6: '7.6.9' }, eol: { '6.0': '2022-09-29', 6.2: '2023-09-28', '7.0': '2025-09-30', 7.2: '2026-09-30', 7.4: '2027-11-11' }, kev: new Map(), feeds: { fortinet: true }, now: Date.parse('2026-12-29') };
  const rate = (model, version, c = {}) => R.rateFirewall({ vendor: 'Fortinet', model, version }, { ...ctx, ...c });
  const both = { advisories: [gap(['7.2', '7.4'])] };
  // 60E: höchstens 7.4, auch wenn dort eine Lücke offen bleibt; ein 60F geht auf 7.6
  let r = rate('FortiGate-60E', '7.2.13', both);
  assert.deepEqual([r.target, r.replace, r.vpn], ['7.4.14', false, null]);
  assert.match(r.note, /höchstens 7\.4.*Eine Lücke ist im Zweig 7\.4 nicht behoben.*Tausch/);
  assert.equal(rate('FortiGate-60F', '7.2.13', both).target, '7.6.9');
  r = rate('FortiGate-60E', '7.4.13', both);
  assert.deepEqual([r.target, r.vpn], ['7.4.14', null]);
  assert.match(r.note, /Tausch/);
  assert.ok(!/7\.6/.test(r.note));
  assert.doesNotMatch(rate('FortiGate-60E', '7.2.13').note, /Tausch/); // keine offene Lücke
  // letzter Zweig ohne Support: tauschen, bis dahin höchstens die letzte Version dieses Zweigs
  r = rate('FortiGate-100E', '7.2.13', both);
  assert.deepEqual([r.target, r.replace, r.vpn], ['7.2.14', true, null]);
  assert.equal(rate('FortiGate-100E', '7.2.14').target, null);
  for (const [m, v] of [['FortiGate-30E', '6.2.17'], ['FortiGate-50E', '6.2.15'], ['FortiWiFi-60D', '6.0.17'], ['FortiGate-30E', '5.6.7']]) {
    r = rate(m, v);
    assert.deepEqual([r.target, r.replace], [null, true], m);
  }
  // Firmware unbekannt: Tausch steht trotzdem fest, der Patchstand bleibt „nicht prüfbar“
  r = rate('FortiGate-30E', null);
  assert.deepEqual([r.replace, r.patch], [true, 'unknown']);
  assert.deepEqual([rate('FortiGate-60E', null).replace, rate('FortiGate-60F', null).replace], [false, false]);
  // Firmware-Feed ausgefallen: kein falscher Tausch, und eine Liste, die nicht zum Gerät passt, gilt nicht
  assert.equal(rate('FortiGate-60E', '7.4.13', { latest: {} }).replace, false);
  assert.equal(rate('FortiGate-60E', '7.6.1').replace, false);
});

test('SSL-VPN-Warnung: nur, wenn das Gerät es durch das Update verliert', () => {
  const latest = { 7.4: '7.4.14', 7.6: '7.6.9' };
  const w = (model, version, ...to) => R.sslVpnLoss({ model, version }, to, latest);
  const small = w('FortiGate-40F', '7.2.14', '7.6.9', '7.6.9');
  assert.equal(small.version, '7.6.9');
  assert.match(small.text, /SSL-VPN \(Tunnel und Web\)/);
  assert.match(small.text, /7\.4 \(aktuell 7\.4\.14\) bleibt SSL-VPN/);
  // größere, unbekannte und Rugged-Modelle: nur der Tunnelmodus ist belegt
  for (const m of ['FortiGate-100F', 'FortiGate-140F', '', null, 'FortiGateRugged-60F']) assert.match(w(m, '7.4.13', '7.4.14', '7.6.9').text, /SSL-VPN-Tunnelmodus/);
  assert.equal(w('FortiGate-40F', '7.2.14', '7.4.14'), null); // in 7.4 bleibt es
  assert.equal(w('FortiGate-40F', '7.6.6', '7.6.9'), null); // schon weg
  assert.equal(w('FortiGate-40F', null, '7.6.9'), null);
  assert.equal(w('FortiGate-40F', '7.4.14', null, undefined), null);
  // kleine G-Modelle verlieren es schon in 7.4, dort gibt es keine Ausweichversion
  const g = w('FortiGate-50G', '7.4.9', '7.4.14', '7.6.9');
  assert.equal(g.version, '7.4.14');
  assert.ok(!/bleibt SSL-VPN/.test(g.text));
  assert.equal(w('FortiGate-50G', '7.4.13', '7.4.14', '7.6.9'), null);
});

test('Support-Ablauf: Firmware-Bezugsrecht zählt, nicht das späteste Datum', () => {
  const now = Date.parse('2026-06-01');
  const s = R.supportEnd([{ typeDesc: 'Hardware', endDate: '2028-01-01T00:00:00' }, { typeDesc: 'Firmware & General Updates', endDate: '2026-06-20T00:00:00' }], now);
  assert.equal(s.state, 'soon');
  assert.match(s.type, /Firmware/);
  assert.equal(R.supportEnd([{ typeDesc: 'Hardware', endDate: '2026-01-01T00:00:00' }], now).state, 'expired');
  assert.equal(R.supportEnd([], now), null);
});

test('Kundenzuordnung: bestätigt vor Atera vor gleichem Namen, sonst nur Vorschlag', () => {
  const customers = [{ id: 1, name: 'Bäckerei Huber GmbH' }, { id: 2, name: 'Autohaus Maier KG' }];
  const ateraFirewalls = [{ customerId: 1, customer: 'Bäckerei Huber GmbH', name: 'FW-HUBER', text: 'FW-HUBER' }];
  const a = (dev, map = {}) => R.assignCustomer({ key: 'fg:1', serial: 'FGT60F1', hints: [], ...dev }, { map, customers, ateraFirewalls });
  assert.equal(a({ hints: ['fw-huber'] }).matchedBy, 'atera');
  assert.equal(a({ hints: ['fw-huber'] }, { 'fg:1': { customerId: '2' } }).customer.name, 'Autohaus Maier KG');
  assert.equal(a({ hints: ['Autohaus Maier'] }).matchedBy, 'name');
  const s = a({ hints: ['FW-MAIER-FG40F'] });
  assert.equal(s.customer, null);
  assert.equal(s.suggestions[0].name, 'Autohaus Maier KG');
  assert.equal(a({ hints: ['FortiGate-60F'] }).suggestions.length, 0);
  assert.equal(a({}, { 'fg:1': { hidden: true } }).matchedBy, 'hidden');
});

const dev = (r, name) => r.devices.find((d) => d.name === name);

test('Gesamtbericht aus den Mock-Schnittstellen', async () => {
  const r = await fw.firewallReport({ force: true });
  assert.ok(r.sources.every((s) => !s.error), JSON.stringify(r.sources.filter((s) => s.error)));
  const h = dev(r, 'FW-HUBER-FG60F');
  assert.equal(h.patch, 'critical');
  assert.equal(h.affected[0].exploited, true);
  assert.equal(h.customer.name, 'Bäckerei Huber GmbH');
  assert.equal(h.target, '7.4.14');
  assert.equal(dev(r, 'FW-LANG-FG80F').patch, 'ok');
  assert.equal(dev(r, 'FW-MAIER-FG40F').patch, 'eol');
  assert.equal(dev(r, 'FW-MAIER-FG40F').model, 'FortiGate 40F'); // aus FortiCare ergänzt
  assert.equal(dev(r, 'FW-GRUBER-FG40F').patch, 'outdated');
  assert.equal(dev(r, 'FW-WIMMER-FG40F').support.state, 'expired');
  assert.ok(dev(r, 'FW-WIMMER-FG40F').affected.some((x) => x.key === 'nvd:FG-IR-24-915'));
  // kritische zuerst, unbekannte vor aktuellen
  const order = r.devices.map((d) => R.PATCH.indexOf(d.patch));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  // registriert, aber ohne Firmware-Angabe; ausgemusterte und Switches fehlen
  const p = r.devices.find((d) => d.serial === 'FGT60EDEMO000008');
  assert.equal(p.patch, 'unknown');
  assert.equal(p.customer.name, 'Kanzlei Dr. Pichler');
  assert.ok(!r.devices.some((d) => /DEMO000009|S124F/.test(d.serial || '')));
  // UniFi über zwei Seiten, nur Gateways
  assert.deepEqual(r.devices.filter((d) => d.vendor === 'Ubiquiti').map((d) => d.name).sort(), ['Gemeindeamt Neukirchen', 'Testgerät Lager', 'UniFi Hofer']);
  assert.equal(dev(r, 'Gemeindeamt Neukirchen').patch, 'outdated');
  assert.equal(dev(r, 'UniFi Hofer').patch, 'ok');
  const n = r.notices.find((x) => x.id === 'FG-IR-26-273');
  assert.ok(n.affected.includes(h.key));
  assert.ok(!n.affected.includes(dev(r, 'FW-LANG-FG80F').key));
  // keine Zugangsdaten in der Antwort
  assert.ok(!/demo-forti|"password"/.test(JSON.stringify(r)));
});

test('Zuordnung speichern, ausblenden, lösen', async () => {
  const w = () => fw.firewallReport().then((r) => r.devices.find((d) => d.serial === 'FGT60FDEMO000007'));
  assert.equal((await w()).customer, null);
  await fw.setFirewallMap('fg:FGT60FDEMO000007', { customerId: '7' }, 'Rene');
  assert.equal((await w()).customer.name, 'Bauunternehmen Wagner & Söhne');
  await fw.setFirewallMap('fg:FGT60FDEMO000007', { hidden: true }, 'Rene');
  assert.equal((await w()).hidden, true);
  await fw.setFirewallMap('fg:FGT60FDEMO000007', {}, 'Rene');
  assert.equal((await w()).customer, null);
  await assert.rejects(fw.setFirewallMap('fg:X', { customerId: '999' }, 'Rene'), /nicht gefunden/);
  await assert.rejects(fw.setFirewallMap('__proto__', { hidden: true }, 'Rene'), /Gerät fehlt/);
});

test('Firewall-Vertrag: Muster in Vertragsname, Position oder Artikel', () => {
  const c = (partyId, name, items = []) => ({ partyId, name, contractItems: items });
  const rows = [c('1', 'Managed Firewall'), c('2', 'Wartung', [{ title: 'SIT Firewall Business' }]), c('3', 'Wartung', [{ articleId: 'a' }]), c('4', 'Wartung', [{ articleId: 'b' }])];
  const names = new Map([['a', 'SIT Managed Firewall Essential'], ['b', 'Managed Workplace']]);
  assert.deepEqual([...firewallParties(rows, names, 'firewall')], ['1', '2', '3']);
});

test('Firewall-Vertrag je Gerät: nur ja/nein, keine Vertragsdetails', async () => {
  const base = await fw.firewallReport();
  const r = await addContracts(base, 'demo-rene');
  assert.equal(r.contracts.error, null);
  assert.equal(dev(r, 'FW-LANG-FG80F').contract, true);
  assert.equal(dev(r, 'Gemeindeamt Neukirchen').contract, true);
  assert.equal(dev(r, 'FW-MAIER-FG40F').contract, false); // kein Vertrag
  assert.equal(dev(r, 'FW-WIMMER-FG40F').contract, false); // Vertrag ohne Firewall-Leistung
  assert.equal(dev(r, 'Testgerät Lager').contract, null); // kein Kunde
  assert.ok(!/V-10\d|netAmount|unitPrice|contractNumber|Wartungsvertrag/.test(JSON.stringify(r)));
  // Kunde mit Vertrag, dessen Gerät fehlt, wird gemeldet
  const less = await addContracts({ ...base, devices: base.devices.filter((d) => d.customer?.name !== 'Steuerberatung Lang & Partner') }, 'demo-rene');
  assert.ok(less.contracts.withoutDevice.includes('Steuerberatung Lang & Partner'));
  assert.ok(!r.contracts.withoutDevice.includes('Steuerberatung Lang & Partner'));
});

test('Verträge nicht lesbar: Liste bleibt vollständig, kein falsches „kein Vertrag“', async () => {
  const base = await fw.firewallReport();
  broken = /^\/weclapp.*\/contract$/;
  try {
    const r = await addContracts(base, 'demo-rene');
    assert.match(r.contracts.error, /Berechtigung/);
    assert.equal(r.devices.length, base.devices.length);
    assert.ok(r.devices.every((d) => d.contract === null));
  } finally { broken = null; }
});

test('Quelle fällt aus: Fehler sichtbar, letzter Stand bleibt, Rest läuft weiter', async () => {
  broken = /^\/(unifi|registration)/;
  try {
    const r = await fw.firewallReport({ force: true });
    const s = Object.fromEntries(r.sources.map((x) => [x.id, x]));
    assert.match(s.unifi.error, /503/);
    assert.match(s.forticare.error, /503/);
    assert.equal(s.fortigatecloud.error, null);
    assert.equal(dev(r, 'UniFi Hofer').patch, 'ok'); // alter Stand
    assert.ok(dev(r, 'FW-HUBER-FG60F').support);
  } finally { broken = null; }
});

test('Mehrere UniFi-Zugänge: alle Einstellungen gelesen, ein kaputter Schlüssel kostet keine Geräte', async () => {
  assert.deepEqual(unifiKeysFrom({ UNIFI_API_KEYS_10: 'e', UNIFI_API_KEYS_2: ' c , a', UNIFI_API_KEYS: 'a,b', UNIFI_API_KEYS_ALT: 'x', UNIFI_API_KEYS_3: '' }), ['a', 'b', 'c', 'e']);
  assert.deepEqual(unifiKeysFrom({}), []);
  const { unifiKeys } = config.firewalls;
  const ui = (r) => r.devices.filter((d) => d.vendor === 'Ubiquiti').map((d) => d.name).sort();
  const src = (r) => r.sources.find((s) => s.id === 'unifi');
  try {
    config.firewalls.unifiKeys = ['demo', 'demo2']; // zweites Konto sieht ein eigenes und ein gemeinsames Gerät
    let r = await fw.firewallReport({ force: true });
    const all = ['Gemeindeamt Neukirchen', 'Testgerät Lager', 'UniFi Hofer', 'UniFi Zweitkonto'];
    assert.deepEqual(ui(r), all);
    assert.equal(src(r).warning, null);
    config.firewalls.unifiKeys = ['demo', 'falsch'];
    r = await fw.firewallReport({ force: true });
    assert.deepEqual(ui(r), all);
    assert.equal(src(r).error, null);
    assert.match(src(r).warning, /Schlüssel 2: .*401/);
    assert.ok(!JSON.stringify(r).includes('falsch'));
  } finally { config.firewalls.unifiKeys = unifiKeys; await fw.firewallReport({ force: true }); }
});

test('Kunden-Mail: Text je Lage verständlich, ohne Angriffsdetails', () => {
  const notices = new Map([['a', { title: 'Heap overflow in SSL-VPN pre-authentication' }], ['b', { title: 'Path traversal' }]]);
  const d = (x) => ({ key: 'fg:1', vendor: 'Fortinet', name: 'FW-1', model: 'FortiGate-60F', serial: 'FGT60FGEHEIM', version: '7.2.13', target: '7.6.9', affected: [], patch: 'outdated', ...x });
  const hit = (key, x = {}) => ({ key, severity: 'high', ...x });
  const text = (x) => fm.deviceText(d(x), notices);
  assert.match(text({ patch: 'critical', affected: [hit('a', { exploited: true })] }), /bereits für Angriffe ausgenutzt.*SSL-VPN, sofern Sie ihn verwenden.*aktualisieren/s);
  assert.doesNotMatch(text({ patch: 'critical', affected: [hit('b', { severity: 'critical' })] }), /SSL-VPN|ausgenutzt/);
  assert.doesNotMatch(text({}), /Sicherheitslücke/); // nur Update verfügbar: keine Lücke behaupten
  assert.match(text({ vpn: { version: '7.6.9' } }), /entfällt der bisherige Fernzugriff über SSL-VPN/);
  assert.doesNotMatch(text({ vpn: { version: '7.6.9' }, target: '7.4.14' }), /entfällt/); // erst beim späteren Zweigwechsel
  assert.match(text({ replace: true, target: null }), /durch ein aktuelles Modell ersetzt/);
  assert.doesNotMatch(text({ replace: true, target: null }), /aktualisieren/);
  assert.match(text({ support: { state: 'expired' } }), /Herstellerlizenz/);
  // Version, Seriennummer und CVE gehören nicht in eine offene Mail
  assert.doesNotMatch(text({ patch: 'critical', affected: [hit('a', { exploited: true })] }), /7\.\d|FGT60F|CVE|FG-IR/);
  assert.doesNotMatch(fm.mailParts([d({})], { name: 'X' }).subject, /Sicherheit/);
});

test('Kunden-Mail: Vorschau, Versand, Verlauf und Schutz vor Fehlversand', async () => {
  const token = 'demo-rene', session = { name: 'Rene Schwaiger', userId: '101' };
  const r = await fw.firewallReport({ force: true });
  const h = dev(r, 'FW-HUBER-FG60F');
  const p = await fm.prepare(token, { key: h.key }, session);
  assert.equal(p.customer.name, 'Bäckerei Huber GmbH');
  assert.ok(p.recipients[0].email.includes('@'), JSON.stringify(p));
  assert.ok(p.devices.some((x) => x.key === h.key));
  assert.ok(p.text.includes('FW-HUBER-FG60F') && p.text.includes('Rene Schwaiger'));
  assert.equal(p.canSend, true);
  const body = { key: h.key, keys: [h.key], to: p.recipients[0].email, cc: '', subject: p.subject, text: `${p.text}\n<b>x</b>` };
  const n = sentMails.length;
  // ungültig: nichts wird gesendet oder vermerkt
  await assert.rejects(fm.send(token, { ...body, to: 'keine-adresse' }, session), /keine gültige/);
  await assert.rejects(fm.send(token, { ...body, to: 'a@b.at, x' }, session), /keine gültige/);
  await assert.rejects(fm.send(token, { ...body, to: '' }, session), /E-Mail-Adresse eintragen/);
  await assert.rejects(fm.send(token, { ...body, keys: [dev(r, 'FW-GRUBER-FG40F').key] }, session), /mindestens ein Gerät/); // fremder Kunde
  await assert.rejects(fm.prepare(token, { key: dev(r, 'FW-LANG-FG80F').key }, session), /kein Handlungsbedarf|Kunden zuordnen/);
  config.mail.clientSecret = 'falsch-geheim';
  try { await assert.rejects(fm.send(token, body, session), (e) => /AADSTS7000215/.test(e.message) && !e.message.includes('falsch-geheim')); } finally { config.mail.clientSecret = 'demo'; }
  assert.equal(sentMails.length, n);
  assert.equal(fm.lastMails()[h.key], undefined);
  // Doppelklick: genau eine Mail
  const two = await Promise.allSettled([fm.send(token, body, session), fm.send(token, body, session)]);
  assert.deepEqual(two.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
  await assert.rejects(fm.send(token, body, session), /gerade schon/);
  assert.equal(sentMails.length, n + 1);
  const m = sentMails.at(-1);
  assert.equal(m.message.toRecipients[0].emailAddress.address, p.recipients[0].email);
  assert.ok(m.message.body.content.includes('&lt;b&gt;x&lt;/b&gt;'));
  assert.equal(m.saveToSentItems, true);
  assert.equal(fm.lastMails()[h.key].by, 'Rene Schwaiger');
  // Postfach nicht freigegeben, und Versand nicht eingerichtet: nur vermerken geht
  const g = dev(r, 'FW-GRUBER-FG40F'), other = { ...body, key: g.key, keys: [g.key] };
  const { from } = config.mail;
  try {
    config.mail.from = 'chef@demo.example';
    await assert.rejects(fm.send(token, other, session), /erlaubt den Versand/);
    config.mail.from = '';
    assert.equal((await fm.prepare(token, { key: g.key }, session)).canSend, false);
    await assert.rejects(fm.send(token, other, session), /nicht eingerichtet/);
    assert.equal(fm.lastMails()[g.key], undefined);
    await fm.send(token, { ...other, manual: true }, session);
    assert.ok(fm.lastMails()[g.key]);
  } finally { config.mail.from = from; }
  assert.equal(sentMails.length, n + 1);
});

test('Zugang fehlt: Quelle als nicht eingerichtet, Atera-Firewalls bleiben sichtbar', async () => {
  const { fortiUser, unifiKeys } = config.firewalls;
  config.firewalls.fortiUser = ''; config.firewalls.unifiKeys = [];
  try {
    const r = await fw.firewallReport({ force: true });
    assert.deepEqual(r.sources.filter((s) => !s.configured).map((s) => s.id), ['fortigatecloud', 'forticare', 'unifi']);
    assert.ok(r.devices.length >= 7);
    assert.ok(r.devices.every((d) => d.patch === 'unknown' && d.source[0] === 'atera'));
    assert.ok(r.notices.length > 0);
  } finally { Object.assign(config.firewalls, { fortiUser, unifiKeys }); }
});
