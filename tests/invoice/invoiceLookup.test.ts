import { beforeEach, describe, expect, it, vi } from 'vitest';
import { requestUrl } from 'obsidian';
import type KitapPlugin from '../../src/main';
import { DEFAULT_SETTINGS, type BookMetadata } from '../../src/types';
import { PropertyMappingOption } from '../../src/settings/propertyMapping';
import { importInvoiceBooks, type InvoiceImportSelection } from '../../src/invoice/import';
import { BookAggregator } from '../../src/providers/aggregator';
import { KitapyurduProvider } from '../../src/providers/kitapyurdu';
import { getAlternateIsbn } from '../../src/providers/matcher';
import { HttpError } from '../../src/utils/http';
import { createMockObsidianApp } from '../e2e/harness/mockVault';
import { loadKitapyurduFixture } from '../helpers/fixtureLoader';

const isbn = '9786053754794';
const wrongIsbn = '9780441172719';
const catalog: BookMetadata = {
  id: '375312', url: 'https://www.kitapyurdu.com/kitap/dune/375312.html',
  title: 'Dune', author: 'Frank Herbert', publisher: 'İthaki', isbn, price: '477.95 TRY',
};

describe('invoice ISBN lookup and mapped purchase prices', () => {
  let env: ReturnType<typeof createMockObsidianApp>;
  let plugin: KitapPlugin;
  const search = vi.fn();
  const getFullBookData = vi.fn();
  const run = (selection: InvoiceImportSelection[] = [{ isbn, title: 'Dune' }], signal = new AbortController().signal) =>
    importInvoiceBooks(env.app, plugin, selection, 'kitapyurdu', signal, () => {});

  beforeEach(() => {
    env = createMockObsidianApp();
    Object.assign(env.app.vault, {
      process: async (file: Parameters<typeof env.vault.read>[0], transform: (content: string) => string) => {
        const updated = transform(await env.vault.read(file));
        await env.vault.modify(file, updated);
        return updated;
      },
    });
    search.mockReset().mockResolvedValue([{ ...catalog }]);
    getFullBookData.mockReset().mockResolvedValue({ ...catalog });
    plugin = {
      settings: {
        ...DEFAULT_SETTINGS, targetFolder: 'Books', downloadCovers: false,
        propertyMappings: [{ property: 'fiyat', newProperty: 'purchase_price', mapping: PropertyMappingOption.Map }],
      },
      aggregator: { search, getFullBookData, getAvailableProviders: () => [{ id: 'kitapyurdu', name: 'Kitapyurdu' }] },
    } as unknown as KitapPlugin;
    vi.mocked(requestUrl).mockReset();
  });

  it('imports actual Kitapyurdu list HTML with no result ISBN using the detail ISBN', async () => {
    plugin.aggregator = new BookAggregator(new KitapyurduProvider());
    vi.mocked(requestUrl)
      .mockResolvedValueOnce({ status: 200, text: loadKitapyurduFixture('search_dune.html') } as Awaited<ReturnType<typeof requestUrl>>)
      .mockResolvedValueOnce({ status: 200, text: loadKitapyurduFixture('product_dune_375312.html') } as Awaited<ReturnType<typeof requestUrl>>);
    const result = await run([{ isbn, title: 'Dune', price: '99,50 TL' }]);
    expect(result.result.importedCount).toBe(1);
    expect(result.unresolved).toEqual([]);
    const note = await env.vault.read(env.vault.getMarkdownFiles()[0]);
    expect(note).toContain('purchase_price: "99,50 TL"');
    expect(note).toContain(`isbn: "${isbn}"`);
    expect(note).not.toContain('477.95');
  });

  it('accepts the main book when the search response is actual product-page HTML', async () => {
    plugin.aggregator = new BookAggregator(new KitapyurduProvider());
    const html = loadKitapyurduFixture('product_iki_kule_41789.html');
    const book = new KitapyurduProvider().parseBookDetails(html, '41789');
    vi.mocked(requestUrl).mockImplementation((request) => {
      const url = typeof request === 'string' ? request : request.url;
      const text = url.includes('index.php?') || url === book.url ? html :
        `<script type="application/ld+json">${JSON.stringify({ '@type': 'Book', name: 'Other recommendation', isbn: wrongIsbn })}</script>`;
      return Object.assign(Promise.resolve({ status: 200, text } as Awaited<ReturnType<typeof requestUrl>>), {
        text: Promise.resolve(text), json: Promise.resolve({}), arrayBuffer: Promise.resolve(new ArrayBuffer(0)),
      });
    });
    const result = await run([{ isbn: book.isbn, title: book.title }]);
    expect(result.result.importedCount).toBe(1);
    expect(vi.mocked(requestUrl).mock.calls[1][0]).toMatchObject({ url: book.url });
  });

  it('checks beyond five ISBN-less hits, since real Kitapyurdu lists contain twenty cards without ISBNs', async () => {
    search.mockResolvedValue(Array.from({ length: 8 }, (_, i) => ({ ...catalog, id: String(i), url: `https://example.test/${i}`, title: `Candidate ${i}`, isbn: undefined })));
    getFullBookData.mockImplementation(async ({ id }) => ({ ...catalog, isbn: id === '6' ? isbn : wrongIsbn }));
    const result = await run();
    expect(result.result.importedCount).toBe(1);
    expect(getFullBookData).toHaveBeenCalledTimes(7);
  });

  it('imports an actual product response without any cards despite a legacy ISBN-10 in the DOM', async () => {
    plugin.aggregator = new BookAggregator(new KitapyurduProvider());
    const html = loadKitapyurduFixture('product_veri_yapilari_33028.html');
    vi.mocked(requestUrl).mockResolvedValue({ status: 200, text: html } as Awaited<ReturnType<typeof requestUrl>>);
    const isbn13 = getAlternateIsbn('9754869087')!;
    const result = await run([{ isbn: isbn13, title: 'Veri Yapıları ve Algoritmalar' }]);
    expect(result.result.importedCount).toBe(1);
    expect(result.unresolved).toEqual([]);
    expect(await env.vault.read(env.vault.getMarkdownFiles()[0])).toContain(`isbn: "${isbn13}"`);
  });

  it('uses invoice title only for discovery when ISBN search is empty, rejecting wrong editions with identical titles', async () => {
    search.mockResolvedValueOnce([]).mockResolvedValueOnce([
      { ...catalog, id: 'wrong', url: 'https://example.test/wrong', isbn: undefined },
      { ...catalog, isbn: undefined },
    ]);
    getFullBookData.mockResolvedValueOnce({ ...catalog, isbn: wrongIsbn }).mockResolvedValueOnce(catalog);
    const result = await run();
    expect(search.mock.calls).toEqual([[isbn, 'kitapyurdu'], ['Dune', 'kitapyurdu']]);
    expect(result.result.importedCount).toBe(1);
  });

  it.each([wrongIsbn, '', '9786053754790'])('rejects a matching title with unverified detail ISBN %s', async (detailIsbn) => {
    search.mockResolvedValue([{ ...catalog, isbn: undefined }]);
    getFullBookData.mockResolvedValue({ ...catalog, isbn: detailIsbn });
    const result = await run();
    expect(result.result.importedCount).toBe(0);
    expect(result.failures).toEqual([{ isbn, reason: expect.stringContaining('farklı baskı') }]);
    expect(env.vault.getMarkdownFiles()).toHaveLength(0);
    expect(getFullBookData).toHaveBeenCalledOnce();
  });

  it('does not trust the search ISBN when the returned detail contradicts it', async () => {
    getFullBookData.mockResolvedValue({ ...catalog, isbn: wrongIsbn });
    expect((await run()).result.importedCount).toBe(0);
  });

  it('does not request detail for an explicitly different search ISBN', async () => {
    search.mockResolvedValue([{ ...catalog, isbn: wrongIsbn }]);
    expect((await run()).result.importedCount).toBe(0);
    expect(getFullBookData).not.toHaveBeenCalled();
  });

  it('supports equivalent ISBN-10 metadata', async () => {
    getFullBookData.mockResolvedValue({ ...catalog, isbn: '0441172717' });
    search.mockResolvedValue([{ ...catalog, isbn: undefined }]);
    expect((await run([{ isbn: wrongIsbn }])).result.importedCount).toBe(1);
  });

  it('uses verified search metadata if details are unavailable and keeps the invoice price', async () => {
    getFullBookData.mockRejectedValue(new Error('detail unavailable'));
    const result = await run([{ isbn, price: '100,00 TL' }]);
    expect(result.result.importedCount).toBe(1);
    expect(await env.vault.read(env.vault.getMarkdownFiles()[0])).toContain('purchase_price: "100,00 TL"');
  });

  it.each([
    ['empty', [], undefined, 'aday bulunamadı'],
    ['detail error', [{ ...catalog, isbn: undefined }], new Error('unavailable'), 'detayları alınamadı'],
  ])('reports %s separately', async (_name, results, error, message) => {
    search.mockResolvedValue(results);
    if (error) getFullBookData.mockRejectedValue(error);
    expect((await run()).failures[0].reason).toContain(message);
  });

  it('reports real provider HTTP errors instead of silently calling them unmatched ISBNs', async () => {
    plugin.aggregator = new BookAggregator(new KitapyurduProvider());
    vi.mocked(requestUrl).mockResolvedValue({ status: 403, text: 'Forbidden' } as Awaited<ReturnType<typeof requestUrl>>);
    const result = await run();
    expect(result.failures[0].reason).toContain('HTTP 403');
    expect(result.result.importedCount).toBe(0);
    expect(vi.mocked(requestUrl)).toHaveBeenCalledOnce();
  });

  it('reports search/network failures and invalid ISBNs without writing notes', async () => {
    search.mockRejectedValue(new HttpError('unavailable', 503, 'https://example.test'));
    const result = await run([{ isbn }, { isbn: '9786053754790' }]);
    expect(result.failures.map(({ reason }) => reason)).toEqual([
      expect.stringContaining('HTTP 503'), expect.stringContaining('Geçersiz ISBN'),
    ]);
    expect(search).toHaveBeenCalledOnce();
  });

  it.each(['', '  ', 'null'])('fills a missing mapped price (%s) from the invoice ahead of catalog price', async (value) => {
    const rawValue = value === 'null' ? 'null' : `"${value}"`;
    const note = env.vault.createFile('Books/existing.md', `---\nisbn: "${isbn}"\npurchase_price: ${rawValue}\n---\nKeep my notes.\n`, { isbn });
    const result = await run([{ isbn, existingPath: note.path, price: '125,75 TL' }]);
    expect(result.result.updatedCount).toBe(1);
    expect(await env.vault.read(note)).toContain('purchase_price: "125,75 TL"');
    expect(await env.vault.read(note)).toContain('Keep my notes.');
  });

  it.each(['purchase_price: "42,00 TL"', 'purchase_price: 0', 'fiyat: "77 TL"'])('preserves existing user price %s', async (priceLine) => {
    const note = env.vault.createFile('Books/existing.md', `---\nisbn: "${isbn}"\n${priceLine}\n---\nKeep my notes.\n`, { isbn });
    await run([{ isbn, existingPath: note.path, price: '125,75 TL' }]);
    expect(await env.vault.read(note)).toContain(priceLine);
    expect(await env.vault.read(note)).not.toContain('125,75');
  });

  it('uses catalog price when no unambiguous invoice price exists', async () => {
    await run();
    expect(await env.vault.read(env.vault.getMarkdownFiles()[0])).toContain('purchase_price: "477.95 TRY"');
  });

  it('honors removed price mapping', async () => {
    plugin.settings.propertyMappings = [{ property: 'fiyat', mapping: PropertyMappingOption.Remove, newProperty: '' }];
    await run([{ isbn, price: '100,00 TL' }]);
    expect(await env.vault.read(env.vault.getMarkdownFiles()[0])).not.toMatch(/fiyat:|purchase_price:/);
  });

  it('cancels after a pending detail request without fallback or notes', async () => {
    const controller = new AbortController();
    getFullBookData.mockImplementation(async () => { controller.abort(); return catalog; });
    await expect(run(undefined, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(search).toHaveBeenCalledOnce();
    expect(env.vault.getMarkdownFiles()).toHaveLength(0);
  });
});
