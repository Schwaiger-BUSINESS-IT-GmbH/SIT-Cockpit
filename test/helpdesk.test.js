// Helpdesk: Ticket-Übersicht und Statistik aus weclapp-Tickets (Mock).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.DEMO = '0';
process.env.WECLAPP_BASE_URL = 'http://127.0.0.1:3391/__mock/weclapp/webapp/api/v2';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-hd-'));
process.env.SESSION_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.ATERA_API_KEY = 'x';
const { weclappMock } = await import('../server/mock/weclapp.js');
const hd = await import('../server/helpdesk.js');

let server;
before(async () => {
  const app = express();
  app.use('/__mock/weclapp', weclappMock());
  await new Promise((r) => { server = app.listen(3391, r); });
});
after(() => server.close());

const D = 864e5;

test('Erledigt-Status über internen Typ, Namen oder ID', () => {
  assert.equal(hd.isClosedStatus({ id: '3', name: 'Fertig', internalTicketStatus: 'CLOSED' }), true);
  assert.equal(hd.isClosedStatus({ id: '9', name: 'Geschlossen' }), true);
  assert.equal(hd.isClosedStatus({ id: '2', name: 'In Bearbeitung', internalTicketStatus: 'ASSIGNED' }), false);
  assert.equal(hd.isClosedStatus({ id: '7', name: 'Gelöst', internalTicketStatus: 'CUSTOM' }), true);
  assert.equal(hd.isClosedStatus({ id: '8', name: 'Wartend', internalTicketStatus: 'WAITING' }), false);
  assert.equal(hd.isClosedStatus(undefined), false);
});

test('Kennzahlen: offen, nicht zugewiesen, ohne Bewegung, Wochen, Durchlaufzeit', () => {
  const now = new Date(2026, 11, 9, 12).getTime(); // Mittwoch
  const t = (o) => ({ closed: false, assigneeId: '', assignee: '', customer: 'A', status: 'Offen', priority: 'Normal', priorityRank: 1, ...o });
  const s = hd.helpdeskStats([
    t({ created: now - 1 * D, modified: now - 1 * D }), // neu diese Woche, nicht zugewiesen
    t({ created: now - 20 * D, modified: now - 10 * D, assigneeId: '101', assignee: 'Rene' }), // ohne Bewegung
    t({ closed: true, created: now - 9 * D, modified: now - 5 * D, assigneeId: '102', assignee: 'Max' }), // 4 Tage Durchlauf
    t({ closed: true, created: now - 2 * D, modified: now - 0.5 * D, assigneeId: '101', assignee: 'Rene' }), // diese Woche erledigt
  ], { now, userId: '101' });
  assert.equal(s.open, 2);
  assert.equal(s.unassigned, 1);
  assert.equal(s.mine, 1);
  assert.equal(s.idle7, 1);
  assert.equal(s.newThisWeek, 2);
  assert.equal(s.closedThisWeek, 1);
  assert.equal(s.closed12w, 2);
  assert.equal(s.medianLeadDays, 2.8); // Median von 4 und 1,5 Tagen
  assert.equal(s.weeks.length, 12);
  assert.equal(s.weeks.at(-1).closed, 1);
  assert.deepEqual(s.byAssignee.map((x) => x.name).sort(), ['Rene', 'nicht zugewiesen']);
  assert.equal(s.ageBuckets.reduce((a, b) => a + b.count, 0), 2);
});

test('Helpdesk aus dem Mock: geschlossene raus, Links, Bearbeiter-Namen', async () => {
  const d = await hd.helpdesk('demo-rene', '101');
  assert.ok(d.open.length > 5);
  assert.ok(d.open.every((t) => !t.closed));
  assert.ok(!d.open.some((t) => t.number === 'T-10236')); // Status "Geschlossen"
  assert.ok(d.stats.closed12w > 10);
  assert.equal(d.hasCreated, true);
  assert.ok(d.open.some((t) => t.assignee === 'Rene Schwaiger'));
  assert.ok(d.stats.unassigned >= 1);
  const url = d.open[0].url;
  assert.ok(url === null || /\/app\/ticket\/[^/]+$/.test(url), url);
});
