import { normalizeTurkish } from '../utils/fuzzy';

interface Money {
  cents: number;
  currency: string;
  amount: string;
  decimal: string;
  group: string;
}

const currencyPattern = /(?:TRY|TL|USD|EUR|₺|\$|€)/gi;
const currencyKey = (currency: string): string => ({ TL: 'TRY', '₺': 'TRY', '$': 'USD', '€': 'EUR' })[currency.toUpperCase()] ?? currency.toUpperCase();

function money(cell: string, heading: string): Money | undefined {
  const currencies = [...cell.matchAll(currencyPattern), ...heading.matchAll(currencyPattern)].map(([value]) => value);
  if (!currencies.length || new Set(currencies.map(currencyKey)).size !== 1) return;
  const amount = cell.replace(currencyPattern, '').trim();
  // Require an entire monetary cell, not the first number in a mixed PDF column.
  if (!/^\d+(?:[.,]\d+)*$/.test(amount)) return;
  const last = Math.max(amount.lastIndexOf(','), amount.lastIndexOf('.'));
  const decimal = last >= 0 && amount.length - last === 3 ? amount[last] : '';
  const integer = decimal ? amount.slice(0, last) : amount;
  const group = integer.includes('.') ? '.' : integer.includes(',') ? ',' : '';
  if (group && (group === decimal || !new RegExp(`^\\d{1,3}(?:\\${group}\\d{3})+$`).test(integer))) return;
  const cents = Number(integer.replace(/[.,]/g, '')) * 100 + (decimal ? Number(amount.slice(last + 1)) : 0);
  if (!Number.isSafeInteger(cents) || cents > 100_000_000_000) return;
  return { cents, currency: currencies[0], amount, decimal: decimal || (currencyKey(currencies[0]) === 'TRY' ? ',' : '.'), group };
}

function formatPrice(cents: number, original: Money): string {
  if (cents === original.cents) return `${original.amount} ${original.currency}`;
  let integer = String(Math.floor(cents / 100));
  if (original.group) integer = integer.replace(/\B(?=(\d{3})+(?!\d))/g, original.group);
  return `${integer}${original.decimal}${String(cents % 100).padStart(2, '0')} ${original.currency}`;
}

/** Paid item amount after line discounts, per copy; never allocate invoice-wide charges/discounts. */
export function invoiceUnitPrice(cells: string[], headings: string[]): string | undefined {
  // PDF.js merges these two headings and omits the blank VAT cell in this layout.
  // The remaining percentage could be VAT OR discount: only zero is unambiguous.
  const mergedLayout = headings.map(normalizeTurkish).join('|') === 'aciklama|miktar birim fiyat|isk.orani|kdv orani|tutar';
  if (mergedLayout) {
    headings = [headings[0], 'Miktar', 'Birim Fiyat', 'İskonto Oranı', 'KDV Oranı', headings[4]];
    if (cells.length === 5) {
      if (!/^%\s*0+(?:[.,]0+)?$/.test(cells[3])) return;
      cells = [...cells.slice(0, 4), '%0', cells[4]];
    }
  }
  if (cells.length !== headings.length) return;
  const labels = headings.map((heading) => normalizeTurkish(heading.replace(currencyPattern, '').replace(/[()%]/g, '')).trim());
  const unitHeading = /^(?:(?:net|iskontolu|indirimli) )?birim fiyati?$/;
  const totalHeading = /^(?:mal\s*\/?\s*hizmet tutari|net tutar|satir tutari|tutar)$/;
  const quantityHeading = /^(?:miktar|adet)$/;
  if ([unitHeading, totalHeading, quantityHeading].some((pattern) => labels.filter((label) => pattern.test(label)).length > 1)) return;
  const unitIndex = labels.findIndex((label) => unitHeading.test(label));
  const totalIndex = labels.findIndex((label) => totalHeading.test(label));
  const quantityIndex = labels.findIndex((label) => quantityHeading.test(label));
  const discountColumns = labels.map((label, index) => /^(?:iskonto|indirim)/.test(label) ? index : -1).filter((index) => index >= 0);
  const netUnit = unitIndex >= 0 && /^(?:net|iskontolu|indirimli)/.test(labels[unitIndex]);
  // Book invoices normally have zero VAT. A nonzero/unknown tax needs explicit tax-inclusive semantics.
  if (labels.some((label, index) => /^(?:kdv|vergi)/.test(label) && !/^%?\s*0+(?:[.,]0+)?\s*%?(?:\s*(?:TL|TRY|₺))?$/i.test(cells[index]))) return;
  const read = (index: number): Money | undefined => index < 0 ? undefined : money(cells[index], headings[index]);
  const unit = read(unitIndex);
  const total = read(totalIndex);
  if ((unitIndex >= 0 && !unit) || (totalIndex >= 0 && !total)) return;
  if (unit && total && currencyKey(unit.currency) !== currencyKey(total.currency)) return;
  // Three decimal zeros could be a thousands separator rather than a whole-copy decimal.
  const quantityMatch = quantityIndex < 0 ? undefined : cells[quantityIndex].match(/^(\d+)(?:[.,]0{1,2})?\s*(?:adet|ad|pcs)?$/i);
  const quantity = quantityMatch ? Number(quantityMatch[1]) : undefined;
  if (quantityIndex >= 0 && (!quantity || !Number.isSafeInteger(quantity))) return;
  if (!total) {
    if (unit && (!discountColumns.length || netUnit)) return formatPrice(unit.cents, unit);
    return;
  }
  if (!quantity || total.cents % quantity !== 0) return;
  if (unit && !netUnit) {
    const gross = unit.cents * quantity;
    if (!Number.isSafeInteger(gross)) return;
    let discount: number | undefined;
    for (const index of discountColumns) {
      let current: number;
      if (/^(?:iskonto|indirim) (?:orani|yuzdesi)$/.test(labels[index])) {
        const rateText = cells[index].replace(/%/g, '').trim();
        if (!/^\d+(?:[.,]\d{1,2})?$/.test(rateText)) return;
        const rate = Number(rateText.replace(',', '.'));
        if (rate > 100) return;
        current = Math.round(gross * rate / 100);
      } else if (/^(?:iskonto|indirim) tutari$/.test(labels[index])) {
        const value = read(index);
        if (!value || currencyKey(value.currency) !== currencyKey(total.currency)) return;
        current = value.cents;
      } else return;
      // Percentage and amount columns describe the same discount, not two discounts.
      if (discount !== undefined && discount !== current) return;
      discount = current;
    }
    if (gross - (discount ?? 0) !== total.cents) return;
  } else if (unit && unit.cents * quantity !== total.cents) return;
  else if (!unit && discountColumns.length && labels[totalIndex] === 'tutar') return;
  return formatPrice(total.cents / quantity, total);
}
