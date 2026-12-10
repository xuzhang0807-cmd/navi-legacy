/*
 * 网页搜索引擎表与 URL 拼接。纯函数，不依赖 React 或别名导入，
 * tests/search-engines.test.js 直接用 node --test 测它。
 */

export type SearchEngineId = "google" | "bing" | "duckduckgo";
export type SearchEngine = { id: SearchEngineId; name: string; action: string };

/** 固定的 HTTPS 目标，查询参数都是 q。 */
export const SEARCH_ENGINES: readonly SearchEngine[] = [
  { id: "google", name: "Google", action: "https://www.google.com/search" },
  { id: "bing", name: "Bing", action: "https://www.bing.com/search" },
  { id: "duckduckgo", name: "DuckDuckGo", action: "https://duckduckgo.com/" },
];

export const DEFAULT_ENGINE: SearchEngineId = "google";

/** 浏览器本地只记引擎 ID，不记查询词。 */
export const ENGINE_STORAGE_KEY = "navi.searchEngine";

export function resolveEngineId(value: unknown): SearchEngineId {
  return SEARCH_ENGINES.some((engine) => engine.id === value) ? (value as SearchEngineId) : DEFAULT_ENGINE;
}

export function engineById(id: SearchEngineId): SearchEngine {
  return SEARCH_ENGINES.find((engine) => engine.id === id) ?? SEARCH_ENGINES[0];
}

/** 只去掉首尾空白，空词返回 null；编码交给 URLSearchParams（空格为 +，其余按 UTF-8 百分号编码）。 */
export function buildSearchUrl(id: SearchEngineId, raw: string): string | null {
  const query = raw.trim();
  if (!query) return null;
  const url = new URL(engineById(id).action);
  url.searchParams.set("q", query);
  return url.href;
}
