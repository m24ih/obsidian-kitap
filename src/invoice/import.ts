import type { App } from 'obsidian';
import type KitapPlugin from '../main';
import { detectDuplicates } from '../goodreads/duplicateDetector';
import { GoodreadsImporter } from '../goodreads/importer';
import type { DuplicateScanResult, ParsedGoodreadsBook } from '../goodreads/types';
import { scanVaultBooks } from '../goodreads/vaultScanner';
import { cleanIsbn, getAlternateIsbn } from '../providers/matcher';
import type { BookMetadata, SearchResultItem } from '../types';
import { normalizeTurkish } from '../utils/fuzzy';
import { HttpError } from '../utils/http';
import { isValidInvoiceIsbn } from './parser';

export interface InvoiceImportSelection {
  isbn: string;
  title?: string;
  price?: string;
  existingPath?: string;
}

const lookupMessages = {
  invalid: 'Geçersiz ISBN veya devre dışı sağlayıcı.',
  empty: 'ISBN ve kitap adı aramasında aday bulunamadı.',
  unverified: 'Adayların ISBN’si faturayla doğrulanamadı; farklı baskı olabilir.',
  detail: 'Aday kitapların detayları alınamadı.',
  search: 'Sağlayıcı araması başarısız; ağ/erişim veya yanıt biçimini kontrol edin.',
};
type LookupResult = { metadata: BookMetadata; reason?: never } | { metadata?: never; reason: string };

function toImportBook(isbn: string, readingStatus = '', metadata?: BookMetadata): ParsedGoodreadsBook {
  const title = metadata?.title ?? '';
  const author = metadata?.author ?? '';
  return {
    raw: { title, author, isbn13: isbn },
    metadata: { id: isbn, url: '', publisher: '', ...metadata, title, author, isbn, readingStatus },
    isbn13: isbn,
    cleanTitle: title,
    readingStatus,
  };
}

async function matchInvoiceBooks(app: App, plugin: KitapPlugin, isbns: string[]): Promise<DuplicateScanResult> {
  const { targetFolder, propertyMappings } = plugin.settings;
  const vaultBooks = await scanVaultBooks(app, targetFolder, propertyMappings);
  // The preview title is invoice text. Match by ISBN, including ISBN-10 equivalents.
  return detectDuplicates(isbns.map((isbn) => toImportBook(isbn)), vaultBooks);
}

export async function previewInvoiceMatches(app: App, plugin: KitapPlugin, isbns: string[]): Promise<Map<string, string>> {
  const { existingBooks } = await matchInvoiceBooks(app, plugin, isbns);
  return new Map(existingBooks.map(({ csvBook, existingNote }) => [csvBook.metadata.isbn, existingNote.path]));
}

async function lookupByIsbn(
  plugin: KitapPlugin,
  providerId: string,
  isbn: string,
  signal: AbortSignal,
  invoiceTitle?: string
): Promise<LookupResult> {
  const aggregator = plugin.aggregator;
  const available = (): boolean => aggregator.getAvailableProviders().some(({ id }) => id === providerId);
  if (!isValidInvoiceIsbn(isbn) || !available()) return { reason: lookupMessages.invalid };
  const alternate = getAlternateIsbn(isbn);
  const matches = (value?: string): boolean => {
    const normalized = cleanIsbn(value);
    return normalized === isbn || normalized === alternate;
  };
  const visited = new Set<string>();
  let hadCandidates = false;
  let detailFailed = false;
  let detailRead = false;
  const queries = [isbn, ...(invoiceTitle?.trim() ? [invoiceTitle.trim()] : [])];
  for (const query of queries) {
    signal.throwIfAborted();
    if (!available()) return { reason: lookupMessages.invalid };
    let results: SearchResultItem[];
    try {
      results = await aggregator.search(query, providerId);
    } catch (error) {
      signal.throwIfAborted();
      return { reason: error instanceof HttpError ? `${lookupMessages.search} (HTTP ${error.status})` : lookupMessages.search };
    }
    hadCandidates ||= results.length > 0;
    // Titles only discover candidates. Even an exact title cannot prove the edition.
    const rank = (item: SearchResultItem): number => matches(item.isbn) ? 0 :
      normalizeTurkish(item.title) === normalizeTurkish(invoiceTitle ?? '') ? 1 : 2;
    const candidates = results.filter((item) => matches(item.isbn) || !cleanIsbn(item.isbn))
      .sort((a, b) => rank(a) - rank(b)).slice(0, 20);
    for (const item of candidates) {
      signal.throwIfAborted();
      if (!available()) return { reason: lookupMessages.invalid };
      const key = item.url || item.id;
      if (!key || visited.has(key)) continue;
      visited.add(key);
      const { id, url, title, author, publisher, coverUrl, isbn: resultIsbn } = item;
      try {
        const detail = await aggregator.getFullBookData({ id, url, title, author, publisher, coverUrl, provider: providerId });
        signal.throwIfAborted();
        detailRead = true;
        const detailIsbn = cleanIsbn(detail.isbn);
        if (detail.title.trim() && (detailIsbn ? matches(detailIsbn) : matches(resultIsbn))) return { metadata: detail };
      } catch {
        signal.throwIfAborted();
        detailFailed = true;
        if (matches(resultIsbn) && title.trim()) {
          return { metadata: { id, url, title, author, publisher: publisher ?? '', coverUrl, isbn, provider: providerId } };
        }
      }
    }
  }
  return { reason: !hadCandidates ? lookupMessages.empty : detailFailed && !detailRead ? lookupMessages.detail : lookupMessages.unverified };
}

export async function importInvoiceBooks(
  app: App,
  plugin: KitapPlugin,
  selection: InvoiceImportSelection[],
  providerId: string,
  signal: AbortSignal,
  onProgress: (message: string) => void
) {
  const prepared = new Map<string, ParsedGoodreadsBook>();
  const unresolved: string[] = [];
  const failures: { isbn: string; reason: string }[] = [];
  for (const { isbn, title, price } of selection) {
    signal.throwIfAborted();
    onProgress(`Künye aranıyor (${prepared.size + unresolved.length + 1}/${selection.length})…`);
    const lookup = await lookupByIsbn(plugin, providerId, isbn, signal, title);
    if (lookup.metadata) prepared.set(isbn, toImportBook(isbn, plugin.settings.defaultReadingStatus, {
      ...lookup.metadata, ...(price ? { price } : {}),
    }));
    else {
      unresolved.push(isbn);
      failures.push({ isbn, reason: lookup.reason });
    }
  }

  signal.throwIfAborted();
  // Recheck the preview after the network requests so newly matched notes are never silently updated.
  const confirmed = new Map(selection.map(({ isbn, existingPath }) => [isbn, existingPath]));
  const scan = await matchInvoiceBooks(app, plugin, [...prepared.keys()]);
  signal.throwIfAborted();
  const eligible: DuplicateScanResult = { newBooks: [], existingBooks: [] };
  let changedMatches = 0;
  for (const book of scan.newBooks) {
    const isbn = book.metadata.isbn;
    const importBook = prepared.get(isbn);
    if (importBook && confirmed.get(isbn) === undefined) eligible.newBooks.push(importBook);
    else changedMatches++;
  }
  for (const match of scan.existingBooks) {
    const isbn = match.csvBook.metadata.isbn;
    const importBook = prepared.get(isbn);
    if (importBook && confirmed.get(isbn) === match.existingNote.path) {
      eligible.existingBooks.push({ ...match, csvBook: importBook });
    } else changedMatches++;
  }

  const result = await new GoodreadsImporter(app, plugin).importBooks(eligible, {
    enrichFromProviders: false,
    updateExisting: true,
    bibliographicOnly: true,
    abortSignal: signal,
    onProgress: (current, total) => onProgress(`Notlar işleniyor (${current}/${total})…`),
  });
  return { result, unresolved, failures, changedMatches };
}
