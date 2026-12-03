// Angebots-Wiedervorlage: offene weclapp-Angebote nachverfolgen, ohne weclapp-CRM.
// Die Angebote selbst kommen live aus weclapp (persönlicher Token, weclapp-Rechte).
// Wiedervorlage, nächster Schritt, Chance und Notizen speichert das Cockpit
// (DATA_DIR/quotation-followups.json). "Gewonnen" / "Verloren" setzt den Status in weclapp.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { request, unwrap, userNames } from './weclapp.js';
import { OPEN_QUOTATION } from './sales.js';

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

async function openQuotations(token) {
  const base = { 'status-in': JSON.stringify(OPEN_QUOTATION), sort: 'quotationDate', pageSize: 1000 };
  const props = 'id,quotationNumber,customerId,quotationDate,validTo,netAmount,status,responsibleUserId,lastModifiedDate';
  // "commission" (Betreff/Kommission) ist Komfort – fehlt das Feld, ohne weiter
  return get(token, '/quotation', { ...base, properties: `${props},commission` })
    .catch((e) => (e.status === 400 ? get(token, '/quotation', { ...base, properties: props }) : Promise.reject(e)));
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

/** Liste für die Seite "Angebote" (+ Zusammenfassung für Startseite und Menü) */
export async function followUpList(token, { userId, now = Date.now() } = {}) {
  const rows = await openQuotations(token);
  const [names, users] = await Promise.all([
    partyNames(token, rows.map((q) => q.customerId)),
    userNames(token, rows.map((q) => q.responsibleUserId).filter(Boolean)),
  ]);
  const store = read();
  const today = dayOf(now);
  const openIds = new Set(rows.map((q) => String(q.id)));

  // Aufräumen: Einträge zu Angeboten, die in weclapp nicht mehr offen sind (angenommen, abgelehnt …),
  // werden als "erledigt in weclapp" markiert und nach 90 Tagen entfernt
  let dirty = false;
  for (const [id, rec] of Object.entries(store)) {
    if (openIds.has(id)) {
      if (rec.closed) { delete rec.closed; dirty = true; } // wieder geöffnet
      continue;
    }
    if (!rec.closed) { rec.closed = { outcome: 'weclapp', at: now }; dirty = true; }
    if (now - rec.closed.at > KEEP_CLOSED_DAYS * D) { delete store[id]; dirty = true; }
  }
  if (dirty) write(store);

  const items = rows.map((q) => {
    const id = String(q.id);
    const rec = store[id] || {};
    const base = {
      id, number: q.quotationNumber || '', customerId: q.customerId ? String(q.customerId) : null, customer: names[q.customerId] || '',
      subject: q.commission || '', date: n(q.quotationDate) || null, validTo: n(q.validTo) || null, net: n(q.netAmount), status: q.status,
      responsibleId: q.responsibleUserId ? String(q.responsibleUserId) : null, responsible: users[q.responsibleUserId] || '',
    };
    const due = dueOf(base, store[id]);
    return {
      ...base,
      ageDays: base.date ? Math.max(0, Math.floor((now - base.date) / D)) : null,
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
    today, generatedAt: now, firstFollowUpDays: config.quotationFirstFollowUpDays,
    lostReasons: LOST_REASONS,
    items, closed,
    totals: {
      count: items.length, net: items.reduce((s, x) => s + x.net, 0),
      due: due.length, dueMine: due.filter(mine).length, dueNet: due.reduce((s, x) => s + x.net, 0),
      hot: items.filter((x) => x.chance === 'hot').length, hotNet: items.filter((x) => x.chance === 'hot').reduce((s, x) => s + x.net, 0),
      noStep: items.filter((x) => !x.step && !x.notes.length).length,
    },
  };
}

async function loadOpen(token, id) {
  const [q] = await get(token, '/quotation', { 'id-eq': id, properties: 'id,quotationNumber,customerId,netAmount,status', pageSize: 1 });
  if (!q) throw bad('Angebot nicht gefunden', 404);
  return q;
}

/** Wiedervorlage, nächsten Schritt, Chance setzen und/oder Notiz anhängen */
export function updateFollowUp(id, patch, user, now = Date.now()) {
  id = String(id || '');
  if (!/^[\w-]{1,40}$/.test(id)) throw bad('Angebot fehlt');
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

/** Gewonnen / Verloren: Status in weclapp setzen und im Verlauf festhalten */
export async function closeQuotation(token, id, { outcome, reason, note } = {}, user, now = Date.now()) {
  id = String(id || '');
  if (!['won', 'lost'].includes(outcome)) throw bad('Ungültiges Ergebnis');
  if (outcome === 'lost' && !LOST_REASONS.includes(reason)) throw bad('Bitte einen Grund wählen');
  const q = await loadOpen(token, id);
  if (!OPEN_QUOTATION.includes(q.status)) throw bad('Angebot ist in weclapp nicht mehr offen', 409);

  let status = outcome === 'won' ? 'ACCEPTED' : 'REJECTED';
  try {
    await request(token, 'POST', `/quotation/id/${encodeURIComponent(id)}/updateStatus`, { body: { status } });
  } catch (e) {
    // ältere Mandanten kennen "abgelehnt" nicht -> storniert
    if (outcome !== 'lost' || e.status !== 400) throw e;
    status = 'CANCELLED';
    await request(token, 'POST', `/quotation/id/${encodeURIComponent(id)}/updateStatus`, { body: { status } });
  }

  const store = read();
  const rec = store[id] || {};
  const text = String(note || '').trim().slice(0, 1000);
  (rec.notes ||= []).push({ at: now, by: user || '', text: outcome === 'won' ? `Gewonnen${text ? `: ${text}` : ''}` : `Verloren (${reason})${text ? `: ${text}` : ''}` });
  rec.closed = { outcome, reason: outcome === 'lost' ? reason : '', status, at: now, by: user || '' };
  rec.number = q.quotationNumber || '';
  rec.net = n(q.netAmount);
  rec.customer = (await partyNames(token, [q.customerId]))[q.customerId] || '';
  rec.updatedAt = now;
  rec.updatedBy = user || '';
  store[id] = rec;
  write(store);
  return { id, status, closed: rec.closed };
}

/** Wiedervorlage + letzte Notiz an Angebotszeilen hängen (Kundenseite); items: [{ id, date }] */
export function withFollowUps(items, now = Date.now()) {
  const store = read();
  const today = dayOf(now);
  return items.map((q) => {
    const rec = store[String(q.id)];
    const due = dueOf({ date: n(q.date) }, rec);
    return { ...q, followUp: { due, dueState: dueState(due, today), step: rec?.step || '', chance: rec?.chance || 'open', lastNote: rec?.notes?.[rec.notes.length - 1] || null } };
  });
}
