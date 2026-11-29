import { Plugin, Notice } from 'obsidian';
import { KitapPluginSettings, DEFAULT_SETTINGS } from './types';
import { KitapSettingTab } from './settings';
import { BookAggregator } from './providers/aggregator';
import { BookSearchModal } from './modal/searchModal';
import { GoodreadsImportModal } from './modal/goodreadsImportModal';
import { InvoiceImportModal } from './modal/invoiceImportModal';
import { createKitapKartProcessor } from './codeblock/kitapKartProcessor';

type ImportModal = GoodreadsImportModal | InvoiceImportModal;

function openImportModal<T extends ImportModal>(plugin: KitapPlugin, modal: T): T {
  if (plugin.activeImportModal) {
    const previous = plugin.activeImportModal;
    plugin.activeImportModal = null;
    try {
      previous.close();
    } catch {
      // The previous modal may already be closed.
    }
  }
  plugin.activeImportModal = modal;
  modal.open();
  return modal;
}

export default class KitapPlugin extends Plugin {
  declare settings: KitapPluginSettings;
  aggregator: BookAggregator = new BookAggregator();
  activeImportModal: ImportModal | null = null;

  async onload(): Promise<void> {
    // 0. Aggregator'a Obsidian App nesnesini bağla
    this.aggregator.setApp(this.app);

    // 1. Ayarları diskten oku veya varsayılanlarla başlat
    await this.loadSettings();

    // 2. Türkçe Ayarlar Sekmesini Kaydet
    this.addSettingTab(new KitapSettingTab(this.app, this));

    // 3. Sol Şerit (Ribbon) İkonunu Kaydet
    this.registerRibbonIcons();

    // 4. Komut Paleti Komutlarını Kaydet
    this.registerCommands();

    // 5. Kütüphane Kartı (`kitap-kart`) Codeblock İşlemcisini Kaydet
    this.registerMarkdownCodeBlockProcessor(
      'kitap-kart',
      createKitapKartProcessor(this.app)
    );
  }

  onunload(): void {
    this.activeImportModal?.close();
  }

  /**
   * Ayarları diskten yükler ve eksik alanları DEFAULT_SETTINGS ile tamamlar.
   * Bozuk veya sınır dışı ayar değerlerine karşı savunmacı sanitizasyon uygular.
   */
  async loadSettings(): Promise<void> {
    const loadedData = (await this.loadData()) as Partial<KitapPluginSettings> | null;
    const rawSettings =
      loadedData && typeof loadedData === 'object' && !Array.isArray(loadedData)
        ? loadedData
        : {};

    this.settings = Object.assign({}, DEFAULT_SETTINGS, rawSettings);

    // 1. targetFolder: Boş olmayan geçerli bir metin olmasını sağla
    const trimmedFolder =
      typeof this.settings.targetFolder === 'string' ? this.settings.targetFolder.trim() : '';
    this.settings.targetFolder = trimmedFolder || DEFAULT_SETTINGS.targetFolder;

    // 2. fileNameTemplate: Boş olmayan geçerli bir şablon metni olmasını sağla
    const trimmedFileTemplate =
      typeof this.settings.fileNameTemplate === 'string' ? this.settings.fileNameTemplate.trim() : '';
    this.settings.fileNameTemplate = trimmedFileTemplate || DEFAULT_SETTINGS.fileNameTemplate;

    // 3. templateFile tip doğrulaması
    this.settings.templateFile =
      typeof this.settings.templateFile === 'string' ? this.settings.templateFile.trim() : '';

    // 4. noteTemplate tip doğrulaması
    if (typeof this.settings.noteTemplate !== 'string') {
      this.settings.noteTemplate = DEFAULT_SETTINGS.noteTemplate;
    }

    // 4b. templateMode doğrulaması ('static' | 'reactive' | 'custom')
    const validModes = ['static', 'reactive', 'custom'];
    if (!validModes.includes(this.settings.templateMode)) {
      if (this.settings.templateFile) {
        this.settings.templateMode = 'custom';
      } else {
        this.settings.templateMode = DEFAULT_SETTINGS.templateMode;
      }
    }

    // 5. useDefaultFrontMatter doğrulaması
    this.settings.useDefaultFrontMatter =
      typeof this.settings.useDefaultFrontMatter === 'boolean'
        ? this.settings.useDefaultFrontMatter
        : true;

    // 6. enableTemplaterIntegration doğrulaması
    this.settings.enableTemplaterIntegration =
      typeof this.settings.enableTemplaterIntegration === 'boolean'
        ? this.settings.enableTemplaterIntegration
        : false;

    // 7. downloadCovers doğrulaması (media-db uyumluluğu için imageDownload fallback)
    const rawRecord = rawSettings as Record<string, unknown>;
    const rawDownload = rawRecord.downloadCovers ?? rawRecord.imageDownload;
    this.settings.downloadCovers =
      typeof rawDownload === 'boolean' ? rawDownload : DEFAULT_SETTINGS.downloadCovers;

    // 8. coverFolder doğrulaması (media-db uyumluluğu için imageFolder fallback)
    const rawCoverFolder = rawRecord.coverFolder ?? rawRecord.imageFolder;
    const trimmedCoverFolder =
      typeof rawCoverFolder === 'string' ? rawCoverFolder.trim() : '';
    this.settings.coverFolder = trimmedCoverFolder || DEFAULT_SETTINGS.coverFolder;

    // 9. readingStatusOptions doğrulaması
    const rawOptions = rawRecord.readingStatusOptions;
    if (Array.isArray(rawOptions)) {
      const opts = rawOptions
        .map((s: unknown) => (typeof s === 'string' ? s.trim() : ''))
        .filter(Boolean);
      this.settings.readingStatusOptions =
        opts.length > 0 ? opts : [...DEFAULT_SETTINGS.readingStatusOptions];
    } else if (typeof rawOptions === 'string') {
      const opts = rawOptions
        .split(',')
        .map((s: string) => s.trim())
        .filter(Boolean);
      this.settings.readingStatusOptions =
        opts.length > 0 ? opts : [...DEFAULT_SETTINGS.readingStatusOptions];
    } else {
      this.settings.readingStatusOptions = [...DEFAULT_SETTINGS.readingStatusOptions];
    }

    // 10. defaultReadingStatus doğrulaması
    const rawDefaultStatus =
      typeof rawRecord.defaultReadingStatus === 'string'
        ? rawRecord.defaultReadingStatus.trim()
        : '';
    this.settings.defaultReadingStatus =
      rawDefaultStatus || DEFAULT_SETTINGS.defaultReadingStatus;

    // 11. defaultProvider doğrulaması
    const rawDefaultProvider =
      typeof rawRecord.defaultProvider === 'string'
        ? rawRecord.defaultProvider.trim()
        : '';
    this.settings.defaultProvider =
      rawDefaultProvider || DEFAULT_SETTINGS.defaultProvider;

    // 12. propertyMappings migrasyonu
    const { migratePropertyMappings } = await import('./settings/propertyMapping');
    this.settings.propertyMappings = migratePropertyMappings(this.settings.propertyMappings);

    // 13. enableKitapyurdu doğrulaması
    this.settings.enableKitapyurdu =
      typeof rawRecord.enableKitapyurdu === 'boolean'
        ? rawRecord.enableKitapyurdu
        : DEFAULT_SETTINGS.enableKitapyurdu;

    // 14. enableDr doğrulaması
    this.settings.enableDr =
      typeof rawRecord.enableDr === 'boolean'
        ? rawRecord.enableDr
        : DEFAULT_SETTINGS.enableDr;

    // 15. enableOpenLibrary doğrulaması
    this.settings.enableOpenLibrary =
      typeof rawRecord.enableOpenLibrary === 'boolean'
        ? rawRecord.enableOpenLibrary
        : DEFAULT_SETTINGS.enableOpenLibrary;

    // 16. enableHardcover doğrulaması
    this.settings.enableHardcover =
      typeof rawRecord.enableHardcover === 'boolean'
        ? rawRecord.enableHardcover
        : DEFAULT_SETTINGS.enableHardcover;

    // Hiçbir sağlayıcı seçilmediyse Kitapyurdu ve D&R'ı aç
    if (
      !this.settings.enableKitapyurdu &&
      !this.settings.enableDr &&
      !this.settings.enableOpenLibrary &&
      !this.settings.enableHardcover
    ) {
      this.settings.enableKitapyurdu = true;
      this.settings.enableDr = true;
    }

    // 17. hardcoverApiKey doğrulaması
    const rawApiKey = rawRecord.hardcoverApiKey;
    this.settings.hardcoverApiKey =
      typeof rawApiKey === 'string'
        ? rawApiKey.trim()
        : DEFAULT_SETTINGS.hardcoverApiKey;

    // 18. hardcoverApiKeyId doğrulaması
    const rawApiKeyId = rawRecord.hardcoverApiKeyId;
    this.settings.hardcoverApiKeyId =
      typeof rawApiKeyId === 'string'
        ? rawApiKeyId.trim()
        : DEFAULT_SETTINGS.hardcoverApiKeyId;

    // Eğer varsayılan olarak seçilen sağlayıcı kapalıysa aktif olanlardan birine geç
    const isCurrentActive =
      this.settings.defaultProvider === 'hybrid' ||
      (this.settings.defaultProvider === 'kitapyurdu' && this.settings.enableKitapyurdu) ||
      (this.settings.defaultProvider === 'dr' && this.settings.enableDr) ||
      (this.settings.defaultProvider === 'openlibrary' && this.settings.enableOpenLibrary) ||
      (this.settings.defaultProvider === 'hardcover' && this.settings.enableHardcover);

    if (!isCurrentActive) {
      this.settings.defaultProvider = 'hybrid';
    }

    this.aggregator?.setDefaultProvider?.(this.settings.defaultProvider);
    this.aggregator?.setSettings?.(this.settings);
  }

  /**
   * Güncel ayarları diske kaydeder.
   */
  async saveSettings(): Promise<void> {
    this.aggregator?.setSettings?.(this.settings);
    await this.saveData(this.settings);
  }

  /**
   * Kitap Arama ve Ekleme modal arayüzünü açar.
   */
  openSearchModal(options?: { insertIntoActive?: boolean }): BookSearchModal {
    const message = options?.insertIntoActive
      ? 'Aktif nota kitap bilgisi ekleme aracı açılıyor...'
      : 'Kitap arama penceresi açılıyor...';
    new Notice(message);

    const modal = new BookSearchModal(this.app, this, {
      insertIntoActive: options?.insertIntoActive,
      aggregator: this.aggregator,
    });
    modal.open();
    return modal;
  }

  /**
   * Goodreads CSV İçe Aktarma modal penceresini açar.
   * Halihazırda açık bir içe aktarma penceresi varsa DOM ve bellek sızıntısını
   * önlemek için eski pencereyi kapatır ve yenisini başlatır.
   */
  openGoodreadsImportModal(): GoodreadsImportModal {
    return openImportModal(this, new GoodreadsImportModal(this.app, this));
  }

  openInvoiceImportModal(): InvoiceImportModal {
    return openImportModal(this, new InvoiceImportModal(this.app, this));
  }

  /**
   * Sol şeritte yer alan kitap ikonunu kaydeder.
   */
  private registerRibbonIcons(): void {
    const ribbonIconEl = this.addRibbonIcon(
      'book-open',
      'Kitap Ara ve Ekle',
      (_evt: MouseEvent) => {
        this.openSearchModal();
      }
    );
    ribbonIconEl.addClass('obsidian-kitap-ribbon-class');
  }

  /**
   * Eklentiye ait tüm komutları Obsidian komut paletine kaydeder.
   */
  private registerCommands(): void {
    // 1. Ana Komut: Yeni Kitap Notu Oluştur
    this.addCommand({
      id: 'search-and-add-book',
      name: 'Ara ve yeni not oluştur',
      callback: () => {
        this.openSearchModal();
      },
    });

    // 2. İkincil Komut: Açık Olan Nota Kitap Bilgilerini Ekle
    this.addCommand({
      id: 'insert-book-into-active-note',
      name: 'Aktif nota bilgileri ekle',
      checkCallback: (checking: boolean) => {
        const activeFile = this.app.workspace.getActiveFile();
        if (!activeFile) {
          return false;
        }
        if (!checking) {
          this.openSearchModal({ insertIntoActive: true });
        }
        return true;
      },
    });

    // 3. Goodreads CSV İçe Aktarma Komutu
    this.addCommand({
      id: 'goodreads-csv-import',
      name: 'Goodreads CSV İçe Aktar',
      callback: () => {
        this.openGoodreadsImportModal();
      },
    });

    this.addCommand({
      id: 'invoice-pdf-import',
      name: 'Fatura PDF’sinden içe aktar',
      callback: () => {
        this.openInvoiceImportModal();
      },
    });
  }
}
