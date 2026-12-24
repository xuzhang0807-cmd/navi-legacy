import type { SiteConfig } from "./site";

/** 键名与 index.html 的首屏脚本一致。内容就是公开的 GET /site-config，不含私密数据。 */
const STORAGE_KEY = "navi.site-config";

const isText = (value: unknown): value is string => typeof value === "string";
const isTextOrNull = (value: unknown): value is string | null => value === null || isText(value);

/** 结构不完整或来自旧版本时返回 null，按没有缓存处理。 */
export function parseCachedSiteConfig(raw: string | null): SiteConfig | null {
  if (!raw) return null;
  let value: Partial<Record<keyof SiteConfig, unknown>> | null;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!value || typeof value !== "object") return null;
  const { siteName, siteTitle, siteDescription, siteIcon, blogUrl, defaultTheme, backgroundImage, backgroundOpacity } = value;
  if (!isText(siteName) || !isText(siteTitle) || !isText(siteDescription)) return null;
  if (!isTextOrNull(siteIcon) || !isTextOrNull(blogUrl) || !isTextOrNull(backgroundImage)) return null;
  if (defaultTheme !== "system" && defaultTheme !== "light" && defaultTheme !== "dark") return null;
  if (typeof backgroundOpacity !== "number" || !(backgroundOpacity >= 0 && backgroundOpacity <= 1)) return null;
  return { siteName, siteTitle, siteDescription, siteIcon, blogUrl, defaultTheme, backgroundImage, backgroundOpacity };
}

export function readCachedSiteConfig(): SiteConfig | null {
  try { return parseCachedSiteConfig(localStorage.getItem(STORAGE_KEY)); } catch { return null; }
}

export function writeCachedSiteConfig(config: SiteConfig) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(config)); } catch { /* 存不下时下次按首次访问处理 */ }
}
