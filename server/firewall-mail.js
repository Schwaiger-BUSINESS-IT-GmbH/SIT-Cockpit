// Kunden per E-Mail über Handlungsbedarf an ihrer Firewall informieren.
// Eine Mail je Kunde mit allen gewählten Geräten. Der Text ist ein Vorschlag, gesendet wird nur auf Knopfdruck.
// Bewusst nicht im Text: Firmware-Version, CVE-Nummern und Seriennummer – eine Mail ist nicht vertraulich
// und würde Dritten zeigen, wie das Gerät angreifbar ist.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { firewallReport } from './firewalls.js';
import { mailConfigured, sendMail } from './mail.js';
import { resolveParty } from './customermap.js';
import { customerContacts, request, unwrap } from './weclapp.js';

const company = JSON.parse(fs.readFileSync(new URL('../config/angebotsboard.json', import.meta.url), 'utf8')).company;
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const EMAIL = /^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+\.[^\s@<>,;:"()[\]\\.]{2,}$/;

// ---------------------------------------------------------------- Verlauf
const file = () => path.join(config.dataDir, 'firewall-mails.json');
const load = () => { try { return JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { return []; } };
function record(entry) {
  const all = [...load(), entry].slice(-3000);
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(`${file()}.tmp`, JSON.stringify(all));
  fs.renameSync(`${file()}.tmp`, file());
}
/** Letzte Mail je Gerät: { [key]: { at, by, to } } */
export function lastMails() {
  const out = {};
  for (const m of load()) for (const k of m.keys) out[k] = { at: m.at, by: m.by, to: m.to };
  return out;
}

// ---------------------------------------------------------------- Text
export const needsAction = (d) => Boolean(d.replace) || ['critical', 'eol', 'outdated'].includes(d.patch);
const VENDOR = { Fortinet: 'Fortinet', Ubiquiti: 'UniFi' };

/** Absatz zu einem Gerät, für Kunden verständlich; notices = Map key -> Hinweis */
export function deviceText(d, notices) {
  const out = [];
  const known = d.affected.length > 0;
  if (d.affected.some((a) => a.exploited)) out.push('Für die installierte Software ist eine Sicherheitslücke bekannt, die weltweit bereits für Angriffe ausgenutzt wird.');
  else if (d.patch === 'critical') out.push('Für die installierte Software ist eine kritische Sicherheitslücke bekannt.');
  else if (known) out.push('Für die installierte Software sind Sicherheitslücken bekannt.');
  if (d.affected.some((a) => /ssl.?vpn/i.test(notices.get(a.key)?.title || ''))) out.push('Betroffen ist auch der Fernzugriff über SSL-VPN, sofern Sie ihn verwenden.');
  if (d.replace) {
    out.push('Der Hersteller stellt für dieses Modell keine Sicherheitsupdates mehr bereit. Das Gerät sollte deshalb durch ein aktuelles Modell ersetzt werden.');
    if (d.target) out.push('Bis zum Tausch spielen wir die letzte verfügbare Version ein.');
  } else {
    if (d.patch === 'eol' || (d.vendor === 'Fortinet' && /keinen Support mehr/.test(d.note || ''))) out.push('Die installierte Softwareversion wird vom Hersteller nicht mehr gepflegt.');
    out.push(known || d.patch === 'eol' ? 'Wir müssen die Software der Firewall aktualisieren.' : 'Für die Firewall steht ein Update des Herstellers bereit, das wir einspielen möchten.');
    if (d.vpn && d.vpn.version === d.target) out.push('Wichtig: Mit der neuen Version entfällt der bisherige Fernzugriff über SSL-VPN. Falls Sie ihn verwenden, stellen wir ihn vorher auf ein anderes VPN-Verfahren um.');
    if (d.support?.state === 'expired') out.push('Für das Update ist eine gültige Herstellerlizenz nötig. Diese ist nach unseren Daten abgelaufen und müsste verlängert werden.');
  }
  return `• ${d.name} (${[VENDOR[d.vendor], d.model].filter(Boolean).join(' ') || 'Firewall'})\n  ${out.join(' ')}`;
}

export function mailParts(devices, session) {
  const risk = devices.some((d) => d.affected.length || d.replace || d.patch === 'eol');
  const swap = devices.every((d) => d.replace);
  const many = devices.length > 1;
  return {
    subject: risk ? `Handlungsbedarf: Sicherheit Ihrer Firewall${many ? 's' : ''}` : `Update für Ihre Firewall${many ? 's' : ''}`,
    intro: `Sehr geehrte Damen und Herren,\n\nbei der Überprüfung der von uns betreuten Systeme haben wir bei ${many ? 'folgenden Firewalls' : 'folgender Firewall'} Handlungsbedarf festgestellt:`,
    outro: `${swap ? 'Bitte melden Sie sich bei uns, damit wir den Tausch mit Ihnen besprechen können.' : 'Während der Arbeiten ist die Internetverbindung kurz unterbrochen. Bitte nennen Sie uns daher einen passenden Termin, gerne auch am Tagesrand.'}${risk ? ' Wir empfehlen, das möglichst rasch zu erledigen.' : ''}\n\nBei Fragen sind wir gerne für Sie da.\n\nFreundliche Grüße\n${session.name || ''}\n\n${company.name}\n${company.address}\n${company.email}`,
  };
}
export const buildText = (p, texts) => `${p.intro}\n\n${texts.join('\n\n')}\n\n${p.outro}`;

// ---------------------------------------------------------------- Kunde und Empfänger
/** Mailadressen aus weclapp: Kunde zuerst, dann Ansprechpartner */
async function recipients(token, partyId) {
  const out = new Map();
  const add = (email, name) => { const e = String(email || '').trim(); if (EMAIL.test(e) && !out.has(e.toLowerCase())) out.set(e.toLowerCase(), { email: e, name }); };
  const p = unwrap(await request(token, 'GET', `/party/id/${encodeURIComponent(partyId)}`));
  add(p.email, 'Kunde');
  const contacts = await customerContacts(token, partyId).catch(() => []);
  if (contacts.length) {
    const rows = await request(token, 'GET', '/party', { query: { 'id-in': JSON.stringify(contacts.slice(0, 100).map((c) => c.id)), properties: 'id,firstName,lastName,email', pageSize: 100 } }).then(unwrap).catch(() => []);
    for (const c of rows || []) add(c.email, [c.firstName, c.lastName].filter(Boolean).join(' ') || 'Ansprechpartner');
  }
  return [...out.values()];
}

/** Gerät und alle Geräte desselben Kunden mit Handlungsbedarf */
async function loadDevices(key) {
  const r = await firewallReport();
  const d = r.devices.find((x) => x.key === key);
  if (!d) throw bad('Gerät nicht gefunden', 404);
  if (!d.customer) throw bad('Bitte zuerst einen Kunden zuordnen');
  if (!needsAction(d)) throw bad('Bei diesem Gerät ist kein Handlungsbedarf bekannt');
  const devices = r.devices.filter((x) => !x.hidden && x.customer?.id === d.customer.id && needsAction(x));
  return { customer: d.customer, devices, notices: new Map(r.notices.map((n) => [n.key, n])) };
}
const pick = (devices, keys) => { const want = new Set(Array.isArray(keys) ? keys.map(String) : []); return devices.filter((d) => want.has(d.key)); };

/** Vorschau für den Dialog. keys = gewählte Geräte (Standard: alle des Kunden mit Handlungsbedarf) */
export async function prepare(token, { key, keys }, session) {
  const { customer, devices, notices } = await loadDevices(String(key || ''));
  const chosen = keys ? pick(devices, keys) : devices;
  const mails = lastMails();
  let party = null, to = [], note = null;
  if (!keys) { // beim Umschalten der Geräte nur den Text neu bauen
    try {
      party = await resolveParty(token, customer);
      if (party) to = await recipients(token, party.id);
      note = !party ? 'Kunde ist nicht mit weclapp verknüpft, bitte die Adresse selbst eintragen.' : !to.length ? 'In weclapp ist keine E-Mail-Adresse hinterlegt, bitte selbst eintragen.' : null;
    } catch { note = 'Adressen aus weclapp nicht lesbar, bitte selbst eintragen.'; }
  }
  const p = mailParts(chosen.length ? chosen : devices, session);
  return {
    customer, party: party && { name: party.name, number: party.number }, recipients: to, recipientNote: note,
    devices: devices.map((d) => ({ key: d.key, name: d.name, model: d.model || '', last: mails[d.key] || null })),
    subject: p.subject, text: chosen.length ? buildText(p, chosen.map((d) => deviceText(d, notices))) : '',
    canSend: mailConfigured(), from: mailConfigured() ? config.mail.from : null,
  };
}

const addresses = (v, label) => {
  const list = [...new Set((Array.isArray(v) ? v : String(v || '').split(/[,;\n]/)).map((s) => String(s).trim()).filter(Boolean))];
  const wrong = list.find((e) => !EMAIL.test(e) || e.length > 254);
  if (wrong) throw bad(`${label}: „${wrong.slice(0, 80)}“ ist keine gültige E-Mail-Adresse`);
  if (list.length > 10) throw bad(`${label}: höchstens 10 Adressen`);
  return list;
};

const busy = new Set();
/** Senden (oder mit manual nur vermerken, dass die Mail aus dem eigenen Mailprogramm gesendet wurde) */
export async function send(token, body, session) {
  const { customer, devices } = await loadDevices(String(body.key || ''));
  const chosen = pick(devices, body.keys);
  if (!chosen.length) throw bad('Bitte mindestens ein Gerät auswählen');
  const to = addresses(body.to, 'An'), cc = addresses(body.cc, 'Kopie');
  if (!to.length) throw bad('Bitte eine E-Mail-Adresse eintragen');
  const subject = String(body.subject || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const text = String(body.text || '').trim();
  if (subject.length < 3) throw bad('Bitte einen Betreff eingeben');
  if (!body.manual && text.length < 20) throw bad('Bitte einen Text eingeben');
  if (text.length > 20000) throw bad('Der Text ist zu lang');
  // Doppelklick oder zwei Mitarbeiter gleichzeitig: dieselbe Mail nicht zweimal
  if (busy.has(customer.id)) throw bad('An diesen Kunden wird gerade schon eine E-Mail gesendet', 409);
  busy.add(customer.id);
  try {
    const dup = load().find((m) => m.customerId === customer.id && m.subject === subject && Date.now() - m.at < 120e3 && to.every((t) => m.to.includes(t)));
    if (dup) throw bad(`Diese E-Mail wurde gerade schon von ${dup.by} gesendet`, 409);
    if (!body.manual) await sendMail({ to, cc, subject, text });
    try {
      record({ at: Date.now(), by: session.name || String(session.userId || ''), customerId: customer.id, customer: customer.name, keys: chosen.map((d) => d.key), to, cc, subject, manual: body.manual === true });
    } catch (e) { console.error('Firewall-Mail: Verlauf nicht gespeichert:', e.message); return { ok: true, to, warning: 'Gesendet, konnte aber nicht im Cockpit vermerkt werden' }; }
  } finally { busy.delete(customer.id); }
  return { ok: true, to };
}
