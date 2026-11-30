import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { vi } from "vitest";

// Register DOMParser, document, and window for Node and Bun test runners
GlobalRegistrator.register();

// Augment HTMLElement prototype with Obsidian DOM helper extensions
if (typeof HTMLElement !== "undefined") {
  const proto = HTMLElement.prototype as any;
  if (!proto.empty) {
    proto.empty = function () {
      while (this.firstChild) {
        this.removeChild(this.firstChild);
      }
    };
  }

  if (!proto.createEl) {
    proto.createEl = function (
      tag: string,
      o?: { text?: string; cls?: string; attr?: Record<string, string> }
    ) {
      const el = document.createElement(tag);
      if (o?.text) el.textContent = o.text;
      if (o?.cls) el.className = o.cls;
      if (o?.attr) {
        for (const [key, val] of Object.entries(o.attr)) {
          el.setAttribute(key, val);
        }
      }
      this.appendChild(el);
      return el;
    };
  }

  if (!proto.createDiv) {
    proto.createDiv = function (
      o?: { text?: string; cls?: string; attr?: Record<string, string> }
    ) {
      return this.createEl("div", o);
    };
  }

  if (!proto.createSpan) {
    proto.createSpan = function (
      o?: { text?: string; cls?: string; attr?: Record<string, string> }
    ) {
      return this.createEl("span", o);
    };
  }

  if (!proto.createSvg) {
    proto.createSvg = function (
      tag: string,
      o?: { cls?: string; attr?: Record<string, string> },
      callback?: (el: any) => void
    ) {
      const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
      if (o?.cls) el.setAttribute("class", o.cls);
      if (o?.attr) {
        for (const [key, val] of Object.entries(o.attr)) {
          el.setAttribute(key, val);
        }
      }
      this.appendChild(el);
      if (callback) callback(el);
      return el;
    };
  }

  if (!proto.appendText) {
    proto.appendText = function (text: string) {
      const node = document.createTextNode(text);
      this.appendChild(node);
      return node;
    };
  }

  if (!proto.addClass) {
    proto.addClass = function (cls: string) {
      this.classList.add(cls);
    };
  }

  if (!proto.removeClass) {
    proto.removeClass = function (cls: string) {
      this.classList.remove(cls);
    };
  }

  if (!proto.hasClass) {
    proto.hasClass = function (cls: string) {
      return this.classList.contains(cls);
    };
  }

  if (!proto.setText) {
    proto.setText = function (text: string) {
      this.textContent = text;
    };
  }
}

if (typeof SVGElement !== "undefined") {
  const svgProto = SVGElement.prototype as any;
  if (!svgProto.createSvg) {
    svgProto.createSvg = function (
      tag: string,
      o?: { cls?: string; attr?: Record<string, string> },
      callback?: (el: any) => void
    ) {
      const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
      if (o?.cls) el.setAttribute("class", o.cls);
      if (o?.attr) {
        for (const [key, val] of Object.entries(o.attr)) {
          el.setAttribute(key, val);
        }
      }
      this.appendChild(el);
      if (callback) callback(el);
      return el;
    };
  }
}

if (typeof globalThis !== "undefined") {
  (globalThis as any).createSvg = function (tag: string, o?: any, callback?: any) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    if (o?.cls) el.setAttribute("class", o.cls);
    if (o?.attr) {
      for (const [key, val] of Object.entries(o.attr)) {
        el.setAttribute(key, String(val));
      }
    }
    if (callback) callback(el);
    return el;
  };
}

// Mock components for Setting
export class MockTextComponent {
  inputEl = document.createElement("input");
  placeholder = "";
  value = "";
  onChangeHandler?: (value: string) => void | Promise<void>;

  constructor() {
    (this.inputEl as any).component = this;
    this.inputEl.type = "text";
    const trigger = async (e?: Event) => {
      const val = (e?.target as HTMLInputElement)?.value ?? this.inputEl.value;
      this.value = val;
      if (this.onChangeHandler) {
        await this.onChangeHandler(val);
      }
    };
    this.inputEl.oninput = trigger;
    this.inputEl.onchange = trigger;
  }

  setPlaceholder(p: string) {
    this.placeholder = p;
    this.inputEl.placeholder = p;
    return this;
  }
  setValue(v: string) {
    this.value = v;
    this.inputEl.value = v;
    return this;
  }
  onChange(cb: (val: string) => void | Promise<void>) {
    this.onChangeHandler = cb;
    return this;
  }
  async simulateChange(val: string) {
    this.value = val;
    this.inputEl.value = val;
    if (this.onChangeHandler) {
      await this.onChangeHandler(val);
    }
  }
}

export class MockTextAreaComponent {
  inputEl = document.createElement("textarea");
  placeholder = "";
  value = "";
  onChangeHandler?: (value: string) => void | Promise<void>;

  constructor() {
    (this.inputEl as any).component = this;
    const trigger = async (e?: Event) => {
      const val = (e?.target as HTMLTextAreaElement)?.value ?? this.inputEl.value;
      this.value = val;
      if (this.onChangeHandler) {
        await this.onChangeHandler(val);
      }
    };
    this.inputEl.oninput = trigger;
    this.inputEl.onchange = trigger;
  }

  setPlaceholder(p: string) {
    this.placeholder = p;
    this.inputEl.placeholder = p;
    return this;
  }
  setValue(v: string) {
    this.value = v;
    this.inputEl.value = v;
    return this;
  }
  onChange(cb: (val: string) => void | Promise<void>) {
    this.onChangeHandler = cb;
    return this;
  }
  async simulateChange(val: string) {
    this.value = val;
    this.inputEl.value = val;
    if (this.onChangeHandler) {
      await this.onChangeHandler(val);
    }
  }
}

export class MockToggleComponent {
  inputEl = document.createElement("input");
  value = false;
  onChangeHandler?: (value: boolean) => void | Promise<void>;

  constructor() {
    this.inputEl.type = "checkbox";
    (this.inputEl as any).component = this;
    const trigger = async (e?: Event) => {
      const val = (e?.target as HTMLInputElement)?.checked ?? this.inputEl.checked;
      if (this.value !== val) {
        this.value = val;
        if (this.onChangeHandler) {
          await this.onChangeHandler(val);
        }
      }
    };
    this.inputEl.onchange = trigger;
    this.inputEl.onclick = trigger;
  }

  setValue(v: boolean) {
    this.value = v;
    this.inputEl.checked = v;
    return this;
  }
  onChange(cb: (val: boolean) => void | Promise<void>) {
    this.onChangeHandler = cb;
    return this;
  }
  async simulateToggle(v: boolean) {
    this.value = v;
    this.inputEl.checked = v;
    if (this.onChangeHandler) {
      await this.onChangeHandler(v);
    }
  }
}

export class MockDropdownComponent {
  selectEl = document.createElement("select");
  value = "";
  options: Record<string, string> = {};
  onChangeHandler?: (value: string) => void | Promise<void>;

  constructor() {
    (this.selectEl as any).component = this;
    this.selectEl.onchange = async () => {
      this.value = this.selectEl.value;
      if (this.onChangeHandler) {
        await this.onChangeHandler(this.value);
      }
    };
  }

  addOption(value: string, display: string) {
    this.options[value] = display;
    const opt = document.createElement("option");
    opt.value = value;
    opt.textContent = display;
    this.selectEl.appendChild(opt);
    if (!this.value) {
      this.value = value;
      this.selectEl.value = value;
    }
    return this;
  }

  setValue(val: string) {
    this.value = val;
    this.selectEl.value = val;
    return this;
  }

  onChange(cb: (val: string) => void | Promise<void>) {
    this.onChangeHandler = cb;
    return this;
  }

  async simulateChange(val: string) {
    this.value = val;
    this.selectEl.value = val;
    if (this.onChangeHandler) {
      await this.onChangeHandler(val);
    }
  }
}

export class MockSliderComponent {
  inputEl = document.createElement("input");
  min = 0;
  max = 100;
  step = 1;
  value = 0;
  onChangeHandler?: (value: number) => void | Promise<void>;

  constructor() {
    this.inputEl.type = "range";
    (this.inputEl as any).component = this;
    this.inputEl.min = "0";
    this.inputEl.max = "100";
    this.inputEl.step = "1";
    this.inputEl.value = "0";

    const trigger = async (e?: Event) => {
      const rawVal = (e?.target as HTMLInputElement)?.value ?? this.inputEl.value;
      const val = Number(rawVal);
      this.value = val;
      if (this.onChangeHandler) {
        await this.onChangeHandler(val);
      }
    };
    this.inputEl.oninput = trigger;
    this.inputEl.onchange = trigger;
  }

  setLimits(min: number, max: number, step: number) {
    this.min = min;
    this.max = max;
    this.step = step;
    this.inputEl.min = String(min);
    this.inputEl.max = String(max);
    this.inputEl.step = String(step);
    return this;
  }
  setValue(v: number) {
    this.value = v;
    this.inputEl.value = String(v);
    return this;
  }
  setDynamicTooltip() {
    return this;
  }
  onChange(cb: (val: number) => void | Promise<void>) {
    this.onChangeHandler = cb;
    return this;
  }
  async simulateChange(val: number) {
    this.value = val;
    this.inputEl.value = String(val);
    if (this.onChangeHandler) {
      await this.onChangeHandler(val);
    }
  }
}

export class MockButtonComponent {
  buttonEl = document.createElement("button");
  text = "";
  warning = false;
  onClickHandler?: () => void | Promise<void>;

  constructor() {
    (this.buttonEl as any).component = this;
    this.buttonEl.onclick = async () => {
      if (this.onClickHandler) {
        return await this.onClickHandler();
      }
    };
  }

  setButtonText(text: string) {
    this.text = text;
    this.buttonEl.textContent = text;
    return this;
  }
  setCta() {
    this.buttonEl.classList.add("mod-cta");
    return this;
  }
  setIcon(icon: string) {
    this.buttonEl.setAttribute("data-icon", icon);
    return this;
  }
  setTooltip(tooltip: string) {
    this.buttonEl.setAttribute("aria-label", tooltip);
    return this;
  }
  setWarning() {
    this.warning = true;
    this.buttonEl.classList.add("mod-warning");
    return this;
  }
  onClick(cb: () => void | Promise<void>) {
    this.onClickHandler = cb;
    return this;
  }
  async simulateClick() {
    if (this.onClickHandler) {
      await this.onClickHandler();
    }
  }
}

export class MockSetting {
  settingEl: HTMLElement;
  name = "";
  desc = "";
  textComponent?: MockTextComponent;
  textAreaComponent?: MockTextAreaComponent;
  toggleComponent?: MockToggleComponent;
  sliderComponent?: MockSliderComponent;
  buttonComponent?: MockButtonComponent;
  dropdownComponent?: MockDropdownComponent;

  constructor(containerEl: HTMLElement) {
    this.settingEl = containerEl.createDiv({ cls: "setting-item" });
  }

  setName(name: string) {
    this.name = name;
    this.settingEl.createDiv({ cls: "setting-item-name", text: name });
    return this;
  }

  setHeading() {
    this.settingEl.classList.add("setting-item-heading");
    return this;
  }

  setClass(cls: string) {
    this.settingEl.classList.add(cls);
    return this;
  }

  setDesc(desc: string) {
    this.desc = desc;
    this.settingEl.createDiv({ cls: "setting-item-description", text: desc });
    return this;
  }

  addText(cb: (text: MockTextComponent) => void) {
    this.textComponent = new MockTextComponent();
    this.settingEl.appendChild(this.textComponent.inputEl);
    cb(this.textComponent);
    return this;
  }

  addSearch(cb: (search: MockTextComponent) => void) {
    this.textComponent = new MockTextComponent();
    this.settingEl.appendChild(this.textComponent.inputEl);
    cb(this.textComponent);
    return this;
  }

  addTextArea(cb: (ta: MockTextAreaComponent) => void) {
    this.textAreaComponent = new MockTextAreaComponent();
    this.settingEl.appendChild(this.textAreaComponent.inputEl);
    cb(this.textAreaComponent);
    return this;
  }

  addToggle(cb: (toggle: MockToggleComponent) => void) {
    this.toggleComponent = new MockToggleComponent();
    this.settingEl.appendChild(this.toggleComponent.inputEl);
    cb(this.toggleComponent);
    return this;
  }

  addSlider(cb: (slider: MockSliderComponent) => void) {
    this.sliderComponent = new MockSliderComponent();
    this.settingEl.appendChild(this.sliderComponent.inputEl);
    cb(this.sliderComponent);
    return this;
  }

  addButton(cb: (button: MockButtonComponent) => void) {
    this.buttonComponent = new MockButtonComponent();
    this.settingEl.appendChild(this.buttonComponent.buttonEl);
    cb(this.buttonComponent);
    return this;
  }

  addExtraButton(cb: (button: MockButtonComponent) => void) {
    const btn = new MockButtonComponent();
    this.settingEl.appendChild(btn.buttonEl);
    cb(btn);
    return this;
  }

  addDropdown(cb: (dropdown: MockDropdownComponent) => void) {
    this.dropdownComponent = new MockDropdownComponent();
    this.settingEl.appendChild(this.dropdownComponent.selectEl);
    cb(this.dropdownComponent);
    return this;
  }

  addComponent(cb: (el: HTMLElement) => unknown) {
    const el = this.settingEl.createDiv({ cls: "setting-item-control" });
    cb(el);
    return this;
  }
}

export const lastNotices: string[] = [];

// Named exports for Obsidian module mock
export class Plugin {
  app: unknown;
  manifest: unknown;
  constructor(app: unknown, manifest: unknown) {
    this.app = app;
    this.manifest = manifest;
  }
  loadData(): Promise<unknown> {
    return Promise.resolve({});
  }
  saveData(): Promise<void> {
    return Promise.resolve();
  }
  addSettingTab(): void {}
  addRibbonIcon(): HTMLElement {
    const el = document.createElement("div");
    (el as any).addClass = vi.fn();
    return el;
  }
  addCommand(): void {}
  registerMarkdownCodeBlockProcessor(
    _language: string,
    _handler: (source: string, el: HTMLElement, ctx: any) => Promise<any> | void
  ): any {}
}

export class PluginSettingTab {
  app: unknown;
  plugin: unknown;
  containerEl: HTMLElement;
  constructor(app: unknown, plugin: unknown) {
    this.app = app;
    this.plugin = plugin;
    this.containerEl = document.createElement("div");
  }
  getSettingDefinitions(): any[] {
    return [];
  }
  getControlValue(key: string): unknown {
    return (this.plugin as any)?.settings?.[key];
  }
  async setControlValue(key: string, value: unknown): Promise<void> {
    if ((this.plugin as any)?.settings) {
      (this.plugin as any).settings[key] = value;
    }
    await (this.plugin as any)?.saveSettings?.();
  }
  update(): void {
    this.renderDeclarative();
  }
  display(): void {
    this.renderDeclarative();
  }
  hide(): void {}

  private renderDeclarative(): void {
    this.containerEl.empty();
    const defs = this.getSettingDefinitions();
    this.renderGroupItems(defs, this.containerEl);
  }

  private renderGroupItems(items: any[], container: HTMLElement): void {
    if (!items || !Array.isArray(items)) return;
    for (const item of items) {
      if (item.visible !== undefined) {
        const isVisible = typeof item.visible === 'function' ? item.visible() : Boolean(item.visible);
        if (!isVisible) continue;
      }
      if (item.type === 'group') {
        if (item.heading) {
          new MockSetting(container).setName(item.heading).setHeading();
        }
        if (item.items) {
          this.renderGroupItems(item.items, container);
        }
        continue;
      }

      const s = new MockSetting(container);
      if (item.name) s.setName(item.name);
      if (item.desc) s.setDesc(item.desc);

      if (item.render && typeof item.render === 'function') {
        item.render(s, null);
      }
    }
  }
}

export const Setting = MockSetting;

export class Scope {
  keys: Array<{ modifiers: string[] | null; key: string | null; func: (evt: KeyboardEvent) => unknown }> = [];
  register(modifiers: string[] | null, key: string | null, func: (evt: KeyboardEvent) => unknown) {
    const handler = { modifiers, key, func };
    this.keys.push(handler);
    return handler;
  }
  unregister(handler: any) {
    const idx = this.keys.indexOf(handler);
    if (idx !== -1) this.keys.splice(idx, 1);
  }
  handleKey(evt: KeyboardEvent) {
    for (const handler of this.keys) {
      if (handler.key === null || handler.key === evt.key) {
        const res = handler.func(evt);
        if (res === false) return false;
      }
    }
    return true;
  }
}

export class Modal {
  app: unknown;
  contentEl: HTMLElement;
  titleEl: HTMLElement;
  containerEl: HTMLElement;
  modalEl: HTMLElement;
  scope: Scope;

  constructor(app: unknown) {
    this.app = app;
    this.scope = new Scope();
    this.containerEl = document.createElement("div");
    this.modalEl = document.createElement("div");
    this.modalEl.classList.add("modal");
    this.titleEl = document.createElement("div");
    this.contentEl = document.createElement("div");
    this.modalEl.appendChild(this.titleEl);
    this.modalEl.appendChild(this.contentEl);
    this.containerEl.appendChild(this.modalEl);
  }

  open(): void {
    if (typeof document !== "undefined" && document.body) {
      document.body.appendChild(this.containerEl);
    }
    this.onOpen();
  }
  onOpen(): void {}
  close(): void {
    if (this.containerEl.parentNode) {
      this.containerEl.remove();
    }
    this.onClose();
  }
  onClose(): void {}
}

export class SuggestModal {
  app: unknown;
  containerEl: HTMLElement;
  modalEl: HTMLElement;
  inputEl: HTMLInputElement;
  resultContainerEl: HTMLElement;
  emptyStateText = "";
  placeholder = "";
  scope: Scope;

  constructor(app: unknown) {
    this.app = app;
    this.scope = new Scope();
    this.containerEl = document.createElement("div");
    this.modalEl = this.containerEl.createDiv({ cls: "modal" });
    this.inputEl = document.createElement("input");
    this.resultContainerEl = document.createElement("div");
    this.modalEl.appendChild(this.inputEl);
    this.modalEl.appendChild(this.resultContainerEl);
  }
  setPlaceholder(placeholder: string): void {
    this.placeholder = placeholder;
    this.inputEl.placeholder = placeholder;
  }
  setInstructions(_instructions: Array<{ command: string; purpose: string }>): void {}
  open(): void {
    this.onOpen();
  }
  onOpen(): void {}
  close(): void {}
}

export class Notice {
  constructor(public message: string) {
    lastNotices.push(message);
  }
}

export class SecretStorage {
  private secrets = new Map<string, string>();
  setSecret(id: string, secret: string): void {
    this.secrets.set(id, secret);
  }
  getSecret(id: string): string | null {
    return this.secrets.get(id) ?? null;
  }
  listSecrets(): string[] {
    return Array.from(this.secrets.keys());
  }
}

export class SecretComponent {
  app: any;
  containerEl: HTMLElement;
  inputEl: HTMLInputElement;
  value = '';
  changeCallback?: (val: string | null) => unknown;

  constructor(app: any, containerEl: HTMLElement) {
    this.app = app;
    this.containerEl = containerEl;
    this.inputEl = containerEl.createEl('input', { attr: { type: 'password' } });
  }

  setValue(val: string): this {
    this.value = val || '';
    this.inputEl.value = this.value;
    return this;
  }

  getValue(): string {
    return this.value;
  }

  onChange(callback: (val: string | null) => unknown): this {
    this.changeCallback = callback;
    return this;
  }

  simulateChange(val: string): void {
    this.setValue(val);
    if (this.changeCallback) {
      this.changeCallback(val);
    }
  }
}

export class App {
  workspace: any = {
    getActiveFile: () => null,
    getLeaf: () => ({ openFile: () => {} }),
  };
  vault: unknown;
  secretStorage: SecretStorage = new SecretStorage();
}

export const requestUrl = vi.fn();
export const normalizePath = (path: string): string =>
  path.replace(/\\/g, "/").replace(/\/+/g, "/");
export class Component {
  onload(): void {}
  onunload(): void {}
  addChild<T extends Component>(component: T): T {
    component.onload();
    return component;
  }
}

export abstract class AbstractInputSuggest<T> {
  protected onSelectCallback?: (value: T, evt?: any) => any;
  constructor(public app: unknown, public textInputEl: HTMLInputElement) {
    (textInputEl as any).suggester = this;
  }
  abstract renderSuggestion(value: T, el: HTMLElement): void;
  setValue(value: string): void {
    this.textInputEl.value = value;
  }
  onSelect(callback: (value: T, evt?: any) => any): this {
    this.onSelectCallback = callback;
    return this;
  }
  selectSuggestion(value: T, evt?: any): void {
    this.setValue((value as any).path ?? (value as any).toString());
    this.onSelectCallback?.(value, evt);
    this.close();
  }
  close(): void {}
}

export const setIcon = (parent: HTMLElement, iconId: string): void => {
  parent.setAttribute('data-icon', iconId);
};

export const parseYaml = (yaml: string): Record<string, unknown> => {
  const result: Record<string, unknown> = {};
  if (!yaml) return result;
  const lines = yaml.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx !== -1) {
      const key = trimmed.slice(0, colonIdx).trim();
      let val: any = trimmed.slice(colonIdx + 1).trim();
      if (val.startsWith('"') && val.endsWith('"')) {
        val = val.slice(1, -1);
      } else if (val === 'true') {
        val = true;
      } else if (val === 'false') {
        val = false;
      } else if (val === 'null' || val === '~') {
        val = null;
      } else if (val !== '' && !isNaN(Number(val))) {
        val = Number(val);
      }
      result[key] = val;
    }
  }
  return result;
};

export const stringifyYaml = (data: unknown): string => {
  if (!data || typeof data !== 'object') return '';
  const lines: string[] = [];
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    if (value === undefined) continue;
    if (value === null || value === '') {
      lines.push(`${key}: `);
    } else if (typeof value === 'string') {
      lines.push(`${key}: "${value}"`);
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      lines.push(`${key}: ${value}`);
    } else if (Array.isArray(value)) {
      lines.push(`${key}:`);
      for (const item of value) {
        lines.push(`  - ${typeof item === 'string' ? `"${item}"` : item}`);
      }
    } else {
      lines.push(`${key}: ${JSON.stringify(value)}`);
    }
  }
  return lines.join('\n');
};

export class TFile {
  path = '';
  name = '';
  basename = '';
  extension = 'md';
}
export class TFolder {
  path = '';
  name = '';
}

// Mock Obsidian runtime host module for vi
if (typeof vi !== "undefined") {
  vi.mock("obsidian", () => ({
    Plugin,
    PluginSettingTab,
    Setting,
    Modal,
    SuggestModal,
    Notice,
    App,
    requestUrl,
    normalizePath,
    parseYaml,
    stringifyYaml,
    Component,
    AbstractInputSuggest,
    setIcon,
    TFile,
    TFolder,
    lastNotices,
    MockSetting,
    DropdownComponent: MockDropdownComponent,
    SecretComponent,
    SecretStorage,
  }));
}

