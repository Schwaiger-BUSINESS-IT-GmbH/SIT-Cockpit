// Regeln für die Firewall-Liste (rein, ohne Netzwerk – testbar):
// Versionsvergleich, Abgleich mit Herstellerhinweisen, Patchstand, Kundenzuordnung.
//
// Grundsatz: "betroffen" nur, wenn Hersteller oder NVD die installierte Version nennt.
// Fehlt Version, Modell oder eine eindeutige Angabe im Hinweis -> "unknown" (nicht prüfbar).
import { normName, similarity } from './customermap.js';

const D = 864e5;
export const SEV_RANK = { critical: 4, high: 3, medium: 2, low: 1 };
export const severityOf = (cvss) => (cvss == null ? null : cvss >= 9 ? 'critical' : cvss >= 7 ? 'high' : cvss >= 4 ? 'medium' : 'low');
const uniq = (a) => [...new Set(a.filter(Boolean))];

// ---------------------------------------------------------------- Versionen
/** "v7.4.12 build1234" / "UDMPRO.v5.1.26" -> [7,4,12]; null, wenn keine Version mit mindestens zwei Stellen erkennbar ist */
export function parseVersion(s) {
  const m = String(s ?? '').match(/(?:^|[^\d.])(\d{1,3}(?:\.\d{1,5}){1,3})(?![\d.]*\d)/);
  return m ? m[1].split('.').map(Number) : null;
}
export function cmpVersion(a, b) {
  const x = Array.isArray(a) ? a : parseVersion(a), y = Array.isArray(b) ? b : parseVersion(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return Math.sign(d);
  }
  return 0;
}
export const branchOf = (v) => { const p = Array.isArray(v) ? v : parseVersion(v); return p ? `${p[0]}.${p[1]}` : null; };
const vs = (p) => p.join('.');
const maxV = (list) => list.reduce((m, v) => (!m || cmpVersion(v, m) > 0 ? v : m), null);

// ---------------------------------------------------------------- Fortinet
/**
 * Eintrag aus product_status.known_affected eines Fortinet-CSAF:
 * "FortiOS >=7.6.0|<=7.6.8", "FortiOS 7.4 all versions", "FortiOS 8.0.0".
 * Liefert (version) => boolean oder null, wenn die Schreibweise unbekannt ist.
 */
export function fortiosRange(entry) {
  const s = String(entry).replace(/^FortiOS[\s/-]+/i, '').trim();
  let m = s.match(/^(\d+\.\d+) all versions$/i);
  if (m) return (v) => branchOf(v) === m[1];
  if (/^\d+\.\d+\.\d+$/.test(s)) return (v) => cmpVersion(v, s) === 0;
  const tests = [];
  for (const part of s.split('|')) {
    m = part.trim().match(/^(>=|<=|>|<|=)\s*(\d+(?:\.\d+)+)$/);
    if (!m) return null;
    const [, op, ref] = m;
    tests.push((v) => { const c = cmpVersion(v, ref); return op === '>=' ? c >= 0 : op === '<=' ? c <= 0 : op === '>' ? c > 0 : op === '<' ? c < 0 : c === 0; });
  }
  return (v) => tests.every((t) => t(v));
}

/** nur FortiOS selbst, nicht FortiOS-6K7K o. Ä. */
export const isFortiosEntry = (s) => /^FortiOS[\s/-]+(?:\d+\.\d|[<>=])/i.test(s);

/** "FortiOS 7.4: Upgrade to upcoming 7.4.15 or above" -> { '7.4': { version, upcoming, migrate, na } } */
export function fortiosFixes(lines) {
  const out = {};
  for (const l of lines || []) {
    const m = String(l).match(/^FortiOS\s+(\d+\.\d+):\s*(.*)$/i);
    if (!m) continue;
    const ver = m[2].match(/upgrade to\s+(?:upcoming\s+)?(\d+\.\d+\.\d+)/i);
    out[m[1]] = { version: ver?.[1] || null, upcoming: /upcoming/i.test(m[2]), migrate: /migrate/i.test(m[2]), na: /not applicable/i.test(m[2]) };
  }
  return out;
}

/** Fortinet-PSIRT-Hinweis gegen eine installierte FortiOS-Version prüfen */
export function checkFortinet(adv, version) {
  const f = adv.fortios;
  if (!f) return { verdict: 'unknown', reason: 'Versionsangaben des Hinweises nicht abrufbar' };
  if (!version) return { verdict: 'unknown', reason: 'installierte Firmware unbekannt' };
  const branch = branchOf(version);
  const fixes = fortiosFixes(f.fix);
  let unclear = f.partial === true;
  for (const e of f.affected) {
    const test = fortiosRange(e);
    if (!test) { unclear = true; continue; }
    if (test(version)) return { verdict: 'affected', fix: fixes[branch] || null };
  }
  if (unclear) return { verdict: 'unknown', reason: 'Versionsangabe im Hinweis nicht eindeutig lesbar' };
  // Zweige, die Fortinet gar nicht nennt (meist ohne Support), gelten nicht als "nicht betroffen"
  if (!fixes[branch] && !f.affected.some((e) => branchOf(e) === branch)) return { verdict: 'unknown', reason: `FortiOS ${branch} im Hinweis nicht genannt` };
  return { verdict: 'not_affected' };
}

/** NVD-Einträge zu FortiOS -> Hinweise (je FG-IR bzw. CVE) mit Versionsbereichen */
export function parseNvdFortios(rows) {
  const byId = new Map();
  for (const { cve: c } of rows || []) {
    if (!c?.id) continue;
    const url = (c.references || []).map((r) => r.url).find((u) => /fortiguard[^\s]*FG-IR-\d+-\d+/i.test(u)) || `https://nvd.nist.gov/vuln/detail/${c.id}`;
    const id = (url.match(/FG-IR-\d+-\d+/i) || [c.id])[0].toUpperCase();
    const m = c.metrics || {};
    // Fortinet bewertet nach CVSS 3.x – NVD-Wert (Primary) bevorzugt
    const list = [...(m.cvssMetricV31 || []), ...(m.cvssMetricV30 || [])];
    const cvss = Number((list.find((x) => x.type === 'Primary') || list[0] || (m.cvssMetricV2 || [])[0])?.cvssData?.baseScore) || null;
    const ranges = [];
    for (const cfg of c.configurations || []) {
      // UND-Verknüpfungen (z. B. nur bestimmte Hardware) lassen sich hier nicht belegen
      const complex = cfg.operator === 'AND' || cfg.negate || (cfg.nodes || []).some((x) => x.operator === 'AND' || x.negate);
      for (const node of cfg.nodes || []) for (const p of node.cpeMatch || []) {
        const cpe = String(p.criteria).split(':');
        if (!p.vulnerable || cpe[3] !== 'fortinet' || cpe[4] !== 'fortios') continue;
        const bounds = { exact: /^\d/.test(cpe[5]) ? cpe[5] : null, si: p.versionStartIncluding, se: p.versionStartExcluding, ei: p.versionEndIncluding, ee: p.versionEndExcluding };
        // unlesbare Grenzen (z. B. "5") nicht raten: weglassen und den Bereich als unsicher führen
        const odd = Object.keys(bounds).filter((k) => bounds[k] && !parseVersion(bounds[k]));
        for (const k of odd) bounds[k] = null;
        ranges.push({ complex: complex || odd.length > 0, ...bounds });
      }
    }
    if (!ranges.length) continue;
    const text = (c.descriptions || []).find((x) => x.lang === 'en')?.value || '';
    const a = byId.get(id) || { id, source: 'nvd', vendor: 'Fortinet', title: text.replace(/\s+/g, ' ').slice(0, 180), url, published: Date.parse(c.published) || null, cves: [], cvss: null, ranges: [] };
    a.cves.push(c.id);
    a.cvss = Math.max(a.cvss || 0, cvss || 0) || null;
    a.ranges.push(...ranges);
    byId.set(id, a);
  }
  return [...byId.values()];
}

export function checkNvd(adv, version) {
  if (!version) return { verdict: 'unknown', reason: 'installierte Firmware unbekannt' };
  const inRange = (r) => (r.exact ? /^\d+(\.\d+)+$/.test(r.exact) && cmpVersion(version, r.exact) === 0
    : (r.si || r.se || r.ei || r.ee) && (!r.si || cmpVersion(version, r.si) >= 0) && (!r.se || cmpVersion(version, r.se) > 0)
      && (!r.ei || cmpVersion(version, r.ei) <= 0) && (!r.ee || cmpVersion(version, r.ee) < 0));
  const hits = adv.ranges.filter(inRange);
  const sure = hits.filter((r) => !r.complex);
  if (sure.length) {
    const end = maxV(sure.map((r) => r.ee).filter((e) => e && branchOf(e) === branchOf(version)));
    // NVD fasst "alle 7.2-Versionen" zu einem Bereich bis in den nächsten Zweig zusammen: im eigenen Zweig gibt es keine Korrektur
    const later = !end && sure.some((r) => (r.ee || r.ei) && cmpVersion(branchOf(r.ee || r.ei), branchOf(version)) > 0);
    return { verdict: 'affected', fix: end ? { version: end } : later ? { version: null, migrate: true } : null };
  }
  if (hits.length) return { verdict: 'unknown', reason: 'laut NVD nur mit bestimmter Hardware oder Konfiguration betroffen' };
  return { verdict: 'not_affected' };
}

/** Fortinet-Firmware-RSS -> neueste freigegebene FortiOS-Version je Zweig (ohne FIPS-CC-Sonderstände) */
export function parseFortinetFirmware(xml) {
  const out = {};
  for (const it of String(xml).split('<item>').slice(1)) {
    const m = it.match(/<title>(?:<!\[CDATA\[)?\s*FortiOS (\d+\.\d+\.\d+)\s*(?:\]\]>)?<\/title>/);
    if (!m) continue;
    const b = branchOf(m[1]);
    if (!out[b] || cmpVersion(m[1], out[b].version) > 0) out[b] = { version: m[1], at: Date.parse((it.match(/<pubDate>([^<]+)/) || [])[1]) || null };
  }
  return out;
}
/** Neueste bekannte Version je Zweig: Firmware-RSS, ergänzt um bereits verfügbare Fix-Versionen aus den PSIRT-Hinweisen */
export function latestByBranch(firmware, advisories) {
  const out = Object.fromEntries(Object.entries(firmware || {}).map(([b, x]) => [b, x.version]));
  for (const a of advisories) for (const f of Object.values(fortiosFixes(a.fortios?.fix))) {
    if (!f.version || f.upcoming) continue;
    const b = branchOf(f.version);
    if (!out[b] || cmpVersion(f.version, out[b]) > 0) out[b] = f.version;
  }
  return out;
}

// ---------------------------------------------------------------- UniFi
// Gateways laut Ubiquiti-Geräteliste (https://static.ui.com/fingerprint/ui/public.json): Kurznamen und Modellnamen.
// console: true = führt die Network-Anwendung selbst aus
const UI = [
  ['UDM', 'Dream Machine', 'DREAMMACHINES', []], ['UDMPRO', 'Dream Machine Pro', 'DREAMMACHINES', ['UDMP']],
  ['UDMSE', 'Dream Machine SE', 'DREAMMACHINES', ['UDMPROSE']], ['UDMPROMAX', 'Dream Machine Pro Max', 'DREAMMACHINES', []],
  ['UDMBEAST', 'Dream Machine Beast', 'DREAMMACHINES', ['UDMEA4C']], ['UDW', 'Dream Wall', 'DREAMWALL', []],
  ['UDR', 'Dream Router', 'DREAMROUTERS', []], ['UDR7', 'Dream Router 7', 'DREAMROUTERS', []], ['UDR5G', 'Dream Router 5G Max', 'DREAMROUTERS', ['UDR5GMAX']],
  ['UCGULTRA', 'Cloud Gateway Ultra', 'CLOUDGATEWAYS', ['UDRULT', 'UDRULTRA']], ['UCGMAX', 'Cloud Gateway Max', 'CLOUDGATEWAYS', []],
  ['UCGFIBER', 'Cloud Gateway Fiber', 'CLOUDGATEWAYS', ['UCGF']], ['UCGINDUSTRIAL', 'Cloud Gateway Industrial', 'CLOUDGATEWAYS', ['UCGA6AD']],
  ['EFG', 'Enterprise Fortress Gateway', 'ENTERPRISEFORTRESSGATEWAY', ['UDMENT']], ['EFCORE', 'Enterprise Firewall Core', 'ENTERPRISEFIREWALLCORE', ['EFGCORE']],
  ['UX', 'UniFi Express', 'EXPRESS', ['UEX', 'EXPRESS', 'UNIFIEXPRESS']], ['UX7', 'UniFi Express 7', 'EXPRESS7', ['UXMAX', 'EXPRESS7', 'UNIFIEXPRESS7']],
  ['UXGLITE', 'Gateway Lite', 'UNIFIGATEWAYS', ['UXG']], ['UXGMAX', 'Gateway Max', 'UNIFIGATEWAYS', ['UXGB']], ['UXGPRO', 'Gateway Pro', 'UNIFIGATEWAYS', []],
  ['UXGFIBER', 'Gateway Fiber', 'UNIFIGATEWAYS', ['UXGA6AA']], ['UXGENTERPRISE', 'Gateway Enterprise', 'UNIFIGATEWAYS', ['UXGENT']],
  ['USG', 'Security Gateway', 'USG', ['UGWHD4', 'USG3P', 'UGW3']], ['USGPRO', 'Security Gateway Pro', 'USG', ['UGW4', 'UGW8', 'USGPRO4']], ['USGXG', 'Security Gateway XG', 'USG', ['UGWXG', 'USGXG8']],
].map(([code, name, family, aliases]) => ({ code, name, family, aliases: [code, ...aliases], console: !['UNIFIGATEWAYS', 'USG'].includes(family) }));
const UI_FAMILY = { ENTERPRISEFIREWALLS: ['ENTERPRISEFORTRESSGATEWAY', 'ENTERPRISEFIREWALLCORE'] };
const code = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const GATEWAYISH = /\b(gateways?|dream|firewalls?|express|fortress|udm|udr|udw|ucg|uxg|usg|efg|ef-core)\b/i;

/** Gateway aus der Site-Manager-Geräteliste erkennen; null = kein Gateway (Switch, AP, Kamera …) */
export function unifiGateway(dev) {
  const names = [dev.shortname, dev.model].map(code).filter(Boolean);
  const hit = names.map((x) => UI.find((u) => u.aliases.includes(x))).find(Boolean);
  if (hit) return hit;
  // unbekanntes neues Modell: lieber anzeigen (ohne Versionsabgleich) als verschweigen
  if (/^(UDM|UDR|UDW|UCG|UXG|USG|EFG|EFCORE)/.test(code(dev.model)) || /\b(gateway|dream (machine|router|wall)|firewall)\b/i.test(dev.model || '')) return { code: null, name: dev.model, console: Boolean(dev.isConsole) };
  return null;
}

function uiProducts(text) {
  const products = [];
  let unparsed = false, app = null;
  if (/network (application|server)/i.test(text)) return { products, app: 'UniFi Network', unparsed };
  for (const part of String(text).split(/,|\/|\band\b|&/).map((x) => x.trim()).filter(Boolean)) {
    const c = code(part);
    const one = UI.find((u) => u.aliases.includes(c));
    const fams = UI_FAMILY[c] || [c];
    const fam = UI.filter((u) => fams.includes(u.family));
    if (one) products.push(one.code);
    else if (fam.length) products.push(...fam.map((u) => u.code));
    else if (GATEWAYISH.test(part)) unparsed = true;
  }
  return { products: uniq(products), app, unparsed };
}

const htmlText = (s) => String(s || '').replace(/<br\s*\/?>|<\/(p|li|h\d|div)>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;|\u00a0/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

/** Ubiquiti "Security Advisory Bulletin"-RSS -> Hinweise mit Abschnitten (Produkte, Versionen, Fix, CVSS, CVE) */
export function parseUnifiBulletins(xml) {
  const cdata = (it, t) => ((it.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)) || [])[1] || '').replace(/^<!\[CDATA\[|\]\]>$/g, '').trim();
  return String(xml).split('<item>').slice(1).map((it) => {
    const title = cdata(it, 'title'), url = cdata(it, 'link');
    const body = htmlText(cdata(it, 'description'));
    const chunks = body.split(/Summary \d+ of \d+/);
    const sections = (chunks.length > 1 ? chunks.slice(1) : chunks).map((t) => {
      const [, before = '', aff = '', rest = ''] = t.match(/([\s\S]*?)Affected Products?:?([\s\S]*?)(Mitigation[\s\S]*)$/i) || [];
      const mit = (rest.match(/Mitigation:?([\s\S]*?)(?:Impact|$)/i) || [])[1] || '';
      let unparsed = !aff.trim();
      const items = aff.split('\n').map((l) => l.trim()).filter(Boolean).flatMap((l) => {
        const m = l.match(/^(.*?)\s*\(Versions?\s+(\d[\d.]*)(?:\s+through\s+(\d[\d.]*)|\s+and (?:earlier|prior))\s*\)/i);
        const p = uiProducts(m ? m[1] : l);
        if (!m) { if (p.products.length || p.unparsed || p.app) unparsed = true; return []; }
        return [{ label: m[1], ...p, from: m[3] ? m[2] : null, to: m[3] || m[2] }];
      });
      const fixes = [...mit.matchAll(/Update\s+(?:your\s+)?([^\n]+?)\s+(?:to\s+)?(?:Version\s+)?(\d+\.[\d.]*\d)\s+or later/gi)].map((m) => ({ ...uiProducts(m[1]), version: m[2] }));
      const scores = [...rest.matchAll(/Base Score:\s*([\d.]+)/gi)].map((m) => Number(m[1])).filter((x) => x > 0);
      return { summary: before.replace(/\s+/g, ' ').replace(/^.*Revision: [\d.]+/i, '').trim().slice(0, 400), items, fixes, unparsed, cvss: scores.length ? Math.max(...scores) : null, cves: uniq(rest.match(/CVE-\d{4}-\d{4,}/g) || []) };
    });
    const scores = sections.map((s) => s.cvss).filter((x) => x != null);
    const labels = uniq(sections.flatMap((s) => s.items.map((i) => i.label.replace(/^Official Release:\s*/i, ''))));
    return {
      id: title, source: 'ubiquiti', vendor: 'Ubiquiti', title: `${title}${labels.length ? ` – ${labels.slice(0, 3).join('; ').slice(0, 160)}${labels.length > 3 ? ' …' : ''}` : ''}`, url,
      published: Date.parse(cdata(it, 'pubDate')) || null, cves: uniq(sections.flatMap((s) => s.cves)), cvss: scores.length ? Math.max(...scores) : null, sections,
    };
  });
}

/** Ubiquiti-Bulletin gegen ein Gateway prüfen; { verdict: 'irrelevant' }, wenn das Modell gar nicht vorkommt */
export function checkUnifi(adv, dev) {
  const hits = [];
  let unknown = null, listed = false;
  for (const s of adv.sections) {
    const mine = s.items.filter((i) => dev.code && i.products.includes(dev.code));
    if (mine.length) {
      listed = true;
      if (!dev.version) unknown ||= 'installierte Firmware unbekannt';
      else if (mine.some((i) => cmpVersion(dev.version, i.to) <= 0 && (!i.from || cmpVersion(dev.version, i.from) >= 0))) hits.push(s);
      continue;
    }
    if (!dev.code && s.items.some((i) => i.products.length)) unknown ||= 'Gerätemodell nicht eindeutig erkannt';
    else if (s.unparsed || s.items.some((i) => i.unparsed)) unknown ||= 'Produktangabe im Hinweis nicht eindeutig lesbar';
    else if (dev.console && s.items.some((i) => i.app)) unknown ||= 'Version der UniFi-Network-Anwendung liefert die API nicht';
  }
  if (hits.length) {
    const fix = maxV(hits.flatMap((s) => s.fixes.filter((f) => f.products.includes(dev.code)).map((f) => f.version)));
    const cvss = hits.map((s) => s.cvss).filter((x) => x != null);
    return { verdict: 'affected', fix: fix ? { version: fix } : null, cvss: cvss.length ? Math.max(...cvss) : null, cves: uniq(hits.flatMap((s) => s.cves)) };
  }
  if (unknown) return { verdict: 'unknown', reason: unknown };
  return { verdict: listed ? 'not_affected' : 'irrelevant' };
}

/** Betrifft der Hinweis überhaupt Firewalls/Gateways? */
export function firewallRelevant(a) {
  if (a.source === 'ubiquiti') return a.sections.some((s) => s.items.some((i) => i.products.length || i.app || i.unparsed));
  if (a.source === 'nvd') return true;
  return a.fortios ? a.fortios.affected.length > 0 : /\bFortiOS\b|\bFortiGate\b/i.test(`${(a.products || []).join(' ')} ${a.title}`);
}

// ---------------------------------------------------------------- Patchstand
export const PATCH = ['critical', 'eol', 'outdated', 'unknown', 'ok']; // Reihenfolge = Dringlichkeit

// SSL-VPN laut Fortinet-Release-Notes: ab 7.6.3 entfällt der Tunnelmodus auf allen Modellen, auf den kleinen auch der
// Webmodus; auf den kleinen G-Modellen fehlt SSL-VPN schon in 7.4 (belegt für 7.4.11). Einstellungen werden nicht übernommen.
// https://docs.fortinet.com/document/fortigate/7.6.3/fortios-release-notes/173430/ssl-vpn-tunnel-mode-no-longer-supported
// https://docs.fortinet.com/document/fortigate/7.6.7/fortios-release-notes/877104/agentless-vpn-formerly-ssl-vpn-web-mode-not-supported-on-some-fortigate-series-models
// https://docs.fortinet.com/document/fortigate/7.4.11/fortios-release-notes/205987/ssl-vpn-not-supported-on-fortigate-g-series-entry-level-models
const NO_WEB = /(?:^|\D)(?:40F|50G|60F|61F|70G|90G|91G)/i, SMALL_G = /(?:^|\D)(?:50G|70G|90G|91G)/i;
/** Verliert das Gerät beim Update auf eine der genannten Versionen SSL-VPN? { text, version } oder null */
export function sslVpnLoss(dev, versions, latest = {}) {
  const { version, model = '' } = dev;
  const to = maxV(versions.filter(Boolean));
  if (!version || !to || cmpVersion(to, version) <= 0) return null;
  const small = SMALL_G.test(model);
  const since = small ? '7.4.11' : '7.6.3';
  if (cmpVersion(version, since) >= 0) return null; // hat es schon nicht mehr
  const first = versions.filter((v) => v && cmpVersion(v, since) >= 0).sort(cmpVersion)[0];
  if (!first) return null;
  // Rugged-Modelle verlieren den Webmodus nur mit 2 GB RAM – das weiß das Cockpit nicht
  const what = NO_WEB.test(model) && !/rugged/i.test(model) ? 'SSL-VPN (Tunnel und Web)' : 'der SSL-VPN-Tunnelmodus';
  const stay = !small && latest['7.4'] && cmpVersion(branchOf(version), '7.4') <= 0
    ? ` Im Zweig 7.4 (aktuell ${latest['7.4']}) bleibt SSL-VPN erhalten, dort können aber Lücken offen bleiben.` : '';
  return { version: first, text: `Mit ${first} entfällt ${what}, die Einstellungen werden nicht übernommen. Falls der Kunde SSL-VPN nutzt, vorher auf IPsec umstellen.${stay}` };
}

// Letzter FortiOS-Zweig je ausgelaufenem Modell: Listen „Introduction and supported models“ der Release Notes
// 6.0.18, 6.2.17, 6.4.16, 7.0.17, 7.2.14, 7.4.14, 7.6.9 und 8.0.3, gelesen am 29.12.2026. Modelle, die hier fehlen,
// sind nicht begrenzt. Bei einem neuen Zweig nachtragen, welche Modelle dort nicht mehr vorkommen.
// https://docs.fortinet.com/document/fortigate/7.6.9/fortios-release-notes/760203/introduction-and-supported-models
const LAST_BRANCH = new Map(Object.entries({
  '6.0': '30D 60D 70D 90D 94D 98D 200D 240D 280D',
  6.2: '30E 50E 51E 52E 80D 92D 100D 140D',
  6.4: '300D 400D 500D 600D 3810D 3815D 5001D',
  '7.0': '1200D 3800D',
  7.2: '100E 100EF 101E 1500D 1500DT',
  7.4: '60E 61E 80E 81E 90E 91E 140E',
  7.6: '3000D 3100D 3200D 3700D 5001E',
}).flatMap(([b, models]) => models.split(' ').map((m) => [m, b])));
/** Höchster FortiOS-Zweig, den das Modell unterstützt; null = nicht begrenzt oder unbekannt (auch Rugged) */
export function lastBranch({ model, serial }) {
  if (/rugged|^FGR/i.test(`${model || ''}`) || /^FGR/i.test(serial || '')) return null;
  const code = /(?:^|[^0-9A-Z])(\d+[A-Z]+)/i.exec(model || '')?.[1] || /^(?:FGT|FWF|FG)(\d+[A-G])/i.exec(serial || '')?.[1];
  return LAST_BRANCH.get(code?.toUpperCase()) || null;
}

function fortinetTarget(dev, latest, affected, eol, now) {
  const b = dev.version ? branchOf(dev.version) : null;
  const own = latest[b] || null;
  const ended = (x) => Boolean(eol[x] && Date.parse(eol[x]) < now);
  let max = lastBranch(dev);
  if (max && b && cmpVersion(b, max) > 0) max = null; // läuft schon neuer als die Liste sagt
  if (max && ended(max)) {
    const v = b && maxV(Object.keys(latest).filter((x) => cmpVersion(x, b) >= 0 && cmpVersion(x, max) <= 0).map((x) => latest[x]));
    const until = v && cmpVersion(v, dev.version) > 0 ? v : null;
    return { latest: own, target: until, next: null, replace: true, note: `Dieses Modell unterstützt höchstens FortiOS ${max}, und dieser Zweig hat keinen Support mehr. Gerät tauschen${until ? `, bis dahin auf ${until} aktualisieren` : ''}.` };
  }
  if (!b) return { latest: null, target: null, next: null, note: null };
  const isEol = ended(b);
  const open = affected.filter((x) => x.fix?.migrate).length;
  if (!isEol && !open) return { latest: own, target: own, note: null };
  const newer = Object.keys(latest).filter((x) => cmpVersion(x, b) > 0 && (!max || cmpVersion(x, max) <= 0) && !ended(x)).sort(cmpVersion);
  const left = (x) => affected.filter((a) => a.fixes?.[x]?.migrate).length;
  // Begrenztes Modell: lieber der letzte unterstützte Zweig mit offenen Lücken als gar kein Ziel
  const next = newer.find((x) => !left(x)) || (max && newer.at(-1));
  const to = next ? latest[next] : null;
  const gaps = (n, x) => `${n === 1 ? 'Eine Lücke ist' : `${n} Lücken sind`} im Zweig ${x} nicht behoben, nur in einem neueren`;
  if (isEol) {
    const text = `FortiOS ${b} hat keinen Support mehr – Zweigwechsel nötig`;
    if (!max) return { latest: own, target: to, next: to, note: `${text}, vorher prüfen, ob das Modell ${next || 'den neuen Zweig'} unterstützt` };
    return { latest: own, target: to, next: to, note: `${text}. Dieses Modell unterstützt höchstens ${max}.${next && left(next) ? ` ${gaps(left(next), next)} – Tausch des Geräts einplanen.` : ''}` };
  }
  // Zweig wird noch gepflegt: zuerst die neueste Version im Zweig, danach der Zweigwechsel
  const behind = own && cmpVersion(dev.version, own) < 0;
  const hint = to ? ` (dort aktuell ${to}${max ? '' : ', vorher Modell prüfen'})` : max ? `. Dieses Modell unterstützt höchstens ${max} – Tausch des Geräts einplanen` : '';
  return { latest: own, target: behind ? own : to || own, next: to, note: `${gaps(open, b)}${hint}` };
}

/** Ein Gerät bewerten: betroffene Hinweise, empfohlene Version, Patchstand */
export function rateFirewall(dev, { advisories, latest, eol = {}, kev, feeds = {}, now = Date.now() }) {
  const affected = [], unknown = [];
  for (const a of advisories) {
    if (a.vendor !== dev.vendor) continue;
    const r = a.source === 'ubiquiti' ? checkUnifi(a, dev) : a.source === 'nvd' ? checkNvd(a, dev.version) : checkFortinet(a, dev.version);
    if (r.verdict === 'affected') {
      const cvss = r.cvss ?? a.cvss, cves = r.cves || a.cves;
      affected.push({ key: a.key, cvss, severity: severityOf(cvss) || a.severity || null, exploited: cves.some((c) => kev?.has(c)), fix: r.fix, fixes: a.fortios ? fortiosFixes(a.fortios.fix) : null });
    } else if (r.verdict === 'unknown') unknown.push({ key: a.key, reason: r.reason });
  }
  affected.sort((x, y) => Number(y.exploited) - Number(x.exploited) || (y.cvss || 0) - (x.cvss || 0));

  let latestV = null, target = null, next = null, vpn = null, note = null, replace = false, behind = false, current = false, isEol = false;
  if (!dev.version && dev.vendor === 'Fortinet') ({ note, replace = false } = fortinetTarget(dev, latest, affected, eol, now));
  if (dev.version && dev.vendor === 'Fortinet') {
    ({ latest: latestV, target, next, note, replace = false } = fortinetTarget(dev, latest, affected, eol, now));
    vpn = sslVpnLoss(dev, [target, next], latest);
    const end = eol[branchOf(dev.version)];
    isEol = Boolean(end && Date.parse(end) < now);
    behind = Boolean(latestV && cmpVersion(dev.version, latestV) < 0);
    current = Boolean(latestV && !behind && feeds.fortinet);
    if (!replace && affected.length && affected.every((x) => x.fix?.upcoming)) note = 'Korrektur von Fortinet angekündigt, noch nicht verfügbar';
  } else if (dev.version && dev.vendor === 'Ubiquiti') {
    const fix = maxV(affected.map((x) => x.fix?.version).filter(Boolean));
    const upd = parseVersion(dev.updateAvailable) ? vs(parseVersion(dev.updateAvailable)) : null;
    behind = Boolean(upd && cmpVersion(dev.version, upd) < 0) || /update/i.test(dev.firmwareStatus || '');
    latestV = upd || (dev.firmwareStatus === 'upToDate' ? dev.version : null);
    target = maxV([upd, fix].filter(Boolean)) || latestV;
    current = dev.firmwareStatus === 'upToDate' && Boolean(feeds.ubiquiti);
  }
  const patch = !dev.version ? 'unknown'
    : affected.some((x) => x.exploited || x.severity === 'critical') ? 'critical'
      : isEol ? 'eol'
        : behind || affected.length ? 'outdated'
          : current ? 'ok' : 'unknown';
  return { ...dev, latest: latestV, target, note, replace, vpn, patch, behind, affected: affected.map(({ fixes, ...x }) => x), unknown };
}

/** Support-Ablauf: Firmware-Bezugsrecht zählt (ohne das keine Updates), sonst spätestes Vertragsende */
export function supportEnd(entitlements, now = Date.now()) {
  const list = (entitlements || []).map((e) => ({ type: e.typeDesc || e.supportType || '', level: String(e.levelDesc || '').trim(), end: Date.parse(e.endDate) || null })).filter((e) => e.end);
  if (!list.length) return null;
  const last = (l) => l.reduce((m, e) => (!m || e.end > m.end ? e : m), null);
  const best = last(list.filter((e) => /firmware/i.test(e.type))) || last(list);
  const byType = new Map();
  for (const e of list) if (!byType.has(e.type) || byType.get(e.type).end < e.end) byType.set(e.type, e);
  return { end: best.end, type: best.type, state: best.end < now ? 'expired' : best.end < now + 60 * D ? 'soon' : 'ok', all: [...byType.values()].sort((a, b) => a.end - b.end) };
}

// ---------------------------------------------------------------- Kundenzuordnung
const NOISE = /^(fw|fg|fgt|fwf|fg[tr]?\d+\w*|fwf\d+\w*|forti\w*|firewall|gateway|router|udm\w*|udr\w*|ucg\w*|uxg\w*|usg\w*|unifi\w*|default|main|ha|cluster|\d+)$/;
const hintKey = (s) => normName(s).split(' ').filter((t) => t && !NOISE.test(t)).join(' ');

/**
 * Reihenfolge wie bei der weclapp-Zuordnung: 1) im Cockpit bestätigt, 2) gleiches Gerät in Atera
 * (gleicher Name oder Seriennummer), 3) exakt gleicher Kundenname. Sonst nur Vorschläge, nie automatisch.
 */
export function assignCustomer(dev, { map = {}, customers, ateraFirewalls = [] }) {
  const m = map[dev.key];
  if (m?.hidden) return { customer: null, matchedBy: 'hidden', suggestions: [] };
  if (m?.customerId) {
    const c = customers.find((x) => String(x.id) === String(m.customerId));
    return { customer: { id: String(m.customerId), name: c?.name || m.name }, matchedBy: 'cockpit', suggestions: [] };
  }
  const same = (l) => { const ids = uniq(l.map((x) => String(x.customerId))); return ids.length === 1 ? { id: ids[0], name: l[0].customer } : null; };
  const names = uniq(dev.hints.map((h) => String(h || '').trim().toLowerCase()));
  const hit = same(ateraFirewalls.filter((f) => names.includes(f.name.trim().toLowerCase()) || (dev.serial && f.text.toUpperCase().includes(dev.serial))));
  if (hit) return { customer: hit, matchedBy: 'atera', suggestions: [] };
  const exact = customers.filter((c) => dev.hints.some((h) => normName(h) && normName(h) === normName(c.name)));
  if (exact.length === 1) return { customer: { id: String(exact[0].id), name: exact[0].name }, matchedBy: 'name', suggestions: [] };
  const keys = uniq(dev.hints.map(hintKey));
  const suggestions = customers.map((c) => ({ id: String(c.id), name: c.name, score: Math.max(0, ...keys.map((k) => similarity(k, c.name))) }))
    .filter((c) => c.score >= 0.5).sort((a, b) => b.score - a.score).slice(0, 3);
  return { customer: null, matchedBy: null, suggestions };
}

/** Atera-Firewalls, die in keiner Hersteller-Cloud gefunden wurden (sonst fehlen sie in der Liste unbemerkt) */
export function ateraOnly(devices, ateraFirewalls) {
  const names = new Set(devices.flatMap((d) => d.hints.map((h) => String(h || '').trim().toLowerCase())));
  const rest = ateraFirewalls.filter((f) => !names.has(f.name.trim().toLowerCase()) && !devices.some((d) => d.serial && f.text.toUpperCase().includes(d.serial)));
  const taken = new Set(ateraFirewalls.filter((f) => !rest.includes(f)).map((f) => f.name.trim().toLowerCase()));
  return rest.filter((f) => {
    // genau ein übriges Gerät auf beiden Seiten = dasselbe Gerät mit anderem Namen
    const cloud = devices.filter((d) => String(d.customer?.id) === String(f.customerId) && !d.hints.some((h) => taken.has(String(h || '').trim().toLowerCase())));
    return !(cloud.length === 1 && rest.filter((x) => String(x.customerId) === String(f.customerId)).length === 1);
  });
}

/** Alles zusammen: Geräte bewerten, Kunden zuordnen, Hinweise mit betroffenen Geräten */
export function buildFirewallReport({ devices, advisories, firmware = {}, eol = {}, kev = new Map(), customers = [], ateraFirewalls = [], map = {}, feeds = {}, now = Date.now(), days = 180 }) {
  // Gleicher Hinweis aus zwei Quellen: Fortinet geht vor NVD, außer Fortinets Versionsangaben fehlen oder sind unvollständig
  const full = (a) => a.source === 'psirt' && a.fortios && !a.fortios.partial;
  const ids = (list) => new Set(list.map((a) => a.id));
  const psirt = ids(advisories.filter(full)), nvd = ids(advisories.filter((a) => a.source === 'nvd'));
  const advs = advisories.filter((a) => (a.source === 'nvd' ? !psirt.has(a.id) : a.source === 'psirt' ? full(a) || !nvd.has(a.id) : true))
    .map((a) => ({ ...a, key: `${a.source}:${a.id}`, severity: severityOf(a.cvss) || a.severity || null, exploited: a.cves.some((c) => kev.has(c)), relevant: firewallRelevant(a) }));
  const latest = latestByBranch(firmware, advs);
  const ctx = { advisories: advs.filter((a) => a.relevant), latest, eol, kev, feeds, now };
  let list = devices.map((d) => ({ ...rateFirewall(d, ctx), ...assignCustomer(d, { map, customers, ateraFirewalls }) }));
  list.push(...ateraOnly(list, ateraFirewalls).map((f) => {
    const vendor = /forti|\bfg-?\d|fg\d{2,3}/i.test(f.text) ? 'Fortinet' : /unifi|ubiquiti|\b(udm|udr|ucg|uxg|usg)/i.test(f.text) ? 'Ubiquiti' : null;
    const key = `atera:${f.customerId}:${f.name}`;
    return { key, vendor, name: f.name, model: null, serial: null, version: null, online: null, source: ['atera'], hints: [f.name], support: null, latest: null, target: null, note: 'nur in Atera erfasst, in keiner Hersteller-Cloud gefunden', patch: 'unknown', affected: [], unknown: [], customer: { id: String(f.customerId), name: f.customer }, matchedBy: map[key]?.hidden ? 'hidden' : 'atera', suggestions: [] };
  }));
  const rank = (d) => PATCH.indexOf(d.patch);
  list = list.map(({ hints, ...d }) => ({ ...d, hidden: d.matchedBy === 'hidden' })).sort((a, b) => rank(a) - rank(b)
    || Number(b.affected.some((x) => x.exploited)) - Number(a.affected.some((x) => x.exploited))
    || (b.affected[0]?.cvss || 0) - (a.affected[0]?.cvss || 0) || b.affected.length - a.affected.length
    || (a.customer?.name || 'zzz').localeCompare(b.customer?.name || 'zzz', 'de') || a.name.localeCompare(b.name, 'de'));

  const visible = list.filter((d) => !d.hidden);
  const notices = advs.map((a) => ({
    key: a.key, id: a.id, vendor: a.vendor, source: a.source, title: a.title, url: a.url, published: a.published, cvss: a.cvss, severity: a.severity, cves: a.cves, exploited: a.exploited, relevant: a.relevant,
    affected: visible.filter((d) => d.affected.some((x) => x.key === a.key)).map((d) => d.key),
    unknown: visible.filter((d) => d.unknown.some((x) => x.key === a.key)).map((d) => d.key),
  })).filter((a) => a.affected.length || (a.source !== 'nvd' && (a.published || 0) >= now - days * D))
    .sort((a, b) => Number(b.affected.length > 0) - Number(a.affected.length > 0) || Number(b.exploited) - Number(a.exploited) || (SEV_RANK[b.severity] || 0) - (SEV_RANK[a.severity] || 0) || (b.published || 0) - (a.published || 0));
  // Gründe "nicht prüfbar" nur zu Hinweisen, die auch angezeigt werden
  const shown = new Set(notices.map((a) => a.key));
  for (const d of list) d.unknown = d.unknown.filter((x) => shown.has(x.key));
  return { devices: list, notices, latest };
}
