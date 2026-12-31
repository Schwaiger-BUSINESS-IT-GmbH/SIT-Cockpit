// SIT-Cockpit – Frontend (ohne Build-Schritt, reines JavaScript)
import { renderBoard, prefillCustomer, leaveBoard } from './board.js';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = (v, digits = 2) => new Intl.NumberFormat('de-AT', { style: 'currency', currency: 'EUR', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v || 0);
const eur0 = (v) => eur(v, 0);
const nf = (v) => new Intl.NumberFormat('de-AT', { maximumFractionDigits: 2 }).format(v || 0);
const date = (ms) => (ms ? new Date(ms).toLocaleDateString('de-AT') : '–');
const dateTime = (ms) => (ms ? new Date(ms).toLocaleString('de-AT', { dateStyle: 'short', timeStyle: 'short' }) : '–');
const plural = (n, one, many) => `${nf(n)} ${n === 1 ? one : many}`;
const hm = (min) => `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, '0')} h`;
function ago(ms) {
  if (!ms) return 'unbekannt';
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'gerade eben';
  if (m < 60) return `vor ${m} Min.`;
  const h = Math.round(m / 60);
  if (h < 48) return `vor ${h} Std.`;
  return `vor ${Math.round(h / 24)} Tagen`;
}
const STATUS_TEXT = { critical: 'Kritisch', warning: 'Warnung', ok: 'In Ordnung' };
const chip = (status, text) => `<span class="chip ${status}">${esc(text ?? STATUS_TEXT[status] ?? status)}</span>`;

const state = { me: null, overview: null, filter: 'all', query: '', timers: [] };

async function api(path, { method = 'GET', body, raw } = {}) {
  const res = await fetch('/api' + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  if (res.status === 401 && path !== '/login') { showLogin(); throw new Error('Bitte neu anmelden'); }
  if (raw && res.ok) return res;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`);
  return data;
}

function toast(msg, err = false) {
  const t = document.createElement('div');
  t.className = 'toast' + (err ? ' err' : '');
  t.setAttribute('role', err ? 'alert' : 'status');
  t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.remove(), err ? 7000 : 3500);
}

// ---------- Anmeldung ----------
function showLogin() {
  $('#view-app').hidden = true;
  $('#view-login').hidden = false;
  $('#token').focus();
}
async function showApp() {
  $('#view-login').hidden = true;
  $('#view-app').hidden = false;
  $('#user-name').textContent = state.me.user.name;
  $('#demo-badge').hidden = !state.me.demo;
  $('#nav-finance').hidden = !state.me.roles?.finance;
  if (!location.hash) location.hash = '#/start';
  route();
  refreshNavBadge();
  api('/followups').then((d) => setFollowBadge(d.totals)).catch(() => {});
}
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#login-error');
  err.hidden = true;
  try {
    await api('/login', { method: 'POST', body: { token: $('#token').value } });
    $('#token').value = '';
    state.me = await api('/me');
    showApp();
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  }
});
$('#logout').addEventListener('click', async () => {
  const r = await fetch('/api/logout', { method: 'POST' }).then((x) => x.json()).catch(() => ({}));
  state.me = null;
  if (r.logoutUrl) location.href = r.logoutUrl; else showLogin();
});

// ---------- Router ----------
const content = $('#content');
let pageTimer = null;
let navSeq = 0; // jede Navigation erhöht den Zähler; veraltete Antworten zeichnen nicht mehr
const stale = (seq) => seq !== navSeq;
function route() {
  navSeq++;
  clearInterval(pageTimer);
  pageTimer = null;
  const [, page = 'start', id] = location.hash.split('/');
  const navKey = page === 'helpdesk' && id === 'statistik' ? 'helpdesk-statistik' : page;
  $$('.side-nav a').forEach((a) => {
    if (a.dataset.nav === navKey || (page === 'zuordnung' && a.dataset.nav === 'kunden') || (page === 'dashboard' && a.dataset.nav === 'vertrieb')) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    a.classList.toggle('parent-open', (a.dataset.nav === 'vertrieb' && (page === 'angebote' || page === 'angebot')) || (a.dataset.nav === 'helpdesk' && (navKey === 'helpdesk-statistik' || page === 'zeiten')));
  });
  content.classList.toggle('flush', page === 'zeiten');
  content.classList.remove('board-host');
  if (page !== 'angebot') leaveBoard();
  const pages = { start: renderStart, kunden: id ? () => renderCustomer(id) : renderCustomers, zuordnung: renderCustomerMap, vertrieb: renderDashboard, dashboard: renderDashboard, finanzen: id === 'vertraege' ? renderContracts : renderFinance, security: id === 'firewalls' ? renderFirewalls : renderSecurity, backups: renderBackups, angebote: renderFollowUps, angebot: renderOffer, zeiten: renderTime, helpdesk: id === 'statistik' ? renderHelpdeskStats : renderHelpdesk };
  (pages[page] || renderStart)();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);

async function refreshNavBadge() {
  try {
    const d = await api('/atera/overview');
    state.overview = d;
    const crit = d.customers.filter((c) => c.status === 'critical').length;
    const b = $('#nav-problems');
    b.hidden = !crit;
    b.textContent = crit;
    b.title = `${plural(crit, 'Kunde', 'Kunden')} mit kritischem Problem`;
  } catch { /* still */ }
}
setInterval(() => { if (state.me) refreshNavBadge(); }, 120000);

// =====================================================================
// Startseite
// =====================================================================
const ICON = {
  finanzen: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="6" width="20" height="13" rx="2"/><path d="M2 10h20M6 15h4"/></svg>',
  kunden: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>',
  vertrieb: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
  angebot: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 17c1.5-2 3-2 4 0s2.5 1 4-1"/></svg>',
  zeiten: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/></svg>',
  security: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M12 8v5M12 16h.01"/></svg>',
};

async function renderStart() {
  const seq = navSeq;
  const name = (state.me?.user?.name || '').split(' ')[0];
  const h = new Date().getHours();
  const hello = h < 11 ? 'Guten Morgen' : h < 18 ? 'Guten Tag' : 'Guten Abend';
  content.innerHTML = `
    <div class="page-head"><div><div class="eyebrow">${new Date().toLocaleDateString('de-AT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div><h1>${hello}${name ? `, ${esc(name)}` : ''}</h1></div>
      <div class="page-actions"><a class="btn primary" href="#/angebot">Neues Angebot</a><a class="btn ghost" href="#/helpdesk">Tickets</a><a class="btn ghost" href="#/zeiten">Time</a></div></div>
    <section class="home-areas" id="home-areas">${['kunden', 'security', 'vertrieb', 'angebot', 'zeiten'].map((k) => `<div class="area-card loading-card" data-area="${k}"><div class="area-head">${ICON[k]}<span>Lade …</span></div></div>`).join('')}</section>
    <div class="grid-2" style="margin-top:18px">
      <section class="card"><div class="card-head"><h2>Braucht Aufmerksamkeit</h2><span class="muted small" id="att-count"></span></div><div id="attention"><p class="loading" style="padding:8px 0">Sammle offene Punkte …</p></div></section>
      <section class="card"><div class="card-head"><h2>Schnellzugriff</h2></div><div class="quick" id="quick"></div></section>
    </div>`;
  // Alles parallel laden; jeder Bereich zeichnet sich, sobald seine Daten da sind
  const fin = state.me?.roles?.finance;
  const [ov, dash, hist, drafts, timers, cmap, finR, secR, bkR, fuR] = await Promise.allSettled([
    api('/atera/overview'), api('/dashboard'), api('/offer/history'), api('/offer/drafts'), timeFetch('/timers'), api('/customer-map'),
    fin ? api('/finance') : Promise.resolve(null), api('/security/summary'), api('/backups'), api('/followups'),
  ]);
  if (stale(seq)) return;
  const val = (r) => (r.status === 'fulfilled' ? r.value : null);
  const o = val(ov), d = val(dash), hi = val(hist)?.offers || [], dr = val(drafts)?.drafts || [], ti = val(timers), cm = val(cmap), f = val(finR), sec = val(secR), bk = val(bkR), fu = val(fuR);

  // --- Bereichskarten
  const card = (k, href, title, big, bigLabel, lines, cls = '') => `<a class="area-card ${cls}" href="${href}" data-area="${k}">
      <div class="area-head">${ICON[k]}<span>${title}</span><span class="area-go" aria-hidden="true">→</span></div>
      <div class="area-big">${big}</div><div class="area-label">${bigLabel}</div>
      <ul class="area-lines">${lines.filter(Boolean).map((l) => `<li>${l}</li>`).join('')}</ul></a>`;
  const cust = o?.customers || [];
  const crit = cust.filter((c) => c.status === 'critical'), warn = cust.filter((c) => c.status === 'warning');
  const srvDown = cust.reduce((s, c) => s + c.serversDown, 0), fwDown = cust.reduce((s, c) => s + (c.firewallsDown || 0), 0);
  const areas = [
    o ? card('kunden', '#/kunden', 'Kunden &amp; Geräte', crit.length, crit.length === 1 ? 'Kunde kritisch' : 'Kunden kritisch',
      [`${warn.length} mit Warnung · ${cust.length - crit.length - warn.length} ohne Befund`, srvDown || fwDown ? `${plural(srvDown, 'Server', 'Server')} offline · ${plural(fwDown, 'Firewall', 'Firewalls')} nicht erreichbar` : 'Alle Server und Firewalls erreichbar', `Stand ${ago(o.updatedAt)}`],
      crit.length ? 'crit' : warn.length ? 'warn' : 'ok')
      : card('kunden', '#/kunden', 'Kunden &amp; Geräte', '–', 'Atera nicht erreichbar', [esc(ov.reason?.message || '')]),
    sec ? card('security', '#/security', 'Security', sec.exploited, sec.exploited === 1 ? 'aktiv ausgenutzte Lücke offen' : 'aktiv ausgenutzte Lücken offen',
      [`${plural(sec.critical, 'kritische Meldung', 'kritische Meldungen')} offen (30 Tage)`, sec.firewalls?.critical ? `${plural(sec.firewalls.critical, 'Firewall', 'Firewalls')} mit kritischer Lücke` : null, ...sec.top.slice(0, 2).map((t) => `${esc(t.vendor)}: ${esc(t.title)}`)],
      sec.exploited ? 'crit' : sec.critical ? 'warn' : 'ok')
      : card('security', '#/security', 'Security', '–', 'Meldungen werden geladen', ['Hersteller-Feeds werden im Hintergrund abgerufen']),
    d ? card('vertrieb', '#/vertrieb', 'Vertrieb', d.quotations?.error ? '–' : eur0(d.quotations.net), d.quotations?.error ? 'Angebote: keine Berechtigung' : `in ${plural(d.quotations.count, 'offenem Angebot', 'offenen Angeboten')}`,
      [fu?.totals.due ? `${plural(fu.totals.due, 'Angebot', 'Angebote')} heute nachfassen` : !d.quotations?.error && d.quotations.followUpCount ? `${d.quotations.followUpCount} zum Nachfassen` : null, d.accepted?.error ? null : `${eur0(d.accepted.net)} diesen Monat angenommen`, d.contracts?.error ? null : `${eur0(d.contracts.monthly)} Managed Services / Monat`])
      : card('vertrieb', '#/vertrieb', 'Vertrieb', '–', 'weclapp nicht erreichbar', []),
    ...(fin ? [f ? card('finanzen', '#/finanzen', 'Finanzen', f.bank?.error ? '–' : eur0(f.bank.balance), f.bank?.error ? 'Kontostand nicht verfügbar' : 'Kontostand gesamt',
      [f.receivables?.error ? null : `${eur0(f.receivables.overdue)} Forderungen überfällig`, f.payables?.error ? null : f.payables.reconciled === false ? `${eur0(f.payables.recent.amount)} Eingangsrechnungen der letzten 30 Tage` : `${eur0(f.payables.due7)} Eingangsrechnungen in 7 Tagen fällig`, f.revenue?.error ? null : `${eur0(f.revenue.ytd)} Umsatz seit Jahresbeginn`])
      : card('finanzen', '#/finanzen', 'Finanzen', '–', 'Finanzdaten nicht verfügbar', [])] : []),
    card('angebot', '#/angebot', 'Angebotsboard', plural(hi.filter((x) => new Date(x.signedAt).getMonth() === new Date().getMonth() && new Date(x.signedAt).getFullYear() === new Date().getFullYear()).length, 'Auftrag', 'Aufträge'), 'diesen Monat unterschrieben',
      [hi[0] ? `Zuletzt: ${esc(hi[0].customer.company || hi[0].customer.name || '')} (${date(hi[0].signedAt)})` : 'Noch kein Auftrag über das Board', dr.length ? `${plural(dr.length, 'gespeicherter Kundenstand', 'gespeicherte Kundenstände')}` : null]),
    (() => {
      if (!ti) return card('zeiten', '#/zeiten', 'Time', '–', 'SIT-Time öffnen', ['Timer und Buchungen in SIT-Time']);
      const run = (ti.timers || []).find((t) => t.running);
      const today = (ti.history || []).filter((x) => new Date(x.bookedAt).toDateString() === new Date().toDateString());
      const mins = today.reduce((s, x) => s + (Number(x.minutes) || 0), 0);
      return card('zeiten', '#/zeiten', 'Time', hm(mins), 'heute gebucht', [run ? `Läuft: ${esc(run.ticket.number)} ${esc(run.ticket.subject || '')}` : 'Kein Timer läuft', (ti.timers || []).length ? plural(ti.timers.length, 'offener Timer', 'offene Timer') : null], run ? 'run' : '');
    })(),
  ];
  $('#home-areas').innerHTML = areas.join('');
  const nbs = $('#nav-security');
  if (nbs && sec) { nbs.hidden = !sec.exploited; nbs.textContent = sec.exploited; }

  // --- Braucht Aufmerksamkeit
  const items = [];
  for (const c of crit.slice(0, 6)) items.push({ sev: 'critical', tag: 'Kunde', text: `${c.name}: ${c.headline || 'kritisch'}`, href: `#/kunden/${encodeURIComponent(c.id)}` });
  for (const t of (sec?.top || []).filter((x) => x.exploited)) items.push({ sev: 'critical', tag: 'Security', text: `${t.vendor}: ${t.title} – aktiv ausgenutzt${t.customers ? `, ${plural(t.customers, 'Kunde', 'Kunden')} betroffen` : ''}`, href: '#/security' });
  const bkFailed = bk && bk.totals.lastNightFailed ? bk.customers.filter((c) => c.cells.find((x) => x.day === bk.totals.lastNight)?.status === 'failed') : [];
  for (const c of bkFailed.slice(0, 4)) items.push({ sev: 'critical', tag: 'Backup', text: `${c.name}: Sicherung letzte Nacht fehlgeschlagen`, href: '#/backups' });
  const nbb = $('#nav-backups');
  if (nbb && bk) { nbb.hidden = !bkFailed.length; nbb.textContent = bkFailed.length || ''; }
  for (const x of hi.filter((x) => !x.weclapp?.quotationNumber).slice(0, 3)) items.push({ sev: 'neutral', tag: 'Auftrag', text: `${x.customer.company || x.customer.name}: unterschrieben, aber noch nicht in weclapp`, href: '#/vertrieb' });
  if (f && !f.receivables?.error) for (const i of f.receivables.list.filter((x) => x.days > 0).slice(0, 3)) items.push({ sev: 'neutral', tag: 'Rechnung', text: `${i.number} ${i.customer}: ${eur(i.amount)} seit ${i.days} Tagen fällig`, href: '#/finanzen' });
  if (fu) {
    setFollowBadge(fu.totals);
    const me = String(state.me?.user?.id || '');
    const dueFu = fu.items.filter((x) => (x.dueState === 'overdue' || x.dueState === 'today') && (!x.responsibleId || x.responsibleId === me));
    for (const q of dueFu.slice(0, 4)) items.push({ sev: q.dueState === 'overdue' ? 'warning' : 'neutral', tag: 'Angebot', text: `${q.customer}: ${q.step || `Angebot ${q.number} nachfassen`} (${eur0(q.net)}${q.dueState === 'overdue' ? `, fällig seit ${fuDay(q.due)}` : ''})`, href: '#/angebote' });
    if (dueFu.length > 4) items.push({ sev: 'neutral', tag: 'Angebot', text: `+ ${plural(dueFu.length - 4, 'weiteres Angebot', 'weitere Angebote')} heute nachfassen`, href: '#/angebote' });
  } else if (d && !d.quotations?.error) for (const q of d.quotations.list.filter((q) => q.ageDays >= d.followUpDays).slice(0, 3)) items.push({ sev: 'neutral', tag: 'Angebot', text: `${q.number} ${q.customer}: ${eur(q.net)}, ${q.ageDays} Tage offen`, href: '#/angebote' });
  for (const c of warn.slice(0, Math.max(0, 8 - items.length))) items.push({ sev: 'warning', tag: 'Kunde', text: `${c.name}: ${c.headline || 'Warnung'}`, href: `#/kunden/${encodeURIComponent(c.id)}` });
  $('#att-count').textContent = items.length ? plural(items.length, 'Punkt', 'Punkte') : '';
  $('#attention').innerHTML = items.length
    ? `<ul class="att-list">${items.map((x) => `<li><a href="${x.href}">${chip(x.sev, x.tag)}<span>${esc(x.text)}</span></a></li>`).join('')}</ul>`
    : '<div class="banner ok" style="margin:0"><div><b>Alles erledigt</b>Gerade gibt es nichts, das sofort Aufmerksamkeit braucht.</div></div>';

  // --- Schnellzugriff
  const openMap = cm ? cm.customers.filter((c) => !c.current?.id).length : null;
  const quick = [
    ['#/angebot', 'Neues Angebot', 'Am Tablet beim Kunden kalkulieren und unterschreiben'],
    ['#/kunden', 'Kundenübersicht', 'Server und Firewalls aller Kunden'],
    ['#/security', 'Security', 'Sicherheitsmeldungen von Fortinet, Microsoft, Synology & Co.'],
    ['#/zeiten', 'Zeit erfassen', 'Timer auf ein weclapp-Ticket starten'],
    ['#/angebote', 'Angebote nachfassen', 'Wiedervorlage, nächster Schritt, gewonnen/verloren'],
    ['#/vertrieb', 'Vertrieb', 'Pipeline, Auftragseingang, Kennzahlen'],
    ...(fin ? [['#/finanzen', 'Finanzen', 'Liquidität, Forderungen, Umsatz – nur Geschäftsführung/Buchhaltung']] : []),
    ['#/zuordnung', 'Kundenzuordnung', openMap ? `${plural(openMap, 'Kunde', 'Kunden')} noch ohne weclapp-Verknüpfung` : 'Atera-Kunden mit weclapp verknüpfen'],
  ];
  $('#quick').innerHTML = quick.map(([href, t, sub]) => `<a class="quick-item" href="${href}"><b>${esc(t)}</b><span>${esc(sub)}</span></a>`).join('');
}

// =====================================================================
// Kunden & Geräte (Atera)
// =====================================================================
async function renderCustomers({ force = false } = {}) {
  const seq = navSeq;
  if (!state.overview || force) content.innerHTML = '<p class="loading">Lade Kundenübersicht aus Atera …</p>';
  try {
    state.overview = await api('/atera/overview' + (force ? '?refresh=1' : ''));
  } catch (e) {
    if (stale(seq)) return;
    content.innerHTML = `<div class="banner crit"><div><b>Atera nicht erreichbar</b>${esc(e.message)}</div></div>`;
    return;
  }
  if (stale(seq)) return;
  drawCustomers();
  clearInterval(pageTimer);
  pageTimer = setInterval(async () => {
    try { state.overview = await api('/atera/overview'); if (!stale(seq)) drawCustomers(true); } catch { /* nächster Versuch */ }
  }, 60000);
}

function drawCustomers(keepFocus = false) {
  const d = state.overview;
  const all = d.customers || [];
  const crit = all.filter((c) => c.status === 'critical');
  const warn = all.filter((c) => c.status === 'warning');
  const ok = all.filter((c) => c.status === 'ok');
  const srvTotal = all.reduce((s, c) => s + c.servers, 0);
  const srvUp = all.reduce((s, c) => s + c.servers - c.serversDown, 0);
  const staleTotal = all.reduce((s, c) => s + (c.staleServers || 0), 0);
  const fwTotal = all.reduce((s, c) => s + c.firewalls, 0);
  const fwDown = all.reduce((s, c) => s + c.firewallsDown, 0);
  const backups = all.reduce((s, c) => s + c.backupIssues, 0);
  const q = state.query.trim().toLowerCase();
  const match = (c) => !q || c.name.toLowerCase().includes(q) || (c.city || '').toLowerCase().includes(q);
  const f = state.filter;
  const problems = all.filter((c) => c.status !== 'ok' && (f === 'all' || f === 'problems' || c.status === f || (f === 'backup' && c.backupIssues)) && match(c));
  const fine = f === 'all' ? ok.filter(match) : [];
  const stale = d.updatedAt && Date.now() - d.updatedAt > 10 * 60000;
  const focusId = keepFocus && document.activeElement?.id;
  const selStart = document.activeElement?.selectionStart;

  content.innerHTML = `
    <div class="page-head">
      <div><div class="eyebrow">Atera · Kunden &amp; Geräte</div><h1>Kundenübersicht</h1></div>
      <div class="page-actions">
        <span class="stamp ${stale ? 'stale' : ''}">Stand: ${d.updatedAt ? ago(d.updatedAt) : '–'}</span>
        <a class="btn ghost" href="#/zuordnung">Kundenzuordnung weclapp</a>
        <button class="btn ghost" id="reload" type="button">Jetzt aktualisieren</button>
      </div>
    </div>
    ${d.error ? `<div class="banner ${all.length ? 'warn' : 'crit'}"><div><b>${all.length ? 'Letzte Aktualisierung fehlgeschlagen – angezeigt wird der letzte Stand' : 'Keine Daten von Atera'}</b>${esc(d.error)}</div></div>` : ''}
    <section class="kpis" aria-label="Kennzahlen">
      ${kpiBtn('critical', 'Kritisch', crit.length, 'Kunden mit akutem Problem', 'crit')}
      ${kpiBtn('warning', 'Warnung', warn.length, 'Kunden mit Hinweis', 'warn')}
      ${kpiBtn('all', 'Alles in Ordnung', ok.length, `von ${plural(all.length, 'Kunde', 'Kunden')}`)}
      <div class="kpi"><div class="label">Server online</div><div class="value">${nf(srvUp)} <span class="muted" style="font-size:16px">/ ${nf(srvTotal)}</span></div><div class="sub">${srvTotal ? Math.round((srvUp / srvTotal) * 100) : 0} % erreichbar${staleTotal ? ` · ${staleTotal} veraltet ausgeblendet` : ''}</div></div>
      <div class="kpi ${fwDown ? 'crit' : ''}"><div class="label">Firewalls nicht erreichbar</div><div class="value">${nf(fwDown)} <span class="muted" style="font-size:16px">/ ${nf(fwTotal)}</span></div><div class="sub">überwachte Firewalls</div></div>
      ${kpiBtn('backup', 'Backup-Probleme', backups, 'fehlgeschlagene Sicherungen', backups ? 'crit' : '')}
    </section>
    <div class="toolbar">
      <input id="cust-search" class="search" type="search" placeholder="Kunde oder Ort suchen …" value="${esc(state.query)}" aria-label="Kunde suchen">
      <div class="seg" role="group" aria-label="Filter">
        ${[['all', 'Alle'], ['problems', 'Nur Probleme']].map(([k, t]) => `<button type="button" data-filter="${k}" aria-pressed="${f === k || (k === 'problems' && ['critical', 'warning', 'backup'].includes(f))}">${t}</button>`).join('')}
      </div>
    </div>
    ${!all.length && !d.error ? '<div class="card empty">Atera hat keine Kunden geliefert.</div>' : ''}
    ${problems.length ? `<div class="tiles">${problems.map(tile).join('')}</div>` : ''}
    ${!problems.length && all.length && f !== 'all' ? '<div class="banner ok"><div><b>Kein Handlungsbedarf</b>Für diesen Filter gibt es gerade keine Probleme.</div></div>' : ''}
    ${!problems.length && all.length && f === 'all' && !q ? '<div class="banner ok"><div><b>Alles im grünen Bereich</b>Kein Kunde hat gerade ein Problem.</div></div>' : ''}
    ${fine.length ? `<h2 style="margin:26px 0 10px">Ohne Befund <span class="muted">(${fine.length})</span></h2><div class="tiles compact">${fine.map(tile).join('')}</div>` : ''}
    ${q && !problems.length && !fine.length ? '<p class="empty">Kein Kunde gefunden.</p>' : ''}
    ${(d.pauses || []).length ? `<div class="card" style="margin-top:26px"><div class="card-head"><h2>Pausierte Meldungen <span class="muted">(${d.pauses.length})</span></h2><span class="muted small">zählen nicht als kritisch oder Warnung</span></div>
      <div class="table-wrap"><table><tbody>${[...d.pauses].sort((a, b) => a.customerName.localeCompare(b.customerName, 'de')).map((p) => `<tr><td><a href="#/kunden/${encodeURIComponent(p.customerId)}">${esc(p.customerName)}</a>${p.type === 'device' ? ` · ${esc(p.name)}` : ' <span class="muted small">(ganzer Kunde)</span>'}</td><td>${esc(pauseUntil(p))}</td><td class="wrap muted">${esc(p.reason || '')}</td><td class="muted small">${esc(p.by)}, ${date(p.at)}</td><td class="num"><button class="btn small" type="button" data-unpause="${esc(p.key)}" data-name="${esc(p.type === 'device' ? p.name : p.customerName)}">Beenden</button></td></tr>`).join('')}</tbody></table></div></div>` : ''}
  `;
  $('#reload').onclick = () => renderCustomers({ force: true });
  $$('[data-unpause]').forEach((b) => (b.onclick = () => endPause(b.dataset.unpause, b.dataset.name, () => renderCustomers())));
  $('#cust-search').oninput = (e) => { state.query = e.target.value; drawCustomers(true); };
  $$('[data-filter]').forEach((b) => (b.onclick = () => { state.filter = b.dataset.filter; drawCustomers(); }));
  if (focusId) { const el = document.getElementById(focusId); el?.focus(); if (el && selStart != null) el.setSelectionRange(selStart, selStart); }
}

function kpiBtn(filter, label, value, sub, cls = '') {
  const pressed = state.filter === filter && filter !== 'all';
  return `<button type="button" class="kpi ${cls}" data-filter="${filter}" aria-pressed="${pressed}"><div class="label">${label}</div><div class="value">${nf(value)}</div><div class="sub">${sub}</div></button>`;
}

function tile(c) {
  const meta = [
    c.servers ? `<span><b>${c.servers - c.serversDown}</b>/${c.servers} Server online</span>` : '',
    c.firewalls ? `<span>Firewall <b>${c.firewallsDown ? 'nicht erreichbar' : 'ok'}</b></span>` : '',
    c.staleServers ? `<span>${c.staleServers} veraltet</span>` : '',
    c.counts.critical ? `<span><b>${c.counts.critical}</b> kritisch</span>` : '',
    c.counts.warning ? `<span><b>${c.counts.warning}</b> Warnung</span>` : '',
    !c.paused && c.pausedDevices ? `<span>${c.pausedDevices} pausiert</span>` : '',
  ].join('');
  return `<a class="tile ${c.status}" href="#/kunden/${encodeURIComponent(c.id)}" title="${esc(c.name)}">
    <div class="t-head"><span class="t-name">${esc(c.name)}</span>${c.paused ? chip('neutral', 'Pausiert') : c.status !== 'ok' ? chip(c.status, c.outage ? 'Ausfall?' : undefined) : ''}</div>
    ${c.status !== 'ok' ? `<div class="t-problem" title="${esc(c.headline)}">${esc(c.headline || '')}</div>` : ''}
    <div class="t-meta">${c.city ? `<span>${esc(c.city)}</span>` : ''}${meta}</div>
  </a>`;
}

// ---------- Kundendetail ----------
async function renderCustomer(id) {
  const seq = navSeq;
  content.innerHTML = '<p class="loading">Lade Kunde …</p>';
  let d;
  try { d = await api(`/atera/customers/${encodeURIComponent(id)}`); } catch (e) {
    if (stale(seq)) return;
    content.innerHTML = `<p><a href="#/kunden">← Zur Übersicht</a></p><div class="banner crit"><div><b>Kunde konnte nicht geladen werden</b>${esc(e.message)}</div></div>`;
    return;
  }
  if (stale(seq)) return;
  const c = d.customer;
  curDetail = d;
  const w = d.weclapp || {};
  const bad = c.devices.filter((x) => x.status !== 'ok' && !x.stale);
  const pausedDevs = c.devices.filter((x) => x.paused && x.pausedStatus !== 'ok' && !x.stale);
  const good = c.devices.filter((x) => x.status === 'ok' && !x.stale && !pausedDevs.includes(x));
  const staleDevs = c.devices.filter((x) => x.stale);
  const val = (sec, f) => (sec && !sec.error ? f(sec) : '–');
  content.innerHTML = `
    <p style="margin:0 0 10px"><a href="#/kunden">← Kundenübersicht</a></p>
    <div class="page-head">
      <div>
        <div class="eyebrow">Kunde${d.party?.number ? ` · ${esc(d.party.number)}` : ''}${c.city ? ` · ${esc(c.city)}` : ''}</div>
        <h1>${esc(c.name)} ${c.paused ? chip('neutral', 'Pausiert') : chip(c.status)}</h1>
      </div>
      <div class="page-actions">
        <span class="stamp">Stand: ${ago(d.updatedAt)}</span>
        <a class="btn ghost" href="${esc(c.url)}" target="_blank" rel="noopener">In Atera öffnen</a>
        ${c.paused ? '' : '<button class="btn ghost" type="button" data-pause-customer>Kunde pausieren</button>'}
        ${d.party ? '<button class="btn ghost" type="button" data-ticket-general>Ticket erstellen</button>' : ''}
        ${d.party ? `<button class="btn primary" id="to-offer" type="button">Angebot erstellen</button>` : ''}
      </div>
    </div>
    ${c.paused ? `<div class="banner info" style="justify-content:space-between;flex-wrap:wrap"><div><b>Meldungen pausiert</b>${esc(pauseText(c.paused))}${c.pausedStatus !== 'ok' ? ` · eigentlicher Zustand: ${c.pausedStatus === 'critical' ? 'kritisch' : 'Warnung'}` : ''}</div><button class="btn small" type="button" data-unpause="${esc(c.paused.key)}" data-name="${esc(c.name)}">Pause beenden</button></div>` : ''}
    ${c.problems.map((p, i) => `<div class="banner ${p.status === 'critical' ? 'crit' : 'warn'}" style="justify-content:space-between;flex-wrap:wrap"><div><b>${p.kind === 'outage' ? 'Möglicher Strom- oder Internetausfall' : esc(p.text)}</b>${p.kind === 'outage' ? esc(p.text.replace(/^[^:]+:\s*/, '')) + '. Kunden anrufen und Stromversorgung bzw. Internetanschluss prüfen lassen.' : ''}</div>${ticketBtn(null, p, i)}</div>`).join('')}
    ${!d.party ? `<div class="banner info"><div><b>Kein weclapp-Kunde zugeordnet</b>Unter <a href="#/zuordnung">Kundenzuordnung</a> verknüpfen (oder in Atera das Feld „weclapp-Kundennummer“ befüllen), dann erscheinen Tickets, Verträge und Angebote hier und es lassen sich Tickets anlegen.</div></div>` : ''}
    <section class="kpis">
      <div class="kpi"><div class="label">Server online</div><div class="value">${c.servers - c.serversDown}<span class="muted" style="font-size:16px"> / ${c.servers}</span></div><div class="sub">${c.firewalls ? `Firewall: ${c.firewallsDown ? 'nicht erreichbar' : 'erreichbar'}` : 'keine Firewall überwacht'}</div></div>
      <div class="kpi ${c.counts.critical ? 'crit' : c.counts.warning ? 'warn' : ''}"><div class="label">Handlungsbedarf</div><div class="value">${c.counts.critical + c.counts.warning}</div><div class="sub">${c.counts.critical} kritisch · ${c.counts.warning} Warnung</div></div>
      <div class="kpi"><div class="label">Offene Tickets · weclapp</div><div class="value">${val(w.tickets, (t) => t.count)}</div></div>
      <div class="kpi"><div class="label">Managed Services / Monat</div><div class="value">${val(w.contracts, (t) => eur0(t.monthly))}</div><div class="sub">${val(w.contracts, (t) => plural(t.count, 'aktiver Vertrag', 'aktive Verträge'))}</div></div>
      <div class="kpi"><div class="label">Offene Angebote</div><div class="value">${val(w.quotations, (t) => t.count)}</div><div class="sub">${val(w.quotations, (t) => eur0(t.net) + ' netto')}</div></div>
    </section>
    <div class="card">
      <div class="card-head"><h2>Server &amp; Firewalls</h2><span class="muted small">${plural(c.servers, 'Server', 'Server')} · ${plural(c.firewalls, 'Firewall', 'Firewalls')} · Probleme zuerst</span></div>
      ${!c.deviceCount ? '<p class="empty">Keine Server oder Firewalls in Atera.</p>' : ''}
      ${bad.length ? `<div class="devices">${bad.map((x, i) => device(x, i === 0)).join('')}</div>` : c.deviceCount ? `<div class="banner ok" style="margin:0"><div><b>${pausedDevs.length ? 'Keine aktiven Probleme' : 'Server und Firewalls in Ordnung'}</b>${pausedDevs.length ? 'Pausierte Meldungen siehe unten.' : ''}</div></div>` : ''}
      ${pausedDevs.length ? `<h3 class="muted" style="margin:16px 0 8px;font-size:14px">Pausiert (${pausedDevs.length})</h3><div class="devices">${pausedDevs.map((x) => device(x, false)).join('')}</div>` : ''}
      ${good.length ? `<details style="margin-top:10px"><summary class="btn ghost small" style="display:inline-flex">Unauffällige anzeigen (${good.length})</summary><div class="devices" style="margin-top:8px">${good.map((x) => device(x, false)).join('')}</div></details>` : ''}
      ${staleDevs.length ? `<details style="margin-top:10px"><summary class="btn ghost small" style="display:inline-flex">Veraltete Server (${staleDevs.length}) – lange offline, in Atera aufräumen</summary><div class="devices" style="margin-top:8px">${staleDevs.map((x) => device(x, false)).join('')}</div></details>` : ''}
    </div>
    ${d.party ? `<div class="grid-2" style="margin-top:18px">
      <div class="card"><div class="card-head"><h2>Offene Tickets</h2></div>${w.tickets?.error ? `<p class="empty">${esc(w.tickets.error)}</p>` : w.tickets?.items?.length ? `<table><tbody>${w.tickets.items.map((t) => `<tr><td class="muted" style="white-space:nowrap">${esc(t.number)}</td><td class="wrap">${esc(t.subject)}</td><td class="num muted small">${date(t.modified)}</td></tr>`).join('')}</tbody></table>` : '<p class="empty">Keine offenen Tickets.</p>'}</div>
      <div class="card"><div class="card-head"><h2>Offene Angebote</h2></div>${w.quotations?.error ? `<p class="empty">${esc(w.quotations.error)}</p>` : w.quotations?.items?.length ? `<table><tbody>${w.quotations.items.map((q) => `<tr><td class="muted">${esc(q.number)}</td><td>${date(q.date)}${q.followUp ? `<div class="small">${q.followUp.step ? `→ ${esc(q.followUp.step)}` : q.followUp.lastNote ? `<span class="muted">${esc(q.followUp.lastNote.text)}</span>` : ''}</div>` : ''}</td><td>${q.followUp ? fuDueChip(q.followUp) : ''}</td><td class="num">${eur(q.net)}${q.url ? `<div><a class="small" href="${esc(q.url)}" target="_blank" rel="noopener">weclapp ↗</a></div>` : ''}</td></tr>`).join('')}</tbody></table><p style="margin:8px 0 0"><a class="small" href="#/angebote">Zur Wiedervorlage →</a></p>` : '<p class="empty">Keine offenen Angebote.</p>'}</div>
    </div>` : ''}
  `;
  $$('[data-ticket]').forEach((b) => (b.onclick = () => {
    const [guid, idx] = b.dataset.ticket.split('|');
    const dev = guid === 'kunde' ? null : c.devices.find((x) => x.guid === guid);
    const prob = dev ? dev.problems[Number(idx)] : c.problems[Number(idx)];
    openTicketDialog(d, dev, prob);
  }));
  $('[data-ticket-general]')?.addEventListener('click', () => openTicketDialog(d, null, null));
  const again = () => renderCustomer(c.id);
  $('[data-pause-customer]')?.addEventListener('click', () => openPauseDialog({ type: 'customer', id: c.id, customerId: c.id, name: c.name }, again));
  $$('[data-pause]').forEach((b) => (b.onclick = () => { const x = c.devices.find((v) => v.guid === b.dataset.pause); openPauseDialog({ type: 'device', id: x.guid, customerId: c.id, name: x.name }, again); }));
  $$('[data-unpause]').forEach((b) => (b.onclick = () => endPause(b.dataset.unpause, b.dataset.name, again)));
  $('#to-offer')?.addEventListener('click', () => {
    prefillCustomer(d.party);
    location.hash = '#/angebot';
  });
}

// ---------- Ticket aus einem Problem ----------
let curDetail = null;
const problemKey = (dev, p) => `${dev?.guid || 'kunde'}|${p?.alertId || p?.kind || 'allgemein'}`;
function ticketBtn(dev, p, i) {
  if (!curDetail?.party) return '';
  const link = curDetail.ticketLinks?.[problemKey(dev, p)];
  if (link) return `<span class="chip neutral" title="${esc(link.subject)} – angelegt von ${esc(link.by)} am ${date(link.createdAt)}">Ticket ${esc(link.number)}</span>`;
  return `<button class="btn small" type="button" data-ticket="${esc(dev?.guid || 'kunde')}|${i}">Ticket erstellen</button>`;
}

async function openTicketDialog(d, dev, prob) {
  const c = d.customer;
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="tk-title"><p class="loading">Lade Ticket-Stammdaten aus weclapp …</p></div>';
  document.body.append(back);
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  back.addEventListener('click', (e) => { if (e.target === back) close(); });
  let meta, similar;
  try {
    [meta, similar] = await Promise.all([
      api('/atera-tickets/meta'),
      api(`/atera-tickets/similar?partyId=${encodeURIComponent(d.party.id)}&device=${encodeURIComponent(dev?.name || '')}`).then((r) => r.tickets).catch(() => []),
    ]);
  } catch (e) {
    back.querySelector('.modal').innerHTML = `<div class="banner crit"><div><b>weclapp nicht erreichbar</b>${esc(e.message)}</div></div><button class="btn" type="button" data-close>Schließen</button>`;
    back.querySelector('[data-close]').onclick = close;
    return;
  }
  const kindLabel = dev ? (dev.kind === 'firewall' ? 'Firewall' : 'Server') : '';
  const subject = (dev ? `${dev.name}: ${prob?.text || ''}` : prob ? prob.text : '').slice(0, 150);
  const lines = [
    `Kunde: ${c.name}`,
    dev ? `Gerät: ${dev.name} (${kindLabel}${dev.description ? `, ${dev.description}` : ''})` : null,
    prob ? `Problem: ${prob.text}` : null,
    prob?.since ? `Seit: ${dateTime(prob.since)}` : null,
    dev && dev.kind === 'server' ? `Zustand: ${dev.online ? 'online' : `offline seit ${dateTime(dev.lastSeen)}`}` : null,
    dev?.os ? `Betriebssystem: ${dev.os}` : null,
    dev?.ip ? `IP-Adresse: ${dev.ip}` : null,
    dev?.monitoring ? `Überwachung: ${dev.monitoring}` : null,
    dev?.url ? `Atera: ${dev.url}` : `Atera: ${c.url}`,
  ].filter(Boolean).join('\n');
  const prio = prob?.status === 'critical' ? meta.defaults.priorityCritical : meta.defaults.priorityWarning;
  const opt = (list, sel) => list.map((x) => `<option value="${esc(x.id)}" ${String(x.id) === String(sel) ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
  back.querySelector('.modal').innerHTML = `
    <h2 id="tk-title" style="margin-bottom:4px">Ticket erstellen</h2>
    <p class="muted" style="margin:0 0 14px">${esc(c.name)}${d.party.number ? ` · ${esc(d.party.number)}` : ''} · wird in weclapp angelegt</p>
    ${similar.length ? `<div class="banner warn"><div><b>Offene Tickets${dev ? ` zu ${esc(dev.name)}` : ''} vorhanden</b>${similar.slice(0, 5).map((t) => `${esc(t.number)} · ${esc(t.subject)}${t.status ? ` (${esc(t.status)})` : ''}`).join('<br>')}<br>Bitte prüfen, ob das Problem dort schon bearbeitet wird.</div></div>` : ''}
    <form id="tk-form">
      <div class="field"><label for="tk-subject">Betreff</label><input id="tk-subject" maxlength="150" required value="${esc(subject)}"></div>
      <div class="field"><label for="tk-desc">Beschreibung</label><textarea id="tk-desc" rows="8">${esc(lines)}</textarea></div>
      <div class="grid-2" style="gap:0 14px">
        <div class="field"><label for="tk-prio">Priorität</label><select id="tk-prio">${opt(meta.priorities, prio)}</select></div>
        <div class="field"><label for="tk-user">Bearbeiter</label><select id="tk-user"><option value="">– niemand –</option>${opt(meta.users, meta.defaults.assignedUserId)}</select></div>
        <div class="field"><label for="tk-status">Status</label><select id="tk-status">${opt(meta.statuses, meta.defaults.statusId)}</select></div>
        <div class="field"><label for="tk-channel">Kanal</label><select id="tk-channel">${opt(meta.channels, meta.defaults.channelId)}</select></div>
      </div>
      <label class="check"><input type="checkbox" id="tk-notify"><span>Kunden per E-Mail über das neue Ticket informieren (weclapp-Vorlage)</span></label>
      <p id="tk-error" class="error" role="alert" hidden></p>
      <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap"><button class="btn ghost" type="button" data-close>Abbrechen</button><button class="btn primary" type="submit" id="tk-submit">Ticket anlegen</button></div>
    </form>`;
  back.querySelector('[data-close]').onclick = close;
  back.querySelector('#tk-subject').focus();
  back.querySelector('#tk-form').onsubmit = async (e) => {
    e.preventDefault();
    const btn = back.querySelector('#tk-submit');
    const err = back.querySelector('#tk-error');
    btn.disabled = true; btn.textContent = 'Wird angelegt …'; err.hidden = true;
    try {
      const t = await api('/atera-tickets', { method: 'POST', body: {
        partyId: d.party.id,
        subject: back.querySelector('#tk-subject').value,
        description: back.querySelector('#tk-desc').value,
        priorityId: back.querySelector('#tk-prio').value,
        assignedUserId: back.querySelector('#tk-user').value,
        statusId: back.querySelector('#tk-status').value,
        channelId: back.querySelector('#tk-channel').value,
        notifyCustomer: back.querySelector('#tk-notify').checked,
        source: { customerId: c.id, deviceGuid: dev?.guid || null, alertId: prob?.alertId || null, kind: prob?.kind || null },
      } });
      close();
      toast(`Ticket ${t.number} angelegt`);
      renderCustomer(c.id);
    } catch (ex) {
      err.textContent = ex.message; err.hidden = false;
      btn.disabled = false; btn.textContent = 'Ticket anlegen';
    }
  };
}

// ---------- Meldungen pausieren (Kunde oder Gerät) ----------
const pauseUntil = (p) => (p.untilOk ? 'bis behoben' : p.until ? `bis ${dateTime(p.until)}` : 'unbefristet');
const pauseText = (p) => `Pausiert ${pauseUntil(p)} · ${p.by || ''}${p.reason ? ` · „${p.reason}“` : ''}`;
function openPauseDialog({ type, id, customerId, name }, onDone) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="pz-title" style="max-width:480px">
    <h2 id="pz-title" style="margin-bottom:4px">Meldungen pausieren</h2>
    <p class="muted" style="margin:0 0 14px">${type === 'customer' ? 'Kunde' : 'Gerät'} <b>${esc(name)}</b>${type === 'customer' ? ' mit allen Geräten' : ''}. Probleme bleiben grau sichtbar, zählen aber nicht als kritisch oder Warnung und erscheinen nicht auf der Startseite.</p>
    <form id="pz-form">
      <div class="field"><label for="pz-dur">Dauer</label><select id="pz-dur">
        <option value="ok">bis das Problem behoben ist (endet automatisch)</option>
        <option value="4h">4 Stunden</option><option value="1d">1 Tag</option><option value="3d">3 Tage</option>
        <option value="7d">1 Woche</option><option value="30d">1 Monat</option><option value="forever">unbefristet (bis ich die Pause beende)</option>
      </select></div>
      <div class="field"><label for="pz-reason">Grund</label><input id="pz-reason" maxlength="300" placeholder="z. B. Server wird getauscht, Kunde informiert, Wartungsfenster …"></div>
      <p id="pz-error" class="error" role="alert" hidden></p>
      <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap"><button class="btn ghost" type="button" data-close>Abbrechen</button><button class="btn primary" type="submit">Pausieren</button></div>
    </form></div>`;
  document.body.append(back);
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  back.addEventListener('click', (e) => { if (e.target === back) close(); });
  back.querySelector('[data-close]').onclick = close;
  back.querySelector('#pz-reason').focus();
  back.querySelector('#pz-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api('/atera/pauses', { method: 'PUT', body: { type, id, customerId, duration: back.querySelector('#pz-dur').value, reason: back.querySelector('#pz-reason').value } });
      close(); toast(`${name} pausiert`); state.overview = null; onDone?.();
    } catch (ex) { const el = back.querySelector('#pz-error'); el.textContent = ex.message; el.hidden = false; }
  };
}
async function endPause(key, name, onDone) {
  try { await api(`/atera/pauses/${encodeURIComponent(key)}`, { method: 'DELETE' }); toast(`Pause für ${name} beendet`); state.overview = null; onDone?.(); } catch (e) { toast(e.message, true); }
}

const KIND = { server: 'Server', firewall: 'Firewall', workstation: 'Arbeitsplatz', other: 'Gerät' };
const seenText = (x) => (x.online === null ? `${esc(x.monitoring || '')}-Überwachung` : x.online ? 'online' : x.kind === 'firewall' ? 'nicht erreichbar' : `offline · ${ago(x.lastSeen)}`);
const PKIND = { offline: 'Offline', backup: 'Backup', disk: 'Speicher', alert: 'Alert' };
function device(x, open) {
  const pp0 = x.paused ? x.pausedProblems : x.problems;
  const p = pp0[0];
  const ownPause = x.paused?.type === 'device';
  return `<details class="device ${x.paused ? 'paused' : ''}" ${open ? 'open' : ''}>
    <summary>
      <span>${x.stale ? chip('neutral', 'Veraltet') : x.paused ? chip('neutral', 'Pausiert') : chip(x.status)}</span>
      <span><span class="d-name">${esc(x.name)}</span><br><span class="d-kind">${KIND[x.kind] || 'Gerät'}${x.description ? ` · ${esc(x.description)}` : ''}</span></span>
      <span class="d-problem">${x.stale ? `<span class="muted">${esc(x.staleText)}</span>` : p ? `<span class="${x.paused ? 'muted' : ''}">${esc(p.text)}</span>` + (pp0.length > 1 ? ` <span class="muted">(+${pp0.length - 1})</span>` : '') : '<span class="muted">Keine Auffälligkeiten</span>'}</span>
      <span class="d-seen">${seenText(x)}</span>
    </summary>
    <div class="device-body">
      ${x.paused ? `<div class="pause-note"><span>${esc(pauseText(x.paused))}${ownPause ? '' : ' (ganzer Kunde)'}</span>${ownPause ? `<button class="btn small" type="button" data-unpause="${esc(x.paused.key)}" data-name="${esc(x.name)}">Pause beenden</button>` : ''}</div>` : ''}
      ${pp0.length ? `<ul class="problem-list ${x.paused ? 'muted' : ''}">${pp0.map((pp, i) => `<li>${chip(x.paused ? 'neutral' : pp.status, PKIND[pp.kind] || 'Alert')} <span>${esc(pp.text)}</span>${pp.since ? `<span class="muted small">seit ${dateTime(pp.since)}</span>` : ''}${x.paused ? '' : ticketBtn(x, pp, i)}</li>`).join('')}</ul>` : ''}
      ${!x.paused && !x.stale ? `<div style="margin-bottom:8px"><button class="btn small ghost" type="button" data-pause="${esc(x.guid)}">Meldungen pausieren</button></div>` : ''}
      ${x.kind === 'firewall' ? `<dl class="facts">
        <div><dt>Überwachung</dt><dd>${esc(x.monitoring || '–')}</dd></div>
        <div><dt>Status</dt><dd>${x.online === null ? 'nur über Alerts (kein Online-Status)' : x.online ? 'erreichbar' : 'nicht erreichbar'}</dd></div>
        <div><dt>Details</dt><dd>${esc(x.description || '–')}</dd></div>
      </dl>
      <div><a class="btn small" href="${esc(x.url)}" target="_blank" rel="noopener">In Atera öffnen</a></div>` : `<dl class="facts">
        <div><dt>Betriebssystem</dt><dd>${esc(x.os || '–')}</dd></div>
        <div><dt>Angemeldet</dt><dd>${esc(x.user || '–')}</dd></div>
        <div><dt>IP-Adresse</dt><dd>${esc(x.ip || '–')}</dd></div>
        <div><dt>Zuletzt online</dt><dd>${x.online ? 'jetzt' : dateTime(x.lastSeen)}</dd></div>
        <div><dt>Letzter Neustart</dt><dd>${dateTime(x.lastReboot)}</dd></div>
        <div><dt>Prozessor / RAM</dt><dd>${esc(x.cpu || '–')}${x.memoryMb ? ` · ${Math.round(x.memoryMb / 1024)} GB` : ''}</dd></div>
        ${x.disks.map((dk) => `<div><dt>Laufwerk ${esc(dk.drive || '')}</dt><dd>${dk.freePct} % frei von ${nf(dk.totalGb)} GB<span class="bar ${dk.freePct < 5 ? 'crit' : dk.freePct < 10 ? 'warn' : ''}"><i style="width:${100 - dk.freePct}%"></i></span></dd></div>`).join('')}
      </dl>
      <div><a class="btn small" href="${esc(x.url)}" target="_blank" rel="noopener">In Atera öffnen / Fernwartung</a></div>`}
    </div>
  </details>`;
}

// =====================================================================
// Kundenzuordnung Atera -> weclapp
// =====================================================================
const MATCHED = { cockpit: 'im Cockpit zugeordnet', 'atera-feld': 'über Atera-Feld', name: 'gleicher Name' };
let cmap = { data: null, searchFor: null, results: [], filter: 'open' };

async function renderCustomerMap() {
  const seq = navSeq;
  content.innerHTML = '<p class="loading">Lade Atera- und weclapp-Kunden …</p>';
  try { cmap.data = await api('/customer-map'); } catch (e) {
    if (stale(seq)) return;
    content.innerHTML = `<div class="banner crit"><div><b>Kundenzuordnung nicht verfügbar</b>${esc(e.message)}</div></div>`;
    return;
  }
  if (stale(seq)) return;
  drawCustomerMap();
}

function drawCustomerMap() {
  const all = cmap.data.customers;
  const open = all.filter((c) => !c.current?.id);
  const sure = open.filter((c) => c.suggestions[0]?.score >= 0.85);
  const list = cmap.filter === 'open' ? open : all;
  const row = (c) => {
    const cur = c.current;
    const sg = c.suggestions;
    return `<div class="card" style="padding:14px 16px;margin-bottom:10px">
      <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start">
        <div style="min-width:0"><b>${esc(c.name)}</b> ${chip(c.status)}<div class="muted small">Atera-Kunde ${esc(c.ateraId)}</div></div>
        <div style="text-align:right">${cur?.id ? `<b>${esc(cur.name)}</b><div class="muted small">${esc(cur.number || '')} · ${MATCHED[cur.matchedBy] || ''}</div>` : cur?.matchedBy === 'atera-feld-fehlt' ? `<span class="chip warning">Atera-Nummer ${esc(cur.number)} nicht in weclapp</span>` : '<span class="chip neutral">nicht zugeordnet</span>'}</div>
      </div>
      ${!cur?.id && sg.length ? `<div style="display:grid;gap:6px;margin-top:10px">${sg.map((p) => `<div style="display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap;background:var(--surface-2);border-radius:6px;padding:6px 10px"><span>Vorschlag: <b>${esc(p.name)}</b> <span class="muted small">${esc(p.number || '')} · ${Math.round(p.score * 100)} %</span></span><button class="btn small primary" type="button" data-cm-set="${esc(c.ateraId)}" data-party="${esc(p.id)}">Übernehmen</button></div>`).join('')}</div>` : ''}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
        <button class="btn small ghost" type="button" data-cm-search="${esc(c.ateraId)}">${cur?.id ? 'Anderen weclapp-Kunden wählen' : 'weclapp-Kunden suchen'}</button>
        ${cur?.matchedBy === 'cockpit' ? `<button class="btn small ghost" type="button" data-cm-set="${esc(c.ateraId)}" data-party="">Zuordnung lösen</button>` : ''}
      </div>
      ${cmap.searchFor === c.ateraId ? `<div style="margin-top:10px"><input id="cm-q" class="search" style="max-width:none;width:100%" type="search" placeholder="Name oder Kundennummer in weclapp …" autocomplete="off"><div id="cm-results" style="display:grid;gap:6px;margin-top:8px"></div></div>` : ''}
    </div>`;
  };
  content.innerHTML = `
    <p style="margin:0 0 10px"><a href="#/kunden">← Kundenübersicht</a></p>
    <div class="page-head"><div><div class="eyebrow">Atera → weclapp</div><h1>Kundenzuordnung</h1></div>
      <div class="page-actions">${sure.length ? `<button class="btn primary" type="button" id="cm-all">${sure.length} sichere Vorschläge übernehmen (≥ 85 %)</button>` : ''}</div></div>
    <div class="banner info"><div><b>${all.length - open.length} von ${all.length} Kunden zugeordnet</b>Die Zuordnung verbindet einen Atera-Kunden mit seinem weclapp-Kunden – für Tickets, Verträge, offene Angebote und „Ticket erstellen“. Gespeichert im Cockpit; ein in Atera befülltes Feld „weclapp-Kundennummer“ wird ebenfalls erkannt. ${cmap.data.partyCount} weclapp-Kunden geladen.</div></div>
    <div class="toolbar"><div class="seg" role="group" aria-label="Filter">${[['open', `Offen (${open.length})`], ['all', `Alle (${all.length})`]].map(([k, t]) => `<button type="button" data-cm-filter="${k}" aria-pressed="${cmap.filter === k}">${t}</button>`).join('')}</div></div>
    ${list.length ? list.map(row).join('') : '<div class="banner ok"><div><b>Alle Kunden sind zugeordnet</b></div></div>'}`;
  $$('[data-cm-filter]').forEach((b) => (b.onclick = () => { cmap.filter = b.dataset.cmFilter; drawCustomerMap(); }));
  $$('[data-cm-search]').forEach((b) => (b.onclick = () => { cmap.searchFor = cmap.searchFor === b.dataset.cmSearch ? null : b.dataset.cmSearch; drawCustomerMap(); }));
  $$('[data-cm-set]').forEach((b) => (b.onclick = () => setCustomerMap(b.dataset.cmSet, b.dataset.party)));
  $('#cm-all')?.addEventListener('click', async () => {
    for (const c of sure) await api(`/customer-map/${encodeURIComponent(c.ateraId)}`, { method: 'PUT', body: { partyId: c.suggestions[0].id } }).catch((e) => toast(`${c.name}: ${e.message}`, true));
    toast(`${sure.length} Kunden zugeordnet`);
    renderCustomerMap();
  });
  const q = $('#cm-q');
  if (q) {
    q.focus();
    let t;
    q.oninput = () => { clearTimeout(t); t = setTimeout(async () => {
      const { parties } = await api('/customer-map/search?q=' + encodeURIComponent(q.value)).catch(() => ({ parties: [] }));
      $('#cm-results').innerHTML = parties.map((p) => `<button class="btn ghost" style="justify-content:space-between" type="button" data-cm-pick="${esc(p.id)}"><span>${esc(p.name)}</span><span class="muted small">${esc(p.number || '')}</span></button>`).join('') || '<p class="muted">Kein Treffer.</p>';
      $$('[data-cm-pick]').forEach((b) => (b.onclick = () => setCustomerMap(cmap.searchFor, b.dataset.cmPick)));
    }, 250); };
  }
}

async function setCustomerMap(ateraId, partyId) {
  try {
    await api(`/customer-map/${encodeURIComponent(ateraId)}`, { method: 'PUT', body: { partyId: partyId || null } });
    cmap.searchFor = null;
    const y = window.scrollY;
    await renderCustomerMap();
    window.scrollTo(0, y);
  } catch (e) { toast(e.message, true); }
}

// =====================================================================
// Vertrieb (weclapp) – Rechnungen und Zahlungen nur unter Finanzen
// =====================================================================
async function renderDashboard() {
  const seq = navSeq;
  content.innerHTML = '<p class="loading">Lade Zahlen aus weclapp …</p>';
  let d, hist;
  try {
    [d, hist] = await Promise.all([api('/dashboard'), api('/offer/history').catch(() => ({ offers: [] }))]);
  } catch (e) {
    if (stale(seq)) return;
    content.innerHTML = `<div class="banner crit"><div><b>weclapp nicht erreichbar</b>${esc(e.message)}</div></div>`;
    return;
  }
  if (stale(seq)) return;
  const err = (s) => s && s.error;
  const v = (s, f) => (err(s) ? '–' : f(s));
  const errSub = (s) => (err(s) ? `<div class="sub">${esc(s.error)}</div>` : '');
  const q = d.quotations;
  const maxIntake = Array.isArray(d.intake) ? Math.max(...d.intake.map((m) => m.net), 1) : 1;
  content.innerHTML = `
    <div class="page-head">
      <div><div class="eyebrow">weclapp · Angebote, Pipeline, Aufträge</div><h1>Vertrieb</h1></div>
      <div class="page-actions"><span class="stamp">Stand: ${dateTime(d.generatedAt)}</span><a class="btn primary" href="#/angebot">Neues Angebot am Tablet</a></div>
    </div>
    <section class="kpis">
      <div class="kpi"><div class="label">Offene Angebote</div><div class="value">${v(q, (x) => eur0(x.net))}</div><div class="sub">${v(q, (x) => plural(x.count, 'Angebot', 'Angebote'))}</div>${errSub(q)}</div>
      <div class="kpi"><div class="label">Nachfassen (älter ${d.followUpDays} Tage)</div><div class="value">${v(q, (x) => x.followUpCount)}</div><div class="sub">${v(q, (x) => eur0(x.followUpNet) + ' netto')}</div></div>
      <div class="kpi"><div class="label">Angenommen diesen Monat</div><div class="value">${v(d.accepted, (x) => eur0(x.net))}</div><div class="sub">${v(d.accepted, (x) => plural(x.count, 'Angebot', 'Angebote') + (x.lateCount ? ` · ohne ${x.lateCount} nachträglich angenommene` : ''))}</div>${errSub(d.accepted)}</div>
      <div class="kpi"><div class="label">Managed Services / Monat</div><div class="value">${v(d.contracts, (x) => eur0(x.monthly))}</div><div class="sub">${v(d.contracts, (x) => plural(x.count, 'aktiver Vertrag', 'aktive Verträge'))}</div>${errSub(d.contracts)}</div>
      <div class="kpi"><div class="label">Offene Aufträge</div><div class="value">${v(d.orders, (x) => eur0(x.net))}</div><div class="sub">${v(d.orders, (x) => plural(x.count, 'Auftrag', 'Aufträge'))}</div>${errSub(d.orders)}</div>
      <div class="kpi"><div class="label">Offene Tickets</div><div class="value">${v(d.tickets, (x) => x.open)}</div>${errSub(d.tickets)}</div>
      <div class="kpi"><div class="label">Meine Zeit diesen Monat</div><div class="value">${v(d.myTime, (x) => hm(x.minutes))}</div><div class="sub">${v(d.myTime, (x) => `davon verrechenbar ${hm(x.billableMinutes)}`)}</div>${errSub(d.myTime)}</div>
    </section>
    <div class="grid-2">
      <div class="card">
        <div class="card-head"><h2>Auftragseingang</h2><span class="muted small">netto, letzte 6 Monate</span></div>
        ${Array.isArray(d.intake) ? `<div class="chart" role="img" aria-label="Auftragseingang der letzten 6 Monate">${d.intake.map((m, i) => `<div class="col ${i === d.intake.length - 1 ? 'current' : ''}"><span class="cv">${eur0(m.net)}</span><div class="colbar" style="height:${Math.round((m.net / maxIntake) * 120)}px" title="${esc(m.label)} ${m.year}: ${eur0(m.net)}"></div><span class="cl">${esc(m.label)}</span></div>`).join('')}</div>` : `<p class="empty">${esc(d.intake?.error || 'Keine Daten')}</p>`}
      </div>
      <div class="card">
        <div class="card-head"><h2>Am Tablet unterschrieben</h2><a href="#/angebot" class="small">Angebotsboard öffnen</a></div>
        ${hist.offers.length ? `<div class="table-wrap"><table><thead><tr><th>Kunde</th><th>Datum</th><th class="num">Monatlich</th><th>weclapp</th><th></th></tr></thead><tbody>${hist.offers.slice(0, 8).map((o) => `<tr>
          <td class="wrap">${esc(o.customer.company || o.customer.name)}<div class="muted small">${esc(o.signer.name)}</div></td>
          <td>${date(o.signedAt)}</td>
          <td class="num">${eur(o.totals.monthly ?? o.totals.monthlyNet)}</td>
          <td>${o.weclapp?.quotationNumber ? `<span class="small">Ang. ${esc(o.weclapp.quotationNumber)}${o.weclapp.salesOrderNumber ? `<br>Auftr. ${esc(o.weclapp.salesOrderNumber)}` : ''}</span>` : `<button class="btn small" data-retry="${esc(o.id)}" type="button">Erneut senden</button>`}</td>
          <td><a class="small" href="/api/offer/${encodeURIComponent(o.id)}/pdf" target="_blank" rel="noopener">PDF</a></td>
        </tr>`).join('')}</tbody></table></div>` : '<p class="empty">Noch keine Aufträge über das Angebotsboard.</p>'}
      </div>
    </div>
    <div class="grid-2" style="margin-top:18px">
      <div class="card">
        <div class="card-head"><h2>Angebote nachfassen</h2><a class="small" href="#/angebote">Wiedervorlage öffnen →</a></div>
        ${err(q) ? `<p class="empty">${esc(q.error)}</p>` : q.list.length ? `<div class="table-wrap"><table><thead><tr><th>Nr.</th><th>Kunde</th><th>Alter</th><th class="num">Netto</th></tr></thead><tbody>${q.list.map((x) => `<tr><td class="muted">${esc(x.number)}</td><td class="wrap">${esc(x.customer)}</td><td>${x.ageDays >= d.followUpDays ? chip('neutral', `${x.ageDays} Tage`) : `<span class="muted">${x.ageDays} Tage</span>`}</td><td class="num">${eur(x.net)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Keine offenen Angebote.</p>'}
      </div>
      <div class="card">
        <div class="card-head"><h2>Größte offene Angebote</h2><span class="muted small">netto</span></div>
        ${err(q) ? `<p class="empty">${esc(q.error)}</p>` : q.list.length ? `<div class="table-wrap"><table><thead><tr><th>Nr.</th><th>Kunde</th><th>Datum</th><th class="num">Netto</th></tr></thead><tbody>${[...q.list].sort((a, b) => b.net - a.net).slice(0, 8).map((x) => `<tr><td class="muted">${esc(x.number)}</td><td class="wrap">${esc(x.customer)}</td><td>${date(x.date)}</td><td class="num">${eur(x.net)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Keine offenen Angebote.</p>'}
      </div>
    </div>
  `;
  $$('[data-retry]').forEach((b) => (b.onclick = async () => {
    b.disabled = true;
    try { const r = await api(`/offer/${encodeURIComponent(b.dataset.retry)}/retry`, { method: 'POST' }); toast(r.weclapp?.quotationNumber ? `In weclapp angelegt: Angebot ${r.weclapp.quotationNumber}` : 'weclapp hat wieder nicht angenommen'); renderDashboard(); } catch (e) { toast(e.message, true); b.disabled = false; }
  }));
}

// =====================================================================
// Finanzen – Geschäftsführung & Buchhaltung (nur Entra-Gruppe)
// =====================================================================
function lineChart(points, h = 160) {
  if (!points?.length) return '<p class="empty">Keine Buchungen.</p>';
  const w = 600, pad = 6, vals = points.map((p) => p.balance);
  const lo = Math.min(...vals), hi = Math.max(...vals), span = Math.max(hi - lo, 1);
  const min = lo - span * 0.08, max = hi + span * 0.08; // auf den tatsächlichen Bereich skalieren
  const x = (i) => pad + (i / (points.length - 1)) * (w - 2 * pad);
  const y = (v) => pad + (1 - (v - min) / (max - min || 1)) * (h - 2 * pad);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.balance).toFixed(1)}`).join(' ');
  const zero = min < 0 && max > 0 ? `<line x1="0" x2="${w}" y1="${y(0)}" y2="${y(0)}" class="lc-zero"/>` : '';
  return `<svg class="linechart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="Kontostand der letzten 90 Tage">${zero}<path d="${d} L${x(points.length - 1)},${h} L${x(0)},${h} Z" class="lc-area"/><path d="${d}" class="lc-line"/></svg>
    <div class="lc-axis"><span>${date(points[0].date)}</span><span>min ${eur0(lo)} · max ${eur0(hi)}</span><span>heute</span></div>`;
}
function pairChart(months, label) {
  const max = Math.max(1, ...months.flatMap((m) => [m.current, m.previous]));
  return `<div class="pairchart" role="img" aria-label="${esc(label)}">${months.map((m) => `<div class="pc-col ${m.future ? 'future' : ''}" title="${esc(m.month)}: ${eur0(m.current)} (Vorjahr ${eur0(m.previous)})">
    <div class="pc-bars"><i class="prev" style="height:${Math.max(0, (m.previous / max) * 100)}%"></i><i class="cur" style="height:${Math.max(0, (m.current / max) * 100)}%"></i></div><span>${esc(m.month)}</span></div>`).join('')}</div>
    <div class="pc-legend"><span><i class="cur"></i>${new Date().getFullYear()}</span><span><i class="prev"></i>${new Date().getFullYear() - 1}</span></div>`;
}
// Filter der Finanzseite (Forderungen nach Alter, Eingangsrechnungen nach Fälligkeit)
const finState = { age: 'overdue', pay: null };
const docLink = (x) => (x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener" title="In weclapp öffnen">${esc(x.number || '–')} ↗</a>` : esc(x.number || ''));
const PAY_STATUS = { OPEN: 'offen', UNKNOWN: 'unbekannt' };
const pct = (a, b) => (b ? `${a >= b ? '+' : '−'}${Math.abs(Math.round(((a - b) / Math.abs(b)) * 100))} % zum Vorjahr` : 'kein Vorjahreswert');

async function renderFinance() {
  const seq = navSeq;
  if (!state.me?.roles?.finance) {
    content.innerHTML = '<div class="banner info"><div><b>Kein Zugriff auf Finanzen</b>Dieser Bereich ist der Geschäftsführung und Buchhaltung vorbehalten (Entra-Gruppe „SIT-Cockpit Finanzen“).</div></div>';
    return;
  }
  content.innerHTML = '<p class="loading">Lade Finanzdaten aus weclapp …</p>';
  let f;
  try { f = await api('/finance'); } catch (e) {
    if (stale(seq)) return;
    content.innerHTML = `<div class="banner crit"><div><b>Finanzdaten nicht verfügbar</b>${esc(e.message)}</div></div>`;
    return;
  }
  if (stale(seq)) return;
  const err = (s) => s && s.error;
  const v = (s, fn) => (err(s) || !s ? '–' : fn(s));
  const errSub = (s) => (err(s) ? `<div class="sub">${esc(s.error)}</div>` : '');
  const b = f.bank, r = f.receivables, p = f.payables;
  const lastSync = !err(b) && b.accounts.length ? Math.min(...b.accounts.map((a) => a.lastSync || Infinity)) : null;
  content.innerHTML = `
    <div class="page-head"><div><div class="eyebrow">Geschäftsführung &amp; Buchhaltung · nur Gruppe Finanzen</div><h1>Finanzen</h1></div>
      <div class="page-actions">${financeTabs('')}<span class="stamp">Stand: ${dateTime(f.generatedAt)}</span></div></div>
    ${!err(b) && (b.stale || b.accounts.some((a) => a.failure)) ? `<div class="banner warn"><div><b>Bankdaten nicht aktuell</b>${b.accounts.some((a) => a.failure) ? 'Bei mindestens einem Konto meldet weclapp einen Verbindungsfehler. ' : ''}Letzte Synchronisation ${lastSync && lastSync !== Infinity ? dateTime(lastSync) : 'unbekannt'} – Kontostände in weclapp aktualisieren.</div></div>` : ''}
    <section class="kpis">
      <div class="kpi"><div class="label">Kontostand gesamt</div><div class="value">${v(b, (x) => eur0(x.balance))}</div><div class="sub">${v(b, (x) => `${plural(x.accounts.length, 'Konto', 'Konten')}${x.creditLine ? ` · Rahmen ${eur0(x.creditLine)}` : ''}`)}</div>${errSub(b)}</div>
      <div class="kpi"><div class="label">Forderungen offen</div><div class="value">${v(r, (x) => eur0(x.total))}</div><div class="sub">${v(r, (x) => `davon überfällig ${eur0(x.overdue)}`)}</div>${errSub(r)}</div>
      ${!err(p) && p.reconciled === false
        ? `<div class="kpi"><div class="label">Eingangsrechnungen 30 Tage</div><div class="value">${eur0(p.recent.amount)}</div><div class="sub">${plural(p.recent.count, 'Rechnung', 'Rechnungen')} · ohne Zahlungsabgleich in weclapp</div></div>`
        : `<div class="kpi"><div class="label">Eingangsrechnungen offen</div><div class="value">${v(p, (x) => eur0(x.total - (x.stale?.amount || 0)))}</div><div class="sub">${v(p, (x) => (x.stale?.count ? `ohne ${eur0(x.stale.amount)} älter als ${x.stale.days} Tage (nicht abgeglichen)` : `${eur0(x.due7)} in 7 Tagen · ${eur0(x.overdue)} überfällig`))}</div>${errSub(p)}</div>`}
      <div class="kpi"><div class="label">Umsatz seit Jahresbeginn</div><div class="value">${v(f.revenue, (x) => eur0(x.ytd))}</div><div class="sub">${v(f.revenue, (x) => pct(x.ytd, x.ytdPrev))}</div>${errSub(f.revenue)}</div>
      <div class="kpi"><div class="label">Ergebnis-Näherung YTD</div><div class="value">${f.result ? eur0(f.result.ytd) : '–'}</div><div class="sub">${f.result ? `Umsatz − Eingangsrechnungen · Vorjahr ${eur0(f.result.ytdPrev)}` : ''}</div></div>
      <div class="kpi"><div class="label">USt-Zahllast ${f.vat ? esc(f.vat.monthLabel) : ''}</div><div class="value">${f.vat ? eur0(f.vat.month) : '–'}</div><div class="sub">${f.vat ? `${esc(f.vat.prevMonthLabel)}: ${eur0(f.vat.prevMonth)} · vorläufig` : ''}</div></div>
      <a class="kpi kpi-link" href="#/finanzen/vertraege"><div class="label">Managed Services / Monat</div><div class="value">${v(f.mrr, (x) => eur0(x.monthly))}</div><div class="sub">${v(f.mrr, (x) => plural(x.count, 'aktiver Vertrag', 'aktive Verträge'))} · Rentabilität ansehen</div>${errSub(f.mrr)}</a>
    </section>
    <div class="grid-2">
      <div class="card"><div class="card-head"><h2>Liquidität</h2><span class="muted small">Kontostand der letzten 90 Tage</span></div>
        ${err(b) ? `<p class="empty">${esc(b.error)}</p>` : `${b.trend ? lineChart(b.trend) : `<p class="empty">${esc(b.trendError || 'Kein Verlauf')}</p>`}
        ${b.in90 != null ? `<p class="muted small" style="margin:6px 0 0">90 Tage: Eingänge ${eur0(b.in90)} · Ausgänge ${eur0(b.out90)}</p>` : ''}
        <table style="margin-top:12px"><tbody>${b.accounts.map((a) => `<tr><td class="wrap"><b>${esc(a.name)}</b> <span class="muted small">${esc(a.iban)}</span>${a.failure ? ' <span class="chip neutral">Verbindungsfehler</span>' : ''}<div class="muted small">Sync ${a.lastSync ? dateTime(a.lastSync) : '–'}</div></td><td class="num">${eur(a.balance)}</td></tr>`).join('')}</tbody></table>`}
      </div>
      <div class="card"><div class="card-head"><h2>Liquiditätsvorschau</h2><span class="muted small">aus den Bankbewegungen</span></div>
        ${f.forecast && f.forecastBasis ? `<table><thead><tr><th>Zeitraum</th><th class="num">Eingänge</th><th class="num">Ausgänge</th><th class="num">Kontostand</th></tr></thead><tbody>${f.forecast.map((x) => `<tr><td>in ${x.days} Tagen</td><td class="num">+${eur0(x.inflow)}</td><td class="num">−${eur0(x.outflow)}</td><td class="num"><b>${eur0(x.balance)}</b></td></tr>`).join('')}</tbody></table>
        <p class="muted small">Kontostand heute (${v(b, (x) => eur0(x.balance))}) fortgeschrieben mit den Bankbewegungen der letzten ${f.forecastBasis.days} Tage: im Schnitt ${eur0(f.forecastBasis.inPerMonth)} Eingänge und ${eur0(f.forecastBasis.outPerMonth)} Ausgänge pro Monat – inkl. Lieferanten, Gehälter, Miete und Steuern.${!err(r) ? ` Zum Vergleich: offene Forderungen ${eur0(r.total)}, davon überfällig ${eur0(r.overdue)} – kommen die rascher herein als üblich, liegt der Stand höher.` : ''}</p>` : '<p class="empty">Vorschau braucht die Bankbuchungen aus weclapp.</p>'}
        <h3 style="margin-top:16px">Forderungen nach Alter</h3>
        ${err(r) ? `<p class="empty">${esc(r.error)}</p>` : `<div class="aging">${r.buckets.map((x) => { const max = Math.max(1, ...r.buckets.map((y) => Math.abs(y.amount))); return `<button type="button" class="ag-row" data-age="${x.key}" aria-pressed="${finState.age === x.key}" title="Liste unten nach „${esc(x.label)}“ filtern"><span>${esc(x.label)}</span><span class="ag-bar"><i style="width:${(Math.abs(x.amount) / max) * 100}%"></i></span><span class="num">${eur0(x.amount)} <span class="muted small">(${x.count})</span></span></button>`; }).join('')}</div>`}
      </div>
    </div>
    <div class="grid-2" style="margin-top:18px">
      <div class="card"><div class="card-head"><h2>Umsatz je Monat</h2><span class="muted small">netto, Ausgangsrechnungen</span></div>${err(f.revenue) ? `<p class="empty">${esc(f.revenue.error)}</p>` : pairChart(f.revenue.months, 'Umsatz je Monat')}</div>
      <div class="card"><div class="card-head"><h2>Eingangsrechnungen je Monat</h2><span class="muted small">netto</span></div>${err(f.costs) ? `<p class="empty">${esc(f.costs.error)}</p>` : pairChart(f.costs.months, 'Eingangsrechnungen je Monat')}</div>
    </div>
    <div class="grid-2" style="margin-top:18px">
      <div class="card" id="fin-recv"></div>
      <div class="card" id="fin-pay"></div>
    </div>
    <div class="card" style="margin-top:18px"><h3>Hinweise zur Berechnung</h3><ul class="muted small" style="margin:6px 0 0;padding-left:18px">${f.notes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`;

  // Forderungen nach Alter (Filter auch über die Balken oben)
  const AGE_VIEWS = [['overdue', 'Überfällig'], ...(err(r) ? [] : r.buckets.map((x) => [x.key, x.label])), ['all', 'Alle']];
  const drawRecv = () => {
    const el = $('#fin-recv');
    if (err(r)) { el.innerHTML = `<div class="card-head"><h2>Offene Forderungen</h2></div><p class="empty">${esc(r.error)}</p>`; return; }
    const rows = r.list.filter((x) => finState.age === 'all' || (finState.age === 'overdue' ? x.days > 0 : x.age === finState.age));
    el.innerHTML = `<div class="card-head"><h2>Offene Forderungen</h2><span class="muted small">brutto · ${plural(rows.length, 'Rechnung', 'Rechnungen')} · ${eur0(rows.reduce((s, x) => s + x.amount, 0))}</span></div>
      <div class="seg fin-seg" role="group" aria-label="Alter">${AGE_VIEWS.map(([k, l]) => `<button type="button" data-age="${k}" aria-pressed="${finState.age === k}">${esc(l)}</button>`).join('')}</div>
      ${finState.age === 'overdue' && r.topDebtors.length ? `<p class="muted small" style="margin:8px 0">Größte Schuldner: ${r.topDebtors.map((x) => `${esc(x.customer)} ${eur0(x.amount)}`).join(' · ')}</p>` : ''}
      ${rows.length ? `<div class="table-wrap fin-list"><table><thead><tr><th>Nr.</th><th>Kunde</th><th>Fällig</th><th class="num">Betrag</th></tr></thead><tbody>${rows.map((x) => `<tr><td>${docLink(x)}</td><td class="wrap">${esc(x.customer)}</td><td>${x.days > 0 ? chip(x.days > 60 ? 'warning' : 'neutral', `seit ${x.days} Tagen`) : x.days === 0 ? 'heute' : `in ${-x.days} Tagen`}</td><td class="num">${eur(x.amount)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Keine Forderungen in dieser Auswahl.</p>'}`;
  };
  const unrec = !err(p) && p.reconciled === false;
  const PAY_VIEWS = unrec
    ? [['recent', 'letzte 30 Tage'], ['all', 'alle in weclapp „offen“']]
    : [['overdue', 'Überfällig'], ['d7', 'nächste 7 Tage'], ['d30', 'nächste 30 Tage'], ['stale', `älter als ${p?.stale?.days || 90} Tage`], ['all', 'Alle']];
  if (!PAY_VIEWS.some(([k]) => k === finState.pay)) finState.pay = PAY_VIEWS[0][0];
  const drawPay = () => {
    const el = $('#fin-pay');
    if (err(p)) { el.innerHTML = `<div class="card-head"><h2>Offene Eingangsrechnungen</h2></div><p class="empty">${esc(p.error)}</p>`; return; }
    const st = p.stale?.days || 90;
    const rows = p.list.filter((x) => ({ recent: x.date && x.date >= Date.now() - 30 * 864e5, overdue: x.days < 0, d7: x.days >= 0 && x.days <= 7, d30: x.days >= 0 && x.days <= 30, stale: x.days < -st, all: true })[finState.pay]);
    if (finState.pay === 'recent') rows.sort((a, b) => b.date - a.date);
    const status = Object.entries(p.byStatus || {});
    el.innerHTML = `<div class="card-head"><h2>${unrec ? 'Eingangsrechnungen' : 'Offene Eingangsrechnungen'}</h2><span class="muted small">brutto · ${plural(rows.length, 'Rechnung', 'Rechnungen')} · ${eur0(rows.reduce((s, x) => s + x.amount, 0))}</span></div>
      <div class="seg fin-seg" role="group" aria-label="Auswahl">${PAY_VIEWS.map(([k, l]) => `<button type="button" data-pay="${k}" aria-pressed="${finState.pay === k}">${esc(l)}</button>`).join('')}</div>
      ${unrec ? `<p class="muted small" style="margin:8px 0">weclapp führt bei keiner Eingangsrechnung eine Zahlung – dort stehen alle ${p.count} Rechnungen (${eur0(p.total)}) auf „offen“. Gezeigt werden deshalb die der letzten 30 Tage; ältere gelten als bezahlt.</p>` : ''}
      ${!unrec && p.stale?.count ? `<p class="muted small" style="margin:8px 0">${plural(p.stale.count, 'Rechnung ist', 'Rechnungen sind')} länger als ${st} Tage überfällig (${eur0(p.stale.amount)}) – meist schon bezahlt, aber in weclapp nicht als bezahlt abgeglichen. Bitte in weclapp prüfen.</p>` : ''}
      ${!unrec && (status.length > 1 || (status[0] && status[0][0] !== 'OPEN')) ? `<p class="muted small" style="margin:0 0 8px">Zahlungsstatus in weclapp: ${status.map(([k, x]) => `${esc(PAY_STATUS[k] || k)} ${x.count} (${eur0(x.amount)})`).join(' · ')}</p>` : ''}
      ${p.blocked ? `<p class="muted small" style="margin:0 0 8px">${plural(p.blocked, 'Rechnung mit Zahlungssperre', 'Rechnungen mit Zahlungssperre')}</p>` : ''}
      ${rows.length ? `<div class="table-wrap fin-list"><table><thead><tr><th>Nr.</th><th>Lieferant</th><th>${unrec ? 'Datum' : 'Fällig'}</th><th class="num">Betrag</th></tr></thead><tbody>${rows.map((x) => `<tr><td>${docLink(x)}</td><td class="wrap">${esc(x.supplier)}${x.blocked ? ' <span class="chip neutral">gesperrt</span>' : ''}${x.paymentStatus === 'UNKNOWN' ? ' <span class="chip neutral">Status unbekannt</span>' : ''}</td><td>${unrec ? date(x.date) : x.days < 0 ? chip(x.days < -st ? 'warning' : 'neutral', `seit ${-x.days} Tagen`) : x.days === 0 ? 'heute' : `in ${x.days} Tagen`}</td><td class="num">${eur(x.amount)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Keine Eingangsrechnungen in dieser Auswahl.</p>'}`;
  };
  drawRecv(); drawPay();
  const onFinClick = (e) => {
    const a = e.target.closest('[data-age]');
    if (a) {
      finState.age = finState.age === a.dataset.age && a.classList.contains('ag-row') ? 'overdue' : a.dataset.age;
      $$('.ag-row', content).forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.age === finState.age)));
      drawRecv();
      if (a.classList.contains('ag-row')) $('#fin-recv').scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const pb = e.target.closest('[data-pay]');
    if (pb) { finState.pay = pb.dataset.pay; drawPay(); }
  };
  for (const el of $$('.aging, #fin-recv, #fin-pay', content)) el.addEventListener('click', onFinClick);
}

// ---------- Finanzen › Wartungsverträge ----------
const financeTabs = (active) => `<nav class="subtabs" aria-label="Finanzen">${[['', 'Übersicht'], ['vertraege', 'Wartungsverträge']].map(([k, l]) => `<a href="#/finanzen${k ? `/${k}` : ''}"${k === active ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav>`;
const CT_KEY = 'sit-cockpit-contracts';
function contractPrefs() {
  try { return { months: 12, rate: '', type: '', hours: 'unbilled', ...JSON.parse(localStorage.getItem(CT_KEY) || '{}') }; } catch { return { months: 12, rate: '', type: '', hours: 'unbilled' }; }
}
const hours = (h) => `${nf(Math.round(h * 10) / 10)} h`;
const signedEur = (v) => (v < 0 ? `−${eur0(-v)}` : eur0(v));
const signedPct = (p) => (p < 0 ? `−${-p} %` : `${p} %`);

async function renderContracts() {
  const seq = navSeq;
  if (!state.me?.roles?.finance) { renderFinance(); return; }
  const prefs = contractPrefs();
  content.innerHTML = '<p class="loading">Lade Verträge, Zeitbuchungen und Einkaufspreise aus weclapp …</p>';
  let d;
  try {
    const q = new URLSearchParams({ months: prefs.months, hours: prefs.hours, ...(prefs.type ? { type: prefs.type } : {}), ...(prefs.rate ? { rate: prefs.rate } : {}) });
    d = await api(`/finance/contracts?${q}`);
  } catch (e) {
    if (stale(seq)) return;
    content.innerHTML = `<div class="page-head"><div><div class="eyebrow">Finanzen · nur Gruppe Finanzen</div><h1>Wartungsverträge</h1></div><div class="page-actions">${financeTabs('vertraege')}</div></div>
      <div class="banner crit"><div><b>Verträge nicht verfügbar</b>${esc(e.message)}</div></div>`;
    return;
  }
  if (stale(seq)) return;
  const t = d.totals, wo = d.without;
  const woRows = wo.rows || [];
  const soon = Date.now() + 90 * 864e5;
  const bar = (c) => {
    const base = Math.max(c.revenue, c.licenseCost + c.laborCost, 1);
    const w = (x) => `${Math.max(0, (x / base) * 100).toFixed(1)}%`;
    return `<div class="costbar" title="Lizenzen ${eur0(c.licenseCost)} · Stunden ${eur0(c.laborCost)} · Ertrag ${eur0(c.revenue)}"><i class="lic" style="width:${w(c.licenseCost)}"></i><i class="lab" style="width:${w(c.laborCost)}"></i>${c.margin > 0 ? `<i class="mar" style="width:${w(c.margin)}"></i>` : ''}${c.margin < 0 ? `<b class="rev" style="left:${w(c.revenue)}"></b>` : ''}</div>`;
  };
  const contractLine = (k) => `<li><b>${esc(k.number || k.name || 'Vertrag')}</b>${k.name && k.number ? ` ${esc(k.name)}` : ''} ${k.types.map((x) => chip('neutral', x)).join(' ')}
    <span class="muted">· ${eur0(k.monthly)}/Monat · seit ${date(k.start)}${k.unlimited ? ' · unbefristet' : ` · bis ${date(k.end)}`}${k.costSource === 'vertrag' ? ' · Kosten aus Vertrag' : ''}${k.carriesHours ? '' : ' · nur Lizenzen, keine Stunden im Vertrag'}</span>
    ${k.termination && k.termination > Date.now() && k.termination < soon ? ` ${chip('neutral', `kündbar bis ${date(k.termination)}`)}` : ''}
    <ul>${k.items.map((it) => `<li>${nf(it.quantity)} × ${esc(it.title)} <span class="muted">${eur(it.monthly)}/Monat${it.purchase != null ? ` · EK ${eur(it.purchase)}` : ''}</span>${it.service ? ` ${chip('neutral', 'Leistung')}` : it.purchase == null && k.costSource !== 'vertrag' ? ` ${chip('neutral', 'kein EK')}` : ''}</li>`).join('')}</ul></li>`;
  const quotaText = (q) => `${hours(q.used)} von ${hours(q.total)} verbraucht · ${q.remaining < 0 ? `${hours(-q.remaining)} überzogen` : `${hours(q.remaining)} übrig`}`;
  const quotaChip = (q) => (!q.open ? chip('neutral', 'geschlossen') : q.expired ? chip('warning', 'abgelaufen') : q.remaining <= 0 ? chip('critical', 'aufgebraucht') : q.usedPct >= 80 ? chip('warning', 'fast aufgebraucht') : '');
  const typeName = d.types.find((x) => x.id === d.selectedType)?.name;
  content.innerHTML = `
    <div class="page-head"><div><div class="eyebrow">Finanzen · nur Gruppe Finanzen</div><h1>Wartungsverträge</h1></div>
      <div class="page-actions">${financeTabs('vertraege')}<span class="stamp">Stand: ${dateTime(d.generatedAt)}</span></div></div>
    <form class="toolbar ct-filter" id="ct-form">
      <label>Zeitraum <select name="months">${[3, 6, 12, 24].map((m) => `<option value="${m}"${m === d.period.months ? ' selected' : ''}>letzte ${m} Monate</option>`).join('')}</select></label>
      <label>Vertragstyp <select name="type"><option value="">alle aktiven Verträge</option>${d.types.map((x) => `<option value="${esc(x.id)}"${x.id === d.selectedType ? ' selected' : ''}>${esc(x.name)} (${x.count})</option>`).join('')}</select></label>
      <label>Stunden <select name="hours"><option value="unbilled"${d.hours !== 'all' ? ' selected' : ''}>nur nie fakturierte</option><option value="all"${d.hours === 'all' ? ' selected' : ''}>alle Stunden</option></select></label>
      <label>Interner Stundensatz <span class="ct-rate"><input name="rate" type="number" min="1" step="1" inputmode="numeric" value="${d.rate}" aria-label="Interner Stundensatz in Euro"> €/h</span></label>
    </form>
    <section class="kpis">
      <div class="kpi"><div class="label">Vertragswert / Monat</div><div class="value">${eur0(t.monthly)}</div><div class="sub">${plural(t.contracts, 'Vertrag', 'Verträge')} · ${plural(t.customers, 'Kunde', 'Kunden')}${typeName ? ` · ${esc(typeName)}` : ''}</div></div>
      <div class="kpi"><div class="label">Ertrag ${d.period.months} Monate</div><div class="value">${eur0(t.revenue)}</div><div class="sub">anteilig je Vertragslaufzeit</div></div>
      <div class="kpi"><div class="label">Lizenzkosten</div><div class="value">${eur0(t.licenseCost)}</div><div class="sub">${t.revenue ? `${Math.round((t.licenseCost / t.revenue) * 100)} % vom Ertrag` : ''} · ${eur0(t.monthlyCost)}/Monat</div></div>
      <div class="kpi"><div class="label">Stundenaufwand</div><div class="value">${d.hoursError ? '–' : hours(t.hours)}</div><div class="sub">${d.hoursError ? esc(d.hoursError) : `${eur0(t.laborCost)} bei ${eur0(d.rate)}/h`}</div></div>
      <div class="kpi"><div class="label">Deckungsbeitrag</div><div class="value">${signedEur(t.margin)}</div><div class="sub">${t.marginPct != null ? `${signedPct(t.marginPct)} vom Ertrag` : ''}${t.losing ? ` · ${plural(t.losing, 'Kunde', 'Kunden')} unter Kosten` : ''}</div></div>
      <div class="kpi"><div class="label">Kunden ohne Vertrag</div><div class="value">${wo.error ? '–' : woRows.length}</div><div class="sub">${wo.error ? esc(wo.error) : `davon ${woRows.filter((x) => x.atera).length} in Atera verwaltet`}</div></div>
    </section>
    <div class="card">
      <div class="card-head"><h2>Rentabilität je Kunde</h2><span class="muted small">schwächste zuerst · Zeile öffnen für Vertragsdetails</span></div>
      <div class="ct-legend muted small"><span><i class="lic"></i>Lizenzen</span><span><i class="lab"></i>Stunden</span><span><i class="mar"></i>Deckungsbeitrag</span><span><b class="rev"></b>Ertrag (wenn Kosten darüber)</span></div>
      ${d.customers.length ? `<div class="table-wrap"><table class="ct-table"><thead><tr><th>Kunde</th><th class="num">Monatlich</th><th class="num">Ertrag</th><th class="num">Lizenzen</th><th class="num">Stunden</th><th class="num">Stundenkosten</th><th class="num">Deckungsbeitrag</th><th class="num" title="Ertrag abzüglich Lizenzen je geleisteter Stunde">€ je Stunde</th><th class="ct-barcol">Verteilung</th></tr></thead><tbody>
        ${d.customers.map((c) => `<tr>
          <td class="wrap"><details><summary><b>${esc(c.name)}</b> <span class="muted small">${esc(c.number)}</span>${c.since ? `<div class="muted small">Vertrag seit ${date(c.since)} – gerechnet ab dann</div>` : ''}</summary><ul class="ct-contracts">${c.contracts.map(contractLine).join('')}${(c.quotas || []).map((q) => `<li><b>Stundenkontingent ${esc(q.number)}</b> ${esc(q.name)} <span class="muted">· ${quotaText(q)}${q.validUntil ? ` · gültig bis ${date(q.validUntil)}` : ''}</span> ${quotaChip(q)}</li>`).join('')}</ul></details></td>
          <td class="num">${eur0(c.monthly)}</td>
          <td class="num">${eur0(c.revenue)}</td>
          <td class="num">${eur0(c.licenseCost)}</td>
          <td class="num" title="gesamt ${hours(c.hoursTotal)} · Flatrate/Wartung ${hours(c.hoursIncluded)} · Kontingent ${hours(c.hoursQuota)} · fakturiert ${hours(c.hoursInvoiced)} · noch offen ${hours(c.hoursOpen)}">${c.carriesHours ? hours(c.hoursCounted) : '<span class="muted" title="Vertrag ohne eigene Leistung – nur Lizenzmarge">–</span>'}${c.hoursInvoiced ? `<div class="muted small">${hours(c.hoursInvoiced)} fakturiert</div>` : ''}${c.hoursQuota ? `<div class="muted small">${hours(c.hoursQuota)} Kontingent</div>` : ''}</td>
          <td class="num">${eur0(c.laborCost)}</td>
          <td class="num"><b>${signedEur(c.margin)}</b>${c.marginPct != null ? `<div class="muted small">${signedPct(c.marginPct)}</div>` : ''}${c.margin < 0 ? ` ${chip('neutral', 'unter Kosten')}` : ''}</td>
          <td class="num">${c.yieldPerHour != null ? signedEur(c.yieldPerHour) : '<span class="muted">–</span>'}</td>
          <td class="ct-barcol">${bar(c)}</td>
        </tr>`).join('')}
      </tbody><tfoot><tr><td><b>Summe</b></td><td class="num">${eur0(t.monthly)}</td><td class="num">${eur0(t.revenue)}</td><td class="num">${eur0(t.licenseCost)}</td><td class="num">${hours(t.hours)}</td><td class="num">${eur0(t.laborCost)}</td><td class="num"><b>${signedEur(t.margin)}</b></td><td></td><td></td></tr></tfoot></table></div>` : `<p class="empty">Keine aktiven Verträge${typeName ? ` vom Typ „${esc(typeName)}“` : ''}.</p>`}
    </div>
    ${d.quotas?.length || d.quotaError ? `<div class="card" style="margin-top:18px"><div class="card-head"><h2>Stundenkontingente</h2><span class="muted small">extra verkaufte Stundenpakete, derzeit gültig</span></div>
      ${d.quotaError ? `<p class="empty">${esc(d.quotaError)}</p>` : `<div class="table-wrap"><table><thead><tr><th>Kunde</th><th>Kontingent</th><th>Gültig</th><th class="num">Gekauft</th><th class="num">Verbraucht</th><th class="num">Übrig</th><th></th></tr></thead><tbody>
        ${d.quotas.map((q) => `<tr><td class="wrap"><b>${esc(q.customer)}</b> <span class="muted small">${esc(q.customerNumber)}</span></td><td class="wrap">${esc(q.number)} <span class="muted">${esc(q.name)}</span></td><td>${q.validFrom ? date(q.validFrom) : '–'} bis ${q.validUntil ? date(q.validUntil) : 'offen'}</td>
          <td class="num">${hours(q.total)}</td><td class="num">${hours(q.used)}${q.usedPct != null ? `<div class="muted small">${q.usedPct} %</div>` : ''}</td><td class="num"><b>${q.remaining < 0 ? '−' : ''}${hours(Math.abs(q.remaining))}</b></td><td>${quotaChip(q)}</td></tr>`).join('')}
      </tbody></table></div>`}</div>` : ''}
    <div class="card" style="margin-top:18px">
      <div class="card-head"><h2>Kunden ohne ${typeName ? esc(typeName) : 'Vertrag'}</h2><span class="muted small">in Atera verwaltet zuerst, dann nach Aufwand</span></div>
      ${wo.error ? `<p class="empty">${esc(wo.error)}</p>` : woRows.length ? `<div class="table-wrap"><table><thead><tr><th>Kunde</th><th>Hinweis</th><th class="num">Umsatz 12 Monate</th><th class="num">Stunden ${d.period.months} Monate</th><th class="num">davon fakturiert</th><th></th></tr></thead><tbody>
        ${woRows.map((x) => `<tr><td class="wrap"><b>${esc(x.name)}</b> <span class="muted small">${esc(x.number)}</span></td>
          <td>${x.atera ? chip('neutral', 'in Atera verwaltet') : ''} ${x.otherContract ? chip('neutral', 'anderer Vertragstyp') : ''}</td>
          <td class="num">${eur0(x.revenue12)}</td><td class="num">${hours(x.hours)}</td><td class="num">${hours(x.hoursInvoiced)}</td>
          <td><a class="small" href="#/angebot">Angebot</a></td></tr>`).join('')}
      </tbody></table></div>` : '<p class="empty">Alle relevanten Kunden haben einen Vertrag.</p>'}
    </div>
    ${d.missingPrices?.length ? `<div class="card" style="margin-top:18px"><div class="card-head"><h2>Artikel ohne Einkaufspreis</h2><span class="muted small">in weclapp am Artikel als Bezugsquelle pflegen</span></div>
      <div class="table-wrap"><table><thead><tr><th>Artikelnr.</th><th>Artikel</th><th class="num">in Verträgen</th></tr></thead><tbody>${d.missingPrices.map((a) => `<tr><td class="muted">${esc(a.number)}</td><td class="wrap">${esc(a.name)}</td><td class="num">${a.contracts}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
    <div class="card" style="margin-top:18px"><h3>So wird gerechnet</h3><ul class="muted small" style="margin:6px 0 0;padding-left:18px">${d.notes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      ${d.diag?.length ? `<h3 style="margin-top:14px">Datengrundlage aus weclapp</h3><ul class="muted small" style="margin:6px 0 0;padding-left:18px">${d.diag.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>`;

  const form = $('#ct-form');
  const save = () => {
    const f = new FormData(form);
    const next = { months: Number(f.get('months')), type: f.get('type'), hours: f.get('hours'), rate: Number(f.get('rate')) > 0 ? Number(f.get('rate')) : '' };
    try { localStorage.setItem(CT_KEY, JSON.stringify(next)); } catch { /* egal */ }
    renderContracts();
  };
  form.onchange = save;
  form.onsubmit = (e) => { e.preventDefault(); save(); };
}

// =====================================================================
// Angebote – Wiedervorlage offener weclapp-Angebote (statt weclapp-CRM)
// =====================================================================
const FU_DUE = { overdue: ['critical', 'überfällig'], today: ['warning', 'heute'], soon: ['neutral', ''], later: ['neutral', ''], none: ['neutral', 'keine Wiedervorlage'] };
const FU_CHANCE = { hot: 'Heiß', open: 'Offen', unlikely: 'Unwahrscheinlich' };
const fuState = { view: 'due', mine: false, q: '', open: null };
const FU_NEW_DAYS = 3;
const fuDay = (k) => (k ? new Date(`${k}T12:00:00Z`).toLocaleDateString('de-AT', { weekday: 'short', day: '2-digit', month: '2-digit' }) : '–');
const fuAdd = (k, n) => new Date(Date.parse(`${k}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
function fuDueChip(x) {
  const [cls, label] = FU_DUE[x.dueState];
  if (x.dueState === 'none') return `<span class="muted small">${label}</span>`;
  return `<span class="fu-due ${x.dueState}">${chip(cls, label || fuDay(x.due))}${label ? `<span class="muted small"> ${fuDay(x.due)}</span>` : ''}</span>`;
}
function setFollowBadge(t) {
  const nb = $('#nav-followups');
  if (!nb || !t) return;
  nb.hidden = !t.dueMine;
  nb.textContent = t.dueMine || '';
  nb.title = `${plural(t.dueMine, 'Angebot', 'Angebote')} heute nachfassen`;
}

async function renderFollowUps({ keepScroll = false } = {}) {
  const seq = navSeq;
  const y = window.scrollY;
  if (!keepScroll) content.innerHTML = '<p class="loading">Lade offene Angebote aus weclapp …</p>';
  let d;
  try { d = await api('/followups'); } catch (e) {
    if (stale(seq)) return;
    content.innerHTML = `<div class="banner crit"><div><b>Angebote nicht verfügbar</b>${esc(e.message)}</div></div>`;
    return;
  }
  if (stale(seq)) return;
  const t = d.totals;
  if (fuState.view === 'order' && !t.withOrder) fuState.view = 'due';
  setFollowBadge(t);
  const me = String(state.me?.user?.id || '');
  // neue Angebote (letzte 3 Tage) zeigt "Fällig" auch, obwohl die erste Wiedervorlage später ist
  const isNew = (x) => x.ageDays != null && x.ageDays <= FU_NEW_DAYS;
  const isDue = (x) => x.dueState === 'overdue' || x.dueState === 'today' || x.dueState === 'none';
  const nNew = d.items.filter((x) => isNew(x) && !isDue(x)).length;
  content.innerHTML = `
    <div class="page-head">
      <div><div class="eyebrow">weclapp · offene Angebote nachverfolgen</div><h1>Angebote</h1></div>
      <div class="page-actions"><span class="stamp">Stand: ${dateTime(d.generatedAt)}</span><button class="btn ghost" type="button" id="fu-reload">Neu laden</button><a class="btn primary" href="#/angebot">Neues Angebot</a></div>
    </div>
    <section class="kpis">
      <div class="kpi ${t.due ? 'crit' : ''}"><div class="label">Heute nachfassen</div><div class="value">${t.due}</div><div class="sub">${t.due ? `${eur0(t.dueNet)} netto · überfällig oder heute` : 'nichts fällig'}</div></div>
      <div class="kpi"><div class="label">Offene Angebote</div><div class="value">${eur0(t.net)}</div><div class="sub">${plural(t.count, 'Angebot', 'Angebote')}${t.versions > t.count ? ` · ${t.versions} Versionen zusammengefasst` : ''}</div></div>
      <div class="kpi"><div class="label">Heiß</div><div class="value">${eur0(t.hotNet)}</div><div class="sub">${plural(t.hot, 'Angebot', 'Angebote')} mit guter Chance</div></div>
      <div class="kpi ${t.noStep ? 'warn' : ''}"><div class="label">Noch unbearbeitet</div><div class="value">${t.noStep}</div><div class="sub">ohne nächsten Schritt oder Notiz</div></div>
    </section>
    ${t.withOrder ? `<div class="banner warn"><div><b>${plural(t.withOrder, 'Angebot hat', 'Angebote haben')} schon einen Auftrag</b>In weclapp ${t.withOrder === 1 ? 'steht es' : 'stehen sie'} aber noch auf „offen“ (z. B. weil nur ein Teil übernommen wurde). ${t.withOrder === 1 ? 'Es zählt' : 'Sie zählen'} hier nicht mehr als offen – unter „Mit Auftrag“ mit einem Klick auf „angenommen“ setzen.</div></div>` : ''}
    <div class="toolbar">
      <div class="seg" role="group" aria-label="Ansicht">
        ${[['due', `Fällig (${t.due}${nNew ? ` + ${nNew} neu` : ''})`], ['all', `Alle (${t.count})`], ['hot', `Heiß (${t.hot})`], ...(t.withOrder ? [['order', `Mit Auftrag (${t.withOrder})`]] : [])].map(([k, l]) => `<button type="button" data-view="${k}" aria-pressed="${fuState.view === k}">${l}</button>`).join('')}
      </div>
      <input id="fu-search" class="search" type="search" placeholder="Kunde, Nummer oder Betreff …" value="${esc(fuState.q)}" aria-label="Angebote suchen">
      <label class="check"><input type="checkbox" id="fu-mine"${fuState.mine ? ' checked' : ''}> nur meine</label>
    </div>
    <div id="fu-list"></div>
    ${d.closed.length ? `<details class="card fu-closed" style="margin-top:18px"><summary><h2 style="display:inline">Zuletzt abgeschlossen</h2> <span class="muted small">${d.closed.length}</span></summary>
      <div class="table-wrap"><table><tbody>${d.closed.map((c) => `<tr><td>${c.outcome === 'won' ? chip('ok', 'Gewonnen') : chip('critical', 'Verloren')}</td><td class="muted">${esc(c.number)}</td><td class="wrap">${esc(c.customer)}${c.reason ? `<div class="muted small">${esc(c.reason)}</div>` : ''}</td><td class="num">${eur(c.net)}</td><td class="muted small">${date(c.at)} · ${esc(c.by)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
    <p class="muted small" style="margin-top:12px">Neue Angebote bekommen automatisch eine Wiedervorlage ${d.firstFollowUpDays} Tage nach dem Angebotsdatum. Wiedervorlage, Schritt, Chance und Notizen speichert das Cockpit; „Gewonnen“ und „Verloren“ setzen den Status in weclapp.</p>`;

  const row = (x) => {
    const open = fuState.open === x.id;
    const last = x.notes[0];
    return `<article class="fu-item ${x.dueState}${open ? ' open' : ''}" data-id="${esc(x.id)}">
      <button class="fu-head" type="button" aria-expanded="${open}">
        <span class="fu-when">${fuDueChip(x)}</span>
        <span class="fu-main"><b>${esc(x.customer || 'Unbekannter Kunde')}</b>${isNew(x) ? ' <span class="fu-chance new">neu</span>' : ''}${x.chance !== 'open' ? ` <span class="fu-chance ${x.chance}">${FU_CHANCE[x.chance]}</span>` : ''}${x.orders?.length ? ` <span class="fu-chance order">Auftrag ${esc(x.orders.map((o) => o.number).join(', '))}</span>` : ''}
          <span class="muted small">Angebot ${esc(x.number)}${x.versions.length > 1 ? ` · <span class="fu-ver">${x.versions.length} Versionen</span>` : ''}${x.subject ? ` · ${esc(x.subject)}` : ''} · ${date(x.date)}${x.ageDays != null ? ` (${x.ageDays} Tage offen)` : ''}${x.expired ? ' · <span class="fu-exp">Gültigkeit abgelaufen</span>' : ''}</span>
          <span class="fu-step">${x.step ? `→ ${esc(x.step)}` : last ? `<span class="muted">${esc(last.text)}</span>` : '<span class="muted">Noch kein nächster Schritt</span>'}</span></span>
        <span class="fu-net">${eur0(x.net)}<span class="muted small">${esc(x.responsible || 'ohne Zuständigen')}</span></span>
      </button>
      ${open ? `<div class="fu-body">
        ${x.orders?.length ? `<div class="banner warn fu-order"><div><b>Schon beauftragt</b>Aus diesem Angebot ${x.orders.length === 1 ? 'ist Auftrag' : 'sind die Aufträge'} ${x.orders.map((o) => `${o.url ? `<a href="${esc(o.url)}" target="_blank" rel="noopener">${esc(o.number)} ↗</a>` : esc(o.number)} vom ${date(o.date)} über ${eur(o.net)}`).join(', ')} entstanden. In weclapp steht das Angebot noch auf „${esc(x.status)}“.</div><button class="btn small fu-won" type="button" id="fu-won-order">Auf „angenommen“ setzen</button></div>` : ''}
        <div class="fu-grid">
          <div class="field"><label>Wiedervorlage</label>
            <div class="fu-quick">${[['+3 Tage', 3], ['+1 Woche', 7], ['+2 Wochen', 14], ['+1 Monat', 30]].map(([l, n]) => `<button class="btn small" type="button" data-due="${fuAdd(d.today, n)}">${l}</button>`).join('')}</div>
            <div class="fu-inline"><input type="date" id="fu-due" value="${esc(x.due || '')}" aria-label="Datum der Wiedervorlage"><button class="btn small ghost" type="button" data-due="">keine</button></div>
          </div>
          <div class="field"><label>Chance</label>
            <div class="seg" role="group" aria-label="Chance">${Object.entries(FU_CHANCE).map(([k, l]) => `<button type="button" data-chance="${k}" aria-pressed="${x.chance === k}">${l}</button>`).join('')}</div>
          </div>
        </div>
        <div class="field"><label for="fu-step">Nächster Schritt</label><div class="fu-inline"><input id="fu-step" maxlength="200" value="${esc(x.step)}" placeholder="z. B. Do anrufen, Budget klären"><button class="btn small" type="button" id="fu-step-save">Speichern</button></div></div>
        <div class="field"><label for="fu-note">Notiz</label><textarea id="fu-note" rows="2" maxlength="1000" placeholder="Was wurde besprochen? z. B. „Mit Hr. Huber telefoniert, entscheidet nach der Budgetrunde“"></textarea>
          <div class="fu-inline" style="margin-top:6px"><button class="btn small primary" type="button" id="fu-note-save">Notiz speichern</button><button class="btn small" type="button" id="fu-note-week">Notiz + in 1 Woche wieder</button></div></div>
        ${x.versions.length > 1 ? `<div class="field"><label>Versionen</label><ul class="fu-versions">${x.versions.map((v, i) => `<li><b>${esc(v.number)}${v.version > 1 || x.versions.some((o) => o.version > 1) ? ` · V${v.version}` : ''}</b>${i === 0 ? ' <span class="chip neutral">neueste</span>' : ''}<span class="muted small">${date(v.date)}</span><span class="num">${eur(v.net)}</span>${v.url ? `<a class="small" href="${esc(v.url)}" target="_blank" rel="noopener">in weclapp ↗</a>` : ''}</li>`).join('')}</ul></div>` : ''}
        ${x.notes.length ? `<ul class="fu-notes">${x.notes.map((nn) => `<li><span class="muted small">${dateTime(nn.at)} · ${esc(nn.by)}</span><div>${esc(nn.text)}</div></li>`).join('')}</ul>` : ''}
        <div class="fu-close">
          <span class="muted small">Gültig bis ${date(x.validTo)} · Status weclapp: ${esc(x.status)}${x.updatedAt ? ` · zuletzt bearbeitet ${dateTime(x.updatedAt)} von ${esc(x.updatedBy)}` : ''}</span>
          <span class="fu-close-btns">${x.url ? `<a class="btn small" href="${esc(x.url)}" target="_blank" rel="noopener">In weclapp öffnen ↗</a>` : ''}<button class="btn small fu-won" type="button" id="fu-won">Gewonnen</button><button class="btn small fu-lost" type="button" id="fu-lost">Verloren …</button></span>
        </div>
      </div>` : ''}
    </article>`;
  };

  const draw = () => {
    const q = fuState.q.trim().toLowerCase();
    let rows = fuState.view === 'order' ? d.withOrder : d.items;
    if (fuState.view === 'due') rows = rows.filter((x) => isDue(x) || isNew(x));
    if (fuState.view === 'hot') rows = rows.filter((x) => x.chance === 'hot');
    if (fuState.mine) rows = rows.filter((x) => !x.responsibleId || x.responsibleId === me);
    if (q) rows = rows.filter((x) => `${x.customer} ${x.number} ${x.subject} ${x.step}`.toLowerCase().includes(q));
    const empty = fuState.view === 'due' ? '<div class="banner ok" style="margin:0"><div><b>Heute nichts nachzufassen</b>Alle offenen Angebote haben eine Wiedervorlage in der Zukunft. Unter „Alle“ siehst du die komplette Liste.</div></div>' : '<p class="empty">Keine Angebote gefunden.</p>';
    $('#fu-list').innerHTML = rows.length ? rows.map(row).join('') : empty;
    $$('#fu-list .fu-head').forEach((b) => (b.onclick = () => { const id = b.closest('.fu-item').dataset.id; fuState.open = fuState.open === id ? null : id; draw(); }));
    const el = $('#fu-list .fu-item.open');
    if (el) wire(el, [...d.items, ...d.withOrder].find((x) => x.id === el.dataset.id));
  };

  const save = async (x, body, msg) => {
    try { await api(`/followups/${encodeURIComponent(x.id)}`, { method: 'PUT', body }); toast(msg); renderFollowUps({ keepScroll: true }); } catch (e) { toast(e.message, true); }
  };
  const wire = (el, x) => {
    $$('[data-due]', el).forEach((b) => (b.onclick = () => save(x, { due: b.dataset.due || null }, b.dataset.due ? `Wiedervorlage ${fuDay(b.dataset.due)}` : 'Wiedervorlage entfernt')));
    $('#fu-due', el).onchange = (e) => e.target.value && save(x, { due: e.target.value }, `Wiedervorlage ${fuDay(e.target.value)}`);
    $$('[data-chance]', el).forEach((b) => (b.onclick = () => save(x, { chance: b.dataset.chance }, `Chance: ${FU_CHANCE[b.dataset.chance]}`)));
    $('#fu-step-save', el).onclick = () => save(x, { step: $('#fu-step', el).value }, 'Nächster Schritt gespeichert');
    $('#fu-step', el).onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#fu-step-save', el).click(); } };
    const note = (extra) => {
      const text = $('#fu-note', el).value.trim();
      if (!text) { toast('Bitte zuerst eine Notiz schreiben', true); $('#fu-note', el).focus(); return; }
      save(x, { note: text, ...extra }, extra?.due ? `Notiz gespeichert, wieder am ${fuDay(extra.due)}` : 'Notiz gespeichert');
    };
    $('#fu-note-save', el).onclick = () => note();
    $('#fu-note-week', el).onclick = () => note({ due: fuAdd(d.today, 7) });
    $('#fu-won', el).onclick = () => openCloseDialog(x, 'won', d.lostReasons);
    const wo = $('#fu-won-order', el);
    if (wo) wo.onclick = () => openCloseDialog(x, 'won', d.lostReasons, { order: x.orders[0] });
    $('#fu-lost', el).onclick = () => openCloseDialog(x, 'lost', d.lostReasons);
  };

  draw();
  if (keepScroll) window.scrollTo(0, y);
  $('#fu-reload').onclick = () => renderFollowUps();
  $$('[data-view]').forEach((b) => (b.onclick = () => { fuState.view = b.dataset.view; $$('[data-view]').forEach((x) => x.setAttribute('aria-pressed', x === b)); draw(); }));
  $('#fu-search').oninput = (e) => { fuState.q = e.target.value; draw(); };
  $('#fu-mine').onchange = (e) => { fuState.mine = e.target.checked; draw(); };
}

function openCloseDialog(x, outcome, reasons, { order = null } = {}) {
  const won = outcome === 'won';
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="fc-title" style="max-width:480px">
    <h2 id="fc-title" style="margin-bottom:4px">${won ? 'Angebot gewonnen' : 'Angebot verloren'}</h2>
    <p class="muted" style="margin:0 0 14px">Angebot <b>${esc(x.number)}</b> · ${esc(x.customer)} · ${eur(x.net)}. ${won ? 'Der Status wird in weclapp auf „angenommen“ gesetzt – es wird kein Auftrag angelegt.' : `Der Status wird in weclapp auf „abgelehnt“ gesetzt${x.versions.length > 1 ? `, für alle ${x.versions.length} Versionen` : ''}.`}</p>
    <form id="fc-form">
      ${won && x.versions.length > 1 ? `<div class="field"><label for="fc-version">Welche Version wurde angenommen?</label><select id="fc-version">${x.versions.map((v, i) => `<option value="${esc(v.id)}"${i === 0 ? ' selected' : ''}>${esc(v.number)} · V${v.version} · ${date(v.date)} · ${eur(v.net)}</option>`).join('')}</select><span class="muted small">Die übrigen Versionen werden in weclapp auf „abgelehnt“ gesetzt.</span></div>` : ''}
      ${won ? '' : `<div class="field"><label for="fc-reason">Grund</label><select id="fc-reason" required><option value="">bitte wählen …</option>${reasons.map((r) => `<option>${esc(r)}</option>`).join('')}</select></div>`}
      ${won ? `<label class="check"><input type="checkbox" id="fc-via"${order ? ' checked' : ''}><span>Kunde hat schon über einen anderen Auftrag bzw. eine Rechnung beauftragt <span class="muted small">(zählt nicht als Abschluss dieses Monats)</span></span></label>
      <div class="field" id="fc-via-f"${order ? '' : ' hidden'}><label for="fc-via-no">Auftrags- bzw. Rechnungsnummer</label><input id="fc-via-no" maxlength="40" value="${esc(order?.number || '')}" placeholder="z. B. 31245"></div>` : ''}
      <div class="field"><label for="fc-note">Notiz (optional)</label><input id="fc-note" maxlength="1000" value="${order ? esc(`Auftrag ${order.number} aus diesem Angebot`) : ''}" placeholder="${won ? 'z. B. Start im Jänner' : 'z. B. Mitbewerber 15 % günstiger'}"></div>
      <p id="fc-error" class="error" role="alert" hidden></p>
      <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap"><button class="btn ghost" type="button" data-close>Abbrechen</button><button class="btn primary" type="submit">${won ? 'Als gewonnen markieren' : 'Als verloren markieren'}</button></div>
    </form></div>`;
  document.body.append(back);
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  back.addEventListener('click', (e) => { if (e.target === back) close(); });
  back.querySelector('[data-close]').onclick = close;
  (back.querySelector('#fc-reason') || back.querySelector('#fc-note')).focus();
  const viaBox = back.querySelector('#fc-via');
  if (viaBox) viaBox.onchange = () => { back.querySelector('#fc-via-f').hidden = !viaBox.checked; if (viaBox.checked) back.querySelector('#fc-via-no').focus(); };
  const viaPayload = () => {
    if (!viaBox?.checked) return undefined;
    const no = back.querySelector('#fc-via-no').value.trim();
    if (order && no === order.number) return { kind: 'salesOrder', id: order.id, number: order.number };
    return no ? { kind: 'manual', id: no, number: no } : { kind: 'manual', id: '?', number: '' };
  };
  back.querySelector('#fc-form').onsubmit = async (e) => {
    e.preventDefault();
    const btn = back.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      await api(`/followups/${encodeURIComponent(x.id)}/close`, { method: 'POST', body: { outcome, reason: back.querySelector('#fc-reason')?.value, versionId: back.querySelector('#fc-version')?.value, viaOrder: viaPayload(), note: back.querySelector('#fc-note').value } });
      close(); toast(won ? `Angebot ${x.number} gewonnen 🎉` : `Angebot ${x.number} als verloren markiert`);
      fuState.open = null; renderFollowUps({ keepScroll: true });
    } catch (ex) { btn.disabled = false; const el = back.querySelector('#fc-error'); el.textContent = ex.message; el.hidden = false; }
  };
}

// =====================================================================
// Backups – Wochenansicht je Kunde (Sicherungsereignisse aus Atera, z. B. Veeam Ereignis-ID 190)
// =====================================================================
const BK = {
  failed: ['✗', 'Fehlgeschlagen'], warning: ['!', 'Warnung'], success: ['✓', 'Erfolg gemeldet'],
  quiet: ['✓', 'Kein Fehler gemeldet'], missing: ['?', 'Keine Meldung, obwohl sonst Erfolge gemeldet werden'], future: ['', 'Nacht noch nicht vorbei'],
};
const BK_RES = { failed: ['critical', 'Fehlgeschlagen'], warning: ['warning', 'Warnung'], success: ['ok', 'Erfolgreich'], info: ['neutral', 'Info'] };
const WD = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const bkState = { week: 0, onlyProblems: false, q: '', open: new Set() };
const bkDay = (k) => new Date(`${k}T12:00:00Z`).toLocaleDateString('de-AT', { day: '2-digit', month: '2-digit' });
const bkNext = (k) => new Date(Date.parse(`${k}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);
const isoWeek = (k) => {
  const d = new Date(`${k}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 3 - ((d.getUTCDay() + 6) % 7));
  const y = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((d - y) / 864e5 - 3 + ((y.getUTCDay() + 6) % 7)) / 7);
};
const bkTime = (ms) => new Date(ms).toLocaleString('de-AT', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

async function renderBackups({ refresh = false } = {}) {
  const seq = navSeq;
  content.innerHTML = `<p class="loading">${refresh ? 'Hole Backup-Ereignisse neu aus Atera …' : 'Lade Backup-Ereignisse aus Atera …'}</p>`;
  let d;
  try { d = await api(`/backups?week=${bkState.week}${refresh ? '&refresh=1' : ''}`); } catch (e) {
    if (stale(seq)) return;
    content.innerHTML = `<div class="banner crit"><div><b>Backup-Übersicht nicht verfügbar</b>${esc(e.message)}</div></div>`;
    return;
  }
  if (stale(seq)) return;
  const t = d.totals;
  if (bkState.week === 0) { const nb = $('#nav-backups'); if (nb) { nb.hidden = !t.lastNightFailed; nb.textContent = t.lastNightFailed || ''; } }
  const first = d.days[0].key, lastDay = d.days[6].key;
  content.innerHTML = `
    <div class="page-head">
      <div><div class="eyebrow">Atera · Ereignisprotokoll (z. B. Veeam, Ereignis-ID 190)</div><h1>Backups</h1></div>
      <div class="page-actions">
        <span class="stamp">${d.syncedAt ? `Stand: ${ago(d.syncedAt)}` : 'noch nicht abgerufen'}${d.loading ? ' · lädt …' : ''}</span>
        <button class="btn ghost" type="button" id="bk-refresh">Neu abrufen</button>
      </div>
    </div>
    ${d.error ? `<div class="banner warn"><div><b>Atera-Abruf eingeschränkt</b>${esc(d.error)} – angezeigt wird der letzte Stand.</div></div>` : ''}
    ${!d.successSeen ? '<div class="banner info"><div><b>Grüner Haken = kein Fehler gemeldet</b>Atera meldet derzeit nur fehlgeschlagene Sicherungen. Ein Haken heißt daher „kein Fehler gemeldet“, nicht sicher „gelaufen“. Für echte Erfolgsmeldungen in der Atera-Ereignisüberwachung (Veeam Backup, Ereignis-ID 190) zusätzlich die Stufe „Information“ überwachen – das Cockpit nutzt sie dann automatisch.</div></div>' : ''}
    <section class="kpis">
      <div class="kpi ${t.lastNightFailed ? 'crit' : ''}"><div class="label">Letzte Nacht fehlgeschlagen</div><div class="value">${t.lastNightFailed ?? '–'}</div><div class="sub">${t.lastNightFailed != null ? `Nacht ${bkDay(t.lastNight)} → ${bkDay(bkNext(t.lastNight))}` : 'nicht in dieser Woche'}</div></div>
      <div class="kpi ${t.customersFailed ? 'warn' : ''}"><div class="label">Kunden mit Fehlern</div><div class="value">${t.customersFailed}</div><div class="sub">in KW ${isoWeek(first)}</div></div>
      <div class="kpi"><div class="label">Fehlgeschlagene Nächte</div><div class="value">${t.failedCells}</div><div class="sub">Kunde × Nacht</div></div>
      <div class="kpi"><div class="label">Ereignisse</div><div class="value">${t.events}</div><div class="sub">${t.reportingSuccess ? `${plural(t.reportingSuccess, 'Kunde meldet', 'Kunden melden')} auch Erfolge` : 'nur Fehlermeldungen'}</div></div>
    </section>
    <div class="toolbar">
      <div class="seg" role="group" aria-label="Woche">
        <button type="button" id="bk-prev" ${d.week <= -7 ? 'disabled' : ''}>‹ Vorwoche</button>
        <button type="button" aria-pressed="true" id="bk-now" title="zur aktuellen Woche">KW ${isoWeek(first)} · ${bkDay(first)}–${bkDay(lastDay)}</button>
        <button type="button" id="bk-next" ${d.week >= 0 ? 'disabled' : ''}>Nächste ›</button>
      </div>
      <input id="bk-search" class="search" type="search" placeholder="Kunde suchen …" value="${esc(bkState.q)}" aria-label="Kunde suchen">
      <label class="check"><input type="checkbox" id="bk-only"${bkState.onlyProblems ? ' checked' : ''}> nur mit Problemen</label>
    </div>
    <div class="card" style="padding:0">
      <div class="table-wrap"><table class="bk-table">
        <thead><tr><th>Kunde</th>${d.days.map((x) => `<th class="bk-day${x.lastNight ? ' last' : ''}" title="${x.lastNight ? 'letzte Nacht' : ''}">${WD[x.weekday]}<br><span class="muted small">${bkDay(x.key)}</span></th>`).join('')}<th class="num">Fehler</th></tr></thead>
        <tbody id="bk-body"></tbody>
      </table></div>
    </div>
    <p class="muted small bk-legend">${['success', 'quiet', 'warning', 'failed', 'missing'].filter((k) => d.successSeen || !['success', 'missing'].includes(k)).map((k) => `<span><span class="bk-sym bk-${k}">${BK[k][0]}</span> ${BK[k][1]}</span>`).join('')}<span>Spalte = Sicherungsnacht (Ereignisse bis ${d.cutoffHour} Uhr zählen zur Nacht davor). Zeile anklicken: Ereignisse mit Beschreibung.</span></p>`;

  const evHtml = (e) => `<details class="bk-ev">
      <summary><span class="muted small bk-when">${bkTime(e.at)}</span>${chip(BK_RES[e.result]?.[0] || 'neutral', BK_RES[e.result]?.[1] || e.result)}
        <span class="bk-what"><b>${esc(e.device)}</b> · ${esc(e.source || 'Ereignis')}${e.eventId ? ` · Ereignis-ID ${esc(e.eventId)}` : ''}${e.job ? ` · Job „${esc(e.job)}“` : ''}${e.retry ? ' · Wiederholung' : ''}<br><span class="bk-sum">${esc(e.summary)}</span></span></summary>
      <pre class="bk-text">${esc(e.text || e.title)}</pre>
    </details>`;
  const detail = (c) => {
    const days = c.cells.map((x, i) => ({ ...x, i })).filter((x) => x.events.length).reverse();
    return `<tr class="bk-detail"><td colspan="${d.days.length + 2}">
      ${days.length ? days.map((x) => `<div class="bk-daygrp"><h4>Nacht ${WD[d.days[x.i].weekday]} ${bkDay(x.day)} · <span class="bk-sym bk-${x.status}">${BK[x.status][0]}</span> ${BK[x.status][1]}</h4>${x.events.map(evHtml).join('')}</div>`).join('')
        : `<p class="muted" style="margin:4px 0">Keine Backup-Meldungen in dieser Woche${c.reportsSuccess ? '' : ' – Atera meldet hier nur Fehler'}.</p>`}
      <p style="margin:8px 0 0"><a href="#/kunden/${encodeURIComponent(c.id)}">Zum Kunden →</a>${c.lastFailure ? ` <span class="muted small">· letzter Fehler ${dateTime(c.lastFailure)}</span>` : ''}</p>
    </td></tr>`;
  };
  const draw = () => {
    const q = bkState.q.trim().toLowerCase();
    const rows = d.customers.filter((c) => (!q || c.name.toLowerCase().includes(q)) && (!bkState.onlyProblems || c.failed || c.warnings || c.missing));
    $('#bk-body').innerHTML = rows.length ? rows.map((c) => `<tr class="bk-row${bkState.open.has(c.id) ? ' open' : ''}" data-id="${esc(c.id)}" tabindex="0" aria-expanded="${bkState.open.has(c.id)}">
        <td><span class="bk-caret" aria-hidden="true">▸</span><b>${esc(c.name)}</b>${c.paused ? ' <span class="chip neutral">Pausiert</span>' : ''}</td>
        ${c.cells.map((x, i) => `<td class="bk-cell${d.days[i].lastNight ? ' last' : ''}" title="${esc(`${WD[d.days[i].weekday]} ${bkDay(x.day)}: ${BK[x.status][1]}${x.events.length ? ` · ${plural(x.events.length, 'Ereignis', 'Ereignisse')}` : ''}`)}"><span class="bk-sym bk-${x.status}">${BK[x.status][0]}</span></td>`).join('')}
        <td class="num">${c.failed ? `<b>${c.failed}</b>` : '<span class="muted">0</span>'}</td></tr>${bkState.open.has(c.id) ? detail(c) : ''}`).join('')
      : `<tr><td colspan="${d.days.length + 2}"><p class="empty">${bkState.onlyProblems ? 'Keine Probleme in dieser Woche.' : 'Kein Kunde gefunden.'}</p></td></tr>`;
    $$('#bk-body .bk-row').forEach((tr) => {
      const toggle = () => { const id = tr.dataset.id; if (bkState.open.has(id)) bkState.open.delete(id); else bkState.open.add(id); draw(); };
      tr.onclick = toggle;
      tr.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } };
    });
  };
  draw();
  $('#bk-refresh').onclick = () => renderBackups({ refresh: true });
  $('#bk-prev').onclick = () => { bkState.week -= 1; renderBackups(); };
  $('#bk-next').onclick = () => { bkState.week = Math.min(0, bkState.week + 1); renderBackups(); };
  $('#bk-now').onclick = () => { if (bkState.week) { bkState.week = 0; renderBackups(); } };
  $('#bk-search').oninput = (e) => { bkState.q = e.target.value; draw(); };
  $('#bk-only').onchange = (e) => { bkState.onlyProblems = e.target.checked; draw(); };
}

// =====================================================================
// Security – Herstellermeldungen (Fortinet, Microsoft, Synology …) mit CVEs
// =====================================================================
const SEC_KEY = 'sit-cockpit-security';
const SEC_STATUS = { new: 'Neu', progress: 'In Arbeit', done: 'Erledigt', irrelevant: 'Nicht relevant' };
const SEC_SEV = { critical: 'Kritisch', high: 'Hoch', medium: 'Mittel', low: 'Niedrig' };
const SEC_SRC = { fortinet: 'Fortinet PSIRT', msrc: 'Microsoft', synology: 'Synology', nvd: 'NVD', kev: 'CISA KEV' };
function secPrefs() {
  const d = { days: 90, vendor: '', product: '', status: 'open', inUse: true, hot: false, q: '' };
  try { return { ...d, ...JSON.parse(localStorage.getItem(SEC_KEY) || '{}'), q: '' }; } catch { return d; }
}
const saveSecPrefs = (p) => { try { localStorage.setItem(SEC_KEY, JSON.stringify({ ...p, q: '' })); } catch { /* egal */ } };
const pctTxt = (x) => (x == null ? '–' : `${x < 0.001 ? '<0,1' : nf(Math.round(x * 1000) / 10)} %`);

async function renderSecurity({ refresh = false } = {}) {
  const seq = navSeq;
  const prefs = secPrefs();
  content.innerHTML = `<p class="loading">${refresh ? 'Rufe Hersteller-Feeds neu ab (bis zu einer Minute) …' : 'Lade Sicherheitsmeldungen …'}</p>`;
  let d;
  try { d = await api(`/security?days=${prefs.days}${refresh ? '&refresh=1' : ''}`); } catch (e) {
    if (stale(seq)) return;
    content.innerHTML = `<div class="banner crit"><div><b>Security-Meldungen nicht verfügbar</b>${esc(e.message)}</div></div>`;
    return;
  }
  if (stale(seq)) return;
  const isOpen = (i) => ['new', 'progress'].includes(i.status.status);
  const vendors = [...new Set(d.items.map((i) => i.vendor))].sort();
  const failed = d.sources.filter((s) => s.error);
  const openUse = d.items.filter((i) => i.inUse && isOpen(i));
  const exploited = openUse.filter((i) => i.exploited);
  const affectedCustomers = new Set(openUse.filter((i) => i.exploited || i.severity === 'critical').flatMap((i) => i.customers.map((c) => c.id)));
  const nb = $('#nav-security');
  if (nb) { nb.hidden = !exploited.length; nb.textContent = exploited.length; }

  content.innerHTML = `
    <div class="page-head">
      <div><div class="eyebrow">Herstellermeldungen · CISA KEV · NVD · EPSS</div><h1>Security</h1></div>
      <div class="page-actions"><span class="stamp">Feeds: ${d.fetchedAt ? dateTime(d.fetchedAt) : 'noch nicht abgerufen'}${d.loading ? ' · lädt …' : ''}</span><button class="btn" id="sec-refresh" type="button">Neu abrufen</button></div>
    </div>
    ${secTabs('#/security')}
    ${failed.length ? `<div class="banner warn"><div><b>Nicht alle Quellen erreichbar</b>${failed.map((s) => `${esc(s.label)}: ${esc(s.error)}`).join(' · ')} – angezeigt wird der letzte Stand.</div></div>` : ''}
    ${d.ateraError ? `<div class="banner info"><div><b>Kundenabgleich eingeschränkt</b>Atera: ${esc(d.ateraError)} – betroffene Kunden können fehlen.</div></div>` : ''}
    <section class="kpis">
      <div class="kpi ${exploited.length ? 'crit' : ''}"><div class="label">Aktiv ausgenutzt, offen</div><div class="value">${exploited.length}</div><div class="sub">laut CISA KEV bzw. Hersteller · bei uns im Einsatz</div></div>
      <div class="kpi"><div class="label">Kritisch, offen</div><div class="value">${openUse.filter((i) => i.severity === 'critical').length}</div><div class="sub">CVSS ≥ 9 bzw. Hersteller „kritisch“</div></div>
      <div class="kpi"><div class="label">Betroffene Kunden</div><div class="value">${affectedCustomers.size}</div><div class="sub">bei kritischen / ausgenutzten Meldungen</div></div>
      <div class="kpi"><div class="label">Neu in 7 Tagen</div><div class="value">${d.items.filter((i) => i.inUse && (i.published || 0) > Date.now() - 7 * 864e5).length}</div><div class="sub">im Einsatz</div></div>
      <div class="kpi"><div class="label">Erledigt</div><div class="value">${d.items.filter((i) => i.status.status === 'done').length}</div><div class="sub">im gewählten Zeitraum</div></div>
    </section>
    <div class="card">
      <div class="card-head"><h2>Unsere Produkte</h2><span class="muted small">Geräte aus Atera · Liste in config/security.json · anklicken zum Filtern</span></div>
      <div class="table-wrap"><table class="sec-products"><thead><tr><th>Produkt</th><th>Hersteller</th><th class="num">Kunden</th><th class="num">Geräte</th><th class="num">offen</th><th class="num">ausgenutzt</th></tr></thead><tbody>
        ${d.products.filter((p) => p.inUse).sort((a, b) => b.exploited - a.exploited || b.open - a.open).map((p) => `<tr data-product="${esc(p.id)}" class="${prefs.product === p.id ? 'sel' : ''}">
          <td><b>${esc(p.label)}</b>${p.fromAtera ? '' : ' <span class="muted small">laut Liste</span>'}</td><td>${esc(p.vendor)}</td>
          <td class="num" title="${esc(p.customerList.map((c) => c.name).join(', '))}">${p.fromAtera ? p.customers : '–'}</td><td class="num">${p.fromAtera ? p.devices : '–'}</td>
          <td class="num">${p.open}</td><td class="num">${p.exploited ? chip('critical', String(p.exploited)) : '0'}</td></tr>`).join('')}
      </tbody></table></div>
      ${d.products.some((p) => !p.inUse) ? `<p class="muted small" style="margin:8px 0 0">Nicht im Einsatz erkannt: ${d.products.filter((p) => !p.inUse).map((p) => esc(p.label)).join(', ')} – erscheinen bei „auch nicht eingesetzte Produkte“.</p>` : ''}
    </div>
    <form class="toolbar sec-filter" id="sec-form" style="margin-top:18px" onsubmit="return false">
      <input class="search" type="search" name="q" placeholder="Suche: CVE, Produkt, Titel, Kunde …" aria-label="Meldungen durchsuchen">
      <div class="seg" role="group" aria-label="Zeitraum">${[30, 90, 365].map((x) => `<button type="button" data-days="${x}" aria-pressed="${x === d.days}">${x} Tage</button>`).join('')}</div>
      <select name="vendor" aria-label="Hersteller"><option value="">Alle Hersteller</option>${vendors.map((v) => `<option${v === prefs.vendor ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>
      <select name="status" aria-label="Status"><option value="open"${prefs.status === 'open' ? ' selected' : ''}>Offen (neu + in Arbeit)</option><option value=""${prefs.status === '' ? ' selected' : ''}>Alle Status</option>${Object.entries(SEC_STATUS).map(([k, l]) => `<option value="${k}"${prefs.status === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
      <label class="check"><input type="checkbox" name="hot"${prefs.hot ? ' checked' : ''}> nur ausgenutzt / kritisch</label>
      <label class="check"><input type="checkbox" name="all"${prefs.inUse ? '' : ' checked'}> auch nicht eingesetzte Produkte</label>
      ${prefs.product ? `<button class="btn small" type="button" id="sec-clear-product">Produktfilter: ${esc(d.products.find((p) => p.id === prefs.product)?.label || prefs.product)} ✕</button>` : ''}
    </form>
    <div id="sec-list"></div>
    <p class="muted small" style="margin-top:14px">Quellen: ${d.sources.map((s) => `${esc(s.label)} ${s.error ? '(Fehler)' : s.count != null ? `(${nf(s.count)})` : ''}`).join(' · ')}. Atera kennt die Firmware-Versionen nicht – „betroffen“ heißt hier: Kunde setzt das Produkt ein, Version prüfen (für Firewalls siehe <a href="#/security/firewalls">Firewalls</a>). EPSS = Wahrscheinlichkeit einer Ausnutzung in den nächsten 30 Tagen.</p>`;

  let shown = 50;
  const filtered = () => {
    const q = prefs.q.trim().toLowerCase();
    return d.items.filter((i) => (!prefs.inUse || i.inUse)
      && (!prefs.vendor || i.vendor === prefs.vendor)
      && (!prefs.product || i.productId === prefs.product)
      && (prefs.status === '' || (prefs.status === 'open' ? isOpen(i) : i.status.status === prefs.status))
      && (!prefs.hot || i.exploited || i.severity === 'critical')
      && (!q || `${i.title} ${i.summary} ${i.cves.join(' ')} ${i.productLabel} ${i.vendor} ${i.id} ${i.customers.map((c) => c.name).join(' ')}`.toLowerCase().includes(q)));
  };
  const itemHtml = (i) => {
    const cves = i.cves.slice(0, 4).map((c) => `<a href="https://nvd.nist.gov/vuln/detail/${encodeURIComponent(c)}" target="_blank" rel="noopener">${esc(c)}</a>`).join(', ') + (i.cves.length > 4 ? ` <span class="muted">+${i.cves.length - 4}</span>` : '');
    const sevChip = i.severity ? chip(i.severity === 'critical' ? 'warning' : 'neutral', `${SEC_SEV[i.severity]}${i.cvss != null ? ` ${nf(i.cvss)}` : ''}`) : (i.cvss != null ? chip('neutral', `CVSS ${nf(i.cvss)}`) : '');
    const st = i.status;
    return `<article class="sec-item ${i.exploited ? 'exploited' : i.severity === 'critical' ? 'critical' : ''} ${isOpen(i) ? '' : 'closed'}" data-key="${esc(i.key)}">
      <div class="sec-top">
        ${i.exploited ? chip('critical', 'Aktiv ausgenutzt') : ''}${i.kev?.ransomware ? chip('critical', 'Ransomware') : ''}${sevChip}
        <span class="sec-prod">${esc(i.vendor)} · ${esc(i.productLabel)}</span>
        <span class="muted small sec-date">${date(i.published)}${i.updated && i.updated - (i.published || 0) > 864e5 ? ` · aktualisiert ${date(i.updated)}` : ''} · ${esc(SEC_SRC[i.source] || i.source)}</span>
      </div>
      <h3 class="sec-title"><a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a></h3>
      ${i.summary && !i.summary.startsWith(i.title.replace(/[.…]+$/, '')) ? `<p class="sec-sum">${esc(i.summary)}</p>` : ''}
      <div class="sec-meta">
        ${i.cves.length ? `<span>${cves}</span>` : ''}
        ${i.epss != null ? `<span title="Wahrscheinlichkeit einer Ausnutzung in 30 Tagen (FIRST EPSS)">EPSS ${pctTxt(i.epss)}</span>` : ''}
        ${i.kev?.due ? `<span>CISA-Frist ${date(i.kev.due)}</span>` : ''}
        <span>${i.customers.length ? `<b>${plural(i.customers.length, 'Kunde', 'Kunden')} betroffen</b>` : i.inUse ? 'im Einsatz (nicht in Atera erfasst)' : '<span class="muted">bei uns nicht erkannt</span>'}</span>
      </div>
      <details class="sec-details"><summary>Details${i.customers.length ? ', betroffene Kunden' : ''}${i.fix?.length ? ', Lösung' : ''}</summary>
        ${i.customers.length ? `<div class="sec-block"><b>Betroffene Kunden</b><ul class="sec-cust">${i.customers.map((c) => `<li><a href="#/kunden/${encodeURIComponent(c.id)}">${esc(c.name)}</a> <span class="muted small">${plural(c.devices, 'Gerät', 'Geräte')}</span>${c.ticket ? ` <span class="chip neutral" title="angelegt von ${esc(c.ticket.by)} am ${date(c.ticket.at)}">Ticket ${esc(c.ticket.number)}</span>` : ''}</li>`).join('')}</ul></div>` : ''}
        ${i.affected?.length ? `<div class="sec-block"><b>Betroffene Versionen</b><ul>${i.affected.map((a) => `<li>${esc(a.replace('|', ' bis '))}</li>`).join('')}</ul></div>` : ''}
        ${i.fix?.length ? `<div class="sec-block"><b>Lösung</b><ul>${i.fix.map((a) => `<li>${esc(a)}</li>`).join('')}</ul></div>` : ''}
        ${i.products?.length && i.source !== 'kev' ? `<div class="sec-block"><b>Produkte</b> <span class="muted">${esc(i.products.slice(0, 12).join(', '))}</span></div>` : ''}
        ${i.details?.length ? `<div class="sec-block"><b>Lücken</b><div class="table-wrap"><table><tbody>${i.details.map((x) => `<tr><td><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.cve)}</a></td><td class="wrap">${esc(x.title)}</td><td>${x.exploited ? chip('critical', 'ausgenutzt') : x.disclosed ? chip('neutral', 'öffentlich') : ''}</td><td class="num">${x.cvss != null ? nf(x.cvss) : ''}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
        ${i.kev?.action ? `<div class="sec-block"><b>CISA-Empfehlung</b> <span class="muted">${esc(i.kev.action)}</span></div>` : ''}
      </details>
      <div class="sec-status">
        <select data-status aria-label="Bearbeitungsstatus">${Object.entries(SEC_STATUS).map(([k, l]) => `<option value="${k}"${st.status === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <input data-note type="text" maxlength="500" placeholder="Notiz: was wurde gemacht, welche Kunden sind offen …" value="${esc(st.note || '')}" aria-label="Notiz">
        <span class="muted small">${st.by ? `${esc(st.by)}, ${dateTime(st.at)}` : ''}</span>
        ${i.customers.length ? (() => { const done = i.customers.filter((c) => c.ticket).length; return `<button class="btn small sec-tk" type="button" data-tickets>${done === i.customers.length ? `Tickets: ${done}/${done}` : done ? `Tickets anlegen (${done}/${i.customers.length} vorhanden)` : `Tickets anlegen (${i.customers.length})`}</button>`; })() : ''}
      </div>
    </article>`;
  };
  const draw = () => {
    const rows = filtered();
    $('#sec-list').innerHTML = rows.length
      ? `<p class="muted small" style="margin:0 0 8px">${plural(rows.length, 'Meldung', 'Meldungen')} · wichtigste zuerst (aktiv ausgenutzt, Schweregrad, EPSS)</p>${rows.slice(0, shown).map(itemHtml).join('')}${rows.length > shown ? `<button class="btn" id="sec-more" type="button" style="margin-top:10px">Weitere ${Math.min(50, rows.length - shown)} anzeigen</button>` : ''}`
      : `<div class="banner ok"><div><b>Nichts offen</b>Für diese Auswahl gibt es keine Meldungen${prefs.status === 'open' ? ', die noch bearbeitet werden müssen' : ''}.</div></div>`;
    const more = $('#sec-more');
    if (more) more.onclick = () => { shown += 50; draw(); };
    $$('#sec-list .sec-item').forEach((el) => {
      const key = el.dataset.key;
      const item = d.items.find((x) => x.key === key);
      const save = async () => {
        const status = el.querySelector('[data-status]').value, note = el.querySelector('[data-note]').value;
        if (status === item.status.status && note === (item.status.note || '')) return;
        try {
          item.status = await api('/security/status', { method: 'PUT', body: { key, status, note } });
          toast(`Status: ${SEC_STATUS[status]}`);
          el.querySelector('.sec-status .muted').textContent = `${item.status.by}, ${dateTime(item.status.at)}`;
          el.classList.toggle('closed', !isOpen(item));
        } catch (e) { toast(e.message, true); }
      };
      el.querySelector('[data-status]').onchange = save;
      el.querySelector('[data-note]').onchange = save;
      const tk = el.querySelector('[data-tickets]');
      if (tk) tk.onclick = () => openSecurityTicketDialog(item, () => renderSecurity());
    });
  };
  draw();

  const form = $('#sec-form');
  form.q.oninput = () => { prefs.q = form.q.value; shown = 50; draw(); };
  form.vendor.onchange = () => { prefs.vendor = form.vendor.value; saveSecPrefs(prefs); shown = 50; draw(); };
  form.status.onchange = () => { prefs.status = form.status.value; saveSecPrefs(prefs); shown = 50; draw(); };
  form.hot.onchange = () => { prefs.hot = form.hot.checked; saveSecPrefs(prefs); shown = 50; draw(); };
  form.all.onchange = () => { prefs.inUse = !form.all.checked; saveSecPrefs(prefs); shown = 50; draw(); };
  $$('#sec-form [data-days]').forEach((b) => (b.onclick = () => { prefs.days = Number(b.dataset.days); saveSecPrefs(prefs); renderSecurity(); }));
  $$('.sec-products tr[data-product]').forEach((tr) => (tr.onclick = () => { prefs.product = prefs.product === tr.dataset.product ? '' : tr.dataset.product; saveSecPrefs(prefs); renderSecurity(); }));
  const clr = $('#sec-clear-product');
  if (clr) clr.onclick = () => { prefs.product = ''; saveSecPrefs(prefs); renderSecurity(); };
  $('#sec-refresh').onclick = () => renderSecurity({ refresh: true });
}

// =====================================================================
// Security › Firewalls – Kundenfirewalls mit Patchstand und Hinweisen
// =====================================================================
const secTabs = (cur) => `<div class="toolbar"><nav class="seg seg-links" aria-label="Bereich Security">${[['#/security', 'Meldungen'], ['#/security/firewalls', 'Firewalls']].map(([h, t]) => `<a href="${h}"${h === cur ? ' aria-current="page"' : ''}>${t}</a>`).join('')}</nav></div>`;
const FW_VENDOR = { Fortinet: 'Fortinet', Ubiquiti: 'UniFi' };
const fwState = { q: '', vendor: '', patch: '', hidden: false, otherProducts: false, open: new Set() };
function fwPatchChip(d) {
  const exploited = d.affected.some((x) => x.exploited);
  if (d.patch === 'critical') return chip('critical', exploited ? 'Aktiv ausgenutzt' : 'Kritische Lücke');
  if (d.patch === 'eol') return chip('warning', 'Zweig ohne Support');
  if (d.patch === 'outdated') return chip('warning', d.behind ? 'Update verfügbar' : 'Lücke offen');
  if (d.patch === 'ok') return chip('ok', 'Aktuell');
  return chip('neutral', 'Nicht prüfbar');
}
const fwSev = (x) => (x.severity ? chip(x.severity === 'critical' ? 'critical' : x.severity === 'high' ? 'warning' : 'neutral', `${SEC_SEV[x.severity]}${x.cvss != null ? ` ${nf(x.cvss)}` : ''}`) : '');

async function renderFirewalls({ refresh = false } = {}) {
  const seq = navSeq;
  content.innerHTML = `<p class="loading">${refresh ? 'Rufe Hersteller-Clouds und Hinweise neu ab (bis zu einer Minute) …' : 'Lade Firewalls …'}</p>`;
  let d;
  try { d = await api(`/security/firewalls${refresh ? '?refresh=1' : ''}`); } catch (e) {
    if (stale(seq)) return;
    content.innerHTML = `${secTabs('#/security/firewalls')}<div class="banner crit"><div><b>Firewall-Liste nicht verfügbar</b>${esc(e.message)}</div></div>`;
    return;
  }
  if (stale(seq)) return;
  const list = d.devices.filter((x) => !x.hidden), hiddenCount = d.devices.length - list.length;
  const notice = new Map(d.notices.map((n) => [n.key, n]));
  const byKey = new Map(d.devices.map((x) => [x.key, x]));
  const count = (p) => list.filter((x) => x.patch === p).length;
  const failed = d.sources.filter((s) => s.configured && s.error);
  const missing = d.sources.filter((s) => !s.configured);
  const partial = d.sources.filter((s) => s.warning && !s.error);
  const open = list.filter((x) => !x.customer);
  const noContract = list.filter((x) => x.contract === false);
  const support = list.filter((x) => x.support && x.support.state !== 'ok');
  const oldest = Math.min(...d.sources.filter((s) => s.configured && s.at).map((s) => s.at));

  content.innerHTML = `
    <div class="page-head">
      <div><div class="eyebrow">FortiGate Cloud · FortiCare · UniFi · Atera</div><h1>Firewalls</h1></div>
      <div class="page-actions"><span class="stamp">${Number.isFinite(oldest) ? `Älteste Quelle: ${dateTime(oldest)}` : 'noch nicht abgerufen'}${d.loading ? ' · lädt …' : ''}</span><button class="btn" id="fw-refresh" type="button">Neu abrufen</button></div>
    </div>
    ${secTabs('#/security/firewalls')}
    ${failed.length ? `<div class="banner warn"><div><b>Nicht alle Quellen erreichbar</b>${failed.map((s) => `${esc(s.label)}: ${esc(s.error)}${s.at ? ` (angezeigt wird der Stand vom ${dateTime(s.at)})` : ' (keine Daten)'}`).join('<br>')}</div></div>` : ''}
    ${missing.length ? `<div class="banner info"><div><b>Zugang fehlt: ${missing.map((s) => esc(s.label)).join(', ')}</b>Geräte aus diesen Quellen fehlen in der Liste. Einrichtung in Azure über ${[...new Set(missing.map((s) => s.setup))].map((s) => `<code>${esc(s)}</code>`).join(', ')}, Anleitung in der README.</div></div>` : ''}
    ${partial.length ? `<div class="banner info"><div><b>Liste eventuell unvollständig</b>${partial.map((s) => `${esc(s.label)}: ${esc(s.warning)}`).join('<br>')}</div></div>` : ''}
    ${d.contracts.error ? `<div class="banner info"><div><b>Verträge nicht lesbar</b>${esc(d.contracts.error)}. Ob ein Firewall-Vertrag besteht, steht deshalb nicht in der Liste.</div></div>` : ''}
    ${d.contracts.withoutDevice.length ? `<div class="banner warn"><div><b>Firewall-Vertrag, aber kein Gerät in der Liste</b>${d.contracts.withoutDevice.map(esc).join(', ')}. Gerät noch nicht zugeordnet, nicht in der Hersteller-Cloud oder Kunde nicht mit weclapp verknüpft.</div></div>` : ''}
    <section class="kpis">
      <div class="kpi ${count('critical') ? 'crit' : ''}"><div class="label">Kritisch</div><div class="value">${count('critical')}</div><div class="sub">von ${plural(list.length, 'Firewall', 'Firewalls')} · kritische oder ausgenutzte Lücke</div></div>
      <div class="kpi"><div class="label">Handlungsbedarf</div><div class="value">${count('eol') + count('outdated')}</div><div class="sub">Update verfügbar, Lücke offen oder Zweig ohne Support</div></div>
      <div class="kpi"><div class="label">Aktuell</div><div class="value">${count('ok')}</div><div class="sub">neueste Version, keine bekannte Lücke</div></div>
      <div class="kpi"><div class="label">Nicht prüfbar</div><div class="value">${count('unknown')}</div><div class="sub">Firmware oder Hinweise fehlen</div></div>
      <div class="kpi"><div class="label">Support läuft aus</div><div class="value">${support.length}</div><div class="sub">abgelaufen oder in 60 Tagen (nur Fortinet)</div></div>
    </section>
    <form class="toolbar sec-filter" id="fw-form" onsubmit="return false">
      <input class="search" type="search" name="q" placeholder="Suche: Kunde, Gerät, Seriennummer, CVE …" aria-label="Firewalls durchsuchen" value="${esc(fwState.q)}">
      <select name="vendor" aria-label="Hersteller"><option value="">Alle Hersteller</option>${Object.entries(FW_VENDOR).map(([k, l]) => `<option value="${k}"${fwState.vendor === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
      <select name="patch" aria-label="Patchstand"><option value="">Jeder Patchstand</option>${[['critical', 'Kritisch'], ['todo', 'Handlungsbedarf'], ['unknown', 'Nicht prüfbar'], ['ok', 'Aktuell'], ['open', `Ohne Kunde (${open.length})`], ['nomail', 'Kunde noch nicht informiert'], ...(d.contracts.error ? [] : [['nocontract', `Ohne Firewall-Vertrag (${noContract.length})`]])].map(([k, l]) => `<option value="${k}"${fwState.patch === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
      ${hiddenCount ? `<label class="check"><input type="checkbox" name="showhidden"${fwState.hidden ? ' checked' : ''}> ausgeblendete zeigen (${hiddenCount})</label>` : ''}
    </form>
    <div class="card"><div class="table-wrap"><table class="fw-table"><thead><tr><th>Patchstand</th><th>Kunde</th><th>Gerät</th><th>Firmware</th><th>Empfohlen</th><th>Support bis</th><th>Hinweise</th></tr></thead><tbody id="fw-rows"></tbody></table></div></div>
    <h2 style="margin:24px 0 10px">Aktuelle Hinweise von Fortinet und UniFi</h2>
    <label class="check fw-other"><input type="checkbox" id="fw-other"${fwState.otherProducts ? ' checked' : ''}> auch Hinweise zu anderen Produkten der beiden Hersteller</label>
    <div id="fw-notices"></div>
    <p class="muted small" style="margin-top:14px">Quellen: ${d.sources.map((s) => `${esc(s.label)} ${!s.configured ? '(kein Zugang)' : s.error ? '(Fehler)' : s.at ? `(${dateTime(s.at)})` : '(noch nicht abgerufen)'}`).join(' · ')}.<br>„Betroffen“ heißt: Fortinet, Ubiquiti oder NVD nennen die installierte Version. Ob die betroffene Funktion (z. B. SSL-VPN) am Gerät aktiv ist, prüft das Cockpit nicht. Bei UniFi liefert die Schnittstelle keine Seriennummer und kein Support-Ende, angezeigt wird die MAC-Adresse. „Firewall-Vertrag“ heißt: ein aktiver weclapp-Vertrag des Kunden nennt eine Firewall-Leistung.</p>`;

  const custCell = (x) => {
    if (x.customer) return `<b>${/^\d+$/.test(x.customer.id) ? `<a href="#/kunden/${encodeURIComponent(x.customer.id)}">${esc(x.customer.name)}</a>` : esc(x.customer.name)}</b>${x.contract == null ? '' : `<div class="muted small">${x.contract ? 'Firewall-Vertrag' : 'kein Firewall-Vertrag'}</div>`}`;
    if (x.hidden) return '<span class="muted">ausgeblendet</span>';
    return `<span class="chip warning">kein Kunde</span>${x.suggestions[0] ? `<div class="muted small">Vorschlag: ${esc(x.suggestions[0].name)}</div>` : ''}`;
  };
  // Kunde informieren: nur bei Handlungsbedarf und zugeordnetem Kunden
  const canMail = (x) => Boolean(x.customer) && !x.hidden && (x.replace || ['critical', 'eol', 'outdated'].includes(x.patch));
  const mailCell = (x) => {
    const m = d.mails[x.key];
    return `${m ? `<div class="muted small" title="${esc(`${m.to.join(', ')} · ${m.by}`)}">informiert am ${date(m.at)}</div>` : ''}${canMail(x) ? `<button class="btn small ghost fw-mail" type="button" data-mail aria-label="${esc(x.customer.name)} per E-Mail informieren">${m ? 'Erneut informieren' : 'Kunde informieren'}</button>` : ''}`;
  };
  const supportCell = (x) => (!x.support ? `<span class="muted">${x.vendor === 'Ubiquiti' ? 'nicht verfügbar' : '–'}</span>`
    : `${date(x.support.end)}${x.support.state === 'expired' ? `<div>${chip('critical', 'abgelaufen')}</div>` : x.support.state === 'soon' ? `<div>${chip('warning', 'läuft aus')}</div>` : ''}`);
  const detail = (x) => {
    const row = (n, a) => `<tr><td>${a ? `${a.exploited ? chip('critical', 'ausgenutzt') : ''} ${fwSev(a)}` : chip('neutral', 'nicht prüfbar')}</td>
      <td class="wrap"><a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.id)}</a> ${esc(n.title === n.id ? '' : n.title.replace(`${n.id} – `, ''))}<div class="muted small">${esc(n.cves.slice(0, 5).join(', '))}${n.cves.length > 5 ? ` +${n.cves.length - 5}` : ''}${n.source === 'nvd' ? ' · laut NVD' : ''}</div></td>
      <td>${a ? (a.fix?.version ? `${a.fix.upcoming ? 'angekündigt: ' : 'ab '}${esc(a.fix.version)}` : a.fix?.migrate ? 'nur in neuerem Zweig' : 'siehe Hinweis') : ''}</td></tr>`;
    const unk = new Map();
    for (const u of x.unknown) unk.set(u.reason, [...(unk.get(u.reason) || []), notice.get(u.key)]);
    return `<div class="fw-detail">
      ${x.note ? `<p><b>Hinweis:</b> ${esc(x.note)}</p>` : ''}${x.vpn ? `<p class="fw-vpn"><b>Achtung SSL-VPN:</b> ${esc(x.vpn.text)}</p>` : ''}${x.noVersion ? `<p class="muted">${esc(x.noVersion)}</p>` : ''}
      ${x.affected.length ? `<b>Betroffen von ${plural(x.affected.length, 'Hinweis', 'Hinweisen')}</b><div class="table-wrap fw-adv"><table><thead><tr><th>Schweregrad</th><th>Hinweis</th><th>Behoben</th></tr></thead><tbody>${x.affected.map((a) => row(notice.get(a.key), a)).join('')}</tbody></table></div>` : x.version && x.patch !== 'unknown' ? '<p class="muted">Kein bekannter Hinweis betrifft diese Version.</p>' : ''}
      ${unk.size && x.version ? `<p class="muted small"><b>Nicht prüfbar:</b> ${[...unk].map(([r, ns]) => `${ns.map((n) => `<a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.id)}</a>`).join(', ')} (${esc(r)})`).join(' · ')}</p>` : ''}
      ${x.support ? `<p class="muted small"><b>Support:</b> ${x.support.all.map((s) => `${esc(s.type)} bis ${date(s.end)}`).join(' · ')}</p>` : ''}
      <div class="fw-map"><label>Kunde <select data-map><option value="">– nicht zugeordnet –</option>${x.suggestions.length ? `<optgroup label="Vorschläge">${x.suggestions.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</optgroup>` : ''}<optgroup label="Atera-Kunden">${d.customers.map((c) => `<option value="${esc(c.id)}"${x.customer?.id === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</optgroup></select></label>
        <button class="btn small ghost" type="button" data-hide>${x.hidden ? 'Wieder einblenden' : 'Gerät ausblenden'}</button>
        <span class="muted small">${{ cockpit: 'im Cockpit zugeordnet', atera: 'über das Atera-Gerät', name: 'gleicher Name' }[x.matchedBy] || ''}</span></div>
    </div>`;
  };
  const filtered = () => {
    const q = fwState.q.trim().toLowerCase();
    return (fwState.hidden ? d.devices : list).filter((x) => (!fwState.vendor || x.vendor === fwState.vendor)
      && (!fwState.patch || (fwState.patch === 'todo' ? ['eol', 'outdated'].includes(x.patch) : fwState.patch === 'open' ? !x.customer : fwState.patch === 'nomail' ? canMail(x) && !d.mails[x.key] : fwState.patch === 'nocontract' ? x.contract === false : x.patch === fwState.patch))
      && (!q || `${x.customer?.name || ''} ${x.name} ${x.model || ''} ${x.serial || ''} ${x.version || ''} ${x.affected.map((a) => { const n = notice.get(a.key); return `${n.id} ${n.cves.join(' ')}`; }).join(' ')}`.toLowerCase().includes(q)));
  };
  const draw = () => {
    const rows = filtered();
    $('#fw-rows').innerHTML = rows.map((x) => {
      const isOpen = fwState.open.has(x.key), top = x.affected[0], n = top && notice.get(top.key);
      return `<tr class="fw-row" data-key="${esc(x.key)}">
        <td>${fwPatchChip(x)}</td><td>${custCell(x)}${mailCell(x)}</td>
        <td><button type="button" class="linklike" aria-expanded="${isOpen}">${esc(x.name)}</button><div class="muted small">${esc([FW_VENDOR[x.vendor] || 'Hersteller unbekannt', x.model].filter(Boolean).join(' · '))}${x.serial ? `<br>${x.vendor === 'Ubiquiti' ? 'MAC ' : ''}${esc(x.serial)}` : ''}${x.online === false ? ' · offline' : ''}</div></td>
        <td>${x.version ? esc(x.version) : '<span class="muted">unbekannt</span>'}</td>
        <td>${x.replace ? `<b title="${esc(x.note)}">Gerät tauschen</b>${x.target ? `<div class="muted small">bis dahin ${esc(x.target)}</div>` : ''}` : x.target ? esc(x.target) : '<span class="muted">–</span>'}${x.vpn && x.vpn.version === x.target ? `<div class="fw-vpn small" title="${esc(x.vpn.text)}">SSL-VPN entfällt</div>` : ''}</td>
        <td>${supportCell(x)}</td>
        <td>${n ? `${fwSev(top)} <a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.id.replace('Security Advisory ', ''))}</a>${x.affected.length > 1 ? `<div class="muted small">+ ${x.affected.length - 1} weitere</div>` : ''}` : `<span class="muted">${x.patch === 'unknown' ? 'nicht prüfbar' : 'keine'}</span>`}</td>
      </tr>${isOpen ? `<tr class="fw-open"><td colspan="7">${detail(x)}</td></tr>` : ''}`;
    }).join('') || `<tr><td colspan="7" class="empty">${d.devices.length ? 'Keine Firewall passt zur Auswahl.' : 'Noch keine Firewalls gefunden.'}</td></tr>`;
    $$('#fw-rows .fw-row').forEach((tr) => {
      const key = tr.dataset.key;
      tr.onclick = (e) => { if (e.target.closest('a')) return; if (e.target.closest('[data-mail]')) { openFirewallMailDialog(byKey.get(key), () => { const y = window.scrollY; renderFirewalls().then(() => window.scrollTo(0, y)); }); return; } if (!fwState.open.delete(key)) fwState.open.add(key); draw(); $(`#fw-rows [data-key="${CSS.escape(key)}"] .linklike`)?.focus({ preventScroll: true }); };
      const box = tr.nextElementSibling?.classList.contains('fw-open') ? tr.nextElementSibling : null;
      if (!box) return;
      const save = async (body, msg) => {
        try {
          await api('/security/firewalls/map', { method: 'PUT', body: { key, ...body } });
          toast(msg);
          const y = window.scrollY;
          await renderFirewalls();
          window.scrollTo(0, y);
        } catch (e) { toast(e.message, true); }
      };
      const x = byKey.get(key), sel = box.querySelector('[data-map]');
      sel.onchange = () => save({ customerId: sel.value || null }, sel.value ? 'Firewall zugeordnet' : 'Zuordnung gelöst');
      box.querySelector('[data-hide]').onclick = () => save({ hidden: !x.hidden }, x.hidden ? 'Gerät wieder eingeblendet' : 'Gerät ausgeblendet');
    });
  };
  const drawNotices = () => {
    // ältere Hinweise nur, wenn noch ein Kundengerät betroffen ist (steht am Gerät)
    const recent = d.notices.filter((n) => n.source !== 'nvd' && (n.published || 0) >= d.generatedAt - 180 * 864e5 && (fwState.otherProducts || n.relevant || n.affected.length));
    const names = (keys) => keys.map((k) => { const x = byKey.get(k); return `${esc(x.customer?.name || 'ohne Kunde')} <span class="muted small">(${esc(x.name)})</span>`; }).join(', ');
    $('#fw-notices').innerHTML = recent.map((n) => `<article class="sec-item ${n.affected.length ? (n.exploited ? 'exploited' : 'critical') : ''}">
      <div class="sec-top">${n.exploited ? chip('critical', 'Aktiv ausgenutzt') : ''}${fwSev(n)}<span class="sec-prod">${esc(FW_VENDOR[n.vendor])}</span><span class="muted small sec-date">${date(n.published)} · ${esc(n.id)}</span></div>
      <h3 class="sec-title"><a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.title)}</a></h3>
      <div class="sec-meta">${n.cves.length ? `<span class="muted">${esc(n.cves.slice(0, 4).join(', '))}${n.cves.length > 4 ? ` +${n.cves.length - 4}` : ''}</span>` : ''}
        ${n.affected.length ? `<span><b>${plural(n.affected.length, 'Gerät', 'Geräte')} betroffen:</b> ${names(n.affected)}</span>` : `<span class="muted">${n.relevant ? 'kein Kundengerät nachweislich betroffen' : 'betrifft keine Firewalls'}</span>`}
        ${n.unknown.length ? `<details class="sec-details" style="margin:0"><summary>${plural(n.unknown.length, 'Gerät', 'Geräte')} nicht prüfbar</summary>${names(n.unknown)}</details>` : ''}</div>
    </article>`).join('') || '<div class="banner info"><div><b>Keine Hinweise</b>In den letzten 180 Tagen liegt kein passender Hinweis vor, oder die Quellen sind noch nicht abgerufen.</div></div>';
  };
  draw();
  drawNotices();
  const form = $('#fw-form');
  form.q.oninput = () => { fwState.q = form.q.value; draw(); };
  form.vendor.onchange = () => { fwState.vendor = form.vendor.value; draw(); };
  form.patch.onchange = () => { fwState.patch = form.patch.value; draw(); };
  if (form.showhidden) form.showhidden.onchange = () => { fwState.hidden = form.showhidden.checked; draw(); };
  $('#fw-other').onchange = (e) => { fwState.otherProducts = e.target.checked; drawNotices(); };
  $('#fw-refresh').onclick = () => renderFirewalls({ refresh: true });
}

// ---------- Kunde per E-Mail über Handlungsbedarf an der Firewall informieren ----------
async function openFirewallMailDialog(dev, onDone) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="fm-title"><p class="loading">Bereite E-Mail vor …</p></div>';
  document.body.append(back);
  const modal = back.querySelector('.modal');
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  const preview = (keys) => api('/security/firewalls/mail/preview', { method: 'POST', body: { key: dev.key, ...(keys ? { keys } : {}) } });
  let p;
  try { p = await preview(); } catch (e) {
    modal.innerHTML = `<div class="banner crit"><div><b>E-Mail kann nicht vorbereitet werden</b>${esc(e.message)}</div></div><button class="btn" type="button" data-close>Schließen</button>`;
    modal.querySelector('[data-close]').onclick = close;
    return;
  }
  modal.innerHTML = `
    <h2 id="fm-title" style="margin-bottom:4px">Kunde informieren</h2>
    <p class="muted" style="margin:0 0 14px">${esc(p.customer.name)}${p.party ? ` · weclapp: ${esc(p.party.name)}${p.party.number ? ` (${esc(p.party.number)})` : ''}` : ''}${p.from ? `<br>Absender: ${esc(p.from)}` : ''}${dev.contract === false ? '<br>Nur intern: kein Firewall-Vertrag in weclapp gefunden.' : ''}</p>
    ${p.canSend ? '' : '<div class="banner info"><div><b>Direkter Versand noch nicht eingerichtet</b>Die fertige E-Mail wird in deinem Mailprogramm geöffnet, senden musst du sie dort.</div></div>'}
    <form id="fm-form">
      <div class="field"><label>Firewalls</label><ul class="fm-dev">${p.devices.map((x) => `<li><label class="check"><input type="checkbox" value="${esc(x.key)}" checked><span>${esc(x.name)} <span class="muted small">${esc(x.model)}${x.last ? ` · informiert am ${date(x.last.at)} von ${esc(x.last.by)}` : ''}</span></span></label></li>`).join('')}</ul></div>
      <div class="field"><label for="fm-to">An</label><input id="fm-to" list="fm-list" required autocomplete="off" value="${esc(p.recipients[0]?.email || '')}" placeholder="mehrere durch Komma trennen"><datalist id="fm-list">${p.recipients.map((r) => `<option value="${esc(r.email)}">${esc(r.name)}</option>`).join('')}</datalist>
        ${p.recipientNote ? `<span class="muted small">${esc(p.recipientNote)}</span>` : p.recipients.length > 1 ? `<span class="muted small">Weitere in weclapp: ${p.recipients.slice(1, 8).map((r) => `${esc(r.name)} (${esc(r.email)})`).join(', ')}</span>` : ''}</div>
      <div class="field"><label for="fm-cc">Kopie (optional)</label><input id="fm-cc" autocomplete="off"></div>
      <div class="field"><label for="fm-subject">Betreff</label><input id="fm-subject" maxlength="200" required value="${esc(p.subject)}"></div>
      <div class="field"><label for="fm-text">Text</label><textarea id="fm-text" rows="16" required>${esc(p.text)}</textarea></div>
      <p id="fm-error" class="error" role="alert" hidden></p>
      <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap"><button class="btn ghost" type="button" data-close>Abbrechen</button>${p.canSend ? '' : '<button class="btn" type="button" id="fm-done" hidden>Als gesendet vermerken</button>'}<button class="btn primary" type="submit" id="fm-submit">${p.canSend ? 'E-Mail senden' : 'Im Mailprogramm öffnen'}</button></div>
    </form>`;
  const el = (id) => modal.querySelector(`#fm-${id}`);
  const boxes = [...modal.querySelectorAll('.fm-dev input')], btn = el('submit'), err = el('error');
  const keys = () => boxes.filter((b) => b.checked).map((b) => b.value);
  const fault = (m) => { err.textContent = m; err.hidden = !m; };
  let auto = { subject: p.subject, text: p.text }, seq = 0;
  const label = btn.textContent;
  boxes.forEach((b) => (b.onchange = async () => {
    const mine = ++seq;
    fault('');
    if (!keys().length) { btn.disabled = true; return; }
    // von Hand geänderten Text nie überschreiben
    if (el('text').value !== auto.text || el('subject').value !== auto.subject) { btn.disabled = false; fault('Du hast den Text geändert. Bitte die Geräte im Text selbst anpassen.'); return; }
    btn.disabled = true;
    try {
      const n = await preview(keys());
      if (mine !== seq) return;
      if (el('text').value === auto.text && el('subject').value === auto.subject) { auto = { subject: n.subject, text: n.text }; el('text').value = n.text; el('subject').value = n.subject; }
      btn.disabled = false;
    } catch (e) { if (mine === seq) { fault(e.message); btn.disabled = false; } }
  }));
  const submit = async (manual) => {
    const r = await api('/security/firewalls/mail', { method: 'POST', body: { key: dev.key, keys: keys(), to: el('to').value, cc: el('cc').value, subject: el('subject').value, text: el('text').value, manual } });
    close();
    toast(r.warning || (manual ? 'Als gesendet vermerkt' : `E-Mail an ${r.to.join(', ')} gesendet`), Boolean(r.warning));
    onDone?.();
  };
  modal.querySelector('[data-close]').onclick = close;
  if (el('done')) el('done').onclick = () => submit(true).catch((e) => fault(e.message));
  el('to').focus();
  el('form').onsubmit = async (e) => {
    e.preventDefault();
    fault('');
    if (!p.canSend) {
      const split = (v) => v.split(/[,;]/).map((s) => s.trim()).filter(Boolean).map(encodeURIComponent).join(',');
      const cc = split(el('cc').value);
      const base = `mailto:${split(el('to').value)}?subject=${encodeURIComponent(el('subject').value)}${cc ? `&cc=${cc}` : ''}`;
      const full = `${base}&body=${encodeURIComponent(el('text').value.replace(/\r?\n/g, '\r\n'))}`;
      // Windows/Outlook schneidet lange mailto-Links ab: dann Text über die Zwischenablage
      const open = (href) => Object.assign(document.createElement('a'), { href }).click();
      if (full.length <= 1900) open(full);
      else {
        try { await navigator.clipboard.writeText(el('text').value); } catch { fault('Der Text ist zu lang für die Übergabe. Bitte selbst kopieren und in die E-Mail einfügen.'); }
        open(base);
        if (err.hidden) toast('Text ist in der Zwischenablage: in der E-Mail mit Strg+V einfügen');
      }
      el('done').hidden = false;
      return;
    }
    btn.disabled = true; btn.textContent = 'Wird gesendet …';
    try { await submit(false); } catch (ex) { fault(ex.message); btn.disabled = false; btn.textContent = label; }
  };
}

// ---------- Tickets aus einer Security-Meldung (je betroffenem Kunden eines) ----------
async function openSecurityTicketDialog(item, onDone) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="stk-title"><p class="loading">Suche weclapp-Kunden und Ticket-Stammdaten …</p></div>';
  document.body.append(back);
  const modal = back.querySelector('.modal');
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  back.addEventListener('click', (e) => { if (e.target === back) close(); });
  let meta, prep;
  try {
    [meta, prep] = await Promise.all([api('/atera-tickets/meta'), api(`/security/tickets?key=${encodeURIComponent(item.key)}`)]);
  } catch (e) {
    modal.innerHTML = `<div class="banner crit"><div><b>weclapp nicht erreichbar</b>${esc(e.message)}</div></div><button class="btn" type="button" data-close>Schließen</button>`;
    modal.querySelector('[data-close]').onclick = close;
    return;
  }
  const cves = item.cves.slice(0, 10).join(', ') + (item.cves.length > 10 ? ` (+${item.cves.length - 10})` : '');
  const subject = `Security: ${item.vendor} – ${item.title}`.slice(0, 150);
  const lines = [
    `Sicherheitsmeldung: ${item.title}`,
    `Hersteller/Produkt: ${item.vendor} · ${item.productLabel}`,
    item.exploited ? `ACHTUNG: wird aktiv ausgenutzt${item.kev?.ransomware ? ' (auch durch Ransomware)' : ''}${item.kev?.due ? ` · CISA-Frist ${date(item.kev.due)}` : ''}` : null,
    item.severity ? `Schweregrad: ${SEC_SEV[item.severity]}${item.cvss != null ? ` (CVSS ${nf(item.cvss)})` : ''}` : null,
    cves ? `CVE: ${cves}` : null,
    item.affected?.length ? `Betroffene Versionen:\n${item.affected.map((a) => `- ${a.replace('|', ' bis ')}`).join('\n')}` : null,
    item.fix?.length ? `Lösung:\n${item.fix.map((a) => `- ${a}`).join('\n')}` : null,
    `Hersteller-Info: ${item.url}`,
    '',
    'Aufgabe: installierte Version prüfen und, falls betroffen, Update einspielen bzw. Workaround umsetzen.',
  ].filter((x) => x != null).join('\n');
  const prio = item.exploited || item.severity === 'critical' ? meta.defaults.priorityCritical : meta.defaults.priorityWarning;
  const opt = (list, sel) => list.map((x) => `<option value="${esc(x.id)}" ${String(x.id) === String(sel) ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
  const can = (c) => c.party && !c.ticket;
  const custRow = (c) => `<li><label class="check"><input type="checkbox" value="${esc(c.id)}"${can(c) ? ' checked' : ' disabled'}>
    <span><b>${esc(c.name)}</b>${c.party?.number ? ` <span class="muted small">${esc(c.party.number)}</span>` : ''}
    ${c.ticket ? ` <span class="chip neutral">Ticket ${esc(c.ticket.number)}</span>` : !c.party ? ' <span class="chip warning">kein weclapp-Kunde</span>' : ''}
    ${c.devices.length ? `<br><span class="muted small">${esc(c.devices.slice(0, 6).join(', '))}${c.devices.length > 6 ? ` +${c.devices.length - 6}` : ''}</span>` : ''}</span></label></li>`;
  const missing = prep.customers.filter((c) => !c.party && !c.ticket).length;
  modal.innerHTML = `
    <h2 id="stk-title" style="margin-bottom:4px">Tickets anlegen</h2>
    <p class="muted" style="margin:0 0 14px">${esc(item.vendor)} · ${esc(item.title)}<br>Je ausgewähltem Kunden ein Ticket in weclapp, die betroffenen Geräte aus Atera werden ergänzt.</p>
    ${missing ? `<div class="banner info"><div><b>${plural(missing, 'Kunde', 'Kunden')} ohne weclapp-Zuordnung</b>Unter <a href="#/zuordnung">Kundenzuordnung</a> verknüpfen, dann lassen sich auch dafür Tickets anlegen.</div></div>` : ''}
    <form id="stk-form">
      <div class="field"><label>Kunden <span class="muted small" id="stk-count"></span> <button class="btn small ghost" type="button" id="stk-all">alle / keine</button></label><ul class="stk-cust">${prep.customers.map(custRow).join('')}</ul></div>
      <div class="field"><label for="stk-subject">Betreff</label><input id="stk-subject" maxlength="150" required value="${esc(subject)}"></div>
      <div class="field"><label for="stk-desc">Beschreibung</label><textarea id="stk-desc" rows="9">${esc(lines)}</textarea></div>
      <div class="grid-2" style="gap:0 14px">
        <div class="field"><label for="stk-prio">Priorität</label><select id="stk-prio">${opt(meta.priorities, prio)}</select></div>
        <div class="field"><label for="stk-user">Bearbeiter</label><select id="stk-user"><option value="">– niemand –</option>${opt(meta.users, meta.defaults.assignedUserId)}</select></div>
        <div class="field"><label for="stk-status">Status</label><select id="stk-status">${opt(meta.statuses, meta.defaults.statusId)}</select></div>
        <div class="field"><label for="stk-channel">Kanal</label><select id="stk-channel">${opt(meta.channels, meta.defaults.channelId)}</select></div>
      </div>
      <label class="check"><input type="checkbox" id="stk-notify"><span>Kunden per E-Mail über das neue Ticket informieren (weclapp-Vorlage)</span></label>
      <div id="stk-result" role="status"></div>
      <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap"><button class="btn ghost" type="button" data-close>Abbrechen</button><button class="btn primary" type="submit" id="stk-submit">Tickets anlegen</button></div>
    </form>`;
  const boxes = () => [...modal.querySelectorAll('.stk-cust input:not(:disabled)')];
  const btn = modal.querySelector('#stk-submit');
  const count = () => { const n = boxes().filter((b) => b.checked).length; modal.querySelector('#stk-count').textContent = `(${n} ausgewählt)`; btn.disabled = !n; btn.textContent = n ? `${plural(n, 'Ticket', 'Tickets')} anlegen` : 'Tickets anlegen'; };
  boxes().forEach((b) => (b.onchange = count));
  modal.querySelector('#stk-all').onclick = () => { const on = !boxes().every((b) => b.checked); boxes().forEach((b) => (b.checked = on)); count(); };
  count();
  modal.querySelector('[data-close]').onclick = close;
  modal.querySelector('#stk-form').onsubmit = async (e) => {
    e.preventDefault();
    const ids = boxes().filter((b) => b.checked).map((b) => b.value);
    btn.disabled = true; btn.textContent = 'Wird angelegt …';
    try {
      const r = await api('/security/tickets', { method: 'POST', body: {
        key: item.key, customerIds: ids,
        subject: modal.querySelector('#stk-subject').value,
        description: modal.querySelector('#stk-desc').value,
        priorityId: modal.querySelector('#stk-prio').value,
        assignedUserId: modal.querySelector('#stk-user').value,
        statusId: modal.querySelector('#stk-status').value,
        channelId: modal.querySelector('#stk-channel').value,
        notifyCustomer: modal.querySelector('#stk-notify').checked,
      } });
      const bad = r.results.filter((x) => !x.ticket);
      if (!bad.length) { close(); toast(`${plural(r.created, 'Ticket', 'Tickets')} angelegt`); onDone?.(); return; }
      modal.querySelector('#stk-result').innerHTML = `<div class="banner ${r.created ? 'warn' : 'crit'}"><div><b>${r.created} angelegt, ${bad.length} nicht</b>${r.results.map((x) => `${esc(x.name)}: ${x.ticket ? `Ticket ${esc(x.ticket.number)}` : esc(x.error || x.skipped)}`).join('<br>')}</div></div>`;
      btn.textContent = 'Fertig'; btn.disabled = false;
      btn.onclick = (ev) => { ev.preventDefault(); close(); onDone?.(); };
    } catch (ex) {
      modal.querySelector('#stk-result').innerHTML = `<p class="error" role="alert">${esc(ex.message)}</p>`;
      count();
    }
  };
}

// =====================================================================
// Angebotsboard (eigenes Modul, Gestaltung nach SIT_Angebotsboard_V4)
// =====================================================================
function renderOffer() {
  content.classList.add('board-host');
  renderBoard(content, { api, toast, me: state.me });
}

// =====================================================================
// Helpdesk (weclapp-Tickets): Übersicht und Statistik
const hdState = { view: 'open', user: '', status: '', q: '' };
const HD_TTL = 60e3;
async function loadHelpdesk(force = false) {
  if (!force && state.helpdesk && Date.now() - state.helpdesk.at < HD_TTL) return state.helpdesk.data;
  const data = await api('/helpdesk');
  state.helpdesk = { at: Date.now(), data };
  const b = $('#nav-helpdesk');
  if (b) { b.hidden = !data.stats.unassigned; b.textContent = data.stats.unassigned; b.title = `${plural(data.stats.unassigned, 'Ticket', 'Tickets')} nicht zugewiesen`; }
  return data;
}
const hdTabs = (active) => `<nav class="subtabs" aria-label="Helpdesk">${[['', 'Übersicht'], ['statistik', 'Statistik']].map(([k, l]) => `<a href="#/helpdesk${k ? `/${k}` : ''}"${k === active ? ' aria-current="page"' : ''}>${l}</a>`).join('')}<a href="#/zeiten">Time</a></nav>`;
const hdHead = (d, active, title) => `<div class="page-head"><div><div class="eyebrow">Helpdesk · Tickets aus weclapp</div><h1>${title}</h1></div>
  <div class="page-actions">${hdTabs(active)}<span class="stamp">Stand: ${dateTime(d.generatedAt)}</span><button class="btn ghost small" type="button" id="hd-reload">Aktualisieren</button></div></div>`;
const days = (x) => (x == null ? '–' : x === 0 ? 'heute' : x === 1 ? '1 Tag' : `${x} Tage`);
const tLink = (t) => (t.url ? `<a href="${esc(t.url)}" target="_blank" rel="noopener" title="In weclapp öffnen">${esc(t.number || '–')} ↗</a>` : esc(t.number || ''));

async function hdLoad(render) {
  const seq = navSeq;
  if (!state.helpdesk) content.innerHTML = '<p class="loading">Lade Tickets aus weclapp …</p>';
  let d;
  try { d = await loadHelpdesk(); } catch (e) {
    if (stale(seq)) return;
    content.innerHTML = `<div class="banner crit"><div><b>Tickets nicht verfügbar</b>${esc(e.message)}</div></div>`;
    return;
  }
  if (stale(seq)) return;
  render(d);
  const rl = $('#hd-reload');
  if (rl) rl.onclick = async () => { rl.disabled = true; try { await loadHelpdesk(true); } catch { /* Meldung beim nächsten Laden */ } if (!stale(seq)) render(state.helpdesk.data); };
}

function renderHelpdesk() {
  hdLoad((d) => {
    const s = d.stats;
    const me = String(state.me?.user?.id || '');
    const VIEWS = [['open', 'Alle offenen', s.open], ['mine', 'Meine', s.mine], ['unassigned', 'Nicht zugewiesen', s.unassigned], ['idle', 'Ohne Bewegung > 7 Tage', s.idle7]];
    content.innerHTML = `${hdHead(d, '', 'Tickets')}
      <section class="kpis">
        <div class="kpi"><div class="label">Offene Tickets</div><div class="value">${s.open}</div><div class="sub">${s.avgAgeDays != null ? `im Schnitt ${nf(s.avgAgeDays)} Tage alt` : 'in weclapp'}</div></div>
        <div class="kpi ${s.unassigned ? 'warn' : ''}"><div class="label">Nicht zugewiesen</div><div class="value">${s.unassigned}</div><div class="sub">ohne Bearbeiter</div></div>
        <div class="kpi"><div class="label">Meine</div><div class="value">${s.mine}</div><div class="sub">mir zugewiesen</div></div>
        <div class="kpi ${s.idle7 ? 'warn' : ''}"><div class="label">Ohne Bewegung</div><div class="value">${s.idle7}</div><div class="sub">über 7 Tage nicht geändert${s.waiting ? ` · ${s.waiting} wartend nicht mitgezählt` : ''}</div></div>
        <div class="kpi"><div class="label">Neu diese Woche</div><div class="value">${s.newThisWeek ?? '–'}</div><div class="sub">angelegt seit Montag</div></div>
        <div class="kpi"><div class="label">Erledigt diese Woche</div><div class="value">${s.closedThisWeek}</div><div class="sub">auf erledigt gesetzt</div></div>
      </section>
      <div class="toolbar hd-toolbar">
        <div class="seg" role="group" aria-label="Ansicht">${VIEWS.map(([k, l, c]) => `<button type="button" data-hd-view="${k}" aria-pressed="${hdState.view === k}">${esc(l)} (${c})</button>`).join('')}</div>
        <select id="hd-user" aria-label="Bearbeiter"><option value="">Alle Bearbeiter</option>${d.users.map((u) => `<option${hdState.user === u ? ' selected' : ''}>${esc(u)}</option>`).join('')}</select>
        <select id="hd-status" aria-label="Status"><option value="">Alle Status</option>${d.statuses.map((x) => `<option${hdState.status === x.name ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
        <input id="hd-search" class="search" type="search" placeholder="Nummer, Betreff oder Kunde …" value="${esc(hdState.q)}" aria-label="Tickets suchen">
      </div>
      <div class="card" id="hd-list"></div>`;
    const draw = () => {
      const q = hdState.q.trim().toLowerCase();
      const rows = d.open.filter((t) => ({ open: true, mine: t.assigneeId === me, unassigned: !t.assigneeId, idle: t.idleDays > 7 && !/WAIT/i.test(t.statusType || '') })[hdState.view]
        && (!hdState.user || t.assignee === hdState.user) && (!hdState.status || t.status === hdState.status)
        && (!q || `${t.number} ${t.subject} ${t.customer}`.toLowerCase().includes(q)));
      const topRank = Math.max(...d.open.map((t) => t.priorityRank), 0);
      $('#hd-list').innerHTML = rows.length ? `<div class="card-head"><h2>${plural(rows.length, 'Ticket', 'Tickets')}</h2><span class="muted small">höchste Priorität zuerst, dann am längsten unverändert</span></div>
        <div class="table-wrap"><table class="hd-table"><thead><tr><th>Nr.</th><th>Betreff</th><th>Kunde</th><th>Status</th><th>Bearbeiter</th><th>Priorität</th>${d.hasCreated ? '<th class="num">Alter</th>' : ''}<th class="num">Letzte Änderung</th></tr></thead><tbody>
        ${rows.map((t) => `<tr><td class="hd-no">${tLink(t)}</td><td class="wrap">${esc(t.subject)}${t.type ? ` <span class="muted small">${esc(t.type)}</span>` : ''}</td><td class="wrap">${esc(t.customer || '–')}</td><td>${esc(t.status || '–')}</td>
          <td>${t.assignee ? esc(t.assignee) : chip('warning', 'nicht zugewiesen')}</td><td>${t.priority ? (t.priorityRank === topRank && topRank > 0 ? chip('critical', t.priority) : t.priorityRank >= topRank - 1 && topRank > 1 ? chip('warning', t.priority) : esc(t.priority)) : '–'}</td>
          ${d.hasCreated ? `<td class="num">${days(t.ageDays)}</td>` : ''}<td class="num">${t.idleDays > 7 && !/WAIT/i.test(t.statusType || '') ? chip('warning', `vor ${t.idleDays} Tagen`) : esc(days(t.idleDays) === 'heute' ? 'heute' : `vor ${days(t.idleDays)}`)}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="empty">Keine Tickets in dieser Auswahl.</p>';
    };
    draw();
    $$('[data-hd-view]').forEach((b) => { b.onclick = () => { hdState.view = b.dataset.hdView; $$('[data-hd-view]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); draw(); }; });
    $('#hd-user').onchange = (e) => { hdState.user = e.target.value; draw(); };
    $('#hd-status').onchange = (e) => { hdState.status = e.target.value; draw(); };
    $('#hd-search').oninput = (e) => { hdState.q = e.target.value; draw(); };
  });
}

const hdBars = (rows, empty = 'Keine Daten') => {
  if (!rows?.length) return `<p class="empty">${esc(empty)}</p>`;
  const max = Math.max(1, ...rows.map((x) => x.count));
  return `<div class="aging hd-bars">${rows.map((x) => `<div class="ag-row"><span title="${esc(x.name ?? x.label)}">${esc(x.name ?? x.label)}</span><span class="ag-bar"><i style="width:${(x.count / max) * 100}%"></i></span><span class="num">${x.count}</span></div>`).join('')}</div>`;
};
function weekChart(weeks) {
  const max = Math.max(1, ...weeks.flatMap((w) => [w.created || 0, w.closed]));
  return `<div class="pairchart" role="img" aria-label="Neue und erledigte Tickets je Woche">${weeks.map((w, i) => `<div class="pc-col" title="${esc(w.label)}: ${w.created ?? '–'} neu, ${w.closed} erledigt">
    <div class="pc-bars"><i class="prev" style="height:${((w.created || 0) / max) * 100}%"></i><i class="cur" style="height:${(w.closed / max) * 100}%"></i></div><span>${i % 2 === weeks.length % 2 ? '' : esc(w.label.replace('KW ', ''))}</span></div>`).join('')}</div>
    <div class="pc-legend"><span><i class="prev"></i>neu</span><span><i class="cur"></i>erledigt</span><span class="muted">Kalenderwoche</span></div>`;
}

function renderHelpdeskStats() {
  hdLoad((d) => {
    const s = d.stats;
    const created12 = d.hasCreated ? s.weeks.reduce((a, w) => a + (w.created || 0), 0) : null;
    content.innerHTML = `${hdHead(d, 'statistik', 'Helpdesk-Statistik')}
      <section class="kpis">
        <div class="kpi"><div class="label">Neu in ${d.weeks} Wochen</div><div class="value">${created12 ?? '–'}</div><div class="sub">${created12 != null ? `Ø ${nf(Math.round((created12 / d.weeks) * 10) / 10)} pro Woche` : 'Anlagedatum fehlt in weclapp'}</div></div>
        <div class="kpi"><div class="label">Erledigt in ${d.weeks} Wochen</div><div class="value">${s.closed12w}</div><div class="sub">Ø ${nf(Math.round((s.closed12w / d.weeks) * 10) / 10)} pro Woche</div></div>
        <div class="kpi"><div class="label">Durchlaufzeit</div><div class="value">${s.medianLeadDays != null ? `${nf(s.medianLeadDays)} Tage` : '–'}</div><div class="sub">Median, angelegt bis erledigt</div></div>
        <div class="kpi"><div class="label">Offen</div><div class="value">${s.open}</div><div class="sub">${s.avgAgeDays != null ? `Ø ${nf(s.avgAgeDays)} Tage alt` : ''}</div></div>
      </section>
      <div class="card"><div class="card-head"><h2>Neue und erledigte Tickets je Woche</h2><span class="muted small">letzte ${d.weeks} Wochen</span></div>${weekChart(s.weeks)}
        ${created12 != null && s.closed12w < created12 ? `<p class="muted small" style="margin:8px 0 0">Es kommen mehr Tickets herein (${created12}), als erledigt werden (${s.closed12w}) – der Rückstand wächst.</p>` : ''}</div>
      <div class="grid-2" style="margin-top:18px">
        <div class="card"><div class="card-head"><h2>Offen nach Bearbeiter</h2></div>${hdBars(s.byAssignee, 'Keine offenen Tickets')}</div>
        <div class="card"><div class="card-head"><h2>Erledigt nach Bearbeiter</h2><span class="muted small">letzte ${d.weeks} Wochen</span></div>${hdBars(s.closedByAssignee, 'Keine erledigten Tickets')}</div>
      </div>
      <div class="grid-2" style="margin-top:18px">
        <div class="card"><div class="card-head"><h2>Offen nach Kunde</h2><span class="muted small">Top 10</span></div>${hdBars(s.byCustomer, 'Keine offenen Tickets')}</div>
        <div class="card"><div class="card-head"><h2>Alter der offenen Tickets</h2></div>${s.ageBuckets ? hdBars(s.ageBuckets) : '<p class="empty">weclapp liefert kein Anlagedatum.</p>'}</div>
      </div>
      <div class="grid-2" style="margin-top:18px">
        <div class="card"><div class="card-head"><h2>Offen nach Status</h2></div>${hdBars(s.byStatus, 'Keine offenen Tickets')}</div>
        <div class="card"><div class="card-head"><h2>Offen nach Priorität</h2></div>${hdBars(s.byPriority, 'Keine offenen Tickets')}</div>
      </div>
      <div class="card" style="margin-top:18px"><h3>So wird gerechnet</h3><ul class="muted small" style="margin:6px 0 0;padding-left:18px">
        <li>Grundlage sind alle offenen Tickets und alle, die in den letzten ${d.weeks} Wochen geändert wurden – mit deinen weclapp-Rechten.</li>
        <li>„Erledigt“ sind Tickets in einem abschließenden Status (z. B. geschlossen, gelöst). Als Erledigungsdatum gilt die letzte Änderung.</li>
        <li>Durchlaufzeit: Median von „angelegt“ bis „zuletzt geändert“ der erledigten Tickets.</li>
      </ul></div>`;
  });
}

// Zeiten (SIT-Time eingebettet)
// =====================================================================
// SIT-Time läuft als eigene App (time.schwaiger-it.at) und wird hier nur angezeigt: immer aktuell,
// dieselben Timer wie am Handy. Die Microsoft-Anmeldung lässt sich nicht einbetten – meldet sich
// SIT-Time nicht, öffnet "Bei SIT-Time anmelden" sie kurz in einem Popup.
let timeMsg = null;
function timeFetch(path) {
  const url = state.me?.links?.time;
  if (!url) return Promise.reject(new Error('SIT-Time nicht konfiguriert'));
  return fetch(`${url}/api${path}`, { credentials: 'include' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`SIT-Time ${r.status}`))));
}
function renderTime() {
  const url = state.me?.links?.time;
  if (!url) { content.innerHTML = '<div class="banner warn"><div><b>SIT-Time nicht konfiguriert</b>TIME_URL fehlt in der Cockpit-Konfiguration.</div></div>'; return; }
  const origin = new URL(url).origin;
  const seq = navSeq;
  content.innerHTML = `<div class="time-wrap">
    <iframe class="time-frame" src="${esc(url)}/" title="SIT-Time Zeiterfassung" allow="camera; clipboard-write"></iframe>
    <div class="time-overlay" hidden><div class="card">
      <h2>SIT-Time meldet sich nicht</h2>
      <p class="muted">Meist ist die Microsoft-Anmeldung von SIT-Time abgelaufen. Sie lässt sich nicht im Cockpit anzeigen – ein kleines Fenster öffnet sie, danach geht es hier weiter.</p>
      <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn primary" type="button" data-time-login>Bei SIT-Time anmelden</button><a class="btn ghost" href="${esc(url)}/" target="_blank" rel="noopener">In eigenem Tab öffnen</a></div>
    </div></div></div>`;
  const frame = content.querySelector('.time-frame');
  const overlay = content.querySelector('.time-overlay');
  let alive = false;
  if (timeMsg) window.removeEventListener('message', timeMsg);
  timeMsg = (e) => {
    if (e.origin !== origin || e.data?.type !== 'sit-time') return;
    if (e.data.state === 'ready' || e.data.state === 'login') { alive = true; overlay.hidden = true; }
    if (e.data.state === 'auth-ok') { overlay.hidden = true; frame.src = `${url}/`; }
  };
  window.addEventListener('message', timeMsg);
  setTimeout(() => { if (!alive && !stale(seq)) overlay.hidden = false; }, 8000);
  content.querySelector('[data-time-login]').onclick = () => window.open(`${url}/?popup=1`, 'sit-time-login', 'width=520,height=680');
}

// ---------- Start ----------
(async () => {
  try {
    state.me = await api('/me');
    showApp();
  } catch {
    try { const h = await fetch('/healthz').then((r) => r.json()); $('#login-demo').hidden = !h.demo; } catch { /* egal */ }
    showLogin();
  }
})();
