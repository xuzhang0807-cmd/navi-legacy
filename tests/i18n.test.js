import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  DEFAULT_LOCALE,
  HTML_LANG,
  INTL_LOCALE,
  LOCALE_OPTIONS,
  LOCALE_STORAGE_KEY,
  LOCALES,
  createLocaleStore,
  formatDate,
  formatNumber,
  localeHtmlLang,
  localeIntlTag,
  resolveLocale,
} from "../src/shared/i18n/locale.ts";
import {
  DEFAULT_SITE_DESCRIPTION,
  DEFAULT_SITE_TITLE,
} from "../src/shared/config/site-defaults.ts";
import { defaultSiteConfig } from "../server/services/site-config.js";
import {
  MESSAGES,
  resolveDisplaySiteDescription,
  resolveDisplaySiteTitle,
  translate,
  translateErrorCode,
  translateLoginError,
} from "../src/shared/i18n/messages.ts";

const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/;

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    raw: map,
  };
}

function fakeWindow() {
  const target = new EventTarget();
  return {
    addEventListener: (type, fn) => target.addEventListener(type, fn),
    removeEventListener: (type, fn) => target.removeEventListener(type, fn),
    dispatchEvent: (event) => target.dispatchEvent(event),
    emitStorage(key) {
      const event = new Event("storage");
      Object.defineProperty(event, "key", { value: key });
      target.dispatchEvent(event);
    },
  };
}

test("defaults to zh and falls back to zh for missing or invalid locale values", () => {
  assert.equal(DEFAULT_LOCALE, "zh");
  assert.equal(LOCALE_STORAGE_KEY, "commerce-locale");
  assert.deepEqual(LOCALES, ["zh", "en", "id"]);
  assert.deepEqual(HTML_LANG, { zh: "zh-CN", en: "en", id: "id" });
  assert.deepEqual(INTL_LOCALE, { zh: "zh-CN", en: "en-US", id: "id-ID" });
  assert.deepEqual(LOCALE_OPTIONS.map((o) => [o.locale, o.code, o.flag]), [
    ["zh", "CN", "cn"],
    ["en", "EN", "us"],
    ["id", "ID", "id"],
  ]);

  assert.equal(resolveLocale("zh"), "zh");
  assert.equal(resolveLocale("en"), "en");
  assert.equal(resolveLocale("id"), "id");
  for (const invalid of [null, undefined, "", "zh-CN", "en-US", "id-ID", "EN", "fr", "ms", 123, {}]) {
    assert.equal(resolveLocale(invalid), "zh", `invalid value: ${String(invalid)}`);
  }

  const emptyStore = createLocaleStore({ getStorage: () => memoryStorage(), getWindow: () => null, getDocument: () => null });
  assert.equal(emptyStore.getLocale(), "zh");

  const invalidStore = createLocaleStore({
    getStorage: () => memoryStorage({ "commerce-locale": "ja-JP" }),
    getWindow: () => null,
    getDocument: () => null,
  });
  assert.equal(invalidStore.getLocale(), "zh");
});

test("switching locale persists to commerce-locale, updates html lang, and notifies subscribers", () => {
  const storage = memoryStorage();
  const win = fakeWindow();
  const doc = { documentElement: { lang: "zh-CN" } };
  const store = createLocaleStore({ getStorage: () => storage, getWindow: () => win, getDocument: () => doc });

  const seen = [];
  const unsubscribe = store.subscribe(() => seen.push(store.getLocale()));

  assert.equal(store.getLocale(), "zh");
  store.setLocale("en");
  assert.equal(store.getLocale(), "en");
  assert.equal(storage.raw.get("commerce-locale"), "en");
  assert.equal(doc.documentElement.lang, "en");

  store.setLocale("id");
  assert.equal(store.getLocale(), "id");
  assert.equal(storage.raw.get("commerce-locale"), "id");
  assert.equal(doc.documentElement.lang, "id");

  store.setLocale("zh");
  assert.equal(store.getLocale(), "zh");
  assert.equal(doc.documentElement.lang, "zh-CN");
  assert.deepEqual(seen, ["en", "id", "zh"]);

  // Cross-tab storage event syncs locale and ignores unrelated keys
  storage.raw.set("commerce-locale", "en");
  win.emitStorage("unrelated-key");
  assert.deepEqual(seen, ["en", "id", "zh"]);

  win.emitStorage("commerce-locale");
  assert.equal(store.getLocale(), "en");
  assert.equal(doc.documentElement.lang, "en");
  assert.deepEqual(seen, ["en", "id", "zh", "en"]);

  // Storage cleared in another tab falls back to zh
  storage.raw.delete("commerce-locale");
  win.emitStorage(null);
  assert.equal(store.getLocale(), "zh");
  assert.equal(doc.documentElement.lang, "zh-CN");

  unsubscribe();
});

test("switching locale still works in memory when localStorage throws or blocks writes", () => {
  const doc = { documentElement: { lang: "zh-CN" } };
  const blocked = {
    getItem() { throw new Error("SecurityError"); },
    setItem() { throw new Error("QuotaExceededError"); },
  };
  const store = createLocaleStore({ getStorage: () => blocked, getWindow: () => null, getDocument: () => doc });
  const events = [];
  store.subscribe(() => events.push(store.getLocale()));

  assert.equal(store.getLocale(), "zh");
  store.setLocale("id");
  assert.equal(store.getLocale(), "id");
  assert.equal(doc.documentElement.lang, "id");
  store.setLocale("en");
  assert.equal(store.getLocale(), "en");
  assert.equal(doc.documentElement.lang, "en");
  assert.deepEqual(events, ["id", "en"]);

  // Even when getItem returns stale value while setItem silently fails, in-memory switch wins
  const readOnly = {
    getItem: () => "zh",
    setItem: () => {},
  };
  const roStore = createLocaleStore({ getStorage: () => readOnly, getWindow: () => null, getDocument: () => doc });
  roStore.setLocale("en");
  assert.equal(roStore.getLocale(), "en");
});

test("all three locale dictionaries have identical keys, matching arity, and no Chinese in en/id", () => {
  const zhKeys = Object.keys(MESSAGES.zh).sort();
  assert.ok(zhKeys.length > 100);
  for (const locale of ["en", "id"]) {
    assert.deepEqual(Object.keys(MESSAGES[locale]).sort(), zhKeys, `${locale} key set must match zh`);
  }

  for (const key of zhKeys) {
    const zhEntry = MESSAGES.zh[key];
    for (const locale of LOCALES) {
      const entry = MESSAGES[locale][key];
      assert.equal(typeof entry, typeof zhEntry, `${locale}.${key} type mismatch`);
      let rendered;
      if (typeof entry === "function") {
        // Provide plausible sample arguments matching parameter types
        const sampleArgs =
          key === "backup.importConfirm" ? ["backup.json", 2, 5, 1, "2026-12-28T00:00:00.000Z"]
            : key === "backup.importSuccess" ? [2, 5]
              : key === "nav.cardLinkAria" ? ["GitHub", "github.com"]
                : key === "news.leadItemAria" ? [1, "Sample Headline"]
                  : key === "news.stripHitsAria" ? ["Free", 3]
                    : key === "news.sectionAllTitle" || key === "news.sectionRecentTitle" ? ["Free", 12]
                      : key === "news.settingsSourcesCount" ? [10, 20]
                        : key === "news.pickerTitle" || key === "news.pickerInOtherSlot" || key === "news.pickerCount" ? [2]
                          : typeof zhEntry(1) === "string" && /\d/.test(zhEntry(1)) && !zhEntry(1).includes("1") === false
                            ? [1]
                            : ["Sample"];
        rendered = entry(...sampleArgs);
        if (sampleArgs.length === 1 && typeof sampleArgs[0] === "number") {
          const plural = entry(3);
          assert.equal(typeof plural, "string");
          assert.ok(plural.trim().length > 0, `${locale}.${key}(3) should be non-empty`);
          if (locale !== "zh") assert.doesNotMatch(plural, CJK_RE, `${locale}.${key}(3) contains CJK: ${plural}`);
        }
      } else {
        rendered = entry;
      }
      assert.equal(typeof rendered, "string", `${locale}.${key} must render a string`);
      assert.ok(rendered.trim().length > 0, `${locale}.${key} must be non-empty`);
      if (locale !== "zh") {
        assert.doesNotMatch(rendered, CJK_RE, `${locale}.${key} contains Chinese characters: ${rendered}`);
      }
    }
  }
});

test("API error code mapping covers server codes and falls back safely without Chinese leakage", () => {
  const knownCodes = [
    "UNAUTHENTICATED", "FORBIDDEN", "ORIGIN_FORBIDDEN", "FORBIDDEN_PATH", "NOT_FOUND",
    "GROUP_NOT_FOUND", "SITE_NOT_FOUND", "METHOD_NOT_ALLOWED", "ORDER_MISMATCH",
    "BODY_TOO_LARGE", "BACKUP_TOO_LARGE", "UNSUPPORTED_CONTENT_TYPE", "INVALID_PATH",
    "INVALID_BODY", "INVALID_JSON", "INVALID_INPUT", "LOGIN_RATE_LIMITED",
    "INVALID_CREDENTIALS", "PASSWORD_LOGIN_DISABLED", "BLOG_LOGIN_DISABLED",
    "BLOG_UNAVAILABLE", "INTERNAL_ERROR", "NETWORK_ERROR",
    "GROUP_NAME_REQUIRED", "GROUP_NAME_TOO_LONG", "SITE_NAME_REQUIRED", "SITE_NAME_TOO_LONG",
    "DESCRIPTION_TOO_LONG", "NOTES_TOO_LONG", "URL_REQUIRED", "URL_SCHEME_UNSUPPORTED",
    "URL_INVALID", "ICON_FORMAT_INVALID", "ICON_TOO_LARGE", "ICON_PATH_INVALID",
    "ICON_SCHEME_UNSUPPORTED", "ICON_TEXT_TOO_LONG", "SITE_CONFIG_NAME_REQUIRED",
    "SITE_CONFIG_NAME_TOO_LONG", "SITE_CONFIG_TITLE_REQUIRED", "SITE_CONFIG_TITLE_TOO_LONG",
    "SITE_CONFIG_DESCRIPTION_TOO_LONG", "BACKGROUND_IMAGE_INVALID", "BACKGROUND_IMAGE_TOO_LARGE",
    "INVALID_THEME", "INVALID_OPACITY", "BACKUP_FORMAT_INVALID", "BACKUP_GROUP_MISSING",
    "BACKUP_SITE_MISSING", "SITE_CONFIG_NOT_LOADED",
    "NEWS_UNAVAILABLE", "INVALID_NEWS_WATCH", "INVALID_NEWS_COLUMNS", "INVALID_NEWS_SETTINGS", "INVALID_NEWS_SECTION",
  ];

  for (const code of knownCodes) {
    for (const locale of LOCALES) {
      const msg = translateErrorCode(locale, code, 400);
      assert.ok(msg.length > 0);
      if (locale !== "zh") assert.doesNotMatch(msg, CJK_RE, `${locale} ${code} leaked CJK`);
    }
  }

  // Unknown error code uses status or generic fallback in the selected language
  for (const locale of LOCALES) {
    const unknown404 = translateErrorCode(locale, "TOTALLY_UNKNOWN_CODE", 404);
    assert.equal(unknown404, translate(locale, "error.http404"));
    const unknown500 = translateErrorCode(locale, "TOTALLY_UNKNOWN_CODE", 502);
    assert.equal(unknown500, translate(locale, "error.http5xx"));
    const unknownGeneric = translateErrorCode(locale, "TOTALLY_UNKNOWN_CODE");
    assert.equal(unknownGeneric, translate(locale, "error.generic"));
    if (locale !== "zh") {
      assert.doesNotMatch(unknown404, CJK_RE);
      assert.doesNotMatch(unknown500, CJK_RE);
      assert.doesNotMatch(unknownGeneric, CJK_RE);
    }
  }

  for (const loginCode of ["STATE_MISMATCH", "ACCESS_DENIED", "MISSING_PERMISSION", "BLOG_UNAVAILABLE", "BLOG_LOGIN_DISABLED", "LOGIN_FAILED", "UNKNOWN"]) {
    for (const locale of LOCALES) {
      const msg = translateLoginError(locale, loginCode);
      assert.ok(msg.length > 0);
      if (locale !== "zh") assert.doesNotMatch(msg, CJK_RE);
    }
  }
});

test("Intl helpers format numbers and dates with zh-CN, en-US, and id-ID", () => {
  assert.equal(localeHtmlLang("zh"), "zh-CN");
  assert.equal(localeHtmlLang("en"), "en");
  assert.equal(localeHtmlLang("id"), "id");
  assert.equal(localeIntlTag("zh"), "zh-CN");
  assert.equal(localeIntlTag("en"), "en-US");
  assert.equal(localeIntlTag("id"), "id-ID");

  assert.equal(formatNumber("zh", 1234), "1,234");
  assert.equal(formatNumber("en", 1234), "1,234");
  assert.equal(formatNumber("id", 1234), "1.234");

  const sampleDate = "2026-12-28T00:00:00.000Z";
  assert.ok(formatDate("zh", sampleDate).includes("2026"));
  assert.ok(formatDate("en", sampleDate).includes("2026"));
  assert.ok(formatDate("id", sampleDate).includes("2026"));
  assert.equal(formatDate("en", "not-a-date"), "");
});

test("default site title and description localize by locale while custom owner values stay verbatim", () => {
  const serverDefaults = defaultSiteConfig();
  assert.equal(DEFAULT_SITE_TITLE, serverDefaults.siteTitle);
  assert.equal(DEFAULT_SITE_DESCRIPTION, serverDefaults.siteDescription);

  // Built-in default title localizes across zh/en/id
  assert.equal(resolveDisplaySiteTitle(DEFAULT_SITE_TITLE, "zh"), "导航");
  assert.equal(resolveDisplaySiteTitle(DEFAULT_SITE_TITLE, "en"), "Navigation");
  assert.equal(resolveDisplaySiteTitle(DEFAULT_SITE_TITLE, "id"), "Navigasi");
  assert.equal(resolveDisplaySiteTitle("   ", "en"), "Navigation");

  // Custom title edited by owner is preserved verbatim in all locales
  for (const locale of LOCALES) {
    assert.equal(resolveDisplaySiteTitle("工作台入口", locale), "工作台入口");
    assert.equal(resolveDisplaySiteTitle("My Bookmarks", locale), "My Bookmarks");
  }

  // Built-in default description localizes across zh/en/id without Chinese in en/id
  assert.equal(resolveDisplaySiteDescription(DEFAULT_SITE_DESCRIPTION, "KazeRush", "zh"), DEFAULT_SITE_DESCRIPTION);
  const enDesc = resolveDisplaySiteDescription(DEFAULT_SITE_DESCRIPTION, "KazeRush", "en");
  const idDesc = resolveDisplaySiteDescription(DEFAULT_SITE_DESCRIPTION, "KazeRush", "id");
  assert.ok(enDesc.length > 0 && !CJK_RE.test(enDesc));
  assert.ok(idDesc.length > 0 && !CJK_RE.test(idDesc));

  // Empty description falls back to localized meta.defaultDescription
  assert.equal(resolveDisplaySiteDescription("  ", "KazeRush", "en"), "KazeRush search and navigation");
  assert.equal(resolveDisplaySiteDescription("", "KazeRush", "id"), "Pencarian dan navigasi KazeRush");

  // Custom description edited by owner is preserved verbatim in all locales
  for (const locale of LOCALES) {
    assert.equal(resolveDisplaySiteDescription("自定义导航简介", "KazeRush", locale), "自定义导航简介");
  }
});

test("index.html sets initial html lang from commerce-locale before first paint and flag SVGs exist", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  assert.match(html, /commerce-locale/);
  assert.match(html, /document\.documentElement\.lang/);

  for (const flag of ["flag-cn.svg", "flag-us.svg", "flag-id.svg"]) {
    const svg = await readFile(new URL(`../src/public/icons/${flag}`, import.meta.url), "utf8");
    assert.match(svg, /<svg\b/);
  }
});
