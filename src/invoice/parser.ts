import { normalizeTurkish } from '../utils/fuzzy';
import { invoiceUnitPrice } from './price';

export type InvoiceSeller = 'kitapyurdu' | 'dr';

export interface InvoiceBook {
  isbn: string;
  title: string;
  price?: string;
}

const codeHeading = /^(?:isbn(?:[- ]?13)?|barkod(?: (?:no|kodu))?|urun kodu|stok kodu|mal hizmet kodu)$/;
const titleHeading = /^(?:urun(?: adi| ismi| aciklamasi)?|kitap adi|aciklama|mal ?\/? ?hizmet(?: adi| aciklamasi)?|malin cinsi)$/;
const isTableHeader = (labels: string[]): boolean => labels.some((label) => titleHeading.test(label)) &&
  labels.some((label) => codeHeading.test(label) || label === 'miktar birim fiyat');
const nonBook = /^(?:kargo|gonderim|teslimat|shipping|hizmet bedeli|indirim|hediye paketi|komisyon|toplam|ara toplam|genel toplam|odenecek|mal hizmet toplam|adres|telefon|e[- ]?posta|vergi|fatura|siparis|musteri|sayin|vkn|tckn|iban|(?:t\.?\s*c\.?\s*)?kimlik|alici|ettn)(?:\b|:)/;
const totals = /^(?:ara toplam|genel toplam|toplam tutar|odenecek tutar|mal hizmet toplam|hesaplanan kdv|vergiler dahil)\b/;
const isbnPattern = /97[89](?:[ -]?\d){10}/gu;
const isLetterOrNumber = (character: string | undefined): boolean =>
  character !== undefined && /[\p{L}\p{N}]/u.test(character);
const isInvoiceIsbnMatch = (text: string, index: number, value: string): boolean => {
  const before = Array.from(text.slice(0, index)).pop();
  const after = Array.from(text.slice(index + value.length))[0];
  const afterNext = Array.from(text.slice(index + value.length))[1];
  return before !== '-' && !isLetterOrNumber(before) &&
    !isLetterOrNumber(after) && !(after === '-' && /\d/.test(afterNext ?? ''));
};
const findInvoiceIsbnMatches = (text: string): RegExpExecArray[] => {
  const matches: RegExpExecArray[] = [];
  isbnPattern.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = isbnPattern.exec(text)) !== null) {
    matches.push(match);
    isbnPattern.lastIndex = match.index + 1;
  }
  return matches;
};
// D&R invoices are issued by Turkuvaz Müzik Kitap Mağazacılık Pazarlama A.Ş. The whole company
// chain is required so unrelated Turkuvaz companies are not mistaken for the seller.
const drSeller = /\bd\s*&\s*r\b|\bdr\.com\.tr\b|\bdogan muzik kitap\b|\bturkuvaz muzik kitap magazacilik pazarlama a\.? ?s\.?\b/;

export function isValidInvoiceIsbn(isbn: string): boolean {
  // 979-0 is reserved for ISMN (printed music).
  if (!/^(?:978\d|979[1-9])\d{9}$/.test(isbn)) return false;
  const sum = [...isbn].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
  return sum % 10 === 0;
}

function titleFromCell(cell: string, isTitleColumn = false): string {
  const title = cell.trim();
  if (isTitleColumn && /^\d{2,4}$/.test(title)) return title;
  const label = normalizeTurkish(title);
  if (
    !/^\d{0,4}\s*\p{L}/u.test(title) ||
    title.length > 200 ||
    /@|https?:|\+\d{2}|\b\d{10,}\b/iu.test(title) ||
    (!isTitleColumn && /^(?=[\p{L}\d._/-]*\d)[\p{L}\d._/-]+$/u.test(title)) ||
    /^[\d.,]+\s*(?:tl|try|adet|ad|pcs|kutu|takim)$/.test(label) ||
    nonBook.test(label) ||
    codeHeading.test(label) ||
    titleHeading.test(label)
  ) return '';
  return title;
}

export function parseInvoicePages(pages: string[]): { seller?: InvoiceSeller; books: InvoiceBook[] } {
  const books = new Map<string, InvoiceBook>();
  const conflictingPrices = new Set<string>();
  const sellers = new Set<InvoiceSeller>();

  for (const page of pages) {
    const rows = page.normalize('NFKC').split(/\r?\n/).filter((line) => line.trim()).map((line) =>
      line.split(/\t+| {2,}|\s*\|\s*/).map((cell) => cell.trim()).filter(Boolean)
    );
    const headings = rows.map((row) => row.map(normalizeTurkish));
    const firstTableRow = headings.findIndex(isTableHeader);
    const header = normalizeTurkish(rows.slice(0, firstTableRow < 0 ? 8 : firstTableRow).flat().join(' '));
    if (/\bkitapyurdu\b/.test(header)) sellers.add('kitapyurdu');
    if (drSeller.test(header)) sellers.add('dr');

    let preferredColumn = -1;
    let titleColumn = -1;
    let columnCount = 0;
    let tableHeadings: string[] = [];
    for (let index = firstTableRow < 0 ? 0 : firstTableRow; index < rows.length; index++) {
      const cells = rows[index];
      const labels = headings[index];
      if (labels.some((label) => totals.test(label))) break;
      if (isTableHeader(labels)) {
        const isbnColumn = labels.findIndex((label) => /^isbn/.test(label));
        preferredColumn = isbnColumn >= 0 ? isbnColumn : labels.findIndex((label) => /^barkod/.test(label));
        titleColumn = labels.findIndex((label) => titleHeading.test(label));
        columnCount = cells.length;
        tableHeadings = cells;
        continue;
      }
      if (labels.some((label) => nonBook.test(label))) continue;

      const candidates = new Map<string, number>();
      const titles: string[] = [];
      const aligned = cells.length === columnCount;
      let preferredTitle = '';
      cells.forEach((cell, column) => {
        const matches = findInvoiceIsbnMatches(cell).filter((match) =>
          isInvoiceIsbnMatch(cell, match.index, match[0])
        );
        if (!matches.length) {
          const isTitleColumn = aligned && column === titleColumn;
          const title = titleFromCell(cell, isTitleColumn);
          if (isTitleColumn) preferredTitle = title;
          else if (title) titles.push(title);
          return;
        }
        // A code cell may include a row number, an ISBN label or the beginning of a title.
        const prefix = cell.slice(0, matches[0].index).trim();
        if (prefix && !/^(?:[\d -]+|isbn(?:[- ]?13)?\s*[:#]?)$/i.test(prefix)) return;
        for (const match of matches) {
          const isbn = match[0].replace(/[ -]/g, '');
          if (isValidInvoiceIsbn(isbn) && (!candidates.has(isbn) || column === preferredColumn)) {
            candidates.set(isbn, column);
          }
        }
        const last = matches[matches.length - 1];
        const title = titleFromCell(cell.slice(last.index + last[0].length));
        if (title) titles.push(title);
      });
      const isbn = preferredColumn >= 0 && aligned
        ? [...candidates].find(([, column]) => column === preferredColumn)?.[0]
        : candidates.size === 1 ? candidates.keys().next().value : undefined;
      if (!isbn) continue;

      const nextRow = rows[index + 1] ?? [];
      const wrappedTitle = nextRow.length === 1 ? titleFromCell(nextRow[0]) : '';
      const title = preferredTitle || titles[0] || wrappedTitle;
      if (title) {
        const price = invoiceUnitPrice(cells, tableHeadings);
        const existing = books.get(isbn);
        if (!existing) books.set(isbn, { isbn, title, ...(price ? { price } : {}) });
        else if (existing.price !== price) {
          delete existing.price;
          conflictingPrices.add(isbn);
        }
        if (conflictingPrices.has(isbn)) delete books.get(isbn)!.price;
      }
    }
  }

  const seller = sellers.size === 1 ? sellers.values().next().value : undefined;
  return { seller, books: [...books.values()] };
}
