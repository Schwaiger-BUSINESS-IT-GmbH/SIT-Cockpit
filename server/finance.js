// Finanz-Dashboard für Geschäftsführung und Buchhaltung (nur Entra-Gruppe).
// Quellen: weclapp – Bankkonten (inkl. weclapp-Bankanbindung), Bankbuchungen,
// Ausgangs- und Eingangsrechnungen, Verträge. Jeder Bereich lädt für sich;
// fehlt ein Recht in weclapp, bleibt nur dieser Bereich leer.
//
// Hinweise zur Genauigkeit (stehen auch im Dashboard):
//  - weclapp führt keinen offenen Restbetrag je Rechnung -> offene Rechnungen mit vollem Betrag.
//  - USt-Zahllast ist eine Näherung aus Rechnungsbeträgen, keine UVA.
import { request, unwrap } from './weclapp.js';
import { monthlyValue } from './sales.js';
import { activeContracts } from './contracts.js';
import { config } from './config.js';

const get = (token, p, query) => request(token, 'GET', p, { query }).then(unwrap);
const n = (v) => (v == null || v === '' ? 0 : Number(v) || 0);
const r2 = (x) => Math.round(x * 100) / 100;
const D = 864e5;
const section = (p) => p.catch((e) => ({ error: e.status === 403 ? 'Keine Berechtigung in weclapp' : e.message }));
const ok = (x) => x && !x.error;
// Eingangsrechnungen, die so lange überfällig sind, sind meist schon bezahlt (nur in weclapp nicht abgeglichen)
const STALE_DAYS = 90;

/** Link auf einen Beleg in der neuen weclapp-Oberfläche, z. B. https://sit01.weclapp.com/app/sales-invoice/249979 (Typ in kebab-case) */
export function docUrl(type, id) {
  const t = config.weclappDocUrl;
  let origin = '';
  try { origin = new URL(config.weclappWebUrl).origin; } catch { /* kein Mandant */ }
  if (!t || !id || (t.includes('{origin}') && !origin)) return null;
  return t.replace('{origin}', origin).replace('{type}', type.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)).replace('{id}', encodeURIComponent(id));
}

async function all(token, path, query, max = 20) {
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

const sign = (type) => (/CREDIT_NOTE|CREDIT_ADVICE/.test(type || '') ? -1 : 1);
const monthKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

/**
 * Durchschnittliche Ein- und Ausgänge je Tag aus Bankbuchungen (rein, testbar).
 * Zeitraum = von der ältesten Buchung bis heute, mindestens 30, höchstens 90 Tage.
 */
export function runRate(transactions, now = Date.now()) {
  if (!transactions.length) return null;
  const first = Math.min(...transactions.map((t) => n(t.effectiveDate)).filter(Boolean));
  const days = Math.max(30, Math.min(90, Math.round((now - first) / D)));
  const inSum = transactions.filter((t) => t.paymentType !== 'DISBURSEMENT').reduce((s, t) => s + Math.abs(n(t.amount)), 0);
  const outSum = transactions.filter((t) => t.paymentType === 'DISBURSEMENT').reduce((s, t) => s + Math.abs(n(t.amount)), 0);
  return { days, inPerDay: inSum / days, outPerDay: outSum / days, inPerMonth: r2((inSum / days) * 30), outPerMonth: r2((outSum / days) * 30) };
}

/**
 * Führt weclapp die Zahlungen der Eingangsrechnungen? Von den Rechnungen, die älter als 60 Tage sind,
 * muss mindestens die Hälfte als bezahlt gelten – sonst ist "offen" in weclapp bedeutungslos.
 * Ohne Daten (Fehler, zu wenige Rechnungen) -> true (dann wie bisher).
 */
export function isReconciled(purchases, now = Date.now()) {
  if (!purchases) return true;
  const old = purchases.filter((p) => n(p.invoiceDate) && n(p.invoiceDate) < now - 60 * D && p.paymentStatus);
  if (old.length < 10) return true;
  const open = old.filter((p) => p.paymentStatus === 'OPEN' || p.paymentStatus === 'UNKNOWN').length;
  return open / old.length <= 0.5;
}

export async function financeDashboard(token, now = Date.now()) {
  const today = new Date(now);
  const yearStart = new Date(today.getFullYear(), 0, 1).getTime();
  const lastYearStart = new Date(today.getFullYear() - 1, 0, 1).getTime();
  const days90 = now - 90 * D;

  const [accounts, transactions, receivables, payables, sales, purchases, contracts] = await Promise.all([
    section(get(token, '/bankAccount', { pageSize: 100, properties: 'id,accountHolder,creditInstitute,iban,balance,currencyId,lastDownload,connectionFailure,creditLine,primary,active,autoSync' })),
    section(all(token, '/bankTransaction', { 'effectiveDate-ge': days90, properties: 'id,amount,effectiveDate,paymentType' }, 10)),
    section(all(token, '/salesInvoice', {
      'paid-eq': false, 'status-in': JSON.stringify(['DOCUMENT_CREATED', 'OPEN_ITEM_CREATED']),
      properties: 'id,invoiceNumber,customerId,invoiceDate,dueDate,grossAmount,salesInvoiceType,paymentStatus',
    })),
    section(all(token, '/purchaseInvoice', {
      'status-in': JSON.stringify(['ENTRY_COMPLETED', 'INVOICE_CHECKED', 'DOCUMENT_CREATED', 'OPEN_ITEM_CREATED', 'INVOICE_VERIFICATION', 'INVOICE_RECEIVED']),
      'paymentStatus-in': JSON.stringify(['OPEN', 'UNKNOWN']),
      properties: 'id,invoiceNumber,internalInvoiceNumber,supplierId,invoiceDate,dueDate,grossAmount,purchaseInvoiceType,paymentStatus,paymentBlock',
    })),
    section(all(token, '/salesInvoice', {
      'invoiceDate-ge': lastYearStart, 'status-in': JSON.stringify(['DOCUMENT_CREATED', 'OPEN_ITEM_CREATED']),
      properties: 'id,invoiceDate,netAmount,vatAmount,salesInvoiceType',
    })),
    section(all(token, '/purchaseInvoice', {
      'invoiceDate-ge': lastYearStart, 'status-notin': JSON.stringify(['NEW', 'CANCELLED']),
      properties: 'id,invoiceDate,netAmount,vatAmount,purchaseInvoiceType,paymentStatus',
    })),
    section(activeContracts(token)),
  ]);

  const out = { generatedAt: now, notes: [] };

  // ---------- Liquidität ----------
  if (ok(accounts)) {
    const act = accounts.filter((a) => a.active !== false);
    const balance = r2(act.reduce((s, a) => s + n(a.balance), 0));
    out.bank = {
      balance,
      creditLine: r2(act.reduce((s, a) => s + n(a.creditLine), 0)),
      accounts: act.map((a) => ({
        id: String(a.id), name: a.creditInstitute || a.accountHolder || 'Konto',
        iban: a.iban ? `${String(a.iban).slice(0, 4)} … ${String(a.iban).slice(-4)}` : '',
        balance: n(a.balance), lastSync: n(a.lastDownload) || null, failure: Boolean(a.connectionFailure), autoSync: a.autoSync !== false, primary: !!a.primary,
      })).sort((a, b) => b.balance - a.balance),
      stale: act.some((a) => a.lastDownload && now - n(a.lastDownload) > 3 * D),
    };
    // Verlauf 90 Tage: vom heutigen Stand rückwärts über die Buchungen
    if (ok(transactions)) {
      const perDay = new Map();
      for (const t of transactions) {
        const amt = Math.abs(n(t.amount)) * (t.paymentType === 'DISBURSEMENT' ? -1 : 1);
        const k = new Date(n(t.effectiveDate)).toDateString();
        perDay.set(k, (perDay.get(k) || 0) + amt);
      }
      const series = [];
      let bal = balance;
      for (let i = 0; i <= 90; i++) {
        const d = new Date(now - i * D);
        series.push({ date: d.getTime(), balance: r2(bal) });
        bal -= perDay.get(d.toDateString()) || 0;
      }
      out.bank.trend = series.reverse();
      out.bank.in90 = r2(transactions.filter((t) => t.paymentType !== 'DISBURSEMENT').reduce((s, t) => s + Math.abs(n(t.amount)), 0));
      out.bank.out90 = r2(transactions.filter((t) => t.paymentType === 'DISBURSEMENT').reduce((s, t) => s + Math.abs(n(t.amount)), 0));
    } else out.bank.trendError = transactions.error;
  } else out.bank = accounts;

  const names = await partyNames(token, [
    ...(ok(receivables) ? receivables.map((r) => r.customerId) : []),
    ...(ok(payables) ? payables.map((p) => p.supplierId) : []),
  ]);

  // ---------- Forderungen ----------
  if (ok(receivables)) {
    const open = receivables.filter((r) => r.paymentStatus !== 'PAID' && r.paymentStatus !== 'NO_OPEN_ITEM')
      .map((r) => {
        const due = n(r.dueDate) || n(r.invoiceDate);
        return { id: String(r.id), number: r.invoiceNumber, customer: names[r.customerId] || '', customerId: r.customerId, date: n(r.invoiceDate) || null, due, days: Math.floor((now - due) / D), amount: r2(n(r.grossAmount) * sign(r.salesInvoiceType)), url: docUrl('salesInvoice', r.id) };
      });
    const AGES = [['notdue', 'nicht fällig', -Infinity, 0], ['d30', '1–30 Tage', 1, 30], ['d60', '31–60 Tage', 31, 60], ['d90', '61–90 Tage', 61, 90], ['d90plus', 'über 90 Tage', 91, Infinity]];
    for (const r of open) r.age = AGES.find(([, , from, to]) => r.days >= from && r.days <= to)[0];
    const buckets = AGES.map(([key, label]) => {
      const rows = open.filter((r) => r.age === key);
      return { key, label, count: rows.length, amount: r2(rows.reduce((s, r) => s + r.amount, 0)) };
    });
    const byCustomer = new Map();
    for (const r of open.filter((x) => x.due < now)) byCustomer.set(r.customer || r.customerId, r2((byCustomer.get(r.customer || r.customerId) || 0) + r.amount));
    out.receivables = {
      total: r2(open.reduce((s, r) => s + r.amount, 0)), count: open.length,
      overdue: r2(open.filter((r) => r.due < now).reduce((s, r) => s + r.amount, 0)),
      buckets,
      topDebtors: [...byCustomer].map(([customer, amount]) => ({ customer, amount })).sort((a, b) => b.amount - a.amount).slice(0, 5),
      overdueCount: open.filter((r) => r.due < now).length,
      // alle offenen, älteste zuerst – gefiltert wird im Browser nach Alter
      list: open.sort((a, b) => b.days - a.days).slice(0, 1000),
    };
  } else out.receivables = receivables;

  // ---------- Verbindlichkeiten ----------
  if (ok(payables)) {
    const open = payables.map((p) => {
      const due = n(p.dueDate) || n(p.invoiceDate);
      return { id: String(p.id), number: p.invoiceNumber || p.internalInvoiceNumber, supplier: names[p.supplierId] || '', date: n(p.invoiceDate) || null, due, days: Math.floor((due - now) / D), amount: r2(n(p.grossAmount) * sign(p.purchaseInvoiceType)), blocked: !!p.paymentBlock, paymentStatus: p.paymentStatus || '', status: p.status || '', url: docUrl('purchaseInvoice', p.id) };
    });
    const sum = (rows) => r2(rows.reduce((s, p) => s + p.amount, 0));
    const within = (days) => sum(open.filter((p) => p.due >= now && p.due <= now + days * D));
    const stale = open.filter((p) => p.days < -STALE_DAYS);
    const byStatus = {};
    for (const p of open) { const k = p.paymentStatus || '–'; byStatus[k] = byStatus[k] || { count: 0, amount: 0 }; byStatus[k].count++; byStatus[k].amount = r2(byStatus[k].amount + p.amount); }
    // ohne Zahlungsabgleich in weclapp: nur die letzten 30 Tage gelten als noch zu zahlen
    const reconciled = isReconciled(ok(purchases) ? purchases : null, now);
    const recent = open.filter((p) => p.date && p.date >= now - 30 * D);
    out.payables = {
      reconciled, recent: { count: recent.length, amount: sum(recent), days: 30 },
      total: sum(open), count: open.length,
      overdue: sum(open.filter((p) => p.due < now)), overdueCount: open.filter((p) => p.due < now).length,
      due7: within(7), due30: within(30), blocked: open.filter((p) => p.blocked).length,
      stale: { count: stale.length, amount: sum(stale), days: STALE_DAYS },
      byStatus,
      list: open.sort((a, b) => a.due - b.due).slice(0, 1000),
    };
  } else out.payables = payables;

  // ---------- Umsatz und Kosten je Monat (laufendes Jahr vs. Vorjahr) ----------
  const monthly = (rows, field) => {
    const m = {};
    for (const r of rows) { const k = monthKey(n(r.invoiceDate)); m[k] = r2((m[k] || 0) + n(r[field]) * sign(r.salesInvoiceType || r.purchaseInvoiceType)); }
    return m;
  };
  const ytdCut = (y) => new Date(y, today.getMonth(), today.getDate(), 23, 59).getTime();
  const sumBetween = (rows, field, from, to) => r2(rows.filter((r) => n(r.invoiceDate) >= from && n(r.invoiceDate) <= to).reduce((s, r) => s + n(r[field]) * sign(r.salesInvoiceType || r.purchaseInvoiceType), 0));
  const months = Array.from({ length: 12 }, (_, i) => i);
  const series = (m) => months.map((i) => ({
    month: new Date(today.getFullYear(), i, 1).toLocaleDateString('de-AT', { month: 'short' }),
    current: m[`${today.getFullYear()}-${String(i + 1).padStart(2, '0')}`] || 0,
    previous: m[`${today.getFullYear() - 1}-${String(i + 1).padStart(2, '0')}`] || 0,
    future: i > today.getMonth(),
  }));
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1).getTime();
  const prevMonthStart = new Date(today.getFullYear(), today.getMonth() - 1, 1).getTime();
  if (ok(sales)) {
    out.revenue = {
      months: series(monthly(sales, 'netAmount')),
      ytd: sumBetween(sales, 'netAmount', yearStart, now),
      ytdPrev: sumBetween(sales, 'netAmount', lastYearStart, ytdCut(today.getFullYear() - 1)),
      month: sumBetween(sales, 'netAmount', monthStart, now),
      monthPrevYear: sumBetween(sales, 'netAmount', new Date(today.getFullYear() - 1, today.getMonth(), 1).getTime(), ytdCut(today.getFullYear() - 1)),
    };
  } else out.revenue = sales;
  if (ok(purchases)) {
    out.costs = {
      months: series(monthly(purchases, 'netAmount')),
      ytd: sumBetween(purchases, 'netAmount', yearStart, now),
      ytdPrev: sumBetween(purchases, 'netAmount', lastYearStart, ytdCut(today.getFullYear() - 1)),
      month: sumBetween(purchases, 'netAmount', monthStart, now),
    };
  } else out.costs = purchases;
  if (ok(out.revenue) && ok(out.costs)) {
    out.result = { ytd: r2(out.revenue.ytd - out.costs.ytd), ytdPrev: r2(out.revenue.ytdPrev - out.costs.ytdPrev) };
  }

  // ---------- USt-Zahllast (Näherung) ----------
  if (ok(sales) && ok(purchases)) {
    const vat = (from, to) => r2(sumBetween(sales, 'vatAmount', from, to) - sumBetween(purchases, 'vatAmount', from, to));
    out.vat = {
      month: vat(monthStart, now), monthLabel: today.toLocaleDateString('de-AT', { month: 'long' }),
      prevMonth: vat(prevMonthStart, monthStart - 1), prevMonthLabel: new Date(prevMonthStart).toLocaleDateString('de-AT', { month: 'long' }),
    };
  }

  // ---------- Wiederkehrender Umsatz ----------
  out.mrr = ok(contracts) ? { monthly: monthlyValue(contracts), count: contracts.length } : contracts;

  // ---------- Liquiditätsvorschau ----------
  // Fortschreibung der tatsächlichen Bankbewegungen: enthält auch Gehälter, Miete, Steuern und
  // Eingangsrechnungen, die weclapp nicht als bezahlt kennt (siehe payables.reconciled).
  if (ok(out.bank) && ok(transactions)) {
    out.forecastBasis = runRate(transactions, now);
    if (out.forecastBasis) {
      const { inPerDay, outPerDay } = out.forecastBasis;
      out.forecast = [30, 60, 90].map((days) => ({
        days, inflow: r2(inPerDay * days), outflow: r2(outPerDay * days), balance: r2(out.bank.balance + (inPerDay - outPerDay) * days),
      }));
    }
  }

  out.notes.push('Offene Rechnungen werden mit dem vollen Rechnungsbetrag gerechnet (Teilzahlungen führt weclapp nicht je Rechnung).');
  out.notes.push('USt-Zahllast ist eine Näherung aus Ausgangs- minus Eingangsrechnungen nach Rechnungsdatum – keine UVA.');
  out.notes.push('Liquiditätsvorschau: Kontostand heute + durchschnittliche Eingänge − durchschnittliche Ausgänge am Bankkonto der letzten 90 Tage, fortgeschrieben auf 30/60/90 Tage. Enthält damit alles, was tatsächlich über das Konto läuft (Lieferanten, Gehälter, Miete, Steuern). Einmalige große Zahlungen verzerren den Schnitt.');
  if (ok(out.payables) && !out.payables.reconciled) out.notes.push('Eingangsrechnungen: weclapp kennt bei keiner Eingangsrechnung eine Zahlung (kein Zahlungsabgleich). Als „offen“ gelten deshalb nur die der letzten 30 Tage; ältere gelten als bezahlt.');
  else out.notes.push(`Eingangsrechnungen gelten als offen, solange weclapp sie nicht als bezahlt kennt. Was über ${STALE_DAYS} Tage überfällig ist, ist meist schon bezahlt, aber in weclapp nicht abgeglichen.`);
  return out;
}
