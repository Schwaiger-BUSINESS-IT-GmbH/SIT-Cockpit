// Demo-Quellen für die Firewall-Liste (Formate wie FortiGate Cloud, FortiCare, UniFi Site Manager,
// Ubiquiti-RSS, Fortinet-Firmware-RSS und NVD). Alle Seriennummern und CVEs sind erfunden.
import express from 'express';

const D = 864e5;
const now = Date.now();
const iso = (days) => new Date(now + days * D).toISOString().slice(0, 19);
const rfc = (d) => new Date(now - d * D).toUTCString();

const fg = (sn, name, model, firmwareVersion, tunnelAlive = true) => ({ sn, name, timeZone: 1.0, tunnelAlive, contractEndTime: 0, model, firmwareVersion, management: true, initialized: true, subAccountOid: -1, ip: '192.0.2.10', latitude: null, longitude: null, total: 7, trial: false });
const fortigates = [
  fg('FGT60FDEMO000001', 'FW-HUBER-FG60F', 'FortiGate 60F', '7.4.9'), // betroffen, aktiv ausgenutzt
  fg('FGT80FDEMO000002', 'FW-LANG-FG80F', 'FortiGate 80F', '7.4.14'), // aktuell
  fg('FGT40FDEMO000003', 'FW-MAIER-FG40F', 'FortiGate', '7.2.14'), // Zweig ohne Support
  fg('FGT40FDEMO000004', 'FW-GRUBER-FG40F', 'FortiGate 40F', '7.4.13'), // Update verfügbar
  fg('FGT40FDEMO000005', 'FW-WIMMER-FG40F', 'FortiGate 40F', '7.0.12', false), // alt, NVD-Treffer
  fg('FG100FDEMO000006', 'FW-SEEBLICK-FG100F', 'FortiGate 100F', '7.6.9'), // aktuell, Support läuft aus
  fg('FGT60FDEMO000007', 'fw-bau-wagner', 'FortiGate 60F', '7.4.14'), // Name zu unähnlich: kein Vorschlag, von Hand zuordnen
];
const asset = (serialNumber, productModel, days, extra = {}) => ({
  description: '', isDecommissioned: false, productModel, serialNumber, registrationDate: iso(-700), warrantySupports: null, assetGroups: null, productModelEoR: null, productModelEoS: null, contracts: [],
  entitlements: [['Hardware', days], ['Firmware & General Updates', days], ['Enhanced Support', days]].map(([typeDesc, d], i) => ({ type: i + 1, typeDesc, level: 5, levelDesc: 'Advanced HW', startDate: iso(-365), endDate: iso(d) })), ...extra,
});
const assets = [
  asset('FGT60FDEMO000001', 'FortiGate 60F', 210), asset('FGT80FDEMO000002', 'FortiGate 80F', 400), asset('FGT40FDEMO000003', 'FortiGate 40F', 95),
  asset('FGT40FDEMO000004', 'FortiGate 40F', 320), asset('FGT40FDEMO000005', 'FortiGate 40F', -40), asset('FG100FDEMO000006', 'FortiGate 100F', 28), asset('FGT60FDEMO000007', 'FortiGate 60F', 500),
  asset('FGT60EDEMO000008', 'FortiGate 60E', 60, { description: 'Kanzlei Dr. Pichler' }), // registriert, aber nicht in FortiGate Cloud
  asset('FGT50EDEMO000009', 'FortiGate 50E', -900, { isDecommissioned: true }),
  asset('S124FDEMO0000010', 'FortiSwitch 124F', 300),
];

export const sentMails = []; // im Demo-/Testbetrieb „gesendete“ Mails
const ui = (id, name, model, shortname, version, updateAvailable, extra = {}) => ({ id, mac: id, name, model, shortname, ip: '192.0.2.20', productLine: 'network', status: 'online', version, firmwareStatus: updateAvailable ? 'updateAvailable' : 'upToDate', updateAvailable, isConsole: true, isManaged: true, startupTime: new Date(now - 20 * D).toISOString(), adoptionTime: null, note: null, uidb: {}, ...extra });
const hosts = [
  { hostId: 'demo:1', hostName: 'Gemeindeamt Neukirchen', updatedAt: new Date(now).toISOString(), devices: [
    ui('02DE4000A001', 'Gemeindeamt Neukirchen', 'UDM Pro', 'UDMPRO', '5.1.26', '5.1.35'),
    ui('02DE4000A002', 'Switch EG', 'USW 24 PoE', 'USL24P', '7.2.123', null, { isConsole: false })] },
  { hostId: 'demo:2', hostName: 'UniFi Hofer', updatedAt: new Date(now).toISOString(), devices: [ui('02DE4000B001', 'UniFi Hofer', 'UCG Ultra', 'UDRULT', '5.1.35', null)] },
  { hostId: 'demo:3', hostName: 'Lager', updatedAt: new Date(now).toISOString(), devices: [ui('02DE4000C001', 'Testgerät Lager', 'UXG Lite', 'UXG', '5.0.16', '5.1.26', { isConsole: false, status: 'offline' })] },
];

const p = (label, val) => `<p><strong>${label}</strong><br>${val}</p>`;
const section = (i, n, text, affected, fix, score, sev, cve) => `<p><strong>Summary ${i} of ${n}</strong></p><p>${text}</p>${p('Affected Products:', `${affected}<br>&nbsp;`)}${p('Mitigation:', fix)}<p><strong>Impact:</strong><br><strong>CVSS v3.1 Severity and Metrics:</strong><br><strong>Base Score: </strong>${score} ${sev}<br><strong>CVE</strong>: <a href="https://www.cve.org/CVERecord?id=${cve}">${cve}</a></p>`;
const bulletins = [
  { n: '902', d: 12, body: section(1, 1, 'A malicious actor with access to the network could exploit an SQL Injection found in UniFi Access Application.', 'UniFi Access Application (Version 4.3.22 and earlier)', 'Update your UniFi Access Application to Version 4.3.24 or later.', '9.9', 'Critical', 'CVE-2026-90102') },
  { n: '901', d: 34, body: section(1, 2, 'A malicious actor with access to the network could exploit an Out-of-bounds Write vulnerability found in certain UniFi gateway devices.', 'Dream Machines, Enterprise Firewalls, Dream Routers, Cloud Gateways, and Dream Wall (Version 5.1.26 and earlier)<br>Express (Version 4.0.20 and earlier)<br>UniFi Gateways (Version 5.0.16 and earlier)', 'Update your Dream Machines, Enterprise Firewalls, Dream Routers, Cloud Gateways, and Dream Wall to Version 5.1.31 or later.<br>Update your Express to Version 4.0.21 or later.<br>Update your UniFi Gateways to Version 5.1.26 or later.', '7.5', 'High', 'CVE-2026-90101')
    + section(2, 2, 'A malicious actor could exploit an Improper Access Control in UniFi Network Application.', 'UniFi Network Application (Version 10.4.57 and earlier)', 'Update your UniFi Network Application to Version 10.5.67 or later.', '8.1', 'High', 'CVE-2026-90103') },
];
const ubiquiti = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title><![CDATA[Security | Releases]]></title>${bulletins.map((b) => `<item><title><![CDATA[Security Advisory Bulletin ${b.n}]]></title><description><![CDATA[<h2>Overview</h2><p>Published: Demo<br>Version: 1.0<br>Revision: 1.0</p>${b.body}]]></description><link>https://community.ui.com/releases/demo-${b.n}</link><pubDate>${rfc(b.d)}</pubDate></item>`).join('')}</channel></rss>`;

const firmware = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Fortinet Firmware Updates</title>${[['FortiProxy 7.4.16', 3], ['FortiOS 7.4.4-FIPS-CC b9563-FIPS-CC-74-16', 4], ['FortiOS 7.6.9', 6], ['FortiOS 7.4.14', 8], ['FortiOS 7.4.13', 40], ['FortiOS 7.2.14', 60]].map(([t, d]) => `<item><title>${t}</title><link>https://support.fortinet.com/</link><pubDate>${rfc(d)}</pubDate></item>`).join('')}</channel></rss>`;

const cpe = (from, to) => ({ vulnerable: true, criteria: 'cpe:2.3:o:fortinet:fortios:*:*:*:*:*:*:*:*', versionStartIncluding: from, versionEndExcluding: to });
const nvd = [
  { id: 'CVE-2024-90201', ir: 'FG-IR-24-915', d: 900, score: 9.8, text: 'An out-of-bounds write in Fortinet FortiOS allows an attacker to execute unauthorized code via crafted requests.', m: [cpe('7.4.0', '7.4.3'), cpe('7.0.0', '7.0.14')] },
  { id: 'CVE-2025-90202', ir: 'FG-IR-25-910', d: 400, score: 6.5, text: 'An improper certificate validation in Fortinet FortiOS may allow a man-in-the-middle attack.', m: [cpe('7.0.0', '7.4.8')] },
].map((v) => ({ cve: { id: v.id, published: new Date(now - v.d * D).toISOString(), descriptions: [{ lang: 'en', value: v.text }], references: [{ url: `https://fortiguard.fortinet.com/psirt/${v.ir}` }], metrics: { cvssMetricV31: [{ type: 'Primary', cvssData: { baseScore: v.score } }] }, configurations: [{ nodes: [{ operator: 'OR', negate: false, cpeMatch: v.m }] }] } }));

export function firewallMock() {
  const r = express.Router();
  r.use(express.json());
  const bearer = (req, res, next) => (req.get('Authorization') === 'Bearer demo-forti' ? next() : res.status(401).json({ error: 'invalid_token' }));
  r.post('/oauth/token/', (req, res) => (req.body?.username === 'demo' && req.body?.password === 'demo' && req.body?.grant_type === 'password' && ['fortigatecloud', 'assetmanagement'].includes(req.body?.client_id)
    ? res.json({ access_token: 'demo-forti', expires_in: 14400, status: 'success', token_type: 'Bearer' }) : res.status(401).json({ error: 'invalid_client' })));
  r.get('/forticloudapi/v1/devices', bearer, (req, res) => res.json(fortigates));
  r.post('/registration/v3/products/list', bearer, (req, res) => {
    if (!req.body?.serialNumber && !req.body?.expireBefore) return res.json({ status: -1, message: 'serialNumber or expireBefore required', error: null });
    res.json({ build: '1.0.0', error: null, message: 'Request processed successfully', status: 0, version: '3.0', assets: Number(req.body.pageNumber) > 1 ? [] : assets });
  });
  r.get('/unifi/v1/devices', (req, res) => {
    // zweites UI-Konto (nur im Test): eine eigene und eine auch im ersten Konto sichtbare Konsole
    if (req.get('X-API-Key') === 'demo2') return res.json({ data: [hosts[1], { hostId: 'demo:4', hostName: 'UniFi Zweitkonto', updatedAt: iso(0), devices: [ui('02DE4000D001', 'UniFi Zweitkonto', 'UCG Ultra', 'UDRULT', '5.1.35', null)] }], httpStatusCode: 200 });
    if (req.get('X-API-Key') !== 'demo') return res.status(401).json({ code: 'unauthorized', httpStatusCode: 401, message: 'unauthorized' });
    // zwei Seiten, damit das Blättern mitgeprüft wird
    res.json(req.query.nextToken ? { data: hosts.slice(2), httpStatusCode: 200 } : { data: hosts.slice(0, 2), httpStatusCode: 200, nextToken: 'seite-2' });
  });
  // Microsoft 365: nimmt Mails an, sendet nichts
  r.post('/login/:tenant/oauth2/v2.0/token', express.urlencoded({ extended: false }), (req, res) => (req.body.client_secret === 'demo' ? res.json({ access_token: 'demo-graph', expires_in: 3600 }) : res.status(401).json({ error: 'invalid_client', error_description: 'AADSTS7000215: Invalid client secret provided.' })));
  r.post('/graph/users/:from/sendMail', (req, res) => {
    if (req.get('authorization') !== 'Bearer demo-graph') return res.status(401).end();
    if (req.params.from !== 'support@demo.example') return res.status(403).json({ error: { code: 'ErrorAccessDenied' } });
    sentMails.push({ from: req.params.from, ...req.body });
    res.status(202).end();
  });
  r.get('/ubiquiti.xml', (req, res) => res.type('application/xml').send(ubiquiti));
  r.get('/firmware.xml', (req, res) => res.type('application/xml').send(firmware));
  r.get('/nvd', (req, res) => res.json({ totalResults: nvd.length, vulnerabilities: nvd }));
  return r;
}
