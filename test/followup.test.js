// Angebots-Wiedervorlage: offene Angebote aus weclapp + Wiedervorlage/Notizen im Cockpit
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.DEMO = '1';
process.env.PORT = '3398';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-followup-'));
const { weclappMock } = await import('../server/mock/weclapp.js');
const fu = await import('../server/followup.js');

let server;
before(async () => {
  const app = express();
  app.use('/__mock/weclapp', weclappMock());
  await new Promise((r) => { server = app.listen(3398, r); });
});
after(() => server.close());

const TOKEN = 'demo-rene';

test('Fälligkeit: überfällig, heute, bald, später, keine', () => {
  assert.equal(fu.dueState('2026-12-01', '2026-12-03'), 'overdue');
  assert.equal(fu.dueState('2026-12-03', '2026-12-03'), 'today');
  assert.equal(fu.dueState('2026-12-06', '2026-12-03'), 'soon');
  assert.equal(fu.dueState('2026-12-20', '2026-12-03'), 'later');
  assert.equal(fu.dueState(null, '2026-12-03'), 'none');
  // erste Wiedervorlage automatisch 7 Tage nach Angebotsdatum; bewusst "keine" bleibt null
  assert.equal(fu.dueOf({ date: Date.parse('2026-11-20T10:00:00Z') }, undefined), '2026-11-27');
  assert.equal(fu.dueOf({ date: Date.parse('2026-11-20T10:00:00Z') }, { due: null }), null);
});

test('Liste: nur offene Angebote, Fällige zuerst, Namen und Zuständige', async () => {
  const d = await fu.followUpList(TOKEN, { userId: '101' });
  assert.equal(d.items.length, 5); // angenommene/abgelehnte nicht
  assert.ok(d.items.every((x) => ['OPEN', 'ENTRY_COMPLETED', 'INQUIRED'].includes(x.status)));
  assert.ok(d.items.every((x) => x.customer));
  const order = { overdue: 0, today: 1, none: 2, soon: 3, later: 4 };
  for (let i = 1; i < d.items.length; i++) assert.ok(order[d.items[i - 1].dueState] <= order[d.items[i].dueState]);
  assert.ok(d.items.some((x) => x.responsible === 'Rene Schwaiger'));
  assert.ok(d.items.find((x) => x.ageDays === 41).dueState === 'overdue');
  assert.equal(d.totals.count, 5);
  assert.ok(d.totals.due >= 3);
});

test('Wiedervorlage, Schritt, Chance und Notiz speichern', async () => {
  const d = await fu.followUpList(TOKEN, {});
  const x = d.items[0];
  fu.updateFollowUp(x.id, { due: fu.addDays(d.today, 7), step: 'Do anrufen', chance: 'hot' }, 'Rene');
  fu.updateFollowUp(x.id, { note: 'Budget kommt im Jänner' }, 'Rene');
  const d2 = await fu.followUpList(TOKEN, {});
  const y = d2.items.find((i) => i.id === x.id);
  assert.equal(y.dueState, 'later');
  assert.equal(y.dueAuto, false);
  assert.equal(y.step, 'Do anrufen');
  assert.equal(y.chance, 'hot');
  assert.equal(y.notes[0].text, 'Budget kommt im Jänner');
  assert.equal(y.notes[0].by, 'Rene');
  assert.equal(d2.totals.hot, 1);
  assert.throws(() => fu.updateFollowUp(x.id, { due: '3.12.' }, 'Rene'), /Datum/);
  assert.throws(() => fu.updateFollowUp(x.id, { chance: 'sicher' }, 'Rene'), /Chance/);
  assert.throws(() => fu.updateFollowUp(x.id, {}, 'Rene'), /Nichts/);
});

test('Gewonnen / Verloren setzt den Status in weclapp', async () => {
  const d = await fu.followUpList(TOKEN, {});
  const [a, b] = d.items.filter((i) => !['503', '509'].includes(i.customerId) && i.versions.length === 1);
  await assert.rejects(fu.closeQuotation(TOKEN, b.id, { outcome: 'lost' }, 'Rene'), /Grund/);
  const lost = await fu.closeQuotation(TOKEN, b.id, { outcome: 'lost', reason: 'Preis', note: 'Mitbewerber günstiger' }, 'Rene');
  assert.ok(lost.results.every((r) => r.status === 'REJECTED'));
  const won = await fu.closeQuotation(TOKEN, a.id, { outcome: 'won' }, 'Rene');
  assert.equal(won.results[0].status, 'ACCEPTED');
  await assert.rejects(fu.closeQuotation(TOKEN, a.id, { outcome: 'won' }, 'Rene'), /nicht mehr offen/);
  const d2 = await fu.followUpList(TOKEN, {});
  assert.equal(d2.items.length, d.items.length - 2);
  assert.deepEqual(d2.closed.map((c) => c.outcome).sort(), ['lost', 'won']);
  assert.equal(d2.closed.find((c) => c.outcome === 'lost').reason, 'Preis');
  assert.ok(d2.closed.every((c) => c.customer && c.number));
});

test('Kundenseite: Wiedervorlage an Angebotszeilen', () => {
  const [row] = fu.withFollowUps([{ id: 'x1', date: Date.now() - 20 * 864e5 }]);
  assert.equal(row.followUp.dueState, 'overdue');
  assert.equal(row.followUp.chance, 'open');
});

test('Versionen: Nummernanhang erkennen, gleiche Nummer zusammenfassen', () => {
  assert.equal(fu.baseNumber('24100-2'), '24100');
  assert.equal(fu.baseNumber('24100/3'), '24100');
  assert.equal(fu.baseNumber('AN-24100 V2'), 'AN-24100');
  assert.equal(fu.baseNumber('24100'), '24100');
  assert.equal(fu.baseNumber('AN-2024-117'), 'AN-2024-117'); // dreistellig = keine Version
  const g = fu.groupVersions([
    { id: '1', customerId: '7', quotationNumber: '500', quotationVersion: 1, quotationDate: 1 },
    { id: '2', customerId: '7', quotationNumber: '500', quotationVersion: 2, quotationDate: 2 },
    { id: '3', customerId: '7', quotationNumber: '500-3', quotationDate: 3 },
    { id: '4', customerId: '8', quotationNumber: '500', quotationDate: 1 },
  ], 'quotationVersion');
  assert.equal(g.length, 2);
  assert.deepEqual(g.find((x) => x.versions.length === 3).versions.map((v) => v.id), ['3', '2', '1']);
});

test('Mock: zwei Versionen = eine Zeile, Verloren lehnt alle Versionen ab', async () => {
  const d = await fu.followUpList(TOKEN, {});
  assert.equal(d.versionField, 'quotationVersion');
  const x = d.items.find((i) => i.versions.length === 2);
  assert.ok(x, 'zusammengefasste Zeile');
  assert.equal(x.version, 2);
  assert.equal(x.net, x.versions[0].net); // Betrag der neuesten Version, nicht doppelt
  assert.equal(d.totals.versions, d.totals.count + 1);
  const r = await fu.closeQuotation(TOKEN, x.id, { outcome: 'lost', reason: 'Preis' }, 'Rene');
  assert.equal(r.results.length, 2);
  assert.ok(r.results.every((y) => y.status === 'REJECTED'));
  const d2 = await fu.followUpList(TOKEN, {});
  assert.ok(!d2.items.some((i) => i.id === x.id));
});

test('Link ins Angebot: neue weclapp-Oberfläche /app/quotation/<id>', async () => {
  const { config } = await import('../server/config.js');
  const old = config.weclappWebUrl;
  config.weclappWebUrl = 'https://sit01.weclapp.com/webapp';
  try {
    assert.equal(fu.quotationUrl({ id: '384944', quotationNumber: '1361' }), 'https://sit01.weclapp.com/app/quotation/384944');
  } finally { config.weclappWebUrl = old; }
});

test('Mock: Legacy-Angebot gewinnen ohne updateStatus, schon beauftragt -> zählt nicht als Abschluss', async () => {
  const d = await fu.followUpList(TOKEN, {});
  const x = d.items.find((i) => i.customerId === '509');
  assert.ok(x && !('ordered' in x));
  const r = await fu.closeQuotation(TOKEN, x.id, { outcome: 'won', note: 'Beauftragt über Rechnung 2026312', viaOrder: { kind: 'manual', id: '2026312', number: '2026312' } }, 'Rene');
  assert.equal(r.results[0].status, 'ACCEPTED');
  assert.equal(r.results[0].legacy, true);
  assert.ok(fu.acceptedViaExistingOrder().has(x.quotationId));
  const { dashboard } = await import('../server/sales.js');
  const dash = await dashboard(TOKEN, { userId: '101' });
  assert.ok(dash.accepted.lateCount >= 1);
});

test('Mock: Legacy-Angebot verlieren setzt den Status direkt', async () => {
  const d = await fu.followUpList(TOKEN, {});
  const y = d.items.find((i) => i.customerId === '503');
  const r = await fu.closeQuotation(TOKEN, y.id, { outcome: 'lost', reason: 'Preis' }, 'Rene');
  assert.equal(r.results[0].legacy, true);
  assert.ok(r.results.every((z) => z.status === 'REJECTED'));
});

test('Angebot mit Auftrag (teilweise übernommen) zählt nicht als offen', async () => {
  const d = await fu.followUpList(TOKEN, {});
  assert.equal(d.totals.withOrder, 1);
  const x = d.withOrder[0];
  assert.equal(x.orders[0].number, '1106');
  assert.match(x.orders[0].url || '', /\/app\/sales-order\/4901$/);
  assert.ok(!d.items.some((i) => i.id === x.id));
  const { dashboard } = await import('../server/sales.js');
  const dash = await dashboard(TOKEN, { userId: '101' });
  assert.ok(!dash.quotations.list.some((q) => String(q.id) === x.quotationId));
  const r = await fu.closeQuotation(TOKEN, x.id, { outcome: 'won', viaOrder: { kind: 'salesOrder', id: '4901', number: '1106' } }, 'Rene');
  assert.equal(r.results[0].status, 'ACCEPTED');
  assert.ok(fu.acceptedViaExistingOrder().has(x.quotationId));
  assert.equal((await fu.followUpList(TOKEN, {})).totals.withOrder, 0);
});

test('Ältere Version bleibt in weclapp offen, neue ist angenommen -> nicht offen', async () => {
  const o = (x) => ({ customerId: '7', quotationNumber: '1176', quotationDate: 10, status: 'OPEN', ...x });
  assert.ok(fu.settledGroupIds([o({ quotationVersion: 1 })], [o({ quotationVersion: 2, status: 'ACCEPTED' })], 'quotationVersion').size === 1);
  assert.ok(fu.settledGroupIds([o({ quotationVersion: 2 })], [o({ quotationVersion: 1, status: 'ACCEPTED' })], 'quotationVersion').size === 1);
  // ältere abgelehnte Version, neue offen -> bleibt offen
  assert.equal(fu.settledGroupIds([o({ quotationVersion: 2 })], [o({ quotationVersion: 1, status: 'REJECTED' })], 'quotationVersion').size, 0);
  // neuere abgelehnte Version -> erledigt
  assert.equal(fu.settledGroupIds([o({ quotationVersion: 1 })], [o({ quotationVersion: 2, status: 'REJECTED' })], 'quotationVersion').size, 1);
  // anderer Kunde / andere Nummer zählt nicht
  assert.equal(fu.settledGroupIds([o({})], [o({ customerId: '8', status: 'ACCEPTED' }), o({ quotationNumber: '1177', status: 'ACCEPTED' })], null).size, 0);
  const d = await fu.followUpList(TOKEN, {});
  assert.ok(![...d.items, ...d.withOrder].some((x) => x.customerId === '507'));
});
