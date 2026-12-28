import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import {
  DEFAULT_LOCALE,
  formatDate as formatDateForLocale,
  formatNumber as formatNumberForLocale,
  getLocale,
  localeHtmlLang,
  localeIntlTag,
  setLocale as updateLocale,
  subscribeLocale,
  syncDocumentLang,
  type Locale,
} from "./locale";
import { translate, type MessageKey, type Messages } from "./messages";

type ArgsOf<K extends MessageKey> = Messages[K] extends (...args: infer A) => string ? A : [];

export type Translator = <K extends MessageKey>(key: K, ...args: ArgsOf<K>) => string;

export type I18nContextValue = {
  locale: Locale;
  setLocale: (next: Locale) => void;
  htmlLang: string;
  intlLocale: string;
  t: Translator;
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
  formatDate: (value: Date | number | string, options?: Intl.DateTimeFormatOptions) => string;
};

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const locale = useSyncExternalStore(subscribeLocale, getLocale, () => DEFAULT_LOCALE);

  useLayoutEffect(() => {
    syncDocumentLang(locale);
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    updateLocale(next);
  }, []);

  const t = useCallback<Translator>(
    (key, ...args) => translate(locale, key, ...(args as never)),
    [locale],
  );

  const formatNumber = useCallback(
    (value: number, options?: Intl.NumberFormatOptions) => formatNumberForLocale(locale, value, options),
    [locale],
  );

  const formatDate = useCallback(
    (value: Date | number | string, options?: Intl.DateTimeFormatOptions) => formatDateForLocale(locale, value, options),
    [locale],
  );

  const value = useMemo<I18nContextValue>(() => ({
    locale,
    setLocale,
    htmlLang: localeHtmlLang(locale),
    intlLocale: localeIntlTag(locale),
    t,
    formatNumber,
    formatDate,
  }), [locale, setLocale, t, formatNumber, formatDate]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error("useI18n must be used inside I18nProvider");
  return value;
}
