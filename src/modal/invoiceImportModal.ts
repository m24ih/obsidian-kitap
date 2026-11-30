import { App, Modal, Setting } from 'obsidian';
import type KitapPlugin from '../main';
import { importInvoiceBooks, previewInvoiceMatches, type InvoiceImportSelection } from '../invoice/import';
import type { InvoiceBook, InvoiceSeller } from '../invoice/parser';
import { InvoicePdfError, readInvoicePdf } from '../invoice/pdf';

const sellerNames = { kitapyurdu: 'Kitapyurdu', dr: 'D&R' };
const pdfMessages = {
  invalid: 'PDF okunamadı. Geçerli ve açılabilen bir PDF dosyası seçin.',
  password: 'PDF parola korumalı. Parolasız bir kopyasını seçin.',
  scanned: 'PDF’de okunabilir metin yok. Metin katmanı olan bir fatura PDF’si seçin.',
  'no-books': 'PDF’de geçerli ISBN-13 ve kitap adı içeren bir satır bulunamadı.',
  unavailable: 'Obsidian PDF okuyucusu yüklenemedi.',
};

export class InvoiceImportModal extends Modal {
  private books: InvoiceBook[] = [];
  private existing = new Map<string, string>();
  private selected = new Set<string>();
  private seller?: InvoiceSeller;
  private providerId = '';
  private operation?: AbortController;

  constructor(app: App, private readonly plugin: KitapPlugin) {
    super(app);
  }

  override onOpen(): void {
    this.modalEl.addClass('kitap-invoice-import-modal');
    this.titleEl.setText('Fatura PDF’sinden kitap aktar');
    this.renderFileSelection();
  }

  override onClose(): void {
    this.operation?.abort();
    this.operation = undefined;
    this.books = [];
    this.existing.clear();
    this.selected.clear();
    this.seller = undefined;
    if (this.plugin.activeImportModal === this) this.plugin.activeImportModal = null;
    this.contentEl.empty();
  }

  private step(title: string): HTMLElement {
    this.contentEl.empty();
    const container = this.contentEl.createDiv({ cls: 'kitap-import-container' });
    container.createEl('h3', { text: title });
    return container;
  }

  private renderFileSelection(error?: string): void {
    this.books = [];
    this.existing.clear();
    this.selected.clear();
    this.seller = undefined;
    const panel = this.step('Fatura seç');
    panel.createEl('p', { text: 'Metni seçilebilen bir PDF kullanın. Fatura bu cihazda okunur.' });
    if (error) panel.createDiv({
      cls: 'kitap-import-error-banner',
      text: error,
      attr: { role: 'alert' },
    });
    const label = panel.createEl('label', { text: 'PDF dosyası' });
    const input = label.createEl('input', { attr: { type: 'file', accept: '.pdf,application/pdf' } });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (file && input.isConnected && !this.operation) void this.readFile(file);
    });
  }

  private async readFile(file: File): Promise<void> {
    const operation = this.operation = new AbortController();
    this.step('Fatura okunuyor…').createEl('p', {
      text: 'Kitaplar ve kasadaki ISBN eşleşmeleri aranıyor.',
      attr: { role: 'status' },
    });
    try {
      const { seller, books } = await readInvoicePdf(file, operation.signal);
      const existing = await previewInvoiceMatches(this.app, this.plugin, books.map(({ isbn }) => isbn));
      if (this.operation !== operation) return;
      this.books = books;
      this.existing = existing;
      this.seller = seller;
      this.selected = new Set(books.filter(({ isbn }) => !existing.has(isbn)).map(({ isbn }) => isbn));
      const providers = this.plugin.aggregator.getAvailableProviders();
      this.providerId = [seller, this.plugin.settings.defaultProvider].find((id) =>
        providers.some((provider) => provider.id === id)) ?? providers[0]?.id ?? '';
      this.renderPreview();
    } catch (error) {
      if (this.operation === operation) this.renderFileSelection(
        error instanceof InvoicePdfError ? pdfMessages[error.code] : 'Dosya veya kasa okunamadı.'
      );
    } finally {
      if (this.operation === operation) this.operation = undefined;
    }
  }

  private renderPreview(): void {
    const panel = this.step('Kitapları ön izle ve seç');
    panel.addClass('kitap-invoice-import-preview');
    panel.createEl('p', {
      text: this.seller ? `Fatura satıcısı: ${sellerNames[this.seller]}` : 'Fatura satıcısı belirlenemedi.',
    });
    const providers = this.plugin.aggregator.getAvailableProviders();
    if (!providers.some(({ id }) => id === this.providerId)) this.providerId = providers[0]?.id ?? '';
    const providerSetting = new Setting(panel).setName('Metaveri sağlayıcısı');

    const list = panel.createDiv({ cls: 'kitap-import-book-list' });
    const footer = panel.createDiv({ cls: 'kitap-import-footer' });
    const back = footer.createEl('button', { text: 'Başka PDF seç' });
    back.addEventListener('click', () => this.renderFileSelection());
    const next = footer.createEl('button', { cls: 'mod-cta', text: 'Onaya ilerle' });
    next.addEventListener('click', () => this.renderConfirmation());
    const refresh = (): void => {
      next.disabled = !this.selected.size || !this.providerId;
    };
    if (providers.length) {
      providerSetting.addDropdown((dropdown) => {
        dropdown.selectEl.setAttribute('aria-label', 'Metaveri sağlayıcısı');
        for (const { id, name } of providers) dropdown.addOption(id, name);
        dropdown.setValue(this.providerId).onChange((value) => {
          this.providerId = value;
          refresh();
        });
      });
    } else {
      providerSetting.setDesc('Etkin sağlayıcı yok.');
    }

    for (const { title, isbn, price } of this.books) {
      const path = this.existing.get(isbn);
      const item = list.createEl('label', { cls: 'kitap-import-book-item' });
      const checkbox = item.createEl('input', {
        cls: 'kitap-import-book-checkbox',
        attr: { type: 'checkbox' },
      });
      checkbox.checked = this.selected.has(isbn);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) this.selected.add(isbn);
        else this.selected.delete(isbn);
        refresh();
      });
      const info = item.createDiv({ cls: 'kitap-import-book-info' });
      info.createEl('strong', { text: title });
      info.createDiv({
        cls: 'kitap-import-book-author',
        text: `${isbn}${price ? ` · Adet fiyatı: ${price}` : ''} · ${path ? `Mevcut not: ${path}` : 'Yeni kitap'}`,
      });
    }
    refresh();
  }

  private renderConfirmation(): void {
    const provider = this.plugin.aggregator.getAvailableProviders().find(({ id }) => id === this.providerId);
    if (!provider) {
      this.renderPreview();
      return;
    }
    if (!this.selected.size) return;
    const selection: InvoiceImportSelection[] = [...this.selected].map((isbn) => ({
      isbn,
      title: this.books.find((book) => book.isbn === isbn)?.title,
      price: this.books.find((book) => book.isbn === isbn)?.price,
      existingPath: this.existing.get(isbn),
    }));
    const existingCount = selection.filter(({ existingPath }) => existingPath !== undefined).length;
    const panel = this.step('İçe aktarmayı onayla');
    panel.createEl('p', { text: `${selection.length - existingCount} yeni kitap, ${existingCount} mevcut not seçildi.` });
    panel.createEl('p', {
      text: `Seçtiğiniz ISBN’ler, gerekirse faturadaki kitap adları ${provider.name} üzerinden sorgulanır. Yalnızca ISBN’si doğrulanan kitaplar aktarılır. Mevcut notların eksik künye alanları doldurulur. Eksik fiyat için faturadaki indirim sonrası adet fiyatı önceliklidir.`,
    });
    const footer = panel.createDiv({ cls: 'kitap-import-footer' });
    footer.createEl('button', { text: 'Geri' }).addEventListener('click', () => this.renderPreview());
    const confirm = footer.createEl('button', { cls: 'mod-cta', text: 'Onayla ve içe aktar' });
    confirm.addEventListener('click', () => {
      if (confirm.isConnected && !this.operation) void this.runImport(selection, provider.id);
    });
  }

  private async runImport(selection: InvoiceImportSelection[], providerId: string): Promise<void> {
    const operation = this.operation = new AbortController();
    this.books = [];
    this.existing.clear();
    this.selected.clear();
    const panel = this.step('Kitaplar aktarılıyor…');
    const status = panel.createEl('p', { attr: { role: 'status' } });
    panel.createEl('button', { text: 'Durdur' }).addEventListener('click', () => this.close());
    try {
      const { result, unresolved, failures, changedMatches } = await importInvoiceBooks(
        this.app, this.plugin, selection, providerId, operation.signal, (message) => status.setText(message)
      );
      if (this.operation !== operation) return;
      const summary = this.step('Aktarım sonucu');
      summary.createEl('p', {
        text: `${result.importedCount} not oluşturuldu, ${result.updatedCount} not güncellendi.`,
      });
      if (unresolved.length) summary.createEl('p', {
        text: `Künyesi doğrulanamayan ISBN’ler: ${unresolved.join(', ')}`,
      });
      for (const { isbn, reason } of failures) summary.createEl('p', { text: `${isbn}: ${reason}` });
      if (changedMatches) summary.createEl('p', {
        text: `${changedMatches} kitap, kasa eşleşmesi ön izlemeden sonra değiştiği için atlandı.`,
      });
      if (result.skippedCount) summary.createEl('p', { text: `${result.skippedCount} mevcut not güncellenmedi.` });
      if (result.errors.length) summary.createEl('p', { text: `${result.errors.length} kitap işlenirken hata oluştu.` });
      summary.createEl('button', { text: 'Kapat' }).addEventListener('click', () => this.close());
    } catch {
      if (this.operation === operation) {
        const summary = this.step('Aktarım tamamlanamadı');
        summary.createEl('p', { text: 'Kasa veya metaveri sağlayıcısı işlemi tamamlayamadı.' });
        summary.createEl('button', { text: 'Kapat' }).addEventListener('click', () => this.close());
      }
    } finally {
      if (this.operation === operation) this.operation = undefined;
    }
  }
}
