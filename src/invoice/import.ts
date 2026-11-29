import type { App } from 'obsidian';
import type KitapPlugin from '../main';
import { detectDuplicates } from '../goodreads/duplicateDetector';
import { GoodreadsImporter } from '../goodreads/importer';
import type { DuplicateScanResult, ParsedGoodreadsBook } from '../goodreads/types';
import { scanVaultBooks } from '../goodreads/vaultScanner';
import { cleanIsbn, getAlternateIsbn } from '../providers/matcher';
import type { BookMetadata } from '../types';
import { isValidInvoiceIsbn } from './parser';

export interface InvoiceImportSelection {
  isbn: string;
  existingPath?: string;
}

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
  signal: AbortSignal
): Promise<BookMetadata | undefined> {
  const aggregator = plugin.aggregator;
  if (!isValidInvoiceIsbn(isbn) || !aggregator.getAvailableProviders().some(({ id }) => id === providerId)) return;
  const alternate = getAlternateIsbn(isbn);
  const matches = (value?: string): boolean => {
    const normalized = cleanIsbn(value);
    return normalized === isbn || normalized === alternate;
  };
  const results = await aggregator.search(isbn, providerId);
  const exact = results.filter((item) => matches(item.isbn));
  const candidates = [...exact, ...results.filter((item) => !cleanIsbn(item.isbn))].slice(0, 5);

  for (const item of candidates) {
    signal.throwIfAborted();
    if (!aggregator.getAvailableProviders().some(({ id }) => id === providerId)) return;
    const { id, url, title, author, publisher, coverUrl, isbn: resultIsbn } = item;
    try {
      const detail = await aggregator.getFullBookData({ id, url, title, author, publisher, coverUrl, provider: providerId });
      const detailIsbn = cleanIsbn(detail.isbn);
      if (detail.title.trim() && (detailIsbn ? matches(detailIsbn) : matches(resultIsbn))) return detail;
    } catch {
      if (matches(resultIsbn) && title.trim()) {
        return { id, url, title, author, publisher: publisher ?? '', coverUrl, isbn, provider: providerId };
      }
    }
  }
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
  for (const { isbn } of selection) {
    signal.throwIfAborted();
    onProgress(`Künye aranıyor (${prepared.size + unresolved.length + 1}/${selection.length})…`);
    const metadata = await lookupByIsbn(plugin, providerId, isbn, signal).catch(() => undefined);
    if (metadata) prepared.set(isbn, toImportBook(isbn, plugin.settings.defaultReadingStatus, metadata));
    else unresolved.push(isbn);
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
  return { result, unresolved, changedMatches };
}
