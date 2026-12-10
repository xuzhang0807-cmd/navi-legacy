import type { ReactNode } from "react";
import { NavigationPage } from "@/pages/navigation/NavigationPage";
import { RootRoute, SearchRedirect } from "./redirects";

/**
 * 页面路由表。新增模块：加一项，再在 src/pages/<名称>/ 写页面。
 * planned 的条目只在页头显示「规划」标记，不注册路由。
 * /api/、/healthz、/assets/ 是服务端保留前缀，不能用作页面路径。
 */
export type AppRoute = {
  path: string;
  label: string;
  status: "live" | "planned";
  /** 是否出现在页头导航 */
  inHeader: boolean;
  element?: ReactNode;
};

/** 分类目录、编辑与收藏管理所在的页面 */
export const NAVIGATION_PATH = "/navigation";

export const APP_ROUTES: AppRoute[] = [
  { path: "/", label: "搜索", status: "live", inHeader: true, element: <RootRoute /> },
  { path: NAVIGATION_PATH, label: "导航", status: "live", inHeader: true, element: <NavigationPage /> },
  { path: "/news", label: "资讯", status: "planned", inHeader: true },
  /** 旧的预留路径：跳到 / */
  { path: "/search", label: "搜索", status: "live", inHeader: false, element: <SearchRedirect /> },
];
