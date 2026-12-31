import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DEMO_MODE, errorMessage, isUnauthorized } from "@/shared/api/http";
import { useI18n } from "@/shared/i18n";
import { clearNewsCache, readNewsCache, writeNewsCache, type CachedNewsSnapshot } from "@/shared/lib/news-cache";
import { useToast } from "@/shared/ui/Toast";
import { fetchNews, fetchNewsRadar, fetchNewsWatch, saveNewsColumns, saveNewsWatch } from "./api";
import {
  ARRIVED_HIGHLIGHT_MS,
  DEFAULT_NEWS_COLUMNS,
  REFRESH_INTERVAL_MS,
  SWAP_HIGHLIGHT_MS,
  addCustomWatchWord,
  assignLeadArts,
  chooseColumnSlot,
  detectArrivedItems,
  isDefaultColumns,
  normalizeCategoryOptions,
  normalizeNewsItems,
  normalizeWatchState,
  resolveNewsColumns,
  selectFocusItems,
  toggleWatchWord,
  type NormalizedNewsItem,
} from "./model";
import type {
  NewsArtKey,
  NewsCategoryOption,
  NewsColumnKey,
  NewsFeedResponse,
  NewsRadarDirectory,
  NewsWatch,
} from "./types";

export type NewsLoadStatus = "idle" | "loading" | "ready" | "error";

export type NewsDataState = {
  status: NewsLoadStatus;
  error: unknown;
  feed: NewsFeedResponse | null;
  radar: NewsRadarDirectory | null;
  items: NormalizedNewsItem[];
  focusItems: NormalizedNewsItem[];
  leadArts: Map<string, NewsArtKey>;
  columns: NewsColumnKey[];
  categories: NewsCategoryOption[];
  watch: NewsWatch;
  watchLoaded: boolean;
  refreshing: boolean;
  updatedAtMs: number;
  nextRefreshAtMs: number;
  hasRefreshedOnce: boolean;
  lastArrivedCount: number;
  turnPulse: number;
  arrivedIds: Set<string>;
  arrivedColumns: Set<NewsColumnKey>;
  arrivedPulse: number;
  swappedSlot: { slot: number; pulse: number } | null;
  refresh: (options?: { silent?: boolean }) => Promise<void>;
  toggleWatch: (word: string) => void;
  addWatch: (rawInput: string) => boolean;
  selectColumn: (slotIndex: number, targetKey: NewsColumnKey) => boolean;
  resetColumns: () => boolean;
  waitForColumnsSync: () => Promise<void>;
};

const EMPTY_WATCH: NewsWatch = { selected: [], custom: [] };
const DEMO_REFRESH_MS = 30_000;

function computeNextRefreshAt(nextSyncAt: string | null | undefined, now: number): number {
  const interval = DEMO_MODE ? DEMO_REFRESH_MS : REFRESH_INTERVAL_MS;
  if (nextSyncAt) {
    const parsed = Date.parse(nextSyncAt);
    if (!Number.isNaN(parsed) && parsed > now + 5_000 && parsed <= now + REFRESH_INTERVAL_MS * 2) {
      return parsed;
    }
  }
  return now + interval;
}

function hydrateFeedFromCache(cached: CachedNewsSnapshot): NewsFeedResponse {
  return {
    updatedAt: cached.feed.updatedAt,
    stale: cached.feed.stale,
    nextSyncAt: cached.feed.nextSyncAt,
    columns: cached.feed.columns as NewsColumnKey[] | undefined,
    categories: cached.feed.categories,
    focus: cached.feed.focus,
    items: cached.feed.items as unknown as NewsFeedResponse["items"],
  };
}

function resolveFeedColumnsAndCategories(feed: NewsFeedResponse): {
  categories: NewsCategoryOption[];
  columns: NewsColumnKey[];
} {
  const categories = normalizeCategoryOptions(feed.categories);
  const allowedFine = new Set(categories.map((c) => c.key));
  const columns = resolveNewsColumns(feed.columns, allowedFine);
  return { categories, columns };
}

export function useNewsData(
  identityKey: string,
  enabled: boolean,
  isAdmin: boolean,
  sessionChecking: boolean,
  onUnauthorized: () => void,
): NewsDataState {
  const { t } = useI18n();
  const toast = useToast();

  // 首帧同步读取本机有效缓存（按账号隔离，24 小时内有效；会话检查阶段先展示，鉴权完成后立即核验）
  const initialCache = useMemo<CachedNewsSnapshot | null>(() => {
    if (sessionChecking) return readNewsCache(null);
    if (enabled && identityKey !== "loading") return readNewsCache(identityKey);
    return null;
    // 仅在组件首次挂载时同步读取一次，后续身份变化由 effect 严格核验与清空
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const initialHydrated = useMemo(() => {
    if (!initialCache) return null;
    const hydratedFeed = hydrateFeedFromCache(initialCache);
    const { categories, columns } = resolveFeedColumnsAndCategories(hydratedFeed);
    const parsedUpdated = hydratedFeed.updatedAt ? Date.parse(hydratedFeed.updatedAt) : NaN;
    return {
      identityKey: initialCache.identityKey,
      feed: hydratedFeed,
      watch: normalizeWatchState(initialCache.watch),
      categories,
      columns,
      updatedAtMs: Number.isNaN(parsedUpdated) ? initialCache.savedAt : parsedUpdated,
    };
  }, [initialCache]);

  const [status, setStatus] = useState<NewsLoadStatus>(() =>
    initialHydrated ? "ready" : (enabled || sessionChecking ? "loading" : "idle"),
  );
  const [error, setError] = useState<unknown>(null);
  const [feed, setFeed] = useState<NewsFeedResponse | null>(() => initialHydrated?.feed ?? null);
  const [radar, setRadar] = useState<NewsRadarDirectory | null>(null);
  const [columns, setColumns] = useState<NewsColumnKey[]>(() => initialHydrated?.columns ?? [...DEFAULT_NEWS_COLUMNS]);
  const [categories, setCategories] = useState<NewsCategoryOption[]>(() => initialHydrated?.categories ?? []);
  const [watch, setWatch] = useState<NewsWatch>(() => initialHydrated?.watch ?? EMPTY_WATCH);
  const [watchLoaded, setWatchLoaded] = useState<boolean>(() => Boolean(initialHydrated));
  const [refreshing, setRefreshing] = useState(false);
  const [updatedAtMs, setUpdatedAtMs] = useState<number>(() => initialHydrated?.updatedAtMs ?? 0);
  const [nextRefreshAtMs, setNextRefreshAtMs] = useState(() =>
    computeNextRefreshAt(initialHydrated?.feed.nextSyncAt, Date.now()),
  );
  const [hasRefreshedOnce, setHasRefreshedOnce] = useState(false);
  const [lastArrivedCount, setLastArrivedCount] = useState(0);
  const [turnPulse, setTurnPulse] = useState(0);
  const [arrivedIds, setArrivedIds] = useState<Set<string>>(() => new Set());
  const [arrivedColumns, setArrivedColumns] = useState<Set<NewsColumnKey>>(() => new Set());
  const [arrivedPulse, setArrivedPulse] = useState(0);
  const [swappedSlot, setSwappedSlot] = useState<{ slot: number; pulse: number } | null>(null);

  const keyRef = useRef(identityKey);
  keyRef.current = identityKey;
  const adminRef = useRef(isAdmin);
  adminRef.current = isAdmin;

  const displayedAccountRef = useRef<string | null>(initialHydrated?.identityKey ?? null);
  const feedSeqRef = useRef(0);
  const watchSeqRef = useRef(0);
  const columnsSeqRef = useRef(0);
  const pendingColumnsSaveRef = useRef<Promise<void>>(Promise.resolve());
  const seenIdsRef = useRef<Set<string>>(
    new Set(initialHydrated ? normalizeNewsItems(initialHydrated.feed.items ?? []).map((i) => i.key) : []),
  );
  const loadedOnceRef = useRef(Boolean(initialHydrated));
  const latestFeedRef = useRef<NewsFeedResponse | null>(initialHydrated?.feed ?? null);
  latestFeedRef.current = feed;
  const savedWatchRef = useRef<NewsWatch>(initialHydrated?.watch ?? EMPTY_WATCH);
  const latestWatchRef = useRef<NewsWatch>(initialHydrated?.watch ?? EMPTY_WATCH);
  latestWatchRef.current = watch;
  const savedColumnsRef = useRef<NewsColumnKey[]>(initialHydrated?.columns ?? [...DEFAULT_NEWS_COLUMNS]);
  const latestColumnsRef = useRef<NewsColumnKey[]>(initialHydrated?.columns ?? [...DEFAULT_NEWS_COLUMNS]);
  latestColumnsRef.current = columns;
  const arrivedTimersRef = useRef<Map<NewsColumnKey, number>>(new Map());

  const clearArrivedTimers = useCallback(() => {
    for (const timer of arrivedTimersRef.current.values()) window.clearTimeout(timer);
    arrivedTimersRef.current.clear();
  }, []);

  const markColumnsArrived = useCallback((cols: Iterable<NewsColumnKey>, durationMs = ARRIVED_HIGHLIGHT_MS) => {
    const added = [...cols];
    if (!added.length) return;
    setArrivedColumns((prev) => {
      const next = new Set(prev);
      for (const col of added) next.add(col);
      return next;
    });
    setArrivedPulse((n) => n + 1);
    for (const col of added) {
      const oldTimer = arrivedTimersRef.current.get(col);
      if (oldTimer !== undefined) window.clearTimeout(oldTimer);
      const timer = window.setTimeout(() => {
        arrivedTimersRef.current.delete(col);
        setArrivedColumns((prev) => {
          if (!prev.has(col)) return prev;
          const next = new Set(prev);
          next.delete(col);
          return next;
        });
      }, durationMs);
      arrivedTimersRef.current.set(col, timer);
    }
  }, []);

  const persistSnapshotToCache = useCallback(
    (accountKey: string, feedSnapshot: NewsFeedResponse | null, cols: readonly NewsColumnKey[], watchSnapshot: NewsWatch) => {
      if (!feedSnapshot || !accountKey || accountKey === "loading" || accountKey.startsWith("guest:")) return;
      writeNewsCache(
        accountKey,
        {
          updatedAt: feedSnapshot.updatedAt,
          stale: feedSnapshot.stale,
          nextSyncAt: feedSnapshot.nextSyncAt,
          columns: [...cols],
          categories: feedSnapshot.categories,
          focus: feedSnapshot.focus,
          items: feedSnapshot.items as unknown as Array<Record<string, unknown>>,
        },
        watchSnapshot,
      );
    },
    [],
  );

  const loadFeed = useCallback(
    async (options: { silent?: boolean; isRefresh?: boolean; fromCache?: boolean } = {}) => {
      const key = keyRef.current;
      const reqId = ++feedSeqRef.current;
      if (!options.silent) setStatus("loading");
      setRefreshing(true);
      try {
        const nextFeed = await fetchNews();
        if (reqId !== feedSeqRef.current || keyRef.current !== key) return;
        const now = Date.now();
        const normalized = normalizeNewsItems(nextFeed.items ?? []);
        const { categories: nextCategories, columns: nextColumns } = resolveFeedColumnsAndCategories(nextFeed);
        const parsedUpdated = nextFeed.updatedAt ? Date.parse(nextFeed.updatedAt) : NaN;
        const nextUpdatedMs = Number.isNaN(parsedUpdated) ? now : parsedUpdated;

        const shouldDiff = loadedOnceRef.current && (options.isRefresh || options.fromCache);
        if (shouldDiff) {
          const diff = detectArrivedItems(seenIdsRef.current, normalized, nextColumns);
          if (options.isRefresh || diff.count > 0) {
            setHasRefreshedOnce(true);
            setLastArrivedCount(diff.count);
            setTurnPulse((n) => n + 1);
          }
          if (diff.count > 0) {
            setArrivedIds((prev) => {
              const next = new Set(prev);
              for (const id of diff.arrivedIds) next.add(id);
              return next;
            });
            markColumnsArrived(diff.arrivedColumns);
          }
        } else {
          loadedOnceRef.current = true;
        }

        for (const item of normalized) seenIdsRef.current.add(item.key);
        displayedAccountRef.current = key;
        savedColumnsRef.current = nextColumns;
        setFeed(nextFeed);
        setCategories(nextCategories);
        setColumns(nextColumns);
        setError(null);
        setStatus("ready");
        setUpdatedAtMs(nextUpdatedMs);
        setNextRefreshAtMs(computeNextRefreshAt(nextFeed.nextSyncAt, now));
        persistSnapshotToCache(key, nextFeed, nextColumns, latestWatchRef.current);
      } catch (reason) {
        if (reqId !== feedSeqRef.current || keyRef.current !== key) return;
        if (isUnauthorized(reason)) {
          clearNewsCache();
          onUnauthorized();
          return;
        }
        if (options.silent && loadedOnceRef.current) {
          toast(errorMessage(reason, "news.loadFailedFallback"), "error");
          setNextRefreshAtMs(Date.now() + (DEMO_MODE ? DEMO_REFRESH_MS : REFRESH_INTERVAL_MS));
        } else {
          setError(reason);
          setStatus("error");
        }
      } finally {
        if (reqId === feedSeqRef.current && keyRef.current === key) {
          setRefreshing(false);
        }
      }
    },
    [markColumnsArrived, onUnauthorized, persistSnapshotToCache, toast],
  );

  const loadWatch = useCallback(async () => {
    const key = keyRef.current;
    const reqId = ++watchSeqRef.current;
    try {
      const data = await fetchNewsWatch();
      if (reqId !== watchSeqRef.current || keyRef.current !== key) return;
      const clean = normalizeWatchState(data);
      savedWatchRef.current = clean;
      setWatch(clean);
      setWatchLoaded(true);
      if (latestFeedRef.current && displayedAccountRef.current === key) {
        persistSnapshotToCache(key, latestFeedRef.current, latestColumnsRef.current, clean);
      }
    } catch (reason) {
      if (reqId !== watchSeqRef.current || keyRef.current !== key) return;
      if (isUnauthorized(reason)) {
        clearNewsCache();
        onUnauthorized();
        return;
      }
      setWatchLoaded(true);
    }
  }, [onUnauthorized, persistSnapshotToCache]);

  const loadRadar = useCallback(async () => {
    const key = keyRef.current;
    if (!adminRef.current) {
      setRadar(null);
      return;
    }
    try {
      const overview = await fetchNewsRadar();
      if (keyRef.current === key && adminRef.current) setRadar(overview);
    } catch {
      /* 非站长会返回 403 或暂不可用：保持 null，界面只认接口结果 */
      if (keyRef.current === key) setRadar(null);
    }
  }, []);

  // 会话核验完成、身份切换、登出或访客预览时严格隔离账号数据与本机缓存，绝不串号
  useEffect(() => {
    if (sessionChecking) return;

    feedSeqRef.current++;
    watchSeqRef.current++;
    columnsSeqRef.current++;
    clearArrivedTimers();

    if (!enabled || identityKey === "loading") {
      clearNewsCache();
      displayedAccountRef.current = null;
      seenIdsRef.current = new Set();
      loadedOnceRef.current = false;
      savedWatchRef.current = EMPTY_WATCH;
      savedColumnsRef.current = [...DEFAULT_NEWS_COLUMNS];
      setFeed(null);
      setRadar(null);
      setError(null);
      setWatch(EMPTY_WATCH);
      setWatchLoaded(false);
      setColumns([...DEFAULT_NEWS_COLUMNS]);
      setCategories([]);
      setRefreshing(false);
      setHasRefreshedOnce(false);
      setLastArrivedCount(0);
      setArrivedIds(new Set());
      setArrivedColumns(new Set());
      setStatus("idle");
      return;
    }

    // 已经展示了本账号的缓存时直接后台更新，不闪骨架；若账号不一致或无缓存，则清掉旧态再加载
    let hasMatchingCache = displayedAccountRef.current === identityKey && latestFeedRef.current !== null;
    if (!hasMatchingCache) {
      const matched = readNewsCache(identityKey);
      if (matched) {
        const hydratedFeed = hydrateFeedFromCache(matched);
        const { categories: cachedCategories, columns: cachedCols } = resolveFeedColumnsAndCategories(hydratedFeed);
        const cachedWatch = normalizeWatchState(matched.watch);
        const parsedUpdated = hydratedFeed.updatedAt ? Date.parse(hydratedFeed.updatedAt) : NaN;
        const normalized = normalizeNewsItems(hydratedFeed.items ?? []);
        displayedAccountRef.current = identityKey;
        seenIdsRef.current = new Set(normalized.map((i) => i.key));
        loadedOnceRef.current = true;
        savedWatchRef.current = cachedWatch;
        savedColumnsRef.current = cachedCols;
        setFeed(hydratedFeed);
        setRadar(null);
        setError(null);
        setWatch(cachedWatch);
        setWatchLoaded(true);
        setColumns(cachedCols);
        setCategories(cachedCategories);
        setUpdatedAtMs(Number.isNaN(parsedUpdated) ? matched.savedAt : parsedUpdated);
        setNextRefreshAtMs(computeNextRefreshAt(hydratedFeed.nextSyncAt, Date.now()));
        setHasRefreshedOnce(false);
        setLastArrivedCount(0);
        setArrivedIds(new Set());
        setArrivedColumns(new Set());
        setStatus("ready");
        hasMatchingCache = true;
      } else {
        displayedAccountRef.current = null;
        seenIdsRef.current = new Set();
        loadedOnceRef.current = false;
        savedWatchRef.current = EMPTY_WATCH;
        savedColumnsRef.current = [...DEFAULT_NEWS_COLUMNS];
        setFeed(null);
        setRadar(null);
        setError(null);
        setWatch(EMPTY_WATCH);
        setWatchLoaded(false);
        setColumns([...DEFAULT_NEWS_COLUMNS]);
        setCategories([]);
        setHasRefreshedOnce(false);
        setLastArrivedCount(0);
        setArrivedIds(new Set());
        setArrivedColumns(new Set());
        setStatus("loading");
      }
    }

    if (!isAdmin) setRadar(null);

    void loadFeed({ silent: hasMatchingCache, isRefresh: false, fromCache: hasMatchingCache });
    void loadWatch();
    if (isAdmin) void loadRadar();
  }, [identityKey, enabled, isAdmin, sessionChecking, clearArrivedTimers, loadFeed, loadWatch, loadRadar]);

  useEffect(() => () => clearArrivedTimers(), [clearArrivedTimers]);

  const persistWatch = useCallback(
    (next: NewsWatch, rollbackTo: NewsWatch) => {
      const key = keyRef.current;
      const reqId = ++watchSeqRef.current;
      setWatch(next);
      if (latestFeedRef.current && displayedAccountRef.current === key) {
        persistSnapshotToCache(key, latestFeedRef.current, latestColumnsRef.current, next);
      }
      void saveNewsWatch(next)
        .then((confirmed) => {
          if (reqId !== watchSeqRef.current || keyRef.current !== key) return;
          const clean = normalizeWatchState(confirmed);
          savedWatchRef.current = clean;
          setWatch(clean);
          if (latestFeedRef.current && displayedAccountRef.current === key) {
            persistSnapshotToCache(key, latestFeedRef.current, latestColumnsRef.current, clean);
          }
        })
        .catch((reason) => {
          if (reqId !== watchSeqRef.current || keyRef.current !== key) return;
          if (isUnauthorized(reason)) {
            clearNewsCache();
            onUnauthorized();
            return;
          }
          setWatch(rollbackTo);
          if (latestFeedRef.current && displayedAccountRef.current === key) {
            persistSnapshotToCache(key, latestFeedRef.current, latestColumnsRef.current, rollbackTo);
          }
          toast(errorMessage(reason, "news.watchSaveFailed"), "error");
        });
    },
    [onUnauthorized, persistSnapshotToCache, toast],
  );

  const toggleWatch = useCallback(
    (word: string) => {
      const current = latestWatchRef.current;
      const rollback = savedWatchRef.current;
      const res = toggleWatchWord(current, word);
      if (!res.ok) {
        toast(t("news.watchMaxSelected"), "error");
        return;
      }
      persistWatch(res.next, rollback);
    },
    [persistWatch, t, toast],
  );

  const addWatch = useCallback(
    (rawInput: string): boolean => {
      const current = latestWatchRef.current;
      const rollback = savedWatchRef.current;
      const res = addCustomWatchWord(current, rawInput);
      if (!res.ok) {
        if (res.reason === "too-long") toast(t("news.watchTooLong"), "error");
        else if (res.reason === "max-custom") toast(t("news.watchMaxCustom"), "error");
        else if (res.reason === "max-selected") toast(t("news.watchMaxSelected"), "error");
        return false;
      }
      persistWatch(res.next, rollback);
      return true;
    },
    [persistWatch, t, toast],
  );

  const persistColumns = useCallback(
    (next: NewsColumnKey[], highlightSlot: number | null) => {
      const key = keyRef.current;
      const rollback = savedColumnsRef.current;
      const reqId = ++columnsSeqRef.current;
      setColumns(next);
      if (highlightSlot !== null) {
        setSwappedSlot((prev) => ({ slot: highlightSlot, pulse: (prev?.pulse ?? 0) + 1 }));
        markColumnsArrived([next[highlightSlot]], SWAP_HIGHLIGHT_MS);
      }
      if (latestFeedRef.current && displayedAccountRef.current === key) {
        persistSnapshotToCache(key, latestFeedRef.current, next, latestWatchRef.current);
      }
      const task = saveNewsColumns(next)
        .then((confirmed) => {
          if (reqId !== columnsSeqRef.current || keyRef.current !== key) return;
          const allowedFine = new Set(categories.map((c) => c.key));
          const resolved = resolveNewsColumns(confirmed.columns, allowedFine);
          savedColumnsRef.current = resolved;
          setColumns(resolved);
          if (latestFeedRef.current && displayedAccountRef.current === key) {
            persistSnapshotToCache(key, latestFeedRef.current, resolved, latestWatchRef.current);
          }
        })
        .catch((reason) => {
          if (reqId !== columnsSeqRef.current || keyRef.current !== key) return;
          if (isUnauthorized(reason)) {
            clearNewsCache();
            onUnauthorized();
            return;
          }
          setColumns(rollback);
          if (latestFeedRef.current && displayedAccountRef.current === key) {
            persistSnapshotToCache(key, latestFeedRef.current, rollback, latestWatchRef.current);
          }
          toast(errorMessage(reason, "news.columnsSaveFailed"), "error");
        });
      pendingColumnsSaveRef.current = task;
    },
    [categories, markColumnsArrived, onUnauthorized, persistSnapshotToCache, toast],
  );

  const selectColumn = useCallback(
    (slotIndex: number, targetKey: NewsColumnKey): boolean => {
      const current = latestColumnsRef.current;
      if (slotIndex < 0 || slotIndex >= current.length || current[slotIndex] === targetKey) {
        return false;
      }
      const next = chooseColumnSlot(current, slotIndex, targetKey);
      persistColumns(next, slotIndex);
      return true;
    },
    [persistColumns],
  );

  const resetColumns = useCallback((): boolean => {
    const current = latestColumnsRef.current;
    if (isDefaultColumns(current)) return false;
    persistColumns([...DEFAULT_NEWS_COLUMNS], null);
    return true;
  }, [persistColumns]);

  const waitForColumnsSync = useCallback(async () => {
    await pendingColumnsSaveRef.current;
  }, []);

  const refresh = useCallback(
    async (options: { silent?: boolean } = {}) => {
      if (!enabled || sessionChecking || keyRef.current === "loading") return;
      await loadFeed({ silent: options.silent ?? loadedOnceRef.current, isRefresh: loadedOnceRef.current });
      if (adminRef.current) void loadRadar();
    },
    [enabled, sessionChecking, loadFeed, loadRadar],
  );

  const items = useMemo(() => (feed ? normalizeNewsItems(feed.items ?? []) : []), [feed]);
  const focusItems = useMemo(() => (feed ? selectFocusItems(items, feed.focus ?? []) : []), [feed, items]);
  const leadArts = useMemo(() => assignLeadArts(focusItems), [focusItems]);

  return {
    status,
    error,
    feed,
    radar: isAdmin ? (radar ?? feed?.radar ?? null) : null,
    items,
    focusItems,
    leadArts,
    columns,
    categories,
    watch,
    watchLoaded,
    refreshing,
    updatedAtMs,
    nextRefreshAtMs,
    hasRefreshedOnce,
    lastArrivedCount,
    turnPulse,
    arrivedIds,
    arrivedColumns,
    arrivedPulse,
    swappedSlot,
    refresh,
    toggleWatch,
    addWatch,
    selectColumn,
    resetColumns,
    waitForColumnsSync,
  };
}
