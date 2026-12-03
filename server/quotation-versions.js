// Angebotsversionen: mehrere weclapp-Angebote mit gleicher Nummer (Versionsfeld) oder
// Nummernanhang ("24100-2", "24100/2", "24100 V2") gehören zu einem Angebot.
export const OPEN_QUOTATION = ['OPEN', 'ENTRY_COMPLETED', 'INQUIRED'];
const n = (v) => (v == null || v === '' ? 0 : Number(v) || 0);

/** Angebotsnummer ohne Versionsanhang: "24100-2", "24100/2", "24100 V2", "AN-24100.3" -> Basis */
export function baseNumber(num) {
  const s = String(num || '').trim();
  const m = s.match(/^(.*?\d)\s*(?:[-/._]\s*(?:v(?:ersion)?\s*)?|\s+v(?:ersion)?\s*)(\d{1,2})$/i);
  return m ? m[1] : s;
}
/** Versionsnummer aus Feld oder Nummernanhang */
export const versionNo = (q, field) => n(field && q[field]) || n(String(q.quotationNumber || '').match(/(?:[-/._]\s*(?:v(?:ersion)?\s*)?|\s+v(?:ersion)?\s*)(\d{1,2})$/i)?.[1]) || 1;
/** stabile Gruppen-ID (URL-tauglich) */
export const groupId = (customerId, number) => `g-${String(customerId || 'x').replace(/[^\w.-]/g, '')}-${baseNumber(number).replace(/[^\w.-]/g, '_')}`.slice(0, 100);

/** offene Angebote zu Gruppen (je Kunde + Basisnummer) zusammenfassen; neueste Version vorne */
export function groupVersions(rows, field) {
  const groups = new Map();
  for (const q of rows) {
    const id = groupId(q.customerId, q.quotationNumber);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(q);
  }
  return [...groups.entries()].map(([id, list]) => ({
    id,
    versions: list.sort((a, b) => versionNo(b, field) - versionNo(a, field) || n(b.quotationDate) - n(a.quotationDate) || n(b.id) - n(a.id)),
  }));
}

