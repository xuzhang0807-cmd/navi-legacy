/*
 * pnpm dev:demo 用的浏览器内假后端：按 /api/v1 的约定返回数据，状态只在内存里。
 * 生产构建中 DEMO_MODE 为 false，这个模块不会被加载。
 */
import type { Role, Session } from "@/features/auth/api";
import type { NavGroup, NavSite, NavigationData } from "@/features/navigation/types";
import {
  DEFAULT_NEWS_COLUMNS,
  EXCLUDED_FINE_CATEGORIES,
  FINE_COLUMN_PREFIX,
  belongsToColumn,
  normalizeCategoryKey,
  resolveNewsColumns,
} from "@/features/news/model";
import type {
  NewsCategoryOption,
  NewsColumnKey,
  NewsFeedResponse,
  NewsItem,
  NewsListResponse,
  NewsSettings,
  NewsWatch,
} from "@/features/news/types";
import { ApiError, type HttpMethod } from "@/shared/api/http";
import { DEFAULT_SITE_CONFIG, SITE, type SiteConfig } from "@/shared/config/site";
import { DEMO_FAVORITES, createDemoGroups } from "./data";
import {
  DEMO_NEWS_BASE_ISO,
  DEMO_NEWS_FOCUS,
  DEMO_NEWS_ITEMS,
  DEMO_NEWS_RADAR,
  DEMO_NEWS_RADAR_URL,
  DEMO_NEWS_SOURCES,
} from "./news-data";

const state = {
  groups: createDemoGroups(),
  favorites: [...DEMO_FAVORITES],
  siteConfig: { ...DEFAULT_SITE_CONFIG } as SiteConfig,
  session: null as { user: NonNullable<Session["user"]>; role: Exclude<Role, "guest">; blogRole?: "owner" | "member" } | null,
  nextId: 1000,
  newsShift: Date.now() - Date.parse(DEMO_NEWS_BASE_ISO),
  newsFetchCount: 0,
  newsBatch: 0,
  newsBatchTimes: new Map<number, number>(),
  newsWatchByUser: {
    KazeRush: { selected: ["福利", "羊毛"], custom: [] },
  } as Record<string, NewsWatch>,
  newsColumnsByUser: {} as Record<string, NewsColumnKey[]>,
  newsSettings: {
    enabledSources: new Set(DEMO_NEWS_SOURCES.map((s) => s.id)),
    minQuality: 3,
    blockWords: [] as string[],
    blockCategories: ["trade", "carpool"],
  },
};

const methods = { blog: true, password: false };

function blogLogoutUrl(): string {
  return `${SITE.blogUrl}/logout?${new URLSearchParams({ return_to: window.location.origin })}`;
}

function sessionBody(): Session {
  return state.session
    ? { authenticated: true, role: state.session.role, user: state.session.user, blogRole: state.session.blogRole, loginMethods: methods, blogLogoutUrl: blogLogoutUrl() }
    : { authenticated: false, role: "guest", user: null, loginMethods: methods, blogLogoutUrl: blogLogoutUrl() };
}

function requireAuth() {
  if (!state.session) throw new ApiError(401, "UNAUTHENTICATED", "请先登录。");
  return state.session;
}

function requireAdmin() {
  const session = requireAuth();
  if (session.role !== "admin") throw new ApiError(403, "FORBIDDEN", "需要管理权限才能执行此操作。");
}

function parseWatchInput(raw: unknown): NewsWatch {
  if (!raw || typeof raw !== "object") throw new ApiError(400, "INVALID_NEWS_WATCH", "关注项格式无效。");
  const obj = raw as Record<string, unknown>;
  const clean = (val: unknown): string[] => {
    if (!Array.isArray(val)) throw new ApiError(400, "INVALID_NEWS_WATCH", "关注项格式无效。");
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of val) {
      if (typeof item !== "string") throw new ApiError(400, "INVALID_NEWS_WATCH", "关注项格式无效。");
      const trimmed = item.trim();
      const len = [...trimmed].length;
      if (len < 1 || len > 16) throw new ApiError(400, "INVALID_NEWS_WATCH", "关注项长度无效。");
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        out.push(trimmed);
      }
    }
    if (out.length > 20) throw new ApiError(400, "INVALID_NEWS_WATCH", "关注项数量超出上限。");
    return out;
  };
  return { selected: clean(obj.selected), custom: clean(obj.custom) };
}

function demoAvailableCategories(): NewsCategoryOption[] {
  const blocked = new Set(state.newsSettings.blockCategories.map((c) => normalizeCategoryKey(c)));
  const seen = new Set<string>();
  const out: NewsCategoryOption[] = [];
  for (const group of DEMO_NEWS_RADAR.groups) {
    for (const cat of group.cats ?? group.categories ?? []) {
      const key = normalizeCategoryKey(cat.key);
      if (!key || EXCLUDED_FINE_CATEGORIES.has(key) || blocked.has(key) || seen.has(key)) continue;
      seen.add(key);
      out.push({ key, label: cat.label || key });
    }
  }
  return out;
}

function demoColumnsForUser(userName: string): NewsColumnKey[] {
  const categories = demoAvailableCategories();
  const allowed = new Set(categories.map((c) => c.key));
  return resolveNewsColumns(state.newsColumnsByUser[userName], allowed);
}

function parseColumnsInput(raw: unknown): NewsColumnKey[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ApiError(400, "INVALID_NEWS_COLUMNS", "自选栏目格式不正确。");
  }
  const obj = raw as Record<string, unknown>;
  if (Object.keys(obj).length !== 1 || !Array.isArray(obj.columns) || obj.columns.length !== DEFAULT_NEWS_COLUMNS.length) {
    throw new ApiError(400, "INVALID_NEWS_COLUMNS", "自选栏目格式不正确。");
  }
  const valid = new Set<string>([
    ...DEFAULT_NEWS_COLUMNS,
    ...demoAvailableCategories().map((c) => `${FINE_COLUMN_PREFIX}${c.key}`),
  ]);
  const seen = new Set<string>();
  for (const entry of obj.columns) {
    if (typeof entry !== "string" || !valid.has(entry) || seen.has(entry)) {
      throw new ApiError(400, "INVALID_NEWS_COLUMNS", "自选栏目格式不正确。");
    }
    seen.add(entry);
  }
  return Array.from(seen) as NewsColumnKey[];
}

function demoNewsFeed(session: NonNullable<typeof state.session>): NewsFeedResponse {
  const now = Date.now();
  if (state.newsFetchCount > 0 && state.newsBatch < 3) {
    state.newsBatch++;
    state.newsBatchTimes.set(state.newsBatch, now);
  }
  state.newsFetchCount++;

  const { enabledSources, minQuality, blockWords, blockCategories } = state.newsSettings;
  const blockedCats = new Set(blockCategories.map((c) => c.toLowerCase()));
  const loweredWords = blockWords.map((w) => w.toLowerCase()).filter(Boolean);
  const batchRank = new Map<number, number>();

  const items: NewsItem[] = [];
  for (const record of DEMO_NEWS_ITEMS) {
    if (record.batch > state.newsBatch) continue;
    if (!enabledSources.has(record.sourceId)) continue;
    if (record.section !== "x" && record.quality < minQuality) continue;
    if (blockedCats.has(record.category.toLowerCase())) continue;
    if (loweredWords.length) {
      const hay = `${record.title} ${record.note} ${record.summary}`.toLowerCase();
      if (loweredWords.some((w) => hay.includes(w))) continue;
    }

    let publishedMs: number;
    if (record.batch > 0) {
      const idx = batchRank.get(record.batch) ?? 0;
      batchRank.set(record.batch, idx + 1);
      publishedMs = (state.newsBatchTimes.get(record.batch) ?? now) - idx * 20_000;
    } else {
      publishedMs = Date.parse(record.publishedAt || DEMO_NEWS_BASE_ISO) + state.newsShift;
    }
    const iso = new Date(publishedMs).toISOString();
    const dueAt = record.dueAt ? new Date(Date.parse(record.dueAt) + state.newsShift).toISOString() : null;
    items.push({
      id: record.id,
      section: record.section,
      category: normalizeCategoryKey(record.category),
      title: record.title,
      note: record.note,
      summary: record.summary,
      source: record.source,
      url: record.url,
      publishedAt: iso,
      firstSeenAt: iso,
      dueAt,
      obtain: record.obtain,
      hasImage: record.hasImage,
    });
  }

  items.sort((a, b) => Date.parse(b.publishedAt || "") - Date.parse(a.publishedAt || ""));
  const itemIds = new Set(items.map((i) => String(i.id)));
  const focus = DEMO_NEWS_FOCUS.filter((id) => itemIds.has(String(id)));
  const categories = demoAvailableCategories();
  const columns = demoColumnsForUser(session.user.name);
  return {
    updatedAt: new Date(now).toISOString(),
    stale: false,
    nextSyncAt: new Date(now + 30_000).toISOString(),
    ...(session.role === "admin" ? { radarUrl: DEMO_NEWS_RADAR_URL, radar: DEMO_NEWS_RADAR } : {}),
    columns,
    categories,
    focus,
    items,
  };
}

function demoNewsList(session: NonNullable<typeof state.session>, searchParams: URLSearchParams): NewsListResponse {
  const categories = demoAvailableCategories();
  const validColumns = new Set<string>([
    ...DEFAULT_NEWS_COLUMNS,
    ...categories.map((c) => `${FINE_COLUMN_PREFIX}${c.key}`),
  ]);
  const section = searchParams.get("section") as NewsColumnKey | null;
  if (!section || !validColumns.has(section)) {
    throw new ApiError(400, "INVALID_NEWS_SECTION", "资讯栏目无效。");
  }
  const activeColumns = demoColumnsForUser(session.user.name);
  const rawLimit = searchParams.get("limit");
  const limit = rawLimit ? Math.min(100, Math.max(1, Number(rawLimit) || 50)) : 50;
  const before = searchParams.get("before");

  const { enabledSources, minQuality, blockWords, blockCategories } = state.newsSettings;
  const blockedCats = new Set(blockCategories.map((c) => c.toLowerCase()));
  const loweredWords = blockWords.map((w) => w.toLowerCase()).filter(Boolean);
  const now = Date.now();
  const batchRank = new Map<number, number>();
  const all: Array<{ item: NewsItem; publishedMs: number; numericId: number }> = [];

  for (const record of DEMO_NEWS_ITEMS) {
    const category = normalizeCategoryKey(record.category);
    if (!belongsToColumn({ section: record.section, category }, section, activeColumns)) continue;
    if (record.batch > state.newsBatch) continue;
    if (!enabledSources.has(record.sourceId)) continue;
    if (record.section !== "x" && record.quality < minQuality) continue;
    if (blockedCats.has(category)) continue;
    if (loweredWords.length) {
      const hay = `${record.title} ${record.note} ${record.summary}`.toLowerCase();
      if (loweredWords.some((w) => hay.includes(w))) continue;
    }
    let publishedMs: number;
    if (record.batch > 0) {
      const idx = batchRank.get(record.batch) ?? 0;
      batchRank.set(record.batch, idx + 1);
      publishedMs = (state.newsBatchTimes.get(record.batch) ?? now) - idx * 20_000;
    } else {
      publishedMs = Date.parse(record.publishedAt || DEMO_NEWS_BASE_ISO) + state.newsShift;
    }
    const iso = new Date(publishedMs).toISOString();
    const dueAt = record.dueAt ? new Date(Date.parse(record.dueAt) + state.newsShift).toISOString() : null;
    all.push({
      publishedMs,
      numericId: typeof record.id === "number" ? record.id : 0,
      item: {
        id: record.id,
        section: record.section,
        category,
        title: record.title,
        note: record.note,
        summary: record.summary,
        source: record.source,
        url: record.url,
        publishedAt: iso,
        firstSeenAt: iso,
        dueAt,
        obtain: record.obtain,
        hasImage: record.hasImage,
      },
    });
  }

  all.sort((a, b) => b.publishedMs - a.publishedMs || b.numericId - a.numericId);
  let start = 0;
  if (before) {
    const [rawMs, rawId] = before.split(":");
    const cursorMs = Number(rawMs);
    const cursorId = Number(rawId);
    const idx = all.findIndex(
      (entry) => entry.publishedMs < cursorMs || (entry.publishedMs === cursorMs && entry.numericId < cursorId),
    );
    start = idx === -1 ? all.length : idx;
  }
  const page = all.slice(start, start + limit);
  const last = page.at(-1);
  const next = last && start + page.length < all.length ? `${last.publishedMs}:${last.numericId}` : null;
  return {
    items: page.map((entry) => entry.item),
    next,
    total: all.length,
  };
}

function demoNewsSettings(): NewsSettings {
  return {
    sources: DEMO_NEWS_SOURCES.map((s) => ({ ...s, enabled: state.newsSettings.enabledSources.has(s.id) })),
    minQuality: state.newsSettings.minQuality,
    blockWords: [...state.newsSettings.blockWords],
    blockCategories: [...state.newsSettings.blockCategories],
  };
}

function navigation(): NavigationData {
  const canSeePrivate = Boolean(state.session);
  const admin = state.session?.role === "admin";
  const groups = state.groups
    .filter((group) => canSeePrivate || group.isPublic)
    .sort((a, b) => a.order - b.order)
    .map((group) => ({
      ...group,
      sites: group.sites
        .filter((site) => canSeePrivate || site.isPublic)
        .sort((a, b) => a.order - b.order)
        .map((site) => (admin ? { ...site } : (({ notes: _notes, ...rest }) => rest)(site))),
    }));
  return { visibility: canSeePrivate ? "private" : "public", groups, favorites: admin ? [...state.favorites] : [] };
}

function findGroup(id: number): NavGroup {
  const group = state.groups.find((item) => item.id === id);
  if (!group) throw new ApiError(404, "GROUP_NOT_FOUND", "分类不存在。");
  return group;
}

function findSite(id: number): { group: NavGroup; site: NavSite } {
  for (const group of state.groups) {
    const site = group.sites.find((item) => item.id === id);
    if (site) return { group, site };
  }
  throw new ApiError(404, "SITE_NOT_FOUND", "站点不存在。");
}

const wait = () => new Promise((resolve) => setTimeout(resolve, 160));

export async function handleDemoRequest(method: HttpMethod, path: string, body: unknown): Promise<unknown> {
  await wait();
  const input = (body ?? {}) as Record<string, unknown>;
  const parsedUrl = new URL(path, "http://demo.local");
  const cleanPath = parsedUrl.pathname;
  const route = `${method} ${cleanPath.replace(/\/\d+/g, "/:id")}`;
  const ids = [...cleanPath.matchAll(/\/(\d+)/g)].map((match) => Number(match[1]));

  switch (route) {
    case "GET /session": return sessionBody();
    case "POST /auth/login":
      throw new ApiError(403, "PASSWORD_LOGIN_DISABLED", "密码登录未启用。");
    case "POST /auth/demo-blog":
      state.session = { user: { name: "KazeRush", method: "blog" }, role: "viewer", blogRole: "owner" };
      return sessionBody();
    case "POST /auth/demo-blog-manage":
      state.session = { user: { name: "KazeRush", method: "blog" }, role: "admin", blogRole: "owner" };
      return sessionBody();
    case "POST /auth/logout": state.session = null; return undefined;
    case "GET /navigation": return navigation();
    case "GET /site-config": return { ...state.siteConfig };
    case "GET /news": {
      const session = requireAuth();
      return demoNewsFeed(session);
    }
    case "GET /news/list": {
      const session = requireAuth();
      return demoNewsList(session, parsedUrl.searchParams);
    }
    case "GET /news/columns": {
      const session = requireAuth();
      return { columns: demoColumnsForUser(session.user.name) };
    }
    case "PUT /news/columns": {
      const session = requireAuth();
      const parsed = parseColumnsInput(body);
      state.newsColumnsByUser[session.user.name] = parsed;
      return { columns: [...parsed] };
    }
    case "GET /news/radar": {
      requireAdmin();
      return {
        total: DEMO_NEWS_RADAR.total,
        updatedAt: new Date().toISOString(),
        groups: DEMO_NEWS_RADAR.groups.map((group) => ({
          key: group.label,
          label: group.label,
          categories: (group.cats ?? []).map((cat) => ({
            key: cat.key,
            label: cat.label,
            count: cat.n ?? 0,
            url: `${DEMO_NEWS_RADAR_URL}/?preset=all&category=${encodeURIComponent(cat.key)}`,
          })),
        })),
      };
    }
    case "GET /news/watch": {
      const session = requireAuth();
      const saved = state.newsWatchByUser[session.user.name];
      return saved ? { selected: [...saved.selected], custom: [...saved.custom] } : { selected: [], custom: [] };
    }
    case "PUT /news/watch": {
      const session = requireAuth();
      const parsed = parseWatchInput(body);
      state.newsWatchByUser[session.user.name] = parsed;
      return { selected: [...parsed.selected], custom: [...parsed.custom] };
    }
  }

  requireAdmin();
  switch (route) {
    case "GET /news/settings": return demoNewsSettings();
    case "PUT /news/settings": {
      if (!Array.isArray(input.enabledSources) || typeof input.minQuality !== "number" || !Number.isInteger(input.minQuality) || input.minQuality < 0 || input.minQuality > 5 || !Array.isArray(input.blockWords) || !Array.isArray(input.blockCategories)) {
        throw new ApiError(400, "INVALID_NEWS_SETTINGS", "来源与筛选参数不合法。");
      }
      state.newsSettings = {
        enabledSources: new Set(input.enabledSources.map((s) => String(s))),
        minQuality: input.minQuality,
        blockWords: input.blockWords.map((w) => String(w).trim()).filter(Boolean),
        blockCategories: input.blockCategories.map((c) => String(c).trim()).filter(Boolean),
      };
      return demoNewsSettings();
    }
    case "PATCH /site-config": {
      state.siteConfig = { ...state.siteConfig, ...(input as Partial<SiteConfig>) };
      return { ...state.siteConfig };
    }
    case "GET /export": {
      const groups = state.groups.map(({ sites: _sites, ...rest }) => rest);
      const sites = state.groups.flatMap((group) => group.sites);
      return { version: 2, exportDate: new Date().toISOString(), groups, sites, favorites: [...state.favorites] };
    }
    case "POST /import": {
      const groups = Array.isArray(input.groups) ? (input.groups as Omit<NavGroup, "sites">[]) : [];
      const sites = Array.isArray(input.sites) ? (input.sites as NavSite[]) : [];
      state.groups = groups.map((group) => ({ ...group, sites: sites.filter((site) => site.groupId === group.id) }));
      state.favorites = Array.isArray(input.favorites) ? (input.favorites as number[]) : [];
      return { groups: groups.length, sites: sites.length };
    }
    case "POST /groups": {
      const group: NavGroup = { id: ++state.nextId, name: String(input.name), isPublic: Boolean(input.isPublic), order: state.groups.length + 1, sites: [] };
      state.groups.push(group);
      return { ...group, sites: undefined };
    }
    case "PATCH /groups/:id": {
      const group = findGroup(ids[0]);
      if (typeof input.name === "string") group.name = input.name;
      if (typeof input.isPublic === "boolean") group.isPublic = input.isPublic;
      return { ...group, sites: undefined };
    }
    case "DELETE /groups/:id": {
      const group = findGroup(ids[0]);
      const removed = new Set(group.sites.map((site) => site.id));
      state.groups = state.groups.filter((item) => item !== group);
      state.favorites = state.favorites.filter((id) => !removed.has(id));
      return undefined;
    }
    case "PUT /groups/order": {
      (input.ids as number[]).forEach((id, index) => { findGroup(id).order = index + 1; });
      return undefined;
    }
    case "POST /sites": {
      const group = findGroup(Number(input.groupId));
      const site: NavSite = { id: ++state.nextId, groupId: group.id, name: String(input.name), url: String(input.url), icon: (input.icon as string | null) ?? null, description: String(input.description ?? ""), notes: String(input.notes ?? ""), isPublic: Boolean(input.isPublic), order: group.sites.length + 1 };
      group.sites.push(site);
      return site;
    }
    case "PATCH /sites/:id": {
      const { group, site } = findSite(ids[0]);
      Object.assign(site, input);
      if (typeof input.groupId === "number" && input.groupId !== group.id) {
        const target = findGroup(input.groupId);
        group.sites = group.sites.filter((item) => item !== site);
        site.order = target.sites.length + 1;
        target.sites.push(site);
      }
      return site;
    }
    case "DELETE /sites/:id": {
      const { group, site } = findSite(ids[0]);
      group.sites = group.sites.filter((item) => item !== site);
      state.favorites = state.favorites.filter((id) => id !== site.id);
      return undefined;
    }
    case "PUT /groups/:id/sites/order": {
      const group = findGroup(ids[0]);
      (input.ids as number[]).forEach((id, index) => { const site = group.sites.find((item) => item.id === id); if (site) site.order = index + 1; });
      return undefined;
    }
    case "PUT /favorites/:id":
      if (!state.favorites.includes(ids[0])) state.favorites.push(ids[0]);
      return undefined;
    case "DELETE /favorites/:id":
      state.favorites = state.favorites.filter((id) => id !== ids[0]);
      return undefined;
  }
  throw new ApiError(404, "NOT_FOUND", `演示模式没有实现 ${method} ${path}`);
}
