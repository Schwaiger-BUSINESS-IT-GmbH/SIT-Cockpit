// E-Mail-Versand über Microsoft 365 (Graph sendMail) aus genau einem Postfach (MAIL_FROM).
// Zugang: App-Registrierung mit Client-Secret, in Exchange auf dieses Postfach beschränkt (README, „Firewalls“).
// Ohne Zugang ist der Versand aus, das Cockpit öffnet die Mail dann nur im Mailprogramm.
// https://learn.microsoft.com/en-us/graph/api/user-sendmail
import { config } from './config.js';

const cfg = config.mail;
const fail = (msg, status = 502) => Object.assign(new Error(msg), { status });
export const mailConfigured = () => Boolean(cfg.tenantId && cfg.clientId && cfg.clientSecret && cfg.from);

let token = { value: null, until: 0 };
async function getToken() {
  if (token.value && Date.now() < token.until) return token.value;
  let res;
  try {
    res = await fetch(`${cfg.loginUrl}/${encodeURIComponent(cfg.tenantId)}/oauth2/v2.0/token`, {
      method: 'POST', signal: AbortSignal.timeout(20000),
      body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }),
    });
  } catch { throw fail('Microsoft-Anmeldung nicht erreichbar, die E-Mail wurde nicht gesendet'); }
  const d = await res.json().catch(() => ({}));
  // Nur die Fehlernummer weitergeben (z. B. AADSTS7000222 = Secret abgelaufen)
  if (!res.ok || !d.access_token) throw fail(`Microsoft-Anmeldung abgelehnt (${/AADSTS\d+/.exec(d.error_description || '')?.[0] || `HTTP ${res.status}`}), die E-Mail wurde nicht gesendet. MAIL_CLIENT_ID und MAIL_CLIENT_SECRET prüfen`);
  token = { value: d.access_token, until: Date.now() + Math.max(60, (Number(d.expires_in) || 3600) - 300) * 1000 };
  return token.value;
}

const toHtml = (t) => `<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt">${String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r?\n/g, '<br>')}</div>`;
const rcpt = (list) => list.map((address) => ({ emailAddress: { address } }));

export async function sendMail({ to, cc = [], subject, text }) {
  if (!mailConfigured()) throw fail('Der direkte Versand ist nicht eingerichtet (MAIL_… in Azure)', 409);
  const bearer = await getToken();
  let res;
  try {
    res = await fetch(`${cfg.graphUrl}/users/${encodeURIComponent(cfg.from)}/sendMail`, {
      method: 'POST', signal: AbortSignal.timeout(30000), headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { subject, body: { contentType: 'HTML', content: toHtml(text) }, toRecipients: rcpt(to), ccRecipients: rcpt(cc) }, saveToSentItems: true }),
    });
  } catch { throw fail(`Keine Antwort von Microsoft 365. Ob die E-Mail gesendet wurde, ist unklar: bitte „Gesendete Elemente“ von ${cfg.from} prüfen, bevor du es noch einmal versuchst`); }
  if (res.status === 401 || res.status === 403) { token = { value: null, until: 0 }; throw fail(`Microsoft 365 erlaubt den Versand aus ${cfg.from} nicht (HTTP ${res.status}), die E-Mail wurde nicht gesendet`); }
  if (res.status !== 202) throw fail(`Microsoft 365 hat die E-Mail nicht angenommen (HTTP ${res.status})`);
}
