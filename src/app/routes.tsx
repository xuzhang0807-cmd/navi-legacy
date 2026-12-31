import { Suspense, lazy, type ReactNode } from "react";
import { NavigationPage } from "@/pages/navigation/NavigationPage";
import type { MessageKey } from "@/shared/i18n";
import { RootRoute, SearchRedirect } from "./redirects";

let newsPagePromise: Promise<typeof import("@/pages/news/NewsPage")> | null = null;

export function loadNewsPage() {
  if (!newsPagePromise) newsPagePromise = import("@/pages/news/NewsPage");
  return newsPagePromise;
}

const NewsPage = lazy(loadNewsPage);

/**
 * 页面路由表。新增模块：加一项，再在 src/pages/<名称>/ 写页面。
 * planned 的条目只在页头显示「规划」标记，不注册路由。
 * /api/、/healthz、/assets/ 是服务端保留前缀，不能用作页面路径。
 */
export type AppRoute = {
  path: string;
  labelKey: Extract<MessageKey, `route.${string}`>;
  status: "live" | "planned";
  /** 是否出现在页头导航 */
  inHeader: boolean;
  element?: ReactNode;
};

/** 分类目录、编辑与收藏管理所在的页面 */
export const NAVIGATION_PATH = "/navigation";

export const APP_ROUTES: AppRoute[] = [
  { path: "/", labelKey: "route.search", status: "live", inHeader: true, element: <RootRoute /> },
  { path: NAVIGATION_PATH, labelKey: "route.navigation", status: "live", inHeader: true, element: <NavigationPage /> },
  { path: "/news", labelKey: "route.news", status: "live", inHeader: true, element: <Suspense fallback={null}><NewsPage /></Suspense> },
  /** 旧的预留路径：跳到 / */
  { path: "/search", labelKey: "route.search", status: "live", inHeader: false, element: <SearchRedirect /> },
];
