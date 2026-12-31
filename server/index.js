import express from 'express';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import * as wc from './weclapp.js';
import { contractRaw, contractContext } from './contracts.js';
import * as atera from './atera.js';
import * as sales from './sales.js';
import * as offers from './offers.js';
import * as tickets from './tickets.js';
import { helpdesk } from './helpdesk.js';
import * as custmap from './customermap.js';
import * as finance from './finance.js';
import { maintenanceReport } from './maintenance.js';
import * as security from './security.js';
import * as secTickets from './security-tickets.js';
import * as firewalls from './firewalls.js';
import { addContracts } from './firewall-contracts.js';
import * as fwMail from './firewall-mail.js';
import * as pauses from './pauses.js';
import * as backups from './backups.js';
import * as followup from './followup.js';
import { roles, requireFinance } from './access.js';
import { getStored, saveStored, removeStored } from './tokens.js';
import { setSession, clearSession, requireSession, entraPrincipal, requireEntraIfConfigured } from './session.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
// Commit des laufenden Codes (schreibt das Deployment in build.json) – der Health-Check nach dem
// Deploy wartet darauf, damit nicht unbemerkt der alte Prozess weiterläuft
const BUILD = (() => { try { return JSON.parse(readFileSync(new URL('../build.json', import.meta.url), 'utf8')).commit || null; } catch { return null; } })();
app.get('/healthz', (req, res) => res.json({ ok: true, version: VERSION, build: BUILD, demo: config.demo }));

// Demo-Modus: Atera- und weclapp-Mock laufen im selben Prozess
if (config.demo) {
  const { weclappMock } = await import('./mock/weclapp.js');
  const { ateraMock } = await import('./mock/atera.js');
  app.use('/__mock/weclapp', weclappMock());
  app.use('/__mock/atera/api/v3', ateraMock());
  const { securityMock } = await import('./mock/security.js');
  app.use('/__mock/security', securityMock());
  const { firewallMock } = await import('./mock/firewalls.js');
  app.use('/__mock/firewalls', firewallMock());
}

app.use(requireEntraIfConfigured);
// Unterschrift (PNG als Data-URL) braucht etwas mehr Platz
app.use(express.json({ limit: '2mb' }));

// Sicherheits-Header
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

// Async-Handler mit einheitlicher Fehlerbehandlung
const h = (fn) => (req, res) =>
  Promise.resolve(fn(req, res)).catch((e) => {
    const status = e instanceof wc.WeclappError
      ? (e.status === 401 || e.status === 403 ? e.status : 502)
      : e.status || 500;
    if (status >= 500) console.error(e);
    if (e instanceof wc.WeclappError && e.status === 401 && req.session) {
      removeStored(req.session.entraId);
      clearSession(res);
    }
    res.status(status).json({ error: e.message || 'Unbekannter Fehler', details: e.body });
  });

// ---------- Anmeldung (persönlicher weclapp-Token, wie SIT-Time) ----------
app.post('/api/login', h(async (req, res) => {
  const token = String(req.body?.token || '').trim();
  if (!token) return res.status(400).json({ error: 'Bitte API-Token eingeben' });
  let user;
  try {
    user = await wc.currentUser(token);
  } catch (e) {
    return res.status(401).json({ error: 'Token ungültig oder weclapp nicht erreichbar', details: e.message });
  }
  const data = { token, userId: user.id, name: user.name, email: user.email, entraId: entraPrincipal(req)?.id };
  setSession(res, data);
  saveStored(data.entraId, data);
  res.json({ user, remembered: !!data.entraId });
}));

app.delete('/api/token', (req, res) => {
  removeStored(entraPrincipal(req)?.id);
  clearSession(res);
  res.json({ ok: true });
});

app.post('/api/logout', (req, res) => {
  clearSession(res);
  res.json({ ok: true, logoutUrl: entraPrincipal(req) ? '/.auth/logout?post_logout_redirect_uri=/' : null });
});

const api = express.Router();
api.use(requireSession);

api.get('/me', (req, res) => {
  const { userId, name, email } = req.session;
  res.json({
    user: { id: userId, name, email },
    entra: entraPrincipal(req),
    settings: { roundMinutes: config.roundMinutes },
    tokenStored: !!getStored(req.session.entraId),
    version: VERSION,
    demo: config.demo,
    roles: roles(req),
    links: { weclapp: config.weclappWebUrl, atera: config.ateraWebUrl, terms: config.termsUrl, time: config.timeUrl },
  });
});

// ---------- Atera ----------
api.get('/atera/overview', h(async (req, res) => {
  const c = await atera.overview({ force: req.query.refresh === '1' });
  const customers = (c.customers || []).map(({ devices, ...rest }) => rest);
  res.json({ updatedAt: c.at, error: c.error, customers, pauses: c.pauses });
}));

// ---------- Backup-Übersicht (Wochentabelle je Kunde) ----------
api.get('/backups', h(async (req, res) => res.json(await backups.backupReport({ week: req.query.week, force: req.query.refresh === '1' }))));

// ---------- Meldungen pausieren (Kunde oder Gerät) ----------
api.put('/atera/pauses', h(async (req, res) => {
  const b = req.body || {};
  const c = await atera.overview();
  const cust = (c.customers || []).find((x) => String(x.id) === String(b.customerId));
  if (!cust) return res.status(404).json({ error: 'Kunde in Atera nicht gefunden' });
  const dev = b.type === 'device' ? cust.devices.find((d) => d.guid === b.id) : null;
  if (b.type === 'device' && !dev) return res.status(404).json({ error: 'Gerät nicht gefunden' });
  res.json(pauses.setPause({
    type: b.type, id: b.type === 'device' ? dev.guid : cust.id, customerId: cust.id,
    name: dev ? dev.name : cust.name, customerName: cust.name, duration: b.duration, reason: b.reason,
  }, req.session.name || req.session.userId));
}));
api.delete('/atera/pauses/:key', h(async (req, res) => res.json({ removed: pauses.removePause(req.params.key) })));

// ---------- Security (Herstellermeldungen, CVEs) – für alle angemeldeten Mitarbeiter ----------
api.get('/security', h(async (req, res) => res.json(await security.securityReport({ days: req.query.days, force: req.query.refresh === '1' }))));
api.get('/security/summary', h(async (req, res) => {
  const [sum, fw] = await Promise.all([security.securitySummary(), firewalls.firewallSummary().catch(() => null)]);
  res.json(sum && { ...sum, firewalls: fw });
}));
// Kundenfirewalls mit Patchstand (FortiGate Cloud, FortiCare, UniFi Site Manager)
api.get('/security/firewalls', h(async (req, res) => res.json({ ...await addContracts(await firewalls.firewallReport({ force: req.query.refresh === '1' }), req.session.token), mails: fwMail.lastMails() })));
// Kunden über Handlungsbedarf informieren: Vorschau und Versand (nur auf Knopfdruck)
api.post('/security/firewalls/mail/preview', h(async (req, res) => res.json(await fwMail.prepare(req.session.token, req.body || {}, req.session))));
api.post('/security/firewalls/mail', h(async (req, res) => res.json(await fwMail.send(req.session.token, req.body || {}, req.session))));
api.put('/security/firewalls/map', h(async (req, res) => {
  const { key, customerId, hidden } = req.body || {};
  res.json(await firewalls.setFirewallMap(key, { customerId, hidden: hidden === true }, req.session.name || req.session.userId));
}));
api.put('/security/status', h(async (req, res) => {
  const { key, status, note } = req.body || {};
  if (!key || typeof key !== 'string' || key.length > 120) return res.status(400).json({ error: 'Meldung fehlt' });
  res.json(security.setStatus(key, { status, note }, req.session.name || req.session.userId));
}));
api.get('/security/tickets', h(async (req, res) => res.json(await secTickets.prepare(req.session.token, req.query.key))));
api.post('/security/tickets', h(async (req, res) => res.json(await secTickets.create(req.session.token, req.body || {}, req.session))));

api.get('/atera/customers/:id', h(async (req, res) => {
  const c = await atera.overview();
  const customer = (c.customers || []).find((x) => String(x.id) === String(req.params.id));
  if (!customer) return res.status(404).json({ error: 'Kunde in Atera nicht gefunden' });
  // Zugehörigen weclapp-Kunden suchen (Kundennummer aus Atera-Feld, sonst Name)
  const party = await custmap.resolveParty(req.session.token, customer).catch(() => null);
  const weclapp = party ? await sales.customerFacts(req.session.token, party.id).catch((e) => ({ error: e.message })) : null;
  if (weclapp?.quotations?.items) weclapp.quotations.items = followup.withFollowUps(weclapp.quotations.items, party.id);
  res.json({ updatedAt: c.at, customer, party, weclapp, ticketLinks: tickets.ticketLinks(customer.id) });
}));

// ---------- Kundenzuordnung Atera -> weclapp ----------
api.get('/customer-map', h(async (req, res) => res.json(await custmap.mappingOverview(req.session.token))));
api.get('/customer-map/search', h(async (req, res) => res.json({ parties: await custmap.searchParties(req.session.token, req.query.q) })));
api.put('/customer-map/:ateraId', h(async (req, res) => res.json(await custmap.setMapping(req.session.token, req.params.ateraId, req.body?.partyId || null, req.session))));

// ---------- Helpdesk: Ticket-Übersicht und Statistik ----------
api.get('/helpdesk', h(async (req, res) => res.json(await helpdesk(req.session.token, req.session.userId))));

// ---------- Ticket aus einem Atera-Problem ----------
api.get('/atera-tickets/meta', h(async (req, res) => res.json(await tickets.ticketMeta(req.session.token, req.session.userId))));
api.get('/atera-tickets/similar', h(async (req, res) => res.json({ tickets: await tickets.similarTickets(req.session.token, req.query.partyId, req.query.device) })));
api.post('/atera-tickets', h(async (req, res) => res.json(await tickets.createTicket(req.session.token, req.body || {}, req.session))));

// ---------- Finanzen (nur Entra-Gruppe, serverseitig geprüft) ----------
api.get('/finance', requireFinance, h(async (req, res) => res.json(await finance.financeDashboard(req.session.token))));
// Diagnose (nur Gruppe Finanzen): Vertrag roh + Vertrags-/Zeitbuchungs-Felder des Mandanten
api.get('/finance/contracts/debug', requireFinance, h(async (req, res) => {
  const out = {};
  try { out.contract = await contractRaw(req.session.token, req.query.number || ''); } catch (e) { out.contractError = e.message; }
  if (out.contract?.[0]) out.context = await contractContext(req.session.token, out.contract[0]);
  try { out.schema = await wc.schemaDebug(req.session.token, ['contract', 'contractItem', 'timeRecord', 'serviceQuota'], /contingent|quota|kontingent|contract/i); } catch (e) { out.schemaError = e.message; }
  res.json(out);
}));
api.get('/finance/contracts', requireFinance, h(async (req, res) => res.json(await maintenanceReport(req.session.token, { months: req.query.months, rate: req.query.rate, type: req.query.type || '', hours: req.query.hours }))));

// ---------- weclapp-Dashboard ----------
api.get('/dashboard', h(async (req, res) => {
  res.json(await sales.dashboard(req.session.token, { userId: req.session.userId }));
}));

// ---------- Angebote nachverfolgen (Wiedervorlage) ----------
api.get('/followups', h(async (req, res) => res.json(await followup.followUpList(req.session.token, { userId: req.session.userId }))));
api.put('/followups/:id', h(async (req, res) => res.json(followup.updateFollowUp(req.params.id, req.body || {}, req.session.name || req.session.userId))));
api.post('/followups/:id/close', h(async (req, res) => res.json(await followup.closeQuotation(req.session.token, req.params.id, req.body || {}, req.session.name || req.session.userId))));

// ---------- Angebotsboard ----------
api.get('/offer/catalog', h(async (req, res) => res.json(await offers.catalog(req.session.token, req.query.lang))));
api.get('/offer/customers', h(async (req, res) => res.json({ customers: await sales.searchCustomers(req.session.token, req.query.q) })));
api.get('/offer/customers/:id', h(async (req, res) => res.json(await sales.customerContact(req.session.token, req.params.id))));
api.post('/offer/calculate', h(async (req, res) => res.json(await offers.calculateChecked(req.session.token, req.body || {}))));
api.post('/offer/preview', h(async (req, res) => {
  const pdf = await offers.previewPdf(req.body || {}, req.session);
  res.type('application/pdf').setHeader('Content-Disposition', `inline; filename="${req.body?.lang === 'en' ? 'Offer_Draft' : 'Angebot_Entwurf'}.pdf"`);
  res.send(pdf);
}));
api.post('/offer/sign', h(async (req, res) => res.json(await offers.signAndCreate(req.session.token, req.body || {}, req.session))));
api.get('/offer/articles', h(async (req, res) => res.json({ positions: await offers.articleMapping(req.session.token) })));
api.get('/offer/articles/search', h(async (req, res) => res.json({ articles: await offers.searchArticles(req.session.token, req.query.q) })));
api.post('/offer/articles/suggest', h(async (req, res) => res.json({ suggestions: await offers.suggestArticles(req.session.token) })));
api.put('/offer/articles/:sku', h(async (req, res) => res.json({ positions: await offers.setArticleMapping(req.session.token, req.params.sku, req.body?.articleId || null, req.session) })));
api.get('/offer/drafts', h(async (req, res) => res.json({ drafts: offers.listDrafts() })));
api.post('/offer/drafts', h(async (req, res) => res.json(offers.saveDraft(req.body || {}, req.session))));
api.get('/offer/drafts/:id', h(async (req, res) => res.json(offers.getDraft(req.params.id))));
api.delete('/offer/drafts/:id', h(async (req, res) => { offers.deleteDraft(req.params.id); res.json({ ok: true }); }));
api.get('/offer/history', h(async (req, res) => res.json({ offers: offers.history() })));
api.get('/offer/:id', h(async (req, res) => res.json(offers.getOffer(req.params.id))));
api.put('/offer/:id/onboarding', h(async (req, res) => res.json(offers.saveOnboarding(req.params.id, req.body?.checks))));
api.post('/offer/:id/retry', h(async (req, res) => res.json(await offers.retry(req.session.token, req.params.id))));
api.get('/offer/:id/pdf', h(async (req, res) => {
  const file = offers.pdfPath(req.params.id);
  if (!file) return res.status(404).json({ error: 'PDF nicht gefunden' });
  res.type('application/pdf').setHeader('Content-Disposition', `inline; filename="${req.params.id}.pdf"`);
  res.sendFile(file);
}));

app.use('/api', api);

// ---------- Frontend ----------
const pub = fileURLToPath(new URL('../public/', import.meta.url));
app.use(express.static(pub, {
  setHeaders(res, file) {
    if (/sw\.js$|index\.html$|\.webmanifest$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
  },
}));
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Nicht gefunden' });
  res.sendFile('index.html', { root: pub });
});

app.listen(config.port, () => {
  console.log(`SIT-Cockpit läuft auf http://localhost:${config.port}${config.demo ? '  (DEMO – Login-Token: demo-rene)' : ''}`);
  console.log(`  weclapp: ${config.weclappBaseUrl}`);
  console.log(`  Atera:   ${config.ateraBaseUrl}`);
  atera.startBackgroundRefresh();
  security.startBackgroundRefresh();
  firewalls.startBackgroundRefresh();
  backups.startBackgroundRefresh();
});
