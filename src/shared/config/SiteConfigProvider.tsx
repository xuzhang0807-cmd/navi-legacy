import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { isImageIcon } from "@/shared/lib/site-icons";
import { DEFAULT_FAVICON_URL, DEFAULT_SITE_CONFIG, fetchSiteConfig, patchSiteConfig, type SiteConfig, type SiteConfigPatch } from "./site";

type SiteConfigContextValue = {
  siteConfig: SiteConfig;
  loaded: boolean;
  saveSiteConfig: (patch: SiteConfigPatch) => Promise<SiteConfig>;
  refreshSiteConfig: () => Promise<void>;
};

const SiteConfigContext = createContext<SiteConfigContextValue | null>(null);

function syncDocumentHead(config: SiteConfig) {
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

  const description = config.siteDescription.trim() || `${config.siteName} 的搜索与导航`;
  let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "description";
    document.head.appendChild(meta);
  }
  if (meta.content !== description) meta.content = description;
}

export function SiteConfigProvider({ children }: { children: ReactNode }) {
  const [siteConfig, setSiteConfig] = useState<SiteConfig>(DEFAULT_SITE_CONFIG);
  const [loaded, setLoaded] = useState(false);

  const refreshSiteConfig = useCallback(async () => {
    try {
      const next = await fetchSiteConfig();
      setSiteConfig(next);
    } catch {
      // 拉取失败时保留当前配置，避免首屏阻塞或闪烁
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void refreshSiteConfig();
  }, [refreshSiteConfig]);

  useEffect(() => {
    syncDocumentHead(siteConfig);
  }, [siteConfig]);

  const saveSiteConfig = useCallback(async (patch: SiteConfigPatch) => {
    const updated = await patchSiteConfig(patch);
    setSiteConfig(updated);
    setLoaded(true);
    return updated;
  }, []);

  const value = useMemo<SiteConfigContextValue>(
    () => ({ siteConfig, loaded, saveSiteConfig, refreshSiteConfig }),
    [siteConfig, loaded, saveSiteConfig, refreshSiteConfig],
  );

  return <SiteConfigContext.Provider value={value}>{children}</SiteConfigContext.Provider>;
}

export function useSiteConfig(): SiteConfigContextValue {
  const value = useContext(SiteConfigContext);
  if (!value) throw new Error("useSiteConfig must be used inside SiteConfigProvider");
  return value;
}
