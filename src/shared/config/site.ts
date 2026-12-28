import { request } from "@/shared/api/http";
import type { ThemePreference } from "@/shared/theme/ThemeProvider";
import { DEFAULT_SITE_DESCRIPTION, DEFAULT_SITE_OWNER, DEFAULT_SITE_TITLE } from "./site-defaults";

export type SiteConfig = {
  siteName: string;
  siteTitle: string;
  siteDescription: string;
  siteIcon: string | null;
  blogUrl: string | null;
  defaultTheme: ThemePreference;
  backgroundImage: string | null;
  backgroundOpacity: number;
};

export type SiteConfigPatch = Partial<SiteConfig>;

export const SITE_CONFIG_LIMITS = {
  siteName: 40,
  siteTitle: 40,
  siteDescription: 180,
} as const;

export const DEFAULT_FAVICON_URL = "/favicon.svg";

/** 默认站点级文案与外链（服务端尚未返回或恢复默认时使用）。 */
export const SITE = {
  owner: DEFAULT_SITE_OWNER,
  title: DEFAULT_SITE_TITLE,
  lede: DEFAULT_SITE_DESCRIPTION,
  blogUrl: (import.meta.env.VITE_BLOG_URL as string | undefined) || "https://zxublog.com",
} as const;

export const DEFAULT_SITE_CONFIG: SiteConfig = {
  siteName: SITE.owner,
  siteTitle: SITE.title,
  siteDescription: SITE.lede,
  siteIcon: null,
  blogUrl: SITE.blogUrl,
  defaultTheme: "system",
  backgroundImage: "/backgrounds/beach.webp",
  backgroundOpacity: 1,
};

export const fetchSiteConfig = () => request<SiteConfig>("GET", "/site-config");
export const patchSiteConfig = (patch: SiteConfigPatch) => request<SiteConfig>("PATCH", "/site-config", patch);
