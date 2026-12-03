import { beforeEach, describe, expect, it, vi } from 'vitest';
import type KitapPlugin from '../../src/main';
import { DEFAULT_SETTINGS } from '../../src/types';
import { InvoiceImportModal } from '../../src/modal/invoiceImportModal';
import { isValidInvoiceIsbn, parseInvoicePages } from '../../src/invoice/parser';
import { readInvoicePdf } from '../../src/invoice/pdf';
import { createMockObsidianApp } from '../e2e/harness/mockVault';

const { loadPdfJs } = vi.hoisted(() => ({ loadPdfJs: vi.fn() }));
vi.mock('obsidian', async (importOriginal) => ({
  ...(await importOriginal<typeof import('obsidian')>()),
  loadPdfJs,
}));

const dune = '9780441172719';
const otherBook = '9780141182803';
const unverified = '9780261103573';
const fakePersonalData = 'SYNTHETIC CUSTOMER';

const line = (str: string, x: number, y: number) => ({
  str, transform: [1, 0, 0, 1, x, y], height: 10, width: str.length * 5,
});

const drPage = [
  line('D&R E-Fatura', 20, 720),
  line(`Sayın: ${fakePersonalData}`, 20, 700),
  line('Ürün Kodu', 20, 640), line('Barkod', 110, 640), line('Ürün Adı', 250, 640),
  line('K-123', 20, 620), line('9780441', 110, 620), line('172719', 145, 620),
  line('Faturadaki Dune', 250, 608),
  line('K124', 20, 588), line(otherBook, 110, 588), line('Sentetik kitap', 250, 588),
  line('K-125', 20, 568), line(unverified, 110, 568), line('Künyesiz kitap', 250, 568),
  line('K-126', 20, 548), line('9780062316097', 110, 548), line('Kargo Ücreti', 250, 548),
  line('Genel Toplam', 250, 528),
];

function mockPdf(pages: (typeof drPage)[]) {
  const destroy = vi.fn().mockResolvedValue(undefined);
  const getDocument = vi.fn().mockReturnValue({
    promise: Promise.resolve({
      numPages: pages.length,
      getPage: async (page: number) => ({ getTextContent: async () => ({ items: pages[page - 1] }) }),
    }),
    destroy,
  });
  loadPdfJs.mockResolvedValue({ getDocument });
  return { getDocument, destroy };
}

function pdfFile(contents = '%PDF-1.7\nsynthetic'): File {
  return new File([contents], `${fakePersonalData}.pdf`, { type: 'application/pdf' });
}

describe('invoice ISBN extraction', () => {
  it('uses the barcode column on a Kitapyurdu invoice and filters private and non-book rows', () => {
    const page = [
      'kitapyurdu.com | E-Arşiv Fatura',
      `Sipariş No | ${unverified}`,
      fakePersonalData,
      'Ürün Kodu | Barkod | Mal / Hizmet | Miktar',
      `${unverified} | ${dune} | Kum Gezegeni | 1 Adet`,
      'K-123 | 978-0-141-18280-3 | 1 Adet',
      'Deneme Kitabı',
      'K-124 | 9780441172710 | Hatalı ISBN | 1 Adet',
      `${unverified} | 9780441172710 | Geçersiz Barkod | 1 Adet`,
      'K-125 | 8691234567890 | Kahve | 1 Adet',
      `K-126 | ${unverified} | Kargo Ücreti | 1 Adet`,
      'K-127 | 19780441172719 | Uzun Kod | 1 Adet',
      'Genel Toplam',
      `${unverified} | ${fakePersonalData}`,
    ].join('\n');

    expect(parseInvoicePages([page, page])).toEqual({
      seller: 'kitapyurdu',
      books: [{ isbn: dune, title: 'Kum Gezegeni' }, { isbn: otherBook, title: 'Deneme Kitabı' }],
    });
    expect(isValidInvoiceIsbn('9791090636071')).toBe(true);
    expect(isValidInvoiceIsbn('9790060115615')).toBe(false);
  });

  it('reads local page coordinates, reassembles split ISBNs and releases the PDF task', async () => {
    const { getDocument, destroy } = mockPdf([[...drPage].reverse(), drPage]);
    const invoice = await readInvoicePdf(pdfFile(), new AbortController().signal);
    expect(invoice).toEqual({
      seller: 'dr',
      books: [
        { isbn: dune, title: 'Faturadaki Dune' },
        { isbn: otherBook, title: 'Sentetik kitap' },
        { isbn: unverified, title: 'Künyesiz kitap' },
      ],
    });
    expect(getDocument).toHaveBeenCalledWith({
      data: expect.any(Uint8Array), verbosity: 0, isEvalSupported: false, useWorkerFetch: false,
    });
    expect(destroy).toHaveBeenCalledOnce();
  });

  it('uses the explicit title column for a numeric title', () => {
    const page = `D&R\nÜrün Kodu | Barkod | Ürün Adı\nSTOK1984 | ${dune} | 1984`;
    expect(parseInvoicePages([page]).books).toEqual([{ isbn: dune, title: '1984' }]);
  });

  it('keeps ISBN boundaries when matching without regex lookbehind', () => {
    const page = [
      'kitapyurdu.com',
      'Ürün Kodu | Barkod | Ürün Adı',
      `K-1 | X${dune} | Embedded prefix`,
      `K-2 | ${dune}7 | Embedded suffix`,
      `K-3 | 1${dune} | Embedded number prefix`,
      `K-4 | ${dune}-2 | Hyphenated suffix`,
      `K-5 | ${dune} | Valid book`,
    ].join('\n');

    expect(parseInvoicePages([page]).books).toEqual([{ isbn: dune, title: 'Valid book' }]);
  });

  it('finds an ISBN overlapping an earlier invalid candidate', () => {
    const page = [
      'kitapyurdu.com',
      'Ürün Kodu | Barkod | Ürün Adı',
      `K-1 | 978 9786053757412 | Overlapping ISBN`,
    ].join('\n');

    expect(parseInvoicePages([page]).books).toEqual([{ isbn: '9786053757412', title: 'Overlapping ISBN' }]);
  });

  it('treats astral Unicode letters as ISBN boundary characters', () => {
    const page = [
      'kitapyurdu.com',
      'Ürün Kodu | Barkod | Ürün Adı',
      `K-1 | ${dune}𐐀 | Embedded astral suffix`,
    ].join('\n');

    expect(parseInvoicePages([page]).books).toEqual([]);
  });

  it('recognizes the Turkuvaz company signature as D&R without matching Turkuvaz alone', () => {
    const page = (seller: string): string => [
      seller,
      'Ürün Kodu | Barkod | Ürün Adı',
      `K-1 | ${dune} | Sentetik kitap`,
    ].join('\n');

    expect(parseInvoicePages([page('TURKUVAZ MÜZİK KİTAP MAĞAZACILIK PAZARLAMA A.Ş.')])).toEqual({
      seller: 'dr',
      books: [{ isbn: dune, title: 'Sentetik kitap' }],
    });
    expect(parseInvoicePages([page('Turkuvaz Medya Grubu')]).seller).toBeUndefined();
    expect(parseInvoicePages([page('Turkuvaz')]).seller).toBeUndefined();
  });

  it('distinguishes malformed, scanned, password-protected and text-only PDFs without book rows', async () => {
    loadPdfJs.mockClear();
    const { signal } = new AbortController();
    await expect(readInvoicePdf(pdfFile('not a PDF'), signal)).rejects.toMatchObject({ code: 'invalid' });
    expect(loadPdfJs).not.toHaveBeenCalled();
    const { destroy } = mockPdf([[]]);
    await expect(readInvoicePdf(pdfFile(), signal)).rejects.toMatchObject({ code: 'scanned' });
    expect(destroy).toHaveBeenCalledOnce();
    mockPdf([[line(fakePersonalData, 20, 700)]]);
    await expect(readInvoicePdf(pdfFile(), signal)).rejects.toMatchObject({ code: 'no-books' });
    const failure = mockPdf([]);
    failure.getDocument.mockImplementation(() => ({
      promise: Promise.reject(Object.assign(new Error(fakePersonalData), { name: 'PasswordException' })),
      destroy: failure.destroy,
    }));
    await expect(readInvoicePdf(pdfFile(), signal)).rejects.toMatchObject({ code: 'password', message: 'password' });
  });

  it('destroys the loading task once when the file read is cancelled', async () => {
    const controller = new AbortController();
    const failure = new Error(fakePersonalData);
    let rejectLoading: (error: Error) => void = () => {};
    const promise = new Promise((_resolve, reject) => { rejectLoading = reject; });
    const destroy = vi.fn(async () => { rejectLoading(failure); });
    const getDocument = vi.fn(() => ({ promise, destroy }));
    loadPdfJs.mockResolvedValue({ getDocument });
    const reading = readInvoicePdf(pdfFile(), controller.signal);
    const cancelled = expect(reading).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(getDocument).toHaveBeenCalledOnce());
    controller.abort();
    await cancelled;
    expect(destroy).toHaveBeenCalledOnce();
  });
});

describe('invoice import wizard', () => {
  let env: ReturnType<typeof createMockObsidianApp>;
  let plugin: KitapPlugin;
  let modal: InvoiceImportModal;
  const catalog = {
    id: 'catalog-id', url: 'https://example.test/book', title: 'Katalog başlığı',
    author: 'Katalog yazarı', publisher: 'Katalog yayınevi', coverUrl: '', isbn: otherBook,
  };
  const search = vi.fn();
  const getFullBookData = vi.fn();
  const click = (label: string): void => {
    const button = Array.from(modal.contentEl.querySelectorAll('button')).find((el) => el.textContent === label);
    expect(button).toBeDefined();
    button?.click();
  };
  const pickPdf = (): void => {
    const input = modal.contentEl.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', { value: [pdfFile()] });
    input.dispatchEvent(new Event('change'));
  };

  beforeEach(() => {
    env = createMockObsidianApp();
    const settings = { ...DEFAULT_SETTINGS, targetFolder: 'Kitaplar', downloadCovers: false };
    search.mockReset();
    getFullBookData.mockReset();
    Object.assign(env.app.vault, {
      process: async (file: Parameters<typeof env.vault.read>[0], transform: (content: string) => string) => {
        const content = await env.vault.read(file);
        const updated = transform(content);
        if (updated !== content) await env.vault.modify(file, updated);
        return updated;
      },
    });
    plugin = {
      settings,
      aggregator: {
        getAvailableProviders: () => [{ id: 'kitapyurdu', name: 'Kitapyurdu' }, { id: 'dr', name: 'D&R' }],
        search,
        getFullBookData,
      },
    } as unknown as KitapPlugin;
    modal = new InvoiceImportModal(env.app, plugin);
    modal.open();
  });

  it('preselects D&R, honors changed provider and selected items, and writes only after confirmation', async () => {
    mockPdf([drPage]);
    const oldBody = '# My private notes\n\nKeep this exactly.\n';
    const existing = env.vault.createFile(
      'Kitaplar/Existing.md',
      `---\nisbn10: "0441172717"\ncustom_progress: "Okundu"\nokunan_sayfa: 81\nkisisel_puan: 5\n---\n\n${oldBody}`,
      { isbn10: '0441172717' }
    );
    search.mockImplementation(async (isbn) => [{ ...catalog, id: isbn, isbn }]);
    getFullBookData.mockImplementation(async ({ id }: { id: string }) => ({
      ...catalog, isbn: id, pages: 400,
    }));
    pickPdf();

    const provider = await vi.waitFor(() => {
      const selector = modal.contentEl.querySelector('select');
      expect(selector?.value).toBe('dr');
      return selector!;
    });
    expect(modal.contentEl.textContent).toContain('Kitaplar/Existing.md');
    expect(modal.contentEl.textContent).not.toContain(fakePersonalData);
    const [existingBox, newBox, unwantedBox] = Array.from(modal.contentEl.querySelectorAll<HTMLInputElement>('input[type=checkbox]'));
    expect(existingBox.checked).toBe(false);
    expect(newBox.checked).toBe(true);
    existingBox.click();
    unwantedBox.click();
    provider.value = 'kitapyurdu';
    provider.dispatchEvent(new Event('change'));
    click('Onaya ilerle');
    expect(modal.contentEl.textContent).toContain('1 yeni kitap, 1 mevcut not');
    expect(modal.contentEl.textContent).toContain('Kitapyurdu');
    expect(search).not.toHaveBeenCalled();
    expect(env.vault.getMarkdownFiles()).toEqual([existing]);

    // Make an edit after preview and leave the metadata cache stale.
    await env.vault.modify(existing, (await env.vault.read(existing)).replace('okunan_sayfa: 81', 'sayfa: 333\nokunan_sayfa: 81'));
    click('Onayla ve içe aktar');
    await vi.waitFor(() => expect(modal.contentEl.textContent).toContain('1 not oluşturuldu, 1 not güncellendi'));
    expect(search.mock.calls).toEqual([[otherBook, 'kitapyurdu'], [dune, 'kitapyurdu']]);
    const updated = await env.vault.read(existing);
    expect(updated).toContain('sayfa: 333\nokunan_sayfa: 81\nkisisel_puan: 5');
    expect(updated).toContain('custom_progress: "Okundu"');
    expect(updated).not.toContain('okuma_durumu');
    expect(updated).toContain('yayinevi: "Katalog yayınevi"');
    expect(updated).toContain(oldBody);
    const newNote = env.vault.getMarkdownFiles().find((file) => file !== existing)!;
    expect(newNote.path).toContain('Katalog başlığı');
    expect(await env.vault.read(newNote)).not.toMatch(/SYNTHETIC CUSTOMER|Sentetik kitap/);
    modal.close();
  });

  it.each(['kitapyurdu.com', 'D&R'])('carries a text PDF row price through selection and confirmation for %s', async (seller) => {
    mockPdf([[
      line(seller, 20, 720),
      line('Barkod', 20, 640), line('Kitap Adı', 150, 640), line('Miktar', 300, 640),
      line('Birim Fiyat', 400, 640), line('Tutar', 510, 640),
      line(dune, 20, 620), line('Sentetik Kitap', 150, 620), line('2 Adet', 300, 620),
      line('125,50 TL', 400, 620), line('251,00 TL', 510, 620),
      line('Genel Toplam', 20, 600), line('281,00 TL', 510, 600),
    ]]);
    search.mockResolvedValue([{ ...catalog, isbn: dune }]);
    getFullBookData.mockResolvedValue({ ...catalog, isbn: dune, price: '999.00 TRY' });
    pickPdf();
    await vi.waitFor(() => expect(modal.contentEl.textContent).toContain('Adet fiyatı: 125,50 TL'));
    click('Onaya ilerle');
    expect(modal.contentEl.textContent).toContain('kitap adları');
    click('Onayla ve içe aktar');
    await vi.waitFor(() => expect(modal.contentEl.textContent).toContain('1 not oluşturuldu'));
    expect(await env.vault.read(env.vault.getMarkdownFiles()[0])).toContain('fiyat: "125,50 TL"');
    modal.close();
  });

  it('skips an unverified edition and a new match that appeared after confirmation', async () => {
    mockPdf([drPage.filter((item) => item.transform[5] !== 620 && item.transform[5] !== 608)]);
    search.mockImplementation(async (isbn) => {
      if (isbn === otherBook) {
        env.vault.createFile('Kitaplar/Concurrent.md', `---\nisbn: "${otherBook}"\n---\n`, { isbn: otherBook });
      }
      return [{ ...catalog, isbn }];
    });
    getFullBookData.mockResolvedValue(catalog);
    pickPdf();
    await vi.waitFor(() => expect(modal.contentEl.textContent).toContain('Sentetik kitap'));
    click('Onaya ilerle');
    click('Onayla ve içe aktar');
    await vi.waitFor(() => expect(modal.contentEl.textContent).toContain('0 not oluşturuldu, 0 not güncellendi'));
    expect(modal.contentEl.textContent).toContain(`Künyesi doğrulanamayan ISBN’ler: ${unverified}`);
    expect(modal.contentEl.textContent).toContain('kasa eşleşmesi ön izlemeden sonra değiştiği için atlandı');
    expect(env.vault.getMarkdownFiles().map(({ path }) => path)).toEqual(['Kitaplar/Concurrent.md']);
    modal.close();
  });
});
