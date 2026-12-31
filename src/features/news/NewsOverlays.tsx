import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { RotateCw, Save, Search } from "lucide-react";
import { isUnauthorized, localizeError } from "@/shared/api/http";
import { useI18n, type Locale, type Translator } from "@/shared/i18n";
import { Overlay } from "@/shared/ui/Overlay";
import { useToast } from "@/shared/ui/Toast";
import { fetchNewsList, fetchNewsRadar, fetchNewsSettings, saveNewsSettings } from "./api";
import { buildCategoryLabelMap, resolveColumnLabel } from "./labels";
import {
  DEFAULT_NEWS_COLUMNS,
  DEFAULT_RADAR_GROUPS,
  KNOWN_BLOCK_CATEGORIES,
  NEW_BADGE_MS,
  belongsToColumn,
  buildRadarCategoryUrl,
  countItemsForOption,
  findItemHits,
  fineCategoryKey,
  fineColumnKey,
  formatNewsDue,
  formatNewsWhen,
  isSameDay,
  normalizeNewsItems,
  ownerColumnOf,
  parseTokenList,
  safeHttpUrl,
  type NormalizedNewsItem,
} from "./model";
import type {
  NewsCategoryOption,
  NewsColumnKey,
  NewsRadarDirectory,
  NewsSettings,
} from "./types";

/** 普通实心/空心红心 SVG（与定稿 #i-heart 一致，无常驻动画与波纹） */
export function HeartIcon({ className = "news-heart" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 20.6 4.2 13C1.9 10.7 2 7 4.3 5a5.2 5.2 0 0 1 7.7.9A5.2 5.2 0 0 1 19.7 5c2.3 2 2.4 5.7.1 8z" />
    </svg>
  );
}

/** 命中词划线并在末尾绑定实心红心（纯文本节点渲染，不解析 HTML） */
function HighlightedText({
  text,
  hits,
  markHeart = true,
  hitSrText,
}: {
  text: string;
  hits: readonly string[];
  markHeart?: boolean;
  hitSrText?: string;
}) {
  const tokens: Array<{ text: string; hit: boolean }> = [];
  let rest = text;
  while (rest) {
    let at = -1;
    let word = "";
    const lower = rest.toLowerCase();
    for (const w of hits) {
      const k = lower.indexOf(w.toLowerCase());
      if (k >= 0 && (at < 0 || k < at)) {
        at = k;
        word = w;
      }
    }
    if (at < 0) {
      tokens.push({ text: rest, hit: false });
      break;
    }
    if (at > 0) tokens.push({ text: rest.slice(0, at), hit: false });
    tokens.push({ text: rest.slice(at, at + word.length), hit: true });
    rest = rest.slice(at + word.length);
  }

  if (!hits.length || !markHeart) {
    return (
      <>
        {tokens.map((tok, i) =>
          tok.hit ? <span key={i} className="news-hit">{tok.text}</span> : tok.text,
        )}
      </>
    );
  }

  const last = tokens[tokens.length - 1];
  let headTokens = tokens;
  let tailNode: ReactNode = null;
  if (last && last.text) {
    const chars = [...last.text];
    const lastChar = chars.pop() ?? "";
    const prefix = chars.join("");
    headTokens = [
      ...tokens.slice(0, -1),
      ...(prefix ? [{ text: prefix, hit: last.hit }] : []),
    ];
    tailNode = (
      <span className="news-tail">
        {last.hit ? <span className="news-hit">{lastChar}</span> : lastChar}
        <HeartIcon />
      </span>
    );
  } else {
    tailNode = (
      <span className="news-tail">
        <HeartIcon />
      </span>
    );
  }

  return (
    <>
      {headTokens.map((tok, i) =>
        tok.hit ? <span key={i} className="news-hit">{tok.text}</span> : tok.text,
      )}
      {tailNode}
      {hitSrText && <span className="sr-only">{hitSrText}</span>}
    </>
  );
}

function ItemMetaRow({
  item,
  arrivedIds,
  locale,
  t,
  full,
}: {
  item: NormalizedNewsItem;
  arrivedIds: ReadonlySet<string>;
  locale: Locale;
  t: Translator;
  full?: boolean;
}) {
  const now = Date.now();
  const isNew = arrivedIds.has(item.key) || (item.at > 0 && now - item.at < NEW_BADGE_MS);
  const due = formatNewsDue(item.dueAt, locale);
  const cond = full && item.section === "free"
    ? item.obtain === "free"
      ? t("news.obtainFree")
      : item.obtain === "conditional"
        ? t("news.obtainConditional")
        : ""
    : "";

  return (
    <p className="news-meta">
      {isNew && <span className="news-new">{t("news.justArrived")}</span>}
      {item.at > 0 && <time>{formatNewsWhen(item.at, locale, now)}</time>}
      {item.displaySource && <span>{item.displaySource}</span>}
      {due && <span className="news-due">{due}</span>}
      {cond && <span>{cond}</span>}
    </p>
  );
}

export function NewsColumnPickerOverlay({
  slotIndex,
  columns,
  categories,
  items,
  onSelect,
  onReset,
  onClose,
}: {
  slotIndex: number;
  columns: readonly NewsColumnKey[];
  categories: readonly NewsCategoryOption[];
  items: readonly NormalizedNewsItem[];
  onSelect: (slotIndex: number, targetKey: NewsColumnKey) => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const { locale, t } = useI18n();
  const categoryLabels = useMemo(() => buildCategoryLabelMap(categories), [categories]);

  const counts = useMemo(() => {
    const map = new Map<NewsColumnKey, number>();
    for (const base of DEFAULT_NEWS_COLUMNS) {
      map.set(base, countItemsForOption(items, base));
    }
    for (const cat of categories) {
      const key = fineColumnKey(cat.key);
      map.set(key, countItemsForOption(items, key));
    }
    return map;
  }, [categories, items]);

  const sortedFine = useMemo(() => {
    return [...categories].sort((a, b) => {
      const diff = (counts.get(fineColumnKey(b.key)) ?? 0) - (counts.get(fineColumnKey(a.key)) ?? 0);
      return diff;
    });
  }, [categories, counts]);

  const renderOption = (key: NewsColumnKey) => {
    const label = resolveColumnLabel(key, categoryLabels, locale, t);
    const usedIndex = columns.indexOf(key);
    const count = counts.get(key) ?? 0;
    const isCurrent = usedIndex === slotIndex;
    const countLabel = count > 0 ? t("news.pickerCount", count) : t("news.pickerEmptyToday");
    const statusText = isCurrent
      ? `${t("news.pickerCurrentSlot")} · ${countLabel}`
      : usedIndex >= 0
        ? `${t("news.pickerInOtherSlot", usedIndex + 1)} · ${countLabel}`
        : countLabel;

    return (
      <button
        key={key}
        type="button"
        className="news-pick"
        aria-pressed={isCurrent}
        data-autofocus={isCurrent ? "" : undefined}
        onClick={() => {
          if (isCurrent) {
            onClose();
            return;
          }
          onSelect(slotIndex, key);
          onClose();
        }}
      >
        <b>{label}</b>
        <span>{statusText}</span>
      </button>
    );
  };

  return (
    <Overlay
      className="news-overlay is-wide"
      title={t("news.pickerTitle", slotIndex + 1)}
      onClose={onClose}
      footer={
        <>
          <span className="news-hint">{t("news.pickerFootHint")}</span>
          <button
            className="news-quiet"
            type="button"
            onClick={() => {
              onReset();
              onClose();
            }}
          >
            {t("news.pickerReset")}
          </button>
        </>
      }
    >
      <div className="news-radar-groups">
        <section className="news-rg">
          <h3>{t("news.pickerSectionsHeading")}</h3>
          <div className="news-rg-list">{DEFAULT_NEWS_COLUMNS.map((key) => renderOption(key))}</div>
        </section>

        {sortedFine.length > 0 && (
          <section className="news-rg">
            <h3>{t("news.pickerCategoriesHeading")}</h3>
            <div className="news-rg-list">
              {sortedFine.map((cat) => renderOption(fineColumnKey(cat.key)))}
            </div>
          </section>
        )}
      </div>
    </Overlay>
  );
}

export function NewsReaderOverlay({
  item,
  backColumn,
  columns,
  categories,
  watchSet,
  arrivedIds,
  onClose,
  onBackToColumn,
}: {
  item: NormalizedNewsItem;
  backColumn: NewsColumnKey;
  columns: readonly NewsColumnKey[];
  categories: readonly NewsCategoryOption[];
  watchSet: ReadonlySet<string>;
  arrivedIds: ReadonlySet<string>;
  onClose: () => void;
  onBackToColumn: (column: NewsColumnKey) => void;
}) {
  const { locale, t } = useI18n();
  const categoryLabels = useMemo(() => buildCategoryLabelMap(categories), [categories]);
  const hits = useMemo(() => findItemHits(item, watchSet), [item, watchSet]);
  const homeCol = useMemo(() => ownerColumnOf(item, columns), [item, columns]);
  const headLabel = resolveColumnLabel(homeCol, categoryLabels, locale, t);
  const backLabel = resolveColumnLabel(backColumn, categoryLabels, locale, t);
  const hitSr = hits.length ? t("news.watchHitSr", hits.join(locale === "zh" ? "、" : ", ")) : undefined;

  return (
    <Overlay
      className="news-overlay"
      title={headLabel}
      onClose={onClose}
      footer={
        <>
          {item.safeUrl ? (
            <a className="news-go" href={item.safeUrl} target="_blank" rel="noreferrer noopener" data-autofocus>
              {t("news.openOriginal")}
            </a>
          ) : (
            <span />
          )}
          <button className="news-quiet" type="button" onClick={() => onBackToColumn(backColumn)}>
            {t("news.backToSection", backLabel)}
          </button>
        </>
      }
    >
      <div className="news-reader">
        <h2>
          <HighlightedText text={item.text} hits={hits} markHeart hitSrText={hitSr} />
        </h2>
        <ItemMetaRow item={item} arrivedIds={arrivedIds} locale={locale} t={t} full />
        {item.note && <p className="news-note">{item.note}</p>}
        {item.summary && <p className="news-text">{item.summary}</p>}
      </div>
    </Overlay>
  );
}

export function NewsSectionOverlay({
  column,
  columns,
  categories,
  items,
  watchSet,
  readIds,
  arrivedIds,
  radarUrl,
  hasRadar,
  waitForColumnsSync,
  onSwitchColumn,
  onOpenItem,
  onOpenRadar,
  onUnauthorized,
  onClose,
}: {
  column: NewsColumnKey;
  columns: readonly NewsColumnKey[];
  categories: readonly NewsCategoryOption[];
  items: readonly NormalizedNewsItem[];
  watchSet: ReadonlySet<string>;
  readIds: ReadonlySet<string>;
  arrivedIds: ReadonlySet<string>;
  radarUrl: string | null;
  hasRadar: boolean;
  waitForColumnsSync: () => Promise<void>;
  onSwitchColumn: (col: NewsColumnKey) => void;
  onOpenItem: (item: NormalizedNewsItem, fromColumn: NewsColumnKey) => void;
  onOpenRadar: () => void;
  onUnauthorized: () => void;
  onClose: () => void;
}) {
  const { locale, t } = useI18n();
  const categoryLabels = useMemo(() => buildCategoryLabelMap(categories), [categories]);
  const safeRadar = hasRadar ? safeHttpUrl(radarUrl) : null;
  const fineCat = fineCategoryKey(column);
  const radarAllHref = safeRadar ? buildRadarCategoryUrl(safeRadar, fineCat ?? undefined) : null;

  const tabKeys = useMemo<NewsColumnKey[]>(() => {
    const out = [...columns];
    if (!out.includes(column)) out.push(column);
    return out;
  }, [columns, column]);

  const byColumn = useMemo(() => {
    const map = new Map<NewsColumnKey, NormalizedNewsItem[]>();
    for (const key of tabKeys) {
      map.set(key, items.filter((item) => belongsToColumn(item, key, columns)));
    }
    return map;
  }, [items, columns, tabKeys]);

  const initialList = byColumn.get(column) ?? [];
  const [listItems, setListItems] = useState<NormalizedNewsItem[]>(initialList);
  const [totalCount, setTotalCount] = useState<number>(initialList.length);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [fetchedOnce, setFetchedOnce] = useState(false);
  const reqSeqRef = useRef(0);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const loadPage = useCallback(
    async (targetColumn: NewsColumnKey, before: string | null, append: boolean) => {
      const seq = ++reqSeqRef.current;
      setLoadingMore(true);
      setLoadError(null);
      try {
        await waitForColumnsSync();
        if (seq !== reqSeqRef.current) return;
        const res = await fetchNewsList(targetColumn, before, 50);
        if (seq !== reqSeqRef.current) return;
        const pageItems = normalizeNewsItems(res.items ?? []);
        setListItems((prev) => {
          if (!append) return pageItems;
          const seen = new Set(prev.map((i) => i.key));
          const merged = [...prev];
          for (const item of pageItems) {
            if (!seen.has(item.key)) {
              seen.add(item.key);
              merged.push(item);
            }
          }
          return merged;
        });
        setTotalCount(typeof res.total === "number" ? res.total : pageItems.length);
        setNextCursor(res.next ?? null);
        setFetchedOnce(true);
      } catch (reason) {
        if (seq !== reqSeqRef.current) return;
        if (isUnauthorized(reason)) {
          onUnauthorized();
          onClose();
          return;
        }
        setLoadError(reason);
      } finally {
        if (seq === reqSeqRef.current) setLoadingMore(false);
      }
    },
    [onClose, onUnauthorized, waitForColumnsSync],
  );

  useEffect(() => {
    const fallback = byColumn.get(column) ?? [];
    setListItems(fallback);
    setTotalCount(fallback.length);
    setNextCursor(null);
    setLoadError(null);
    setFetchedOnce(false);
    void loadPage(column, null, false);
  }, [column, byColumn, loadPage]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !nextCursor || loadingMore || loadError || typeof IntersectionObserver === "undefined") return;
    const scrollRoot = sentinel.closest(".overlay-body");
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          void loadPage(column, nextCursor, true);
        }
      },
      { root: scrollRoot, rootMargin: "200px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [column, nextCursor, loadingMore, loadError, loadPage]);

  const colLabel = resolveColumnLabel(column, categoryLabels, locale, t);
  const now = Date.now();

  const grouped: Array<{ day: string; entries: NormalizedNewsItem[] }> = [];
  for (const item of listItems) {
    const day = isSameDay(item.at, now)
      ? t("news.dayToday")
      : isSameDay(item.at, now - 86_400_000)
        ? t("news.dayYesterday")
        : t("news.dayEarlier");
    const last = grouped[grouped.length - 1];
    if (!last || last.day !== day) grouped.push({ day, entries: [item] });
    else last.entries.push(item);
  }

  return (
    <Overlay
      className="news-overlay is-wide"
      title={fetchedOnce ? t("news.sectionRecentTitle", colLabel, totalCount) : t("news.sectionAllTitle", colLabel, initialList.length)}
      onClose={onClose}
      footer={
        hasRadar ? (
          <>
            {radarAllHref ? (
              <a className="news-go" href={radarAllHref} target="_blank" rel="noreferrer noopener">
                {t("news.radarMore")}
              </a>
            ) : (
              <span />
            )}
            <button className="news-quiet" type="button" onClick={onOpenRadar}>
              {t("news.radarAllCategories")}
            </button>
          </>
        ) : (
          <span className="news-hint">{t("news.sectionEndHint")}</span>
        )
      }
    >
      <div className="news-tabs" role="group" aria-label={t("news.switchSectionAria")}>
        {tabKeys.map((tabKey) => {
          const active = tabKey === column;
          const count = byColumn.get(tabKey)?.length ?? 0;
          return (
            <button
              key={tabKey}
              type="button"
              aria-pressed={active}
              data-autofocus={active ? "" : undefined}
              onClick={() => onSwitchColumn(tabKey)}
            >
              {resolveColumnLabel(tabKey, categoryLabels, locale, t)}
              <i>{count}</i>
            </button>
          );
        })}
      </div>

      {listItems.length === 0 && !loadingMore ? (
        <p className="news-overlay-empty">{t("news.columnEmpty")}</p>
      ) : (
        <>
          <ul className="news-all">
            {grouped.map((group) => (
              <SectionDayGroup
                key={group.day}
                day={group.day}
                entries={group.entries}
                column={column}
                watchSet={watchSet}
                readIds={readIds}
                arrivedIds={arrivedIds}
                locale={locale}
                t={t}
                onOpenItem={onOpenItem}
              />
            ))}
          </ul>

          <div className="news-list-status" ref={sentinelRef}>
            {loadingMore ? (
              <span className="news-hint" role="status">{t("news.listLoadingMore")}</span>
            ) : loadError ? (
              <div className="news-list-error" role="alert">
                <span>{t("news.listLoadMoreFailed")}</span>
                <button
                  className="news-quiet"
                  type="button"
                  onClick={() => void loadPage(column, nextCursor, Boolean(nextCursor))}
                >
                  {t("common.retry")}
                </button>
              </div>
            ) : nextCursor ? (
              <button
                className="news-quiet"
                type="button"
                onClick={() => void loadPage(column, nextCursor, true)}
              >
                {t("news.listLoadMore")}
              </button>
            ) : fetchedOnce && listItems.length > 0 ? (
              <span className="news-hint">{t("news.listLoadedAll")}</span>
            ) : null}
          </div>
        </>
      )}
    </Overlay>
  );
}

function SectionDayGroup({
  day,
  entries,
  column,
  watchSet,
  readIds,
  arrivedIds,
  locale,
  t,
  onOpenItem,
}: {
  day: string;
  entries: readonly NormalizedNewsItem[];
  column: NewsColumnKey;
  watchSet: ReadonlySet<string>;
  readIds: ReadonlySet<string>;
  arrivedIds: ReadonlySet<string>;
  locale: Locale;
  t: Translator;
  onOpenItem: (item: NormalizedNewsItem, fromColumn: NewsColumnKey) => void;
}) {
  return (
    <>
      <li className="news-day">{day}</li>
      {entries.map((item) => {
        const hits = findItemHits(item, watchSet);
        const hitSr = hits.length ? t("news.watchHitSr", hits.join(locale === "zh" ? "、" : ", ")) : undefined;
        const href = item.safeUrl ?? "#";
        return (
          <li key={item.key}>
            <a
              className={`news-item${readIds.has(item.key) ? " is-read" : ""}`}
              href={href}
              target={item.safeUrl ? "_blank" : undefined}
              rel={item.safeUrl ? "noreferrer noopener" : undefined}
              onClick={(event) => {
                if (item.safeUrl && (event.metaKey || event.ctrlKey || event.shiftKey)) return;
                event.preventDefault();
                onOpenItem(item, column);
              }}
            >
              <h3>
                <HighlightedText text={item.text} hits={hits} markHeart hitSrText={hitSr} />
              </h3>
              {item.note && (
                <p className="news-note">
                  <HighlightedText text={item.note} hits={hits} markHeart={false} />
                </p>
              )}
              <ItemMetaRow item={item} arrivedIds={arrivedIds} locale={locale} t={t} full />
            </a>
          </li>
        );
      })}
    </>
  );
}

export function NewsRadarOverlay({
  radarUrl,
  radar,
  onClose,
}: {
  radarUrl: string | null;
  radar?: NewsRadarDirectory | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const safeRadar = safeHttpUrl(radarUrl);
  const radarAllHref = safeRadar ? buildRadarCategoryUrl(safeRadar) : null;
  const groups = radar?.groups?.length ? radar.groups : DEFAULT_RADAR_GROUPS;
  const hasCounts = typeof radar?.total === "number" && radar.total > 0;
  const hasAnyLink = Boolean(
    radarAllHref
    || groups.some((g) => (g.categories ?? g.cats ?? []).some((c) => Boolean(safeHttpUrl(c.url)))),
  );
  const title = hasCounts ? t("news.radarDialogTitle", radar!.total!) : t("news.radarDialogPlainTitle");
  const hint = hasCounts
    ? hasAnyLink
      ? t("news.radarHint")
      : t("news.radarStatsOnlyHint")
    : t("news.radarPlainHint");

  return (
    <Overlay
      className="news-overlay is-wide"
      title={title}
      onClose={onClose}
      footer={
        <>
          {radarAllHref ? (
            <a className="news-go" href={radarAllHref} target="_blank" rel="noreferrer noopener" data-autofocus>
              {t("news.radarOpen")}
            </a>
          ) : (
            <span />
          )}
          <span className="news-hint">{hint}</span>
        </>
      }
    >
      <div className="news-radar-groups">
        {groups.map((group) => {
          const list = group.categories ?? group.cats ?? [];
          const sorted = [...list].sort((a, b) => (b.count ?? b.n ?? 0) - (a.count ?? a.n ?? 0));
          return (
            <section key={group.key ?? group.label} className="news-rg">
              <h3>{group.label}</h3>
              <div className="news-rg-list">
                {sorted.map((cat) => {
                  const href =
                    cat.url === null
                      ? null
                      : safeHttpUrl(cat.url) ?? (safeRadar ? buildRadarCategoryUrl(safeRadar, cat.key) : null);
                  const num = typeof cat.count === "number" ? cat.count : cat.n;
                  if (!href) {
                    return (
                      <div key={cat.key} className="news-rg-cat is-static">
                        <b>{cat.label}</b>
                        {typeof num === "number" && <span>{num}</span>}
                      </div>
                    );
                  }
                  return (
                    <a key={cat.key} className="news-rg-cat" href={href} target="_blank" rel="noreferrer noopener">
                      <b>{cat.label}</b>
                      {typeof num === "number" && <span>{num}</span>}
                    </a>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </Overlay>
  );
}

type SettingsDraft = {
  enabledSources: string[];
  minQuality: number;
  blockWordsText: string;
  blockCategories: string[];
  extraCategoriesText: string;
};

function extractRadarCategories(radar: NewsRadarDirectory | null | undefined): {
  keys: string[];
  labels: Map<string, string>;
} {
  const labels = new Map<string, string>();
  const keys: string[] = [];
  if (radar?.groups?.length) {
    for (const group of radar.groups) {
      for (const cat of group.categories ?? group.cats ?? []) {
        if (!cat?.key) continue;
        if (!labels.has(cat.key)) keys.push(cat.key);
        if (cat.label) labels.set(cat.key, cat.label);
      }
    }
  }
  if (!keys.length) {
    keys.push(...KNOWN_BLOCK_CATEGORIES);
  }
  return { keys, labels };
}

function toSettingsDraft(settings: NewsSettings, knownCategoryKeys: readonly string[]): SettingsDraft {
  const knownSet = new Set<string>(knownCategoryKeys);
  const blockCategories = settings.blockCategories.filter((c) => knownSet.has(c));
  const extra = settings.blockCategories.filter((c) => !knownSet.has(c));
  return {
    enabledSources: settings.sources.filter((s) => s.enabled).map((s) => s.id).sort(),
    minQuality: settings.minQuality,
    blockWordsText: settings.blockWords.join("\n"),
    blockCategories: [...new Set(blockCategories)].sort(),
    extraCategoriesText: extra.join(", "),
  };
}

function sameSettingsDraft(a: SettingsDraft | null, b: SettingsDraft | null): boolean {
  if (!a || !b) return true;
  if (a.minQuality !== b.minQuality) return false;
  if (a.blockWordsText.trim() !== b.blockWordsText.trim()) return false;
  if (a.extraCategoriesText.trim() !== b.extraCategoriesText.trim()) return false;
  if (a.enabledSources.length !== b.enabledSources.length) return false;
  if (a.blockCategories.length !== b.blockCategories.length) return false;
  return a.enabledSources.every((v, i) => v === b.enabledSources[i])
    && a.blockCategories.every((v, i) => v === b.blockCategories[i]);
}

export function NewsSettingsOverlay({
  radar,
  onClose,
  onSaved,
  onUnauthorized,
}: {
  radar?: NewsRadarDirectory | null;
  onClose: () => void;
  onSaved: () => void;
  onUnauthorized: () => void;
}) {
  const { locale, t } = useI18n();
  const toast = useToast();
  const searchId = useId();
  const qualityId = useId();
  const wordsId = useId();
  const extraCatId = useId();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [settings, setSettings] = useState<NewsSettings | null>(null);
  const [resolvedRadar, setResolvedRadar] = useState<NewsRadarDirectory | null>(radar ?? null);
  const [baseline, setBaseline] = useState<SettingsDraft | null>(null);
  const [draft, setDraft] = useState<SettingsDraft | null>(null);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const radarCategories = useMemo(() => extractRadarCategories(resolvedRadar), [resolvedRadar]);

  async function load() {
    setLoading(true);
    setLoadError(null);
    try {
      const [data, fetchedRadar] = await Promise.all([
        fetchNewsSettings(),
        radar?.groups?.length ? Promise.resolve(radar) : fetchNewsRadar().catch(() => null),
      ]);
      const activeRadar = fetchedRadar ?? radar ?? null;
      const { keys } = extractRadarCategories(activeRadar);
      const nextDraft = toSettingsDraft(data, keys);
      setResolvedRadar(activeRadar);
      setSettings(data);
      setBaseline(nextDraft);
      setDraft(nextDraft);
    } catch (reason) {
      if (isUnauthorized(reason)) {
        onUnauthorized();
        onClose();
        return;
      }
      setLoadError(reason);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const enabledSet = useMemo(() => new Set(draft?.enabledSources ?? []), [draft?.enabledSources]);
  const blockedCatSet = useMemo(() => new Set(draft?.blockCategories ?? []), [draft?.blockCategories]);

  const filteredSources = useMemo(() => {
    const list = settings?.sources ?? [];
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter((s) => s.name.toLowerCase().includes(q) || s.id.toLowerCase().includes(q));
  }, [settings?.sources, query]);

  const isDirty = useMemo(() => !sameSettingsDraft(draft, baseline), [draft, baseline]);

  function toggleSource(id: string) {
    if (!draft) return;
    const next = new Set(draft.enabledSources);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setDraft({ ...draft, enabledSources: [...next].sort() });
    setSaveError(null);
  }

  function batchVisibleSources(enable: boolean) {
    if (!draft) return;
    const next = new Set(draft.enabledSources);
    for (const s of filteredSources) {
      if (enable) next.add(s.id);
      else next.delete(s.id);
    }
    setDraft({ ...draft, enabledSources: [...next].sort() });
    setSaveError(null);
  }

  function toggleCategory(cat: string) {
    if (!draft) return;
    const next = new Set(draft.blockCategories);
    if (next.has(cat)) next.delete(cat);
    else next.add(cat);
    setDraft({ ...draft, blockCategories: [...next].sort() });
    setSaveError(null);
  }

  async function submit() {
    if (!draft || saving) return;
    setSaving(true);
    setSaveError(null);
    const blockWords = parseTokenList(draft.blockWordsText);
    const blockCategories = [...new Set([...draft.blockCategories, ...parseTokenList(draft.extraCategoriesText)])];
    try {
      const updated = await saveNewsSettings({
        enabledSources: draft.enabledSources,
        minQuality: draft.minQuality,
        blockWords,
        blockCategories,
      });
      const nextDraft = toSettingsDraft(updated, radarCategories.keys);
      setSettings(updated);
      setBaseline(nextDraft);
      setDraft(nextDraft);
      toast(t("news.settingsSaved"));
      onSaved();
      onClose();
    } catch (reason) {
      if (isUnauthorized(reason)) {
        onUnauthorized();
        onClose();
        return;
      }
      setSaveError(localizeError(locale, reason, "news.settingsSaveFailed"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay
      size="lg"
      className="news-settings-overlay"
      title={t("news.settingsTitle")}
      description={t("news.settingsDesc")}
      onClose={onClose}
      busy={saving}
      dirty={isDirty}
      onSubmit={draft ? () => void submit() : undefined}
      footer={(requestClose) => (
        <>
          <span className="news-settings-count">
            {settings && draft ? t("news.settingsSourcesCount", draft.enabledSources.length, settings.sources.length) : ""}
          </span>
          <div className="overlay-foot-actions">
            <button className="btn" type="button" disabled={saving} onClick={requestClose}>
              {t("common.cancel")}
            </button>
            <button className="btn-primary" type="submit" disabled={!draft || !isDirty || saving}>
              <Save aria-hidden="true" />
              {saving ? t("common.saving") : t("common.save")}
            </button>
          </div>
        </>
      )}
    >
      {loading ? (
        <p className="form-note" role="status">{t("news.settingsLoading")}</p>
      ) : loadError ? (
        <div className="news-settings-error" role="alert">
          <p className="form-error">{localizeError(locale, loadError, "news.settingsLoadFailed")}</p>
          <button className="btn" type="button" onClick={() => void load()}>
            <RotateCw aria-hidden="true" />{t("common.retry")}
          </button>
        </div>
      ) : settings && draft ? (
        <div className="news-settings-form">
          {saveError && <div className="form-error" role="alert">{saveError}</div>}

          <div className="field">
            <div className="news-settings-head">
              <label className="field-label" htmlFor={searchId}>
                {t("news.settingsSourcesLabel")}
                <span className="field-hint">
                  {t("news.settingsSourcesCount", draft.enabledSources.length, settings.sources.length)}
                </span>
              </label>
              <div className="news-settings-batch">
                <button className="btn is-compact" type="button" disabled={saving} onClick={() => batchVisibleSources(true)}>
                  {t("news.settingsSelectVisible")}
                </button>
                <button className="btn is-compact" type="button" disabled={saving} onClick={() => batchVisibleSources(false)}>
                  {t("news.settingsClearVisible")}
                </button>
              </div>
            </div>
            <div className="news-source-search">
              <Search aria-hidden="true" />
              <input
                id={searchId}
                className="input"
                type="search"
                data-autofocus
                value={query}
                placeholder={t("news.settingsSearchPlaceholder")}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <div className="news-source-list" role="group" aria-label={t("news.settingsSourcesLabel")}>
              {filteredSources.length === 0 ? (
                <p className="form-note">{t("news.settingsNoSourcesMatch")}</p>
              ) : (
                filteredSources.map((src) => (
                  <label key={src.id} className="checkbox news-source-item">
                    <input
                      type="checkbox"
                      checked={enabledSet.has(src.id)}
                      disabled={saving}
                      onChange={() => toggleSource(src.id)}
                    />
                    <span className="news-source-name">{src.name}</span>
                    <code className="news-source-id">{src.id}</code>
                  </label>
                ))
              )}
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor={qualityId}>
              {t("news.settingsMinQuality")}
              <span className="field-hint">{t("news.settingsMinQualityHint")}</span>
            </label>
            <div className="news-quality-row">
              <input
                id={qualityId}
                type="range"
                min={0}
                max={5}
                step={1}
                disabled={saving}
                value={draft.minQuality}
                onChange={(e) => {
                  setDraft({ ...draft, minQuality: Number(e.target.value) });
                  setSaveError(null);
                }}
              />
              <span className="count">{draft.minQuality} / 5</span>
            </div>
          </div>

          <label className="field" htmlFor={wordsId}>
            <span className="field-label">
              {t("news.settingsBlockWords")}
              <span className="field-hint">{t("news.settingsBlockWordsHint")}</span>
            </span>
            <textarea
              id={wordsId}
              className="textarea"
              rows={3}
              disabled={saving}
              placeholder={t("news.settingsBlockWordsPlaceholder")}
              value={draft.blockWordsText}
              onChange={(e) => {
                setDraft({ ...draft, blockWordsText: e.target.value });
                setSaveError(null);
              }}
            />
          </label>

          <div className="field">
            <span className="field-label">
              {t("news.settingsBlockCategories")}
              <span className="field-hint">{t("news.settingsBlockCategoriesHint")}</span>
            </span>
            <div className="news-cat-grid" role="group" aria-label={t("news.settingsBlockCategories")}>
              {radarCategories.keys.map((cat) => (
                <label key={cat} className="checkbox news-cat-chip" title={cat}>
                  <input
                    type="checkbox"
                    checked={blockedCatSet.has(cat)}
                    disabled={saving}
                    onChange={() => toggleCategory(cat)}
                  />
                  <span>{radarCategories.labels.get(cat) ?? cat}</span>
                </label>
              ))}
            </div>
            <label className="field" htmlFor={extraCatId}>
              <span className="field-hint">{t("news.settingsExtraCategories")}</span>
              <input
                id={extraCatId}
                className="input"
                type="text"
                disabled={saving}
                placeholder={t("news.settingsExtraCategoriesPlaceholder")}
                value={draft.extraCategoriesText}
                onChange={(e) => {
                  setDraft({ ...draft, extraCategoriesText: e.target.value });
                  setSaveError(null);
                }}
              />
            </label>
          </div>
        </div>
      ) : null}
    </Overlay>
  );
}
