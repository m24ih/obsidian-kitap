/**
 * obsidian-kitap - Goodreads Import Coordinator (Milestone 4 — R1, R2, R3, R4)
 * Orchestrates offline-first note generation, optional provider enrichment,
 * local cover downloading, and non-destructive YAML frontmatter updates.
 * Zero external runtime dependencies. Zero `: any` or `as any` casts.
 */

import { App, normalizePath, TFile } from 'obsidian';
import type KitapPlugin from '../main';
import { DEFAULT_SETTINGS, type KitapPluginSettings } from '../types';
import { PropertyMapper, PropertyMappingOption } from '../settings/propertyMapping';
import { buildBookNoteContent } from '../templates/noteBuilder';
import { renderBookTemplate, sanitizeFileName } from '../templates/engine';
import { downloadBookCover } from '../utils/coverDownloader';
import { ensureFolderExists } from '../utils/fileUtils';
import { useTemplaterPluginInFile } from '../utils/templater';
import { formatReviewSection } from './mapper';
import { updateFrontmatterNonDestructive } from './frontmatterUpdater';
import { GoodreadsEnrichmentService } from './enrichmentService';
import { extractFrontmatter, extractIsbnsFromFrontmatter, getEffectiveKey } from './vaultScanner';
import { isbnsMatch } from '../providers/matcher';
import type {
  DuplicateScanResult,
  ImportErrorItem,
  ImportOptions,
  ImportResult,
  ParsedGoodreadsBook,
} from './types';

/**
 * Frontmatter değerinin dolu sayılıp sayılmayacağını belirler.
 * Boş string, null, undefined ve boş diziler "boş" kabul edilir.
 */
function isNonEmptyFrontmatterValue(value: unknown): boolean {
  if (value === undefined || value === null) {
    return false;
  }
  if (typeof value === 'string') {
    return value.trim().length > 0;
  }
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  return true;
}

function matchesCurrentIsbn(
  frontmatter: Record<string, unknown>,
  book: ParsedGoodreadsBook,
  settings: KitapPluginSettings
): boolean {
  const { isbn10, isbn13 } = extractIsbnsFromFrontmatter(frontmatter, settings.propertyMappings);
  return [isbn10, isbn13].some((isbn) => isbnsMatch(isbn, book.isbn13));
}

/**
 * Builds frontmatter properties for a newly created book note from Goodreads CSV data,
 * mapped through the user's configured property mappings.
 */
export function buildNewNoteFrontmatterPatch(
  book: ParsedGoodreadsBook,
  settings: KitapPluginSettings
): Record<string, unknown> {
  const meta = book.metadata;
  const rawProps: Record<string, unknown> = {
    tip: 'kitap',
    baslik: meta.title,
    yazar: meta.author,
    yayinevi: meta.publisher || '',
    cevirmen: meta.translator || '',
    isbn: meta.isbn || '',
    sayfa: meta.pages !== undefined && meta.pages > 0 ? meta.pages : '',
    okunan_sayfa:
      book.readingStatus.toLowerCase() === 'okundu' && meta.pages && meta.pages > 0
        ? meta.pages
        : 0,
    yayin_tarihi: meta.publishDate || '',
    fiyat: meta.price || '',
    format: meta.format || '',
    tur: meta.genres && meta.genres.length > 0 ? meta.genres : '',
    orijinal_baslik: meta.originalTitle || '',
    dil: meta.language || '',
    puan: meta.rating !== undefined && meta.rating > 0 ? meta.rating : '',
    kapak: meta.coverUrl || '',
    url: meta.url || '',
    okuma_durumu: book.readingStatus || settings.defaultReadingStatus || 'Okunacak',
    okunma_tarihi: book.dateReadIso || '',
    kisisel_puan: book.userRating !== undefined ? book.userRating : '',
  };

  const mapper = new PropertyMapper(settings.propertyMappings);
  return mapper.convertObject(rawProps);
}

/**
 * Builds non-destructive frontmatter update properties for an existing book note.
 * Okuma durumu, kişisel puan ve okunma tarihi her zaman gönderilir; bibliyografik
 * alanlar yalnızca mevcut notta boş/eksikse doldurulur, böylece kullanıcı verisi ezilmez.
 */
export function buildExistingNoteUpdatePatch(
  book: ParsedGoodreadsBook,
  settings: KitapPluginSettings,
  existingFrontmatter?: Record<string, unknown>,
  bibliographicOnly = false
): Record<string, unknown> {
  const meta = book.metadata;
  const existing = existingFrontmatter || {};
  const rawPatch: Record<string, unknown> = {};

  // Eşlenmiş (yeniden adlandırılmış) alan adını çöz; mevcut notta o adı da ara.
  const mappedKeyFor = (key: string): string => {
    const mapping = settings.propertyMappings?.find((m) => m.property === key);
    if (mapping && mapping.mapping === PropertyMappingOption.Map) {
      const mapped = mapping.newProperty?.trim();
      if (mapped) {
        return mapped;
      }
    }
    return key;
  };

  const isMissingInExisting = (key: string, aliasKeys: string[] = []): boolean => {
    const candidates = [key, mappedKeyFor(key), ...aliasKeys];
    return !candidates.some((candidate) => isNonEmptyFrontmatterValue(existing[candidate]));
  };

  if (!bibliographicOnly) {
    rawPatch.okuma_durumu =
      (book.readingStatus && book.readingStatus.trim()) ||
      (typeof existing.okuma_durumu === 'string' && existing.okuma_durumu.trim()) ||
      settings.defaultReadingStatus ||
      'Okunacak';

    rawPatch.kisisel_puan =
      book.userRating !== undefined
        ? book.userRating
        : isNonEmptyFrontmatterValue(existing.kisisel_puan)
          ? existing.kisisel_puan
          : '';

    rawPatch.okunma_tarihi =
      (book.dateReadIso && book.dateReadIso.trim()) ||
      (typeof existing.okunma_tarihi === 'string' ? existing.okunma_tarihi : '');
  }

  // "Okundu" kitaplarda okunan sayfa, mevcut sayfa sayısına (yoksa meta.pages) eşitlenir.
  if (!bibliographicOnly && book.readingStatus && book.readingStatus.trim().toLowerCase() === 'okundu') {
    const existingSayfa = existing.sayfa;
    const existingSayfaNumber =
      typeof existingSayfa === 'number'
        ? existingSayfa
        : typeof existingSayfa === 'string' && existingSayfa.trim() !== '' && !isNaN(Number(existingSayfa))
          ? Number(existingSayfa)
          : 0;
    const totalPages =
      existingSayfaNumber > 0
        ? existingSayfaNumber
        : meta.pages !== undefined && meta.pages > 0
          ? meta.pages
          : 0;

    if (totalPages > 0) {
      rawPatch.okunan_sayfa = totalPages;
    }
  }

  // Bibliyografik alanlar: yalnızca mevcut notta boş/eksikse doldur.
  if (meta.rating !== undefined && meta.rating > 0 && isMissingInExisting('puan', ['puan_kitapyurdu', 'puan_dr'])) {
    rawPatch.puan = meta.rating;
  }
  const isbnAliases = bibliographicOnly
    ? ['ISBN', 'isbn10', 'isbn13', 'ISBN10', 'ISBN13', 'isbn_10', 'isbn_13', 'isbn-10', 'isbn-13', 'barkod', 'barcode']
    : [];
  if (meta.isbn && meta.isbn.trim() && isMissingInExisting('isbn', isbnAliases)) {
    rawPatch.isbn = meta.isbn.trim();
  }
  if (meta.pages !== undefined && meta.pages > 0 && isMissingInExisting('sayfa')) {
    rawPatch.sayfa = meta.pages;
  }
  if (meta.publisher && meta.publisher.trim() && isMissingInExisting('yayinevi')) {
    rawPatch.yayinevi = meta.publisher.trim();
  }
  if (meta.translator && meta.translator.trim() && isMissingInExisting('cevirmen')) {
    rawPatch.cevirmen = meta.translator.trim();
  }
  if (meta.publishDate && meta.publishDate.trim() && isMissingInExisting('yayin_tarihi')) {
    rawPatch.yayin_tarihi = meta.publishDate.trim();
  }
  if (meta.format && meta.format.trim() && isMissingInExisting('format')) {
    rawPatch.format = meta.format.trim();
  }
  if (meta.genres && meta.genres.length > 0 && isMissingInExisting('tur')) {
    rawPatch.tur = meta.genres;
  }
  if (meta.coverUrl && meta.coverUrl.trim() && isMissingInExisting('kapak', ['cover', 'coverUrl'])) {
    rawPatch.kapak = meta.coverUrl.trim();
  }
  if (meta.price && meta.price.trim() && isMissingInExisting('fiyat')) {
    rawPatch.fiyat = meta.price.trim();
  }
  if (meta.language && meta.language.trim() && isMissingInExisting('dil')) {
    rawPatch.dil = meta.language.trim();
  }

  const mapper = new PropertyMapper(settings.propertyMappings);
  return mapper.convertObject(rawPatch);
}

/**
 * Orchestrates the Goodreads CSV import and existing-note update workflow.
 */
export class GoodreadsImporter {
  private readonly app: App;
  private readonly plugin: KitapPlugin;
  private readonly enrichmentService?: GoodreadsEnrichmentService;

  constructor(
    app: App,
    plugin: KitapPlugin,
    enrichmentService?: GoodreadsEnrichmentService
  ) {
    this.app = app;
    this.plugin = plugin;
    this.enrichmentService = enrichmentService;
  }

  /**
   * Resolves a collision-safe vault file path for a new book note.
   */
  private resolveNoteFilePath(
    book: ParsedGoodreadsBook,
    targetFolder: string,
    settings: KitapPluginSettings
  ): string {
    const template = settings.fileNameTemplate || '{{title}} - {{author}}';
    const fileBookMeta = {
      ...book.metadata,
      title: book.cleanTitle || book.metadata.title || 'İsimsiz Kitap',
    };
    const renderedName = renderBookTemplate(template, fileBookMeta, settings.propertyMappings);
    const safeBaseName =
      sanitizeFileName(renderedName) ||
      sanitizeFileName(book.cleanTitle || book.metadata.title) ||
      'Kitap Notu';

    const cleanFolder = normalizePath(targetFolder || '').replace(/^\/+|\/+$/g, '');
    const buildPath = (name: string): string =>
      cleanFolder && cleanFolder !== '.'
        ? normalizePath(`${cleanFolder}/${name}.md`)
        : `${name}.md`;

    let candidatePath = buildPath(safeBaseName);
    let suffix = 2;

    while (this.app.vault?.getAbstractFileByPath?.(candidatePath)) {
      candidatePath = buildPath(`${safeBaseName} (${suffix})`);
      suffix++;
    }

    return candidatePath;
  }

  /**
   * Executes the import and optional update workflow for a partitioned DuplicateScanResult.
   */
  async importBooks(
    scanResult: DuplicateScanResult,
    options: ImportOptions
  ): Promise<ImportResult> {
    const settings: KitapPluginSettings = {
      ...DEFAULT_SETTINGS,
      ...(this.plugin?.settings || {}),
    };

    const targetFolder = (
      options.targetFolder ??
      settings.targetFolder ??
      DEFAULT_SETTINGS.targetFolder
    ).trim();

    const newBooks = scanResult.newBooks || [];
    const existingMatches = scanResult.existingBooks || [];
    const shouldUpdateExisting = Boolean(options.updateExisting);
    const existingToUpdate = shouldUpdateExisting ? existingMatches : [];
    let skippedCount = shouldUpdateExisting ? 0 : existingMatches.length;

    const totalOperations = newBooks.length + existingToUpdate.length;
    let currentStep = 0;
    let importedCount = 0;
    let updatedCount = 0;
    const errors: ImportErrorItem[] = [];

    // Only instantiate or use enrichment service if enrichFromProviders is explicitly enabled
    const enricher = options.enrichFromProviders
      ? this.enrichmentService ??
        new GoodreadsEnrichmentService(this.plugin?.aggregator, settings)
      : undefined;

    if (newBooks.length > 0 && targetFolder && !options.abortSignal?.aborted) {
      await ensureFolderExists(this.app.vault, targetFolder);
    }

    // 1. Import New Books
    for (const rawBook of newBooks) {
      if (options.abortSignal?.aborted) {
        break;
      }

      currentStep++;
      const displayTitle =
        rawBook.cleanTitle || rawBook.metadata.title || 'İsimsiz Kitap';
      options.onProgress?.(
        currentStep,
        totalOperations,
        `İçe aktarılıyor: ${displayTitle}`
      );

      try {
        let book: ParsedGoodreadsBook = {
          ...rawBook,
          metadata: { ...rawBook.metadata },
        };

        if (options.enrichFromProviders && enricher) {
          book = await enricher.enrichBook(book, options.abortSignal);
          if (options.abortSignal?.aborted) {
            break;
          }
        }

        if (settings.downloadCovers && book.metadata.coverUrl) {
          // Kapak dosya adı seri bilgisi içermesin: geçici olarak temiz başlığı kullan.
          const originalTitle = book.metadata.title;
          book.metadata.title = book.cleanTitle || book.metadata.title;
          try {
            await downloadBookCover(this.app, book.metadata, settings);
          } finally {
            book.metadata.title = originalTitle;
          }
        }

        let noteContent = await buildBookNoteContent({
          book: book.metadata,
          settings,
          app: this.app,
        });

        if (settings.useDefaultFrontMatter !== false) {
          const fmPatch = buildNewNoteFrontmatterPatch(book, settings);
          const patched = updateFrontmatterNonDestructive(noteContent, fmPatch);
          noteContent = patched.updatedContent;
        }

        if (book.reviewMarkdown && book.reviewMarkdown.trim()) {
          const isSpoiler =
            typeof book.raw.spoiler === 'string' &&
            book.raw.spoiler.trim().toLowerCase() === 'true';
          const reviewBlock = formatReviewSection(book.reviewMarkdown, isSpoiler);
          if (reviewBlock && !noteContent.includes(book.reviewMarkdown.trim())) {
            noteContent = `${noteContent.trimEnd()}${reviewBlock}`;
          }
        }

        const filePath = this.resolveNoteFilePath(book, targetFolder, settings);
        if (options.bibliographicOnly && options.abortSignal?.aborted) break;
        const createdFile = await this.app.vault.create(filePath, noteContent);

        // Templater etiketleri içeren notlarda değişken komutlarını çalıştır.
        if (
          settings.enableTemplaterIntegration &&
          noteContent.includes('<%') &&
          createdFile instanceof TFile
        ) {
          try {
            await useTemplaterPluginInFile(this.app, createdFile);
          } catch (templaterErr) {
            console.warn('Templater çalıştırma hatası:', templaterErr);
          }
        }

        importedCount++;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        errors.push({ title: displayTitle, error: message });
      }
    }

    // 2. Non-Destructively Update Existing Books (only if user opted in)
    for (const match of existingToUpdate) {
      if (options.abortSignal?.aborted) {
        break;
      }

      currentStep++;
      const displayTitle =
        match.csvBook.cleanTitle ||
        match.csvBook.metadata.title ||
        match.existingNote.title ||
        'İsimsiz Kitap';
      options.onProgress?.(
        currentStep,
        totalOperations,
        `Güncelleniyor: ${displayTitle}`
      );

      try {
        let book: ParsedGoodreadsBook = {
          ...match.csvBook,
          metadata: { ...match.csvBook.metadata },
        };

        if (options.enrichFromProviders && enricher) {
          book = await enricher.enrichBook(book, options.abortSignal);
          if (options.abortSignal?.aborted) {
            break;
          }
        }

        const file = match.existingNote.file;
        const existingFrontmatter = options.bibliographicOnly
          ? extractFrontmatter(await this.app.vault.read(file))
          : match.existingNote.frontmatter || {};
        const coverKey = options.bibliographicOnly ? getEffectiveKey('kapak', settings.propertyMappings) : undefined;
        const hasExistingCover = [coverKey ?? 'kapak', 'kapak', 'cover', 'coverUrl'].some((key) =>
          isNonEmptyFrontmatterValue(existingFrontmatter[key])
        );

        if (options.bibliographicOnly) {
          if (options.abortSignal?.aborted) break;
          if (!matchesCurrentIsbn(existingFrontmatter, book, settings)) {
            skippedCount++;
            continue;
          }
        }
        if (settings.downloadCovers && book.metadata.coverUrl && !hasExistingCover) {
          await downloadBookCover(this.app, book.metadata, settings);
        }

        if (options.bibliographicOnly) {
          if (options.abortSignal?.aborted) break;
          let changed = false;
          await this.app.vault.process(file, (content) => {
            if (options.abortSignal?.aborted) return content;
            const frontmatter = extractFrontmatter(content);
            if (!matchesCurrentIsbn(frontmatter, book, settings)) return content;
            const patch = buildExistingNoteUpdatePatch(book, settings, frontmatter, true);
            const update = updateFrontmatterNonDestructive(content, patch);
            changed = update.changed;
            return update.updatedContent;
          });
          if (changed) updatedCount++;
          else skippedCount++;
          continue;
        }

        const existingContent = await this.app.vault.read(file);
        const updatePatch = buildExistingNoteUpdatePatch(
          book,
          settings,
          existingFrontmatter
        );
        const { updatedContent, changed } = updateFrontmatterNonDestructive(
          existingContent,
          updatePatch
        );

        if (changed) {
          await this.app.vault.modify(file, updatedContent);
        }
        updatedCount++;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        errors.push({ title: displayTitle, error: message });
      }
    }

    return {
      importedCount,
      updatedCount,
      skippedCount,
      errors,
    };
  }
}
