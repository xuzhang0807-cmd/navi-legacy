import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError } from "@/shared/api/http";
import { resolveDisplaySiteDescription, useI18n, type Locale } from "@/shared/i18n";
import { isImageIcon } from "@/shared/lib/site-icons";
import { DEFAULT_FAVICON_URL, DEFAULT_SITE_CONFIG, fetchSiteConfig, patchSiteConfig, type SiteConfig, type SiteConfigPatch } from "./site";
import { readCachedSiteConfig, writeCachedSiteConfig } from "./site-config-cache";

type SiteConfigContextValue = {
  siteConfig: SiteConfig;
  /** 已知真实配置（上次访问的缓存或服务端返回），可以据此显示壁纸和主题 */
  configKnown: boolean;
  /** 本次已从服务端读到最新配置，可以编辑 */
  loaded: boolean;
  loadFailed: boolean;
  saveSiteConfig: (patch: SiteConfigPatch) => Promise<SiteConfig>;
  refreshSiteConfig: () => Promise<void>;
};

const SiteConfigContext = createContext<SiteConfigContextValue | null>(null);

function syncDocumentHead(config: SiteConfig, locale: Locale) {
  if (typeof document === "undefined") return;
  const iconHref = config.siteIcon && isImageIcon(config.siteIcon) ? config.siteIcon : DEFAULT_FAVICON_URL;
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    document.head.appendChild(link);
  }
  if (link.getAttribute("href") !== iconHref) {
    link.setAttribute("href", iconHref);
    if (iconHref.endsWith(".svg")) link.type = "image/svg+xml";
    else link.removeAttribute("type");
  }

  const description = resolveDisplaySiteDescription(config.siteDescription, config.siteName, locale);
  let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "description";
    document.head.appendChild(meta);
  }
  if (meta.content !== description) meta.content = description;
}

export function SiteConfigProvider({ children }: { children: ReactNode }) {
  const { locale } = useI18n();
  // 先用上次的配置渲染首屏，服务端返回后再校正，避免每次打开都从默认外观跳变
  const [cached] = useState(readCachedSiteConfig);
  const [siteConfig, setSiteConfig] = useState<SiteConfig>(cached ?? DEFAULT_SITE_CONFIG);
  const [configKnown, setConfigKnown] = useState(cached !== null);
  const [loaded, setLoaded] = useState(false);

  const [loadFailed, setLoadFailed] = useState(false);
  const sequence = useRef(0);

  const refreshSiteConfig = useCallback(async () => {
    const id = ++sequence.current;
    setLoadFailed(false);
    setLoaded(false);
    try {
      const next = await fetchSiteConfig();
      if (id !== sequence.current) return;
      setSiteConfig(next);
      setConfigKnown(true);
      setLoaded(true);
      writeCachedSiteConfig(next);
    } catch {
      if (id === sequence.current) setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void refreshSiteConfig();
  }, [refreshSiteConfig]);

  useEffect(() => {
    syncDocumentHead(siteConfig, locale);
  }, [siteConfig, locale]);

  const saveSiteConfig = useCallback(async (patch: SiteConfigPatch) => {
    if (!loaded) throw new ApiError(0, "SITE_CONFIG_NOT_LOADED", "请先重新读取站点配置。");
    const updated = await patchSiteConfig(patch);
    setSiteConfig(updated);
    setLoaded(true);
    writeCachedSiteConfig(updated);
    return updated;
  }, [loaded]);

  const value = useMemo<SiteConfigContextValue>(
    () => ({ siteConfig, configKnown, loaded, loadFailed, saveSiteConfig, refreshSiteConfig }),
    [siteConfig, configKnown, loaded, loadFailed, saveSiteConfig, refreshSiteConfig],
  );

  return <SiteConfigContext.Provider value={value}>{children}</SiteConfigContext.Provider>;
}

export function useSiteConfig(): SiteConfigContextValue {
  const value = useContext(SiteConfigContext);
  if (!value) throw new Error("useSiteConfig must be used inside SiteConfigProvider");
  return value;
}
