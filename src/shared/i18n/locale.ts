/*
 * 语言标识、持久化、无存储回退、跨标签页同步与 Intl 格式化。
 * 纯逻辑模块，不依赖 React 或路径别名，tests/i18n.test.js 可直接导入。
 */

export type Locale = "zh" | "en" | "id";

export const LOCALES: readonly Locale[] = ["zh", "en", "id"];
export const DEFAULT_LOCALE: Locale = "zh";
export const LOCALE_STORAGE_KEY = "commerce-locale";
export const LOCALE_CHANGE_EVENT = "commerce-preferences";

export const HTML_LANG: Record<Locale, string> = {
  zh: "zh-CN",
  en: "en",
  id: "id",
};

export const INTL_LOCALE: Record<Locale, string> = {
  zh: "zh-CN",
  en: "en-US",
  id: "id-ID",
};

export type LocaleOption = {
  locale: Locale;
  code: string;
  name: string;
  flag: string;
};

export const LOCALE_OPTIONS: readonly LocaleOption[] = [
  { locale: "zh", code: "CN", name: "中文", flag: "cn" },
  { locale: "en", code: "EN", name: "English", flag: "us" },
  { locale: "id", code: "ID", name: "Bahasa Indonesia", flag: "id" },
];

/** 仅接受 zh / en / id，其余值（含空值与带地区后缀值）一律回退简体中文。 */
export function resolveLocale(value: unknown): Locale {
  return value === "en" || value === "id" || value === "zh" ? value : DEFAULT_LOCALE;
}

export function localeHtmlLang(locale: Locale): string {
  return HTML_LANG[locale];
}

export function localeIntlTag(locale: Locale): string {
  return INTL_LOCALE[locale];
}

export function formatNumber(locale: Locale, value: number, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(INTL_LOCALE[locale], options).format(value);
}

export function formatDate(
  locale: Locale,
  value: Date | number | string,
  options: Intl.DateTimeFormatOptions = { dateStyle: "medium" },
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], options).format(date);
}

export type StorageLike = Pick<Storage, "getItem" | "setItem">;

export type LocaleWindowLike = {
  addEventListener: (type: string, listener: (event: { key?: string | null }) => void) => void;
  removeEventListener: (type: string, listener: (event: { key?: string | null }) => void) => void;
  dispatchEvent: (event: Event) => boolean;
};

export type LocaleDocumentLike = {
  documentElement: { lang: string };
};

export type LocaleStoreOptions = {
  getStorage?: () => StorageLike | null;
  getWindow?: () => LocaleWindowLike | null;
  getDocument?: () => LocaleDocumentLike | null;
};

export function createLocaleStore(options: LocaleStoreOptions = {}) {
  const getStorage = options.getStorage ?? (() => (typeof localStorage === "undefined" ? null : localStorage));
  const getWindow = options.getWindow ?? (() => (typeof window === "undefined" ? null : (window as unknown as LocaleWindowLike)));
  const getDocument = options.getDocument ?? (() => (typeof document === "undefined" ? null : document));

  let memoryLocale: Locale | null = null;
  let preferMemory = false;
  const listeners = new Set<() => void>();

  function syncDocumentLang(locale: Locale) {
    const doc = getDocument();
    if (doc && doc.documentElement.lang !== HTML_LANG[locale]) {
      doc.documentElement.lang = HTML_LANG[locale];
    }
  }

  function getLocale(): Locale {
    if (preferMemory && memoryLocale !== null) return memoryLocale;
    try {
      const storage = getStorage();
      if (!storage) return memoryLocale ?? DEFAULT_LOCALE;
      const raw = storage.getItem(LOCALE_STORAGE_KEY);
      return resolveLocale(raw);
    } catch {
      return memoryLocale ?? DEFAULT_LOCALE;
    }
  }

  function setLocale(next: Locale): Locale {
    const resolved = resolveLocale(next);
    memoryLocale = resolved;
    let persisted = false;
    try {
      const storage = getStorage();
      if (storage) {
        storage.setItem(LOCALE_STORAGE_KEY, resolved);
        persisted = storage.getItem(LOCALE_STORAGE_KEY) === resolved;
      }
    } catch {
      persisted = false;
    }
    preferMemory = !persisted;
    syncDocumentLang(resolved);
    const win = getWindow();
    if (win) {
      win.dispatchEvent(new Event(LOCALE_CHANGE_EVENT));
    } else {
      for (const listener of listeners) listener();
    }
    return resolved;
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    const win = getWindow();
    if (!win) {
      return () => {
        listeners.delete(listener);
      };
    }
    const onStorage = (event: { key?: string | null }) => {
      if (event.key !== null && event.key !== undefined && event.key !== LOCALE_STORAGE_KEY) return;
      preferMemory = false;
      memoryLocale = null;
      syncDocumentLang(getLocale());
      listener();
    };
    const onLocalChange = () => {
      syncDocumentLang(getLocale());
      listener();
    };
    win.addEventListener("storage", onStorage);
    win.addEventListener(LOCALE_CHANGE_EVENT, onLocalChange);
    return () => {
      listeners.delete(listener);
      win.removeEventListener("storage", onStorage);
      win.removeEventListener(LOCALE_CHANGE_EVENT, onLocalChange);
    };
  }

  return { getLocale, setLocale, subscribe, syncDocumentLang };
}

const defaultStore = createLocaleStore();

export const getLocale = defaultStore.getLocale;
export const setLocale = defaultStore.setLocale;
export const subscribeLocale = defaultStore.subscribe;
export const syncDocumentLang = defaultStore.syncDocumentLang;
