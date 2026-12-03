// Angebots-Wiedervorlage: offene weclapp-Angebote nachverfolgen, ohne weclapp-CRM.
// Die Angebote selbst kommen live aus weclapp (persönlicher Token, weclapp-Rechte).
// Wiedervorlage, nächster Schritt, Chance und Notizen speichert das Cockpit
// (DATA_DIR/quotation-followups.json). "Gewonnen" / "Verloren" setzt den Status in weclapp.
// Mehrere Versionen eines Angebots (gleiche Nummer bzw. "24100-2") werden zu einer Zeile
// zusammengefasst; die Wiedervorlage gilt für das Angebot, nicht für die einzelne Version.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { request, unwrap, userNames, entityFields } from './weclapp.js';
import { OPEN_QUOTATION } from './sales.js';
import { baseNumber, versionNo, groupId, groupVersions } from './quotation-versions.js';

export { baseNumber, groupId, groupVersions };

const TZ = 'Europe/Vienna';
const D = 864e5;
const file = () => path.join(config.dataDir, 'quotation-followups.json');
const read = () => { try { return JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { return {}; } };
const write = (v) => { fs.mkdirSync(path.dirname(file()), { recursive: true }); fs.writeFileSync(`${file()}.tmp`, JSON.stringify(v, null, 1)); fs.renameSync(`${file()}.tmp`, file()); };
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const n = (v) => (v == null || v === '' ? 0 : Number(v) || 0);
const get = (token, p, query) => request(token, 'GET', p, { query }).then(unwrap);

export const CHANCES = ['hot', 'open', 'unlikely'];
export const LOST_REASONS = ['Preis', 'Kein Bedarf / verschoben', 'Mitbewerber', 'Keine Rückmeldung', 'Sonstiges'];
const KEEP_CLOSED_DAYS = 90;

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
/** Kalendertag in Wien (YYYY-MM-DD) */
export const dayOf = (ms) => dayFmt.format(new Date(ms));
export const addDays = (key, k) => new Date(Date.parse(`${key}T12:00:00Z`) + k * D).toISOString().slice(0, 10);
const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`));

/** Wiedervorlage einer Zeile: gespeichert, sonst Angebotsdatum + erste Frist */
export function dueOf(q, rec) {
  if (rec && 'due' in rec) return rec.due; // null = bewusst ohne Wiedervorlage
  return q.date ? addDays(dayOf(q.date), config.quotationFirstFollowUpDays) : null;
}

/** Fälligkeit relativ zu heute: overdue | today | soon (≤ 3 Tage) | later | none */
export function dueState(due, today) {
  if (!due) return 'none';
  if (due < today) return 'overdue';
  if (due === today) return 'today';
  return due <= addDays(today, 3) ? 'soon' : 'later';
}
const ORDER = { overdue: 0, today: 1, none: 2, soon: 3, later: 4 };

// ---------------------------------------------------------------- Versionen
let versionFieldCache = { at: 0, field: undefined };
/** Feld für die Angebotsversion laut Schema des Mandanten ("version" selbst ist der Änderungszähler) */
async function versionField(token) {
  if (versionFieldCache.field !== undefined && Date.now() - versionFieldCache.at < 6 * 3600e3) return versionFieldCache.field;
  let field = null;
  try {
    const fields = await entityFields(token, 'quotation');
    field = (fields || []).find((f) => /^quotationVersion(Number)?$/i.test(f)) || (fields || []).find((f) => /version/i.test(f) && f !== 'version' && !/id$/i.test(f)) || null;
  } catch { /* ohne Schema: nur Nummernanhang */ }
  versionFieldCache = { at: Date.now(), field };
  return field;
}

async function openQuotations(token) {
  const field = await versionField(token);
  const base = { 'status-in': JSON.stringify(OPEN_QUOTATION), sort: 'quotationDate', pageSize: 1000 };
  const props = 'id,quotationNumber,customerId,quotationDate,validTo,netAmount,status,responsibleUserId,lastModifiedDate';
  // "commission" (Betreff) und das Versionsfeld sind Komfort – lehnt weclapp sie ab, ohne weiter
  const extra = ['commission', field].filter(Boolean).join(',');
  const rows = await get(token, '/quotation', { ...base, properties: `${props},${extra}` })
    .catch((e) => (e.status === 400 ? get(token, '/quotation', { ...base, properties: props }) : Promise.reject(e)));
  return { rows, field };
}

async function partyNames(token, ids) {
  const uniq = [...new Set(ids.filter(Boolean).map(String))];
  const out = {};
  for (let i = 0; i < uniq.length; i += 100) {
    const rows = await get(token, '/party', { 'id-in': JSON.stringify(uniq.slice(i, i + 100)), properties: 'id,company,firstName,lastName,customerNumber', pageSize: 100 }).catch(() => []);
    for (const p of rows) out[p.id] = p.company || [p.firstName, p.lastName].filter(Boolean).join(' ') || p.customerNumber || '';
  }
  return out;
}

const webOrigin = () => { try { return new URL(config.weclappWebUrl).origin; } catch { return ''; } };
/** Link auf ein Angebot in weclapp, z. B. https://sit01.weclapp.com/app/quotation/384944 */
export function quotationUrl(q) {
  const t = config.weclappQuotationUrl;
  if (!t || !q?.id) return null;
  if ((t.includes('{origin}') && !webOrigin()) || (t.includes('{web}') && !config.weclappWebUrl)) return null;
  return t.replace('{origin}', webOrigin()).replace('{web}', config.weclappWebUrl)
    .replace('{id}', encodeURIComponent(q.id)).replace('{number}', encodeURIComponent(q.quotationNumber || ''));
}

/** gespeicherter Eintrag einer Gruppe; ältere Einträge je Angebots-ID werden übernommen */
function recordOf(store, g) {
  if (store[g.id]) return store[g.id];
  const old = g.versions.map((v) => store[String(v.id)]).filter(Boolean).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
  return old || null;
}

/** Liste für die Seite "Angebote" (+ Zusammenfassung für Startseite und Menü) */
export async function followUpList(token, { userId, now = Date.now() } = {}) {
  const { rows, field } = await openQuotations(token);
  const [names, users] = await Promise.all([
    partyNames(token, rows.map((q) => q.customerId)),
    userNames(token, rows.map((q) => q.responsibleUserId).filter(Boolean)),
  ]);
  const store = read();
  const today = dayOf(now);
  const groups = groupVersions(rows, field);
  const openKeys = new Set([...groups.map((g) => g.id), ...rows.map((q) => String(q.id))]);

  // Übernahme alter Einträge (je Angebots-ID) auf die Gruppe
  let dirty = false;
  for (const g of groups) {
    if (store[g.id]) continue;
    const rec = recordOf(store, g);
    if (rec) { store[g.id] = rec; for (const v of g.versions) delete store[String(v.id)]; dirty = true; }
  }
  // Aufräumen: Einträge zu Angeboten, die in weclapp nicht mehr offen sind (angenommen, abgelehnt …),
  // werden als "erledigt in weclapp" markiert und nach 90 Tagen entfernt
  for (const [id, rec] of Object.entries(store)) {
    if (openKeys.has(id)) {
      if (rec.closed) { delete rec.closed; dirty = true; } // wieder geöffnet
      continue;
    }
    if (!rec.closed) { rec.closed = { outcome: 'weclapp', at: now }; dirty = true; }
    if (now - rec.closed.at > KEEP_CLOSED_DAYS * D) { delete store[id]; dirty = true; }
  }
  if (dirty) write(store);

  const items = groups.map((g) => {
    const q = g.versions[0];
    const rec = store[g.id] || {};
    const first = g.versions.reduce((m, v) => Math.min(m, n(v.quotationDate) || m), n(q.quotationDate) || Infinity);
    const base = {
      id: g.id, quotationId: String(q.id), number: q.quotationNumber || '', version: versionNo(q, field),
      customerId: q.customerId ? String(q.customerId) : null, customer: names[q.customerId] || '',
      subject: q.commission || '', date: n(q.quotationDate) || null, firstDate: Number.isFinite(first) ? first : null,
      validTo: n(q.validTo) || null, net: n(q.netAmount), status: q.status,
      responsibleId: q.responsibleUserId ? String(q.responsibleUserId) : null, responsible: users[q.responsibleUserId] || '',
      url: quotationUrl(q),
      versions: g.versions.map((v) => ({ id: String(v.id), number: v.quotationNumber || '', version: versionNo(v, field), date: n(v.quotationDate) || null, net: n(v.netAmount), status: v.status, url: quotationUrl(v) })),
    };
    // Wiedervorlage ab der neuesten Version (eine neue Version setzt die automatische Frist neu)
    const due = dueOf(base, store[g.id]);
    return {
      ...base,
      ageDays: base.firstDate ? Math.max(0, Math.floor((now - base.firstDate) / D)) : null,
      expired: !!(base.validTo && base.validTo < now),
      due, dueAuto: !('due' in rec), dueState: dueState(due, today),
      step: rec.step || '', chance: rec.chance || 'open',
      notes: (rec.notes || []).slice(-50).reverse(),
      updatedAt: rec.updatedAt || null, updatedBy: rec.updatedBy || '',
    };
  }).sort((a, b) => ORDER[a.dueState] - ORDER[b.dueState] || (a.due || '').localeCompare(b.due || '') || (a.date || 0) - (b.date || 0));

  const mine = (x) => !userId || !x.responsibleId || x.responsibleId === String(userId);
  const due = items.filter((x) => x.dueState === 'overdue' || x.dueState === 'today');
  const closed = Object.entries(store).filter(([, r]) => r.closed && r.closed.outcome !== 'weclapp')
    .map(([id, r]) => ({ id, number: r.number || '', customer: r.customer || '', net: r.net || 0, ...r.closed }))
    .sort((a, b) => b.at - a.at).slice(0, 15);
  return {
    today, generatedAt: now, firstFollowUpDays: config.quotationFirstFollowUpDays, versionField: field,
    lostReasons: LOST_REASONS,
    items, closed,
    totals: {
      count: items.length, versions: rows.length, net: items.reduce((s, x) => s + x.net, 0),
      due: due.length, dueMine: due.filter(mine).length, dueNet: due.reduce((s, x) => s + x.net, 0),
      hot: items.filter((x) => x.chance === 'hot').length, hotNet: items.filter((x) => x.chance === 'hot').reduce((s, x) => s + x.net, 0),
      noStep: items.filter((x) => !x.step && !x.notes.length).length,
    },
  };
}

const validId = (id) => /^[\w.-]{1,100}$/.test(String(id || ''));

/** Wiedervorlage, nächsten Schritt, Chance setzen und/oder Notiz anhängen (id = Gruppen-ID) */
export function updateFollowUp(id, patch, user, now = Date.now()) {
  id = String(id || '');
  if (!validId(id)) throw bad('Angebot fehlt');
  const store = read();
  const rec = store[id] || {};
  const p = patch || {};
  if ('due' in p) {
    if (p.due !== null && !isDay(p.due)) throw bad('Ungültiges Datum');
    rec.due = p.due;
  }
  if ('step' in p) rec.step = String(p.step || '').trim().slice(0, 200);
  if ('chance' in p) {
    if (!CHANCES.includes(p.chance)) throw bad('Ungültige Chance');
    rec.chance = p.chance;
  }
  const note = String(p.note || '').trim().slice(0, 1000);
  if (note) (rec.notes ||= []).push({ at: now, by: user || '', text: note });
  if (!('due' in p) && !('step' in p) && !('chance' in p) && !note) throw bad('Nichts zu speichern');
  rec.updatedAt = now;
  rec.updatedBy = user || '';
  store[id] = rec;
  write(store);
  return rec;
}

async function setStatus(token, id, status) {
  try {
    await request(token, 'POST', `/quotation/id/${encodeURIComponent(id)}/updateStatus`, { body: { status } });
    return status;
  } catch (e) {
    // ältere Mandanten kennen "abgelehnt" nicht -> storniert
    if (status !== 'REJECTED' || e.status !== 400) throw e;
    await request(token, 'POST', `/quotation/id/${encodeURIComponent(id)}/updateStatus`, { body: { status: 'CANCELLED' } });
    return 'CANCELLED';
  }
}

/**
 * Gewonnen / Verloren für ein Angebot mit allen offenen Versionen.
 * Gewonnen: gewählte Version (Standard: neueste) -> angenommen, übrige Versionen -> abgelehnt.
 * Verloren: alle offenen Versionen -> abgelehnt.
 */
export async function closeQuotation(token, id, { outcome, reason, note, versionId } = {}, user, now = Date.now()) {
  id = String(id || '');
  if (!validId(id)) throw bad('Angebot fehlt');
  if (!['won', 'lost'].includes(outcome)) throw bad('Ungültiges Ergebnis');
  if (outcome === 'lost' && !LOST_REASONS.includes(reason)) throw bad('Bitte einen Grund wählen');
  const { rows, field } = await openQuotations(token);
  const g = groupVersions(rows, field).find((x) => x.id === id || x.versions.some((v) => String(v.id) === id));
  if (!g) throw bad('Angebot ist in weclapp nicht mehr offen', 409);
  const winner = outcome === 'won' ? (versionId ? g.versions.find((v) => String(v.id) === String(versionId)) : g.versions[0]) : null;
  if (outcome === 'won' && !winner) throw bad('Version nicht gefunden');

  const results = [];
  if (winner) results.push({ id: String(winner.id), number: winner.quotationNumber, status: await setStatus(token, winner.id, 'ACCEPTED') });
  for (const v of g.versions.filter((x) => x !== winner)) results.push({ id: String(v.id), number: v.quotationNumber, status: await setStatus(token, v.id, 'REJECTED') });

  const main = winner || g.versions[0];
  const store = read();
  const rec = store[g.id] || recordOf(store, g) || {};
  const text = String(note || '').trim().slice(0, 1000);
  const vtxt = g.versions.length > 1 && winner ? ` (Version ${versionNo(winner, field)})` : '';
  (rec.notes ||= []).push({ at: now, by: user || '', text: outcome === 'won' ? `Gewonnen${vtxt}${text ? `: ${text}` : ''}` : `Verloren (${reason})${text ? `: ${text}` : ''}` });
  rec.closed = { outcome, reason: outcome === 'lost' ? reason : '', status: results[0].status, at: now, by: user || '', versions: results.length };
  rec.number = main.quotationNumber || '';
  rec.net = n(main.netAmount);
  rec.customer = (await partyNames(token, [main.customerId]))[main.customerId] || '';
  rec.updatedAt = now;
  rec.updatedBy = user || '';
  store[g.id] = rec;
  write(store);
  return { id: g.id, results, closed: rec.closed };
}

/** Wiedervorlage + letzte Notiz an Angebotszeilen hängen (Kundenseite); items: [{ id, number, date }] */
export function withFollowUps(items, customerId, now = Date.now()) {
  const store = read();
  const today = dayOf(now);
  return items.map((q) => {
    const rec = store[groupId(customerId, q.number)] || store[String(q.id)];
    const due = dueOf({ date: n(q.date) }, rec);
    return { ...q, url: quotationUrl({ id: q.id, quotationNumber: q.number }), followUp: { due, dueState: dueState(due, today), step: rec?.step || '', chance: rec?.chance || 'open', lastNote: rec?.notes?.[rec.notes.length - 1] || null } };
  });
}
