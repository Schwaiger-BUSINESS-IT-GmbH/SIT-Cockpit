// Kundenfirewalls mit Patchstand (Seite #/security/firewalls).
//
// Geräte (Zugang nötig):
//   FortiGate Cloud  – Seriennummer, Modell, installierte Firmware, online
//                      https://docs.fortinet.com/document/fortigate-cloud/latest/administration-guide/557024/api-access
//   FortiCare        – Asset Management: alle registrierten Geräte, Support-/Lizenzablauf (keine Firmware)
//   UniFi            – Site Manager API: Geräte aller Konsolen, auf denen das UI-Konto Owner/Super-Admin ist
//                      https://developer.ui.com/site-manager/v1.0.0/openapi.json
// Hinweise (öffentlich): Fortinet PSIRT + CISA KEV (aus security.js), NVD (ältere FortiOS-Lücken),
//   Ubiquiti Security Advisory Bulletins, Fortinet-Firmware-RSS (neueste Version je Zweig).
//
// Jede Quelle wird einzeln geholt und gepuffert (DATA_DIR/firewalls.json). Fällt eine aus, bleibt ihr
// letzter Stand sichtbar und der Fehler steht auf der Seite. Nur lesend; Zugangsdaten bleiben am Server.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import * as atera from './atera.js';
import * as security from './security.js';
import { buildFirewallReport, isFortiosEntry, parseFortinetFirmware, parseNvdFortios, parseUnifiBulletins, parseVersion, supportEnd, unifiGateway, cmpVersion } from './firewall-rules.js';

const cfg = config.firewalls;
const cacheFile = () => path.join(config.dataDir, 'firewalls.json');
const mapFile = () => path.join(config.dataDir, 'firewall-map.json');
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(`${f}.tmp`, JSON.stringify(v)); fs.renameSync(`${f}.tmp`, f); };
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms).unref());
const mac = (s) => String(s || '').toUpperCase().replace(/[^0-9A-F]/g, '');

// ---------------------------------------------------------------- HTTP
/** Fehlertexte enthalten nur Status und Ursache, nie Anfrage oder Zugangsdaten */
async function http(url, { method = 'GET', headers = {}, body, json = true, timeout = 45000 } = {}) {
  let res;
  try {
    res = await fetch(url, { method, headers: { Accept: json ? 'application/json' : '*/*', 'User-Agent': 'Mozilla/5.0 (compatible; patch-check)', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout) });
  } catch (e) { throw new Error(e.name === 'TimeoutError' ? 'keine Antwort (Zeitüberschreitung)' : 'nicht erreichbar'); }
  if (res.status === 401 || res.status === 403) throw new Error(`Zugang abgelehnt (HTTP ${res.status}) – Zugangsdaten und Rechte prüfen`);
  if (res.status === 429) throw new Error('Abfragelimit erreicht (HTTP 429) – nächster Versuch später');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (!json) return res.text();
  try { return await res.json(); } catch { throw new Error('Antwort ist kein gültiges JSON'); }
}

// ---------------------------------------------------------------- Fortinet
async function fortiToken(clientId) {
  const d = await http(cfg.fortiTokenUrl, { method: 'POST', body: { username: cfg.fortiUser, password: cfg.fortiPassword, client_id: clientId, grant_type: 'password' }, timeout: 20000 });
  if (!d.access_token) throw new Error('Anmeldung bei FortiCloud fehlgeschlagen (kein Token)');
  return { Authorization: `Bearer ${d.access_token}` };
}
// ohne Konto-IDs gilt das Konto des API-Benutzers; mit Organisation/OUs je Konto-ID eine Abfrage
const accounts = () => (cfg.fortiAccountIds.length ? cfg.fortiAccountIds : [null]);

async function loadFortiGateCloud() {
  const headers = await fortiToken('fortigatecloud');
  const out = new Map();
  let warning = null;
  for (const id of accounts()) {
    const d = await http(`${cfg.fortiGateCloudUrl}/devices${id ? `?account_id=${encodeURIComponent(id)}` : ''}`, { headers });
    if (!Array.isArray(d)) throw new Error(d?.error_description || d?.error || 'unerwartete Antwort');
    // "total" steht laut Doku je Gerät; weniger Geräte als angegeben = Liste unvollständig
    const total = Math.max(0, ...d.map((x) => Number(x.total) || 0));
    if (total > d.length) warning = `nur ${d.length} von ${total} Geräten geliefert`;
    for (const x of d) if (x.sn) out.set(String(x.sn).toUpperCase(), { serial: String(x.sn).toUpperCase(), name: x.name || '', model: x.model || '', version: x.firmwareVersion || '', online: x.tunnelAlive ?? null });
  }
  return { data: [...out.values()], warning };
}

async function loadFortiCare() {
  const headers = await fortiToken('assetmanagement');
  const out = new Map();
  let warning = null;
  for (const id of accounts()) {
    for (let page = 1; page <= 40; page++) {
      let d;
      try {
        d = await http(`${cfg.fortiCareUrl}/products/list`, { method: 'POST', headers, body: { ...(id ? { accountId: Number(id) || id } : {}), expireBefore: '2099-12-31T00:00:00-08:00', pageNumber: page } });
        if (d.error || (d.status != null && Number(d.status) !== 0)) throw new Error(d.error?.message || d.message || 'Abfrage abgelehnt');
      } catch (e) {
        if (page === 1) throw e;
        warning = `Seite ${page} nicht lesbar (${e.message}) – Liste eventuell unvollständig`;
        break;
      }
      const before = out.size;
      for (const a of d.assets || []) {
        const sn = String(a.serialNumber || '').toUpperCase();
        if (!sn) continue;
        out.set(sn, { serial: sn, model: String(a.productModel || '').trim(), description: a.description || '', folder: a.folderPath || '', decommissioned: a.isDecommissioned === true,
          entitlements: [...(a.entitlements || []), ...(a.contracts || []).flatMap((c) => c.terms || [])].map((e) => ({ typeDesc: e.typeDesc || e.supportType, levelDesc: e.levelDesc, endDate: e.endDate })) });
      }
      if (out.size === before || (d.totalPages && page >= Number(d.totalPages))) break;
    }
  }
  return { data: [...out.values()].filter((a) => /fortigate|fortiwifi/i.test(a.model) || /^(FG|FWF)/.test(a.serial)), warning };
}

// ---------------------------------------------------------------- UniFi
async function loadUnifi() {
  const out = new Map();
  const errors = [];
  for (const [i, key] of cfg.unifiKeys.entries()) {
    try {
      let next = '';
      for (let page = 0; page < 50; page++) {
        const d = await http(`${cfg.unifiUrl}/devices?pageSize=200${next ? `&nextToken=${encodeURIComponent(next)}` : ''}`, { headers: { 'X-API-Key': key } });
        for (const h of d.data || []) for (const x of h.devices || []) {
          const g = unifiGateway(x);
          if (!g || !mac(x.mac || x.id)) continue;
          out.set(mac(x.mac || x.id), { mac: mac(x.mac || x.id), name: x.name || h.hostName || '', host: h.hostName || '', code: g.code, console: g.console, model: g.name || x.model, version: x.version || '', firmwareStatus: x.firmwareStatus || '', updateAvailable: x.updateAvailable || null, online: x.status ? x.status === 'online' : null });
        }
        next = d.nextToken;
        if (!next || !(d.data || []).length) break;
      }
    } catch (e) { errors.push(`${cfg.unifiKeys.length > 1 ? `Schlüssel ${i + 1}: ` : ''}${e.message}`); }
  }
  if (errors.length === cfg.unifiKeys.length) throw new Error(errors.join(' · '));
  // Nur ein Teil der Schlüssel fällt aus: deren Geräte mit dem letzten Stand behalten
  if (errors.length) for (const d of state.unifi?.data || []) if (!out.has(d.mac)) out.set(d.mac, d);
  return { data: [...out.values()], warning: errors.join(' · ') || null };
}

// ---------------------------------------------------------------- öffentliche Quellen
async function loadFirmware() {
  const now = parseFortinetFirmware(await http(cfg.firmwareUrl, { json: false }));
  if (!Object.keys(now).length && !state.firmware?.data) throw new Error('keine FortiOS-Versionen im Feed');
  // der Feed zeigt nur die letzten Veröffentlichungen – ältere Zweige aus dem Bestand behalten
  const data = { ...(state.firmware?.data || {}) };
  for (const [b, x] of Object.entries(now)) if (!data[b] || cmpVersion(x.version, data[b].version) > 0) data[b] = x;
  return { data };
}
async function loadBulletins() {
  const fresh = parseUnifiBulletins(await http(cfg.unifiAdvisoryUrl, { json: false }));
  if (!fresh.length) throw new Error('keine Hinweise im Feed (Format geändert?)');
  const byId = new Map([...(state.ubiquiti?.data || []), ...fresh].map((a) => [a.id, a]));
  return { data: [...byId.values()] };
}
async function loadNvd() {
  const headers = config.security.nvdApiKey ? { apiKey: config.security.nvdApiKey } : {};
  const rows = [];
  for (let start = 0, total = 1; start < total && start < 10000; start += 2000) {
    const d = await http(`${cfg.nvdUrl}?virtualMatchString=${encodeURIComponent('cpe:2.3:o:fortinet:fortios')}&resultsPerPage=2000&startIndex=${start}`, { headers, timeout: 90000 });
    total = Number(d.totalResults) || 0;
    rows.push(...(d.vulnerabilities || []));
  }
  return { data: parseNvdFortios(rows) };
}

// ---------------------------------------------------------------- Zwischenspeicher
const SOURCES = {
  fortigatecloud: { label: 'FortiGate Cloud', kind: 'devices', load: loadFortiGateCloud, on: () => fortiOn('fortigatecloud'), setup: 'FORTICLOUD_API_USER und FORTICLOUD_API_PASSWORD' },
  forticare: { label: 'FortiCare (Support-Ablauf)', kind: 'devices', load: loadFortiCare, on: () => fortiOn('forticare'), setup: 'FORTICLOUD_API_USER und FORTICLOUD_API_PASSWORD' },
  unifi: { label: 'UniFi Site Manager', kind: 'devices', load: loadUnifi, on: () => cfg.unifiKeys.length > 0, setup: 'UNIFI_API_KEYS' },
  firmware: { label: 'Fortinet-Firmware', kind: 'feed', load: loadFirmware },
  ubiquiti: { label: 'Ubiquiti-Hinweise', kind: 'feed', load: loadBulletins },
  nvd: { label: 'NVD (FortiOS)', kind: 'feed', load: loadNvd },
};
const fortiOn = (service) => Boolean(cfg.fortiUser && cfg.fortiPassword && cfg.fortiServices.includes(service));
const state = readJson(cacheFile(), {}); // name -> { data, at, error, warning, failedAt }
let refreshing = null;
let triedAt = 0;

async function run(name) {
  const s = SOURCES[name];
  if (s.on && !s.on()) { delete state[name]; return; }
  try {
    const { data, warning = null } = await s.load();
    state[name] = { data, at: Date.now(), error: null, warning };
  } catch (e) {
    state[name] = { ...(state[name] || {}), error: e.message, failedAt: Date.now() };
    console.error(`Firewalls ${name}:`, e.message);
  }
}
export function refresh() {
  if (refreshing) return refreshing;
  triedAt = Date.now();
  refreshing = Promise.all(Object.keys(SOURCES).map(run)).then(() => writeJson(cacheFile(), state)).finally(() => { refreshing = null; });
  return refreshing;
}

// ---------------------------------------------------------------- Geräte zusammenführen
const verText = (v) => parseVersion(v)?.join('.') || null;
function mergeDevices(now) {
  const out = new Map();
  for (const d of state.fortigatecloud?.data || []) {
    out.set(d.serial, { key: `fg:${d.serial}`, vendor: 'Fortinet', name: d.name || d.serial, model: d.model, serial: d.serial, version: verText(d.version), online: d.online, source: ['fortigatecloud'], hints: [d.name], support: null });
  }
  for (const a of state.forticare?.data || []) {
    const known = out.get(a.serial);
    if (!known && a.decommissioned) continue;
    const d = known || { key: `fg:${a.serial}`, vendor: 'Fortinet', name: a.description || a.serial, model: '', serial: a.serial, version: null, online: null, source: [], hints: [], support: null, noVersion: 'nicht in FortiGate Cloud – Firmware unbekannt' };
    // FortiGate Cloud meldet teils nur "FortiGate" als Modell
    if (a.model && (!d.model || /^fortigate$/i.test(d.model))) d.model = a.model;
    d.support = supportEnd(a.entitlements, now);
    d.source.push('forticare');
    d.hints.push(a.description, String(a.folder).split('/').filter(Boolean).pop());
    out.set(a.serial, d);
  }
  for (const u of state.unifi?.data || []) {
    out.set(u.mac, { key: `ui:${u.mac}`, vendor: 'Ubiquiti', name: u.name, model: u.model, serial: u.mac, version: verText(u.version), online: u.online, source: ['unifi'], hints: [u.name, u.host], support: null, code: u.code, console: u.console, firmwareStatus: u.firmwareStatus, updateAvailable: u.updateAvailable });
  }
  return [...out.values()].map((d) => ({ ...d, hints: d.hints.filter(Boolean) }));
}

const psirtAdvisory = (a) => ({
  id: a.id, source: 'psirt', vendor: 'Fortinet', title: a.title, url: a.url, published: a.published, cves: a.cves || [], cvss: a.cvss, products: a.products || [],
  // Altbestand vor dieser Funktion: höchstens 12 Einträge gespeichert, danach abgeschnitten
  fortios: a.fortios || ((a.affected || []).length ? { affected: a.affected.filter(isFortiosEntry), fix: a.fix || [], partial: a.affected.length >= 12 } : null),
});

async function build() {
  const now = Date.now();
  const [feeds, ov] = await Promise.all([security.firewallFeeds(), atera.overview().catch((e) => ({ inventory: [], error: e.message }))]);
  const inventory = ov.inventory || [];
  const ateraFirewalls = inventory.filter((d) => d.kind === 'firewall');
  const customers = [...new Map([...(ov.customerNames || []), ...inventory.map((d) => ({ id: d.customerId, name: d.customer }))].map((c) => [String(c.id), c])).values()];
  const r = buildFirewallReport({
    devices: mergeDevices(now), firmware: state.firmware?.data || {}, eol: security.loadSettings().fortiosSupportEnd, now,
    advisories: [...feeds.fortinet.map(psirtAdvisory), ...(state.nvd?.data || []), ...(state.ubiquiti?.data || [])],
    kev: new Map(feeds.kev.map((k) => [k.cve, k])), customers, ateraFirewalls, map: readJson(mapFile(), {}),
    // "aktuell" nur behaupten, wenn die Hinweise des Herstellers wirklich vorliegen
    feeds: { fortinet: feeds.fortinet.length > 0 && Boolean(state.nvd?.data), ubiquiti: Boolean(state.ubiquiti?.data) },
  });
  return { r, feeds, ov, customers, now };
}

/** Bericht für die Seite */
export async function firewallReport({ force = false } = {}) {
  const age = Date.now() - triedAt;
  // FortiCare sperrt nach 10 Fehlern je Stunde: auch "Neu abrufen" höchstens alle 5 Minuten
  if (!triedAt || (force && (age > 300e3 || config.demo))) await Promise.race([refresh(), sleep(force ? 60000 : 25000)]);
  else if (age > cfg.refreshHours * 3600e3) refresh();
  const { r, feeds, ov, customers, now } = await build();
  const sources = Object.entries(SOURCES).map(([id, s]) => ({
    id, label: s.label, kind: s.kind, configured: s.on ? s.on() : true, setup: s.setup || null,
    at: state[id]?.at || null, error: state[id]?.error || null, warning: state[id]?.warning || null,
    count: Array.isArray(state[id]?.data) ? state[id].data.length : null,
  }));
  sources.push(...feeds.sources.map((s) => ({ ...s, kind: 'feed', configured: true, setup: null, warning: null })));
  sources.push({ id: 'atera', label: 'Atera', kind: 'devices', configured: true, setup: null, at: ov.at || null, error: ov.error || null, warning: null, count: null });
  return {
    generatedAt: now, loading: Boolean(refreshing), sources, ...r,
    customers: customers.map((c) => ({ id: String(c.id), name: c.name })).sort((a, b) => a.name.localeCompare(b.name, 'de')),
  };
}

/** Kurzfassung für die Startseite (aus dem Zwischenspeicher, löst keinen Abruf aus) */
export async function firewallSummary() {
  if (!['fortigatecloud', 'forticare', 'unifi'].some((k) => state[k]?.data)) return null;
  const { r } = await build();
  const list = r.devices.filter((d) => !d.hidden);
  return { total: list.length, critical: list.filter((d) => d.patch === 'critical').length, unknown: list.filter((d) => d.patch === 'unknown').length };
}

/** Zuordnung setzen: { customerId } | { hidden: true } | {} = lösen */
export async function setFirewallMap(key, body, user) {
  if (!/^(fg|ui|atera):.{1,160}$/.test(String(key || ''))) throw bad('Gerät fehlt');
  const map = readJson(mapFile(), {});
  if (body.hidden) map[key] = { hidden: true, by: user, at: Date.now() };
  else if (body.customerId) {
    const { customers } = await build();
    const c = customers.find((x) => String(x.id) === String(body.customerId));
    if (!c) throw bad('Kunde in Atera nicht gefunden', 404);
    map[key] = { customerId: String(c.id), name: c.name, by: user, at: Date.now() };
  } else delete map[key];
  writeJson(mapFile(), map);
  return { ok: true };
}

export function startBackgroundRefresh() {
  // nach den Security-Quellen, damit das NVD-Limit (5 Abfragen je 30 s) nicht gerissen wird
  setTimeout(() => { if (!triedAt) refresh().catch(() => {}); }, 45000).unref();
  setInterval(() => refresh().catch(() => {}), cfg.refreshHours * 3600e3).unref();
}
