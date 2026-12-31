/*
 * 资讯日报本机缓存：按账号（identityKey）隔离，24 小时内有效。
 * 纯逻辑模块，不依赖 React 或路径别名，tests/daily-news-ui.test.js 可直接导入。
 *
 * 隐私与安全约束：
 * - 不缓存 radarUrl / radar 目录，避免降权或切号时闪现站长雷达入口；
 * - 退出登录、切换账号、访客预览或鉴权失效时必须清空；
 * - localStorage 不可用、配额满或 JSON 损坏时静默退回正常网络加载。
 */

export const NEWS_CACHE_KEY = "navi.news.cache";
export const NEWS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CLOCK_SKEW_MS = 60 * 1000;

export type NewsCacheStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type CachedNewsFeed = {
  updatedAt: string | null;
  stale: boolean;
  nextSyncAt: string | null;
  columns?: string[];
  categories?: Array<{ key: string; label: string }>;
  focus: Array<number | string>;
  items: Array<Record<string, unknown>>;
};

export type CachedNewsWatch = {
  selected: string[];
  custom: string[];
};

export type CachedNewsSnapshot = {
  v: 1;
  identityKey: string;
  savedAt: number;
  feed: CachedNewsFeed;
  watch: CachedNewsWatch;
};

function defaultStorage(): NewsCacheStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function isCategoryArray(value: unknown): value is Array<{ key: string; label: string }> {
  return (
    Array.isArray(value)
    && value.every(
      (entry) =>
        Boolean(entry)
        && typeof entry === "object"
        && typeof (entry as { key?: unknown }).key === "string"
        && typeof (entry as { label?: unknown }).label === "string",
    )
  );
}

function isFocusArray(value: unknown): value is Array<number | string> {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string" || typeof entry === "number");
}

function isValidItemArray(value: unknown): value is Array<Record<string, unknown>> {
  return (
    Array.isArray(value)
    && value.every(
      (entry) =>
        Boolean(entry)
        && typeof entry === "object"
        && !Array.isArray(entry)
        && (typeof (entry as { id?: unknown }).id === "string" || typeof (entry as { id?: unknown }).id === "number")
        && typeof (entry as { section?: unknown }).section === "string"
        && typeof (entry as { title?: unknown }).title === "string",
    )
  );
}

export function clearNewsCache(storage: NewsCacheStorage | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(NEWS_CACHE_KEY);
  } catch {
    /* 存储不可用时忽略 */
  }
}

export function parseNewsCache(raw: string | null, now = Date.now()): CachedNewsSnapshot | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (record.v !== 1) return null;
  if (typeof record.identityKey !== "string" || !record.identityKey || record.identityKey === "loading" || record.identityKey.startsWith("guest:")) {
    return null;
  }
  if (typeof record.savedAt !== "number" || !Number.isFinite(record.savedAt)) return null;
  const age = now - record.savedAt;
  if (age < -MAX_CLOCK_SKEW_MS || age >= NEWS_CACHE_TTL_MS) return null;

  const feed = record.feed as Record<string, unknown> | null;
  if (!feed || typeof feed !== "object" || Array.isArray(feed)) return null;
  if (feed.updatedAt !== null && typeof feed.updatedAt !== "string") return null;
  if (typeof feed.stale !== "boolean") return null;
  if (feed.nextSyncAt !== null && typeof feed.nextSyncAt !== "string") return null;
  if (!isFocusArray(feed.focus) || !isValidItemArray(feed.items)) return null;
  if (feed.columns !== undefined && !isStringArray(feed.columns)) return null;
  if (feed.categories !== undefined && !isCategoryArray(feed.categories)) return null;

  const watch = record.watch as Record<string, unknown> | null;
  if (!watch || typeof watch !== "object" || Array.isArray(watch)) return null;
  if (!isStringArray(watch.selected) || !isStringArray(watch.custom)) return null;

  return {
    v: 1,
    identityKey: record.identityKey,
    savedAt: record.savedAt,
    feed: {
      updatedAt: feed.updatedAt,
      stale: feed.stale,
      nextSyncAt: feed.nextSyncAt,
      ...(feed.columns ? { columns: [...feed.columns] } : {}),
      ...(feed.categories ? { categories: feed.categories.map((c) => ({ key: c.key, label: c.label })) } : {}),
      focus: [...feed.focus],
      items: feed.items,
    },
    watch: {
      selected: [...watch.selected],
      custom: [...watch.custom],
    },
  };
}

/**
 * 读取本机缓存。
 * - expectedIdentityKey 为 null（会话检查中）：返回未过期的有效缓存供首屏立刻展示；
 * - expectedIdentityKey 为具体账号：若与缓存账号不一致则立即清掉并返回 null，杜绝串号。
 */
export function readNewsCache(
  expectedIdentityKey: string | null,
  options: { storage?: NewsCacheStorage | null; now?: number } = {},
): CachedNewsSnapshot | null {
  const storage = options.storage !== undefined ? options.storage : defaultStorage();
  if (!storage) return null;
  const now = options.now ?? Date.now();
  let raw: string | null;
  try {
    raw = storage.getItem(NEWS_CACHE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  const parsed = parseNewsCache(raw, now);
  if (!parsed) {
    clearNewsCache(storage);
    return null;
  }
  if (expectedIdentityKey !== null && parsed.identityKey !== expectedIdentityKey) {
    clearNewsCache(storage);
    return null;
  }
  return parsed;
}

export function writeNewsCache(
  identityKey: string,
  feed: CachedNewsFeed & { radarUrl?: unknown; radar?: unknown },
  watch: CachedNewsWatch,
  options: { storage?: NewsCacheStorage | null; now?: number } = {},
): boolean {
  if (!identityKey || identityKey === "loading" || identityKey.startsWith("guest:")) return false;
  const storage = options.storage !== undefined ? options.storage : defaultStorage();
  if (!storage) return false;
  const payload: CachedNewsSnapshot = {
    v: 1,
    identityKey,
    savedAt: options.now ?? Date.now(),
    feed: {
      updatedAt: feed.updatedAt,
      stale: Boolean(feed.stale),
      nextSyncAt: feed.nextSyncAt,
      ...(Array.isArray(feed.columns) ? { columns: [...feed.columns] } : {}),
      ...(Array.isArray(feed.categories) ? { categories: feed.categories.map((c) => ({ key: c.key, label: c.label })) } : {}),
      focus: [...feed.focus],
      items: feed.items,
    },
    watch: {
      selected: [...watch.selected],
      custom: [...watch.custom],
    },
  };
  try {
    storage.setItem(NEWS_CACHE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}
