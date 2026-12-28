// Welche Kunden haben einen aktiven weclapp-Vertrag mit Firewall-Leistung?
// Für alle angemeldeten Mitarbeiter sichtbar, deshalb geht nur ja/nein je Kunde hinaus –
// keine Preise, Mengen, Positionen oder Vertragsnummern (die bleiben bei der Gruppe Finanzen).
import { config } from './config.js';
import { request, unwrap } from './weclapp.js';
import { activeContracts } from './contracts.js';
import { mappingOverview, weclappCustomers } from './customermap.js';

/** Vertrag nennt die Firewall-Leistung im Vertragsnamen, Positionstext oder Artikelnamen */
export function firewallParties(contracts, articleNames, pattern) {
  const re = new RegExp(pattern, 'i');
  return new Set(contracts.filter((c) => re.test(c.name || '')
    || (c.contractItems || []).some((it) => re.test(`${it.title || ''} ${articleNames.get(String(it.articleId)) || ''}`))).map((c) => String(c.partyId)));
}

async function articleNames(token, contracts) {
  const ids = [...new Set(contracts.flatMap((c) => (c.contractItems || []).map((it) => it.articleId)).filter(Boolean).map(String))];
  const out = new Map();
  for (let i = 0; i < ids.length; i += 100) {
    const rows = unwrap(await request(token, 'GET', '/article', { query: { 'id-in': JSON.stringify(ids.slice(i, i + 100)), properties: 'id,name', pageSize: 100 } }));
    for (const a of rows) out.set(String(a.id), a.name || '');
  }
  return out;
}

/**
 * Ergänzt den Bericht: je Gerät contract = true | false | null (Kunde nicht mit weclapp verknüpft oder nicht lesbar)
 * und contracts.withoutDevice = Kunden mit Firewall-Vertrag, zu denen kein Gerät in der Liste steht.
 * Schlägt die Abfrage fehl, bleibt die Firewall-Liste vollständig und der Grund steht in contracts.error.
 */
export async function addContracts(report, token) {
  const blank = (error) => ({ ...report, devices: report.devices.map((d) => ({ ...d, contract: null })), contracts: { error, withoutDevice: [] } });
  try {
    const rows = await activeContracts(token);
    const [names, mapping, parties] = await Promise.all([articleNames(token, rows), mappingOverview(token), weclappCustomers(token)]);
    const withContract = firewallParties(rows, names, config.firewalls.contractPattern);
    const partyOf = new Map(mapping.customers.filter((c) => c.current?.id).map((c) => [c.ateraId, String(c.current.id)]));
    // Kunden ohne Server/Firewall in Atera stehen nicht in der Kundenzuordnung: dort zählt nur der gleiche Name
    const known = new Set(mapping.customers.map((c) => c.ateraId));
    for (const c of report.customers) {
      if (known.has(c.id)) continue;
      const same = parties.filter((p) => p.name.trim().toLowerCase() === c.name.trim().toLowerCase());
      if (same.length === 1) partyOf.set(c.id, same[0].id);
    }
    const devices = report.devices.map((d) => {
      const party = d.customer && partyOf.get(d.customer.id);
      return { ...d, contract: party ? withContract.has(party) : null };
    });
    const covered = new Set(devices.filter((d) => d.customer && !d.hidden).map((d) => partyOf.get(d.customer.id)));
    const partyName = new Map(parties.map((p) => [p.id, p.name]));
    const withoutDevice = [...withContract].filter((id) => !covered.has(id)).map((id) => partyName.get(id) || 'Kunde nicht lesbar').sort((a, b) => a.localeCompare(b, 'de'));
    return { ...report, devices, contracts: { error: null, count: withContract.size, withoutDevice } };
  } catch (e) {
    return blank(e.status === 401 || e.status === 403 ? 'keine Berechtigung für Verträge in weclapp' : e.message);
  }
}
