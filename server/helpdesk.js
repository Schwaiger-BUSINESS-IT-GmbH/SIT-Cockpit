// Helpdesk: Ticket-Übersicht und Statistik aus weclapp-Tickets.
// Geladen werden alle offenen Tickets und alle, die in den letzten 12 Wochen geändert wurden
// (damit sind auch alle in diesem Zeitraum angelegten und geschlossenen enthalten).
// Läuft mit dem Token des angemeldeten Users – es gelten seine weclapp-Rechte.
import { config } from './config.js';
import { request, unwrap, ticketFields } from './weclapp.js';
import { docUrl } from './finance.js';

const get = (token, p, query) => request(token, 'GET', p, { query }).then(unwrap);
const n = (v) => (v == null || v === '' ? 0 : Number(v) || 0);
const D = 864e5;
const WEEKS = 12;
const byPos = (a, b) => (Number(a.positionNumber) || 0) - (Number(b.positionNumber) || 0);
// interne weclapp-Statustypen, die als erledigt gelten
const CLOSED_TYPES = /CLOSED|SOLVED|DONE|RESOLVED|CANCEL|REJECT/i;
// zusätzlich über den Namen (z. B. „Gelöst“, falls der interne Typ fehlt)
const CLOSED_NAMES = /^(gelöst|geloest|erledigt|abgeschlossen|geschlossen|storniert|solved|resolved|closed|done)$/i;
const WAITING_TYPES = /WAIT/i;

// Felder, die wir gern hätten – geschickt werden nur die, die der Mandant kennt
const WANTED = ['id', 'ticketNumber', 'subject', 'partyId', 'ticketStatusId', 'assignedUserId', 'ticketPriorityId', 'ticketTypeId', 'ticketChannelId', 'createdDate', 'lastModifiedDate'];
const SAFE = ['id', 'ticketNumber', 'subject', 'partyId', 'ticketStatusId', 'assignedUserId', 'lastModifiedDate'];

async function all(token, path, query, max = 10) {
  const out = [];
  for (let page = 1; page <= max; page++) {
    const rows = await get(token, path, { ...query, pageSize: 1000, page });
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

async function partyNames(token, ids) {
  const uniq = [...new Set(ids.filter(Boolean).map(String))];
  const out = {};
  for (let i = 0; i < uniq.length; i += 100) {
    const rows = await get(token, '/party', { 'id-in': JSON.stringify(uniq.slice(i, i + 100)), properties: 'id,company,firstName,lastName', pageSize: 100 }).catch(() => []);
    for (const p of rows) out[p.id] = p.company || [p.firstName, p.lastName].filter(Boolean).join(' ');
  }
  return out;
}

/** Status gilt als erledigt: interner Typ, Name (TICKET_HIDDEN_STATUS_PATTERN) oder explizite ID */
export function isClosedStatus(s) {
  if (!s) return false;
  if (config.hiddenTicketStatusIds.includes(String(s.id))) return true;
  if (s.internalTicketStatus && CLOSED_TYPES.test(s.internalTicketStatus)) return true;
  if (CLOSED_NAMES.test(String(s.name || '').trim())) return true;
  const re = config.hiddenStatusPattern ? new RegExp(config.hiddenStatusPattern, 'i') : null;
  return Boolean(re && re.test(s.name || ''));
}

/** Montag 0:00 der Woche (lokale Zeit) */
const weekStart = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); };
function isoWeek(ms) {
  const d = new Date(ms); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const w1 = new Date(d.getFullYear(), 0, 4);
  return 1 + Math.round(((d - w1) / D - 3 + ((w1.getDay() + 6) % 7)) / 7);
}
const count = (rows, key) => {
  const m = new Map();
  for (const r of rows) { const k = key(r); m.set(k, (m.get(k) || 0) + 1); }
  return [...m].map(([name, c]) => ({ name, count: c })).sort((a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name), 'de'));
};
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

/**
 * Kennzahlen aus aufbereiteten Tickets (rein, testbar).
 * tickets: [{ closed, created, modified, assigneeId, assignee, customer, status, priority, priorityRank }]
 */
export function helpdeskStats(tickets, { now = Date.now(), userId = '' } = {}) {
  const open = tickets.filter((t) => !t.closed);
  const closed = tickets.filter((t) => t.closed);
  const thisWeek = weekStart(now);
  const hasCreated = tickets.some((t) => t.created);
  const ages = open.filter((t) => t.created).map((t) => (now - t.created) / D);
  // Durchlaufzeit: angelegt bis zuletzt geändert (bei erledigten Tickets ≈ Erledigung)
  const leads = closed.filter((t) => t.created && t.modified >= t.created).map((t) => (t.modified - t.created) / D);
  const weeks = Array.from({ length: WEEKS }, (_, i) => {
    const start = thisWeek - (WEEKS - 1 - i) * 7 * D;
    const end = start + 7 * D;
    return {
      label: `KW ${isoWeek(start)}`, start,
      created: hasCreated ? tickets.filter((t) => t.created >= start && t.created < end).length : null,
      closed: closed.filter((t) => t.modified >= start && t.modified < end).length,
    };
  });
  const AGES = [['heute/gestern', 0, 1], ['2–7 Tage', 2, 7], ['8–30 Tage', 8, 30], ['31–90 Tage', 31, 90], ['über 90 Tage', 91, Infinity]];
  return {
    open: open.length,
    unassigned: open.filter((t) => !t.assigneeId).length,
    mine: userId ? open.filter((t) => t.assigneeId === String(userId)).length : 0,
    // wartende Tickets (z. B. auf Kunde) zählen nicht als liegengeblieben
    idle7: open.filter((t) => now - t.modified > 7 * D && !WAITING_TYPES.test(t.statusType || '')).length,
    waiting: open.filter((t) => WAITING_TYPES.test(t.statusType || '')).length,
    newThisWeek: hasCreated ? tickets.filter((t) => t.created >= thisWeek).length : null,
    closedThisWeek: closed.filter((t) => t.modified >= thisWeek).length,
    closed12w: closed.length,
    avgAgeDays: ages.length ? r1(ages.reduce((s, x) => s + x, 0) / ages.length) : null,
    medianLeadDays: r1(median(leads)),
    weeks,
    byAssignee: count(open, (t) => t.assignee || 'nicht zugewiesen'),
    byCustomer: count(open, (t) => t.customer || 'ohne Kunde').slice(0, 10),
    byStatus: count(open, (t) => t.status || '–'),
    byPriority: count(open, (t) => t.priority || '–').sort((a, b) => (open.find((t) => (t.priority || '–') === b.name)?.priorityRank ?? 0) - (open.find((t) => (t.priority || '–') === a.name)?.priorityRank ?? 0)),
    closedByAssignee: count(closed, (t) => t.assignee || 'nicht zugewiesen'),
    ageBuckets: hasCreated ? AGES.map(([label, from, to]) => ({ label, count: open.filter((t) => { const d = Math.floor((now - t.created) / D); return t.created && d >= from && d <= to; }).length })) : null,
  };
}

export async function helpdesk(token, userId, now = Date.now()) {
  const [statuses, priorities, types, users, fields] = await Promise.all([
    get(token, '/ticketStatus', { pageSize: 200 }),
    get(token, '/ticketPriority', { pageSize: 200 }).catch(() => []),
    get(token, '/ticketType', { pageSize: 200 }).catch(() => []),
    get(token, '/user', { pageSize: 500, properties: 'id,firstName,lastName,username,email' }).catch(() => []),
    ticketFields(token).catch(() => null),
  ]);
  const props = (fields ? WANTED.filter((f) => f === 'id' || fields.includes(f)) : SAFE).join(',');
  const statusById = Object.fromEntries(statuses.map((s) => [String(s.id), s]));
  const closedIds = statuses.filter(isClosedStatus).map((s) => String(s.id));
  const since = weekStart(now) - (WEEKS - 1) * 7 * D;
  const [openRows, recentRows] = await Promise.all([
    all(token, '/ticket', { properties: props, ...(closedIds.length ? { 'ticketStatusId-notin': JSON.stringify(closedIds) } : {}) }),
    all(token, '/ticket', { properties: props, 'lastModifiedDate-ge': since }),
  ]);
  const seen = new Set();
  const rows = [...openRows, ...recentRows].filter((t) => (seen.has(String(t.id)) ? false : seen.add(String(t.id))));
  const names = await partyNames(token, rows.map((t) => t.partyId));
  const prioSorted = [...priorities].sort(byPos);
  const prio = Object.fromEntries(prioSorted.map((p, i) => [String(p.id), { name: p.name, rank: i }]));
  const type = Object.fromEntries(types.map((t) => [String(t.id), t.name]));
  const user = Object.fromEntries(users.map((u) => [String(u.id), [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username || u.email]));

  const tickets = rows.map((t) => {
    const st = statusById[String(t.ticketStatusId)];
    const created = n(t.createdDate) || null;
    const modified = n(t.lastModifiedDate) || created || 0;
    const p = prio[String(t.ticketPriorityId)];
    return {
      id: String(t.id), number: t.ticketNumber || '', subject: t.subject || '',
      partyId: t.partyId ? String(t.partyId) : '', customer: names[t.partyId] || '',
      statusId: String(t.ticketStatusId || ''), status: st?.name || '', statusType: st?.internalTicketStatus || '', closed: isClosedStatus(st),
      assigneeId: t.assignedUserId ? String(t.assignedUserId) : '', assignee: t.assignedUserId ? user[String(t.assignedUserId)] || 'unbekannt' : '',
      priority: p?.name || '', priorityRank: p ? p.rank : -1, type: type[String(t.ticketTypeId)] || '',
      created, modified,
      ageDays: created ? Math.floor((now - created) / D) : null, idleDays: modified ? Math.floor((now - modified) / D) : null,
      url: docUrl('ticket', t.id),
    };
  });
  const open = tickets.filter((t) => !t.closed).sort((a, b) => b.priorityRank - a.priorityRank || (a.modified || 0) - (b.modified || 0));
  return {
    generatedAt: now,
    weeks: WEEKS,
    hasCreated: tickets.some((t) => t.created),
    stats: helpdeskStats(tickets, { now, userId }),
    open,
    statuses: statuses.filter((s) => !isClosedStatus(s)).sort(byPos).map((s) => ({ id: String(s.id), name: s.name, type: s.internalTicketStatus || '' })),
    priorities: prioSorted.map((p) => p.name),
    users: [...new Set(open.map((t) => t.assignee).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de')),
  };
}
