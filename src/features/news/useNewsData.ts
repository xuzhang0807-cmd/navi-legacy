import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DEMO_MODE, errorMessage, isUnauthorized } from "@/shared/api/http";
import { useI18n } from "@/shared/i18n";
import { useToast } from "@/shared/ui/Toast";
import { fetchNews, fetchNewsRadar, fetchNewsWatch, saveNewsWatch } from "./api";
import {
  ARRIVED_HIGHLIGHT_MS,
  REFRESH_INTERVAL_MS,
  addCustomWatchWord,
  assignLeadArts,
  detectArrivedItems,
  normalizeNewsItems,
  normalizeWatchState,
  selectFocusItems,
  toggleWatchWord,
  type NormalizedNewsItem,
} from "./model";
import type { NewsArtKey, NewsFeedResponse, NewsRadarDirectory, NewsSectionKey, NewsWatch } from "./types";

export type NewsLoadStatus = "idle" | "loading" | "ready" | "error";

export type NewsDataState = {
  status: NewsLoadStatus;
  error: unknown;
  feed: NewsFeedResponse | null;
  radar: NewsRadarDirectory | null;
  items: NormalizedNewsItem[];
  focusItems: NormalizedNewsItem[];
  leadArts: Map<string, NewsArtKey>;
  watch: NewsWatch;
  watchLoaded: boolean;
  refreshing: boolean;
  updatedAtMs: number;
  nextRefreshAtMs: number;
  hasRefreshedOnce: boolean;
  lastArrivedCount: number;
  turnPulse: number;
  arrivedIds: Set<string>;
  arrivedSections: Set<NewsSectionKey>;
  arrivedPulse: number;
  refresh: (options?: { silent?: boolean }) => Promise<void>;
  toggleWatch: (word: string) => void;
  addWatch: (rawInput: string) => boolean;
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

export function useNewsData(
  identityKey: string,
  enabled: boolean,
  onUnauthorized: () => void,
): NewsDataState {
  const { t } = useI18n();
  const toast = useToast();

  const [status, setStatus] = useState<NewsLoadStatus>(enabled ? "loading" : "idle");
  const [error, setError] = useState<unknown>(null);
  const [feed, setFeed] = useState<NewsFeedResponse | null>(null);
  const [radar, setRadar] = useState<NewsRadarDirectory | null>(null);
  const [watch, setWatch] = useState<NewsWatch>(EMPTY_WATCH);
  const [watchLoaded, setWatchLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [updatedAtMs, setUpdatedAtMs] = useState(0);
  const [nextRefreshAtMs, setNextRefreshAtMs] = useState(() => Date.now() + (DEMO_MODE ? DEMO_REFRESH_MS : REFRESH_INTERVAL_MS));
  const [hasRefreshedOnce, setHasRefreshedOnce] = useState(false);
  const [lastArrivedCount, setLastArrivedCount] = useState(0);
  const [turnPulse, setTurnPulse] = useState(0);
  const [arrivedIds, setArrivedIds] = useState<Set<string>>(() => new Set());
  const [arrivedSections, setArrivedSections] = useState<Set<NewsSectionKey>>(() => new Set());
  const [arrivedPulse, setArrivedPulse] = useState(0);

  const keyRef = useRef(identityKey);
  keyRef.current = identityKey;
  const feedSeqRef = useRef(0);
  const watchSeqRef = useRef(0);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const loadedOnceRef = useRef(false);
  const savedWatchRef = useRef<NewsWatch>(EMPTY_WATCH);
  const latestWatchRef = useRef<NewsWatch>(EMPTY_WATCH);
  latestWatchRef.current = watch;
  const arrivedTimersRef = useRef<Map<NewsSectionKey, number>>(new Map());

  const clearArrivedTimers = useCallback(() => {
    for (const timer of arrivedTimersRef.current.values()) window.clearTimeout(timer);
    arrivedTimersRef.current.clear();
  }, []);

  const markSectionArrived = useCallback((sections: Iterable<NewsSectionKey>) => {
    const added = [...sections];
    if (!added.length) return;
    setArrivedSections((prev) => {
      const next = new Set(prev);
      for (const sec of added) next.add(sec);
      return next;
    });
    setArrivedPulse((n) => n + 1);
    for (const sec of added) {
      const oldTimer = arrivedTimersRef.current.get(sec);
      if (oldTimer !== undefined) window.clearTimeout(oldTimer);
      const timer = window.setTimeout(() => {
        arrivedTimersRef.current.delete(sec);
        setArrivedSections((prev) => {
          if (!prev.has(sec)) return prev;
          const next = new Set(prev);
          next.delete(sec);
          return next;
        });
      }, ARRIVED_HIGHLIGHT_MS);
      arrivedTimersRef.current.set(sec, timer);
    }
  }, []);

  const loadFeed = useCallback(async (options: { silent?: boolean; isRefresh?: boolean } = {}) => {
    const key = keyRef.current;
    const reqId = ++feedSeqRef.current;
    if (!options.silent) setStatus("loading");
    setRefreshing(true);
    try {
      const nextFeed = await fetchNews();
      if (reqId !== feedSeqRef.current || keyRef.current !== key) return;
      const now = Date.now();
      const normalized = normalizeNewsItems(nextFeed.items ?? []);
      const parsedUpdated = nextFeed.updatedAt ? Date.parse(nextFeed.updatedAt) : NaN;
      const nextUpdatedMs = Number.isNaN(parsedUpdated) ? now : parsedUpdated;

      if (loadedOnceRef.current && options.isRefresh) {
        const diff = detectArrivedItems(seenIdsRef.current, normalized);
        setHasRefreshedOnce(true);
        setLastArrivedCount(diff.count);
        setTurnPulse((n) => n + 1);
        if (diff.count > 0) {
          setArrivedIds((prev) => {
            const next = new Set(prev);
            for (const id of diff.arrivedIds) next.add(id);
            return next;
          });
          markSectionArrived(diff.arrivedSections);
        }
      } else {
        loadedOnceRef.current = true;
      }

      for (const item of normalized) seenIdsRef.current.add(item.key);
      setFeed(nextFeed);
      setError(null);
      setStatus("ready");
      setUpdatedAtMs(nextUpdatedMs);
      setNextRefreshAtMs(computeNextRefreshAt(nextFeed.nextSyncAt, now));
    } catch (reason) {
      if (reqId !== feedSeqRef.current || keyRef.current !== key) return;
      if (isUnauthorized(reason)) {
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
  }, [markSectionArrived, onUnauthorized, toast]);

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
    } catch (reason) {
      if (reqId !== watchSeqRef.current || keyRef.current !== key) return;
      if (isUnauthorized(reason)) {
        onUnauthorized();
        return;
      }
      setWatchLoaded(true);
    }
  }, [onUnauthorized]);

  const loadRadar = useCallback(async () => {
    const key = keyRef.current;
    try {
      const overview = await fetchNewsRadar();
      if (keyRef.current === key) setRadar(overview);
    } catch {
      /* 雷达总览为增强信息，失败时回退默认分类目录 */
    }
  }, []);

  // 身份变化或登出/访客预览时立即清空上一账号的数据和关注项，杜绝串号
  useEffect(() => {
    feedSeqRef.current++;
    watchSeqRef.current++;
    clearArrivedTimers();
    seenIdsRef.current = new Set();
    loadedOnceRef.current = false;
    savedWatchRef.current = EMPTY_WATCH;
    setFeed(null);
    setRadar(null);
    setError(null);
    setWatch(EMPTY_WATCH);
    setWatchLoaded(false);
    setRefreshing(false);
    setHasRefreshedOnce(false);
    setLastArrivedCount(0);
    setArrivedIds(new Set());
    setArrivedSections(new Set());

    if (!enabled || identityKey === "loading") {
      setStatus("idle");
      return;
    }

    setStatus("loading");
    void loadFeed({ silent: false, isRefresh: false });
    void loadWatch();
    void loadRadar();
  }, [identityKey, enabled, clearArrivedTimers, loadFeed, loadWatch, loadRadar]);

  useEffect(() => () => clearArrivedTimers(), [clearArrivedTimers]);

  const persistWatch = useCallback(
    (next: NewsWatch, rollbackTo: NewsWatch) => {
      const key = keyRef.current;
      const reqId = ++watchSeqRef.current;
      setWatch(next);
      void saveNewsWatch(next)
        .then((confirmed) => {
          if (reqId !== watchSeqRef.current || keyRef.current !== key) return;
          const clean = normalizeWatchState(confirmed);
          savedWatchRef.current = clean;
          setWatch(clean);
        })
        .catch((reason) => {
          if (reqId !== watchSeqRef.current || keyRef.current !== key) return;
          if (isUnauthorized(reason)) {
            onUnauthorized();
            return;
          }
          setWatch(rollbackTo);
          toast(errorMessage(reason, "news.watchSaveFailed"), "error");
        });
    },
    [onUnauthorized, toast],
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

  const refresh = useCallback(
    async (options: { silent?: boolean } = {}) => {
      if (!enabled || keyRef.current === "loading") return;
      await loadFeed({ silent: options.silent ?? loadedOnceRef.current, isRefresh: loadedOnceRef.current });
    },
    [enabled, loadFeed],
  );

  const items = useMemo(() => (feed ? normalizeNewsItems(feed.items ?? []) : []), [feed]);
  const focusItems = useMemo(() => (feed ? selectFocusItems(items, feed.focus ?? []) : []), [feed, items]);
  const leadArts = useMemo(() => assignLeadArts(focusItems), [focusItems]);

  return {
    status,
    error,
    feed,
    radar: radar ?? feed?.radar ?? null,
    items,
    focusItems,
    leadArts,
    watch,
    watchLoaded,
    refreshing,
    updatedAtMs,
    nextRefreshAtMs,
    hasRefreshedOnce,
    lastArrivedCount,
    turnPulse,
    arrivedIds,
    arrivedSections,
    arrivedPulse,
    refresh,
    toggleWatch,
    addWatch,
  };
}
