import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { useI18n, type Translator } from "@/shared/i18n";
import { useTheme } from "@/shared/theme/ThemeProvider";
import { buildHalftoneDots, drawHalftoneFrame } from "./art";
import {
  FLIP_ROTATE_MS,
  HOUR_MS,
  LEAD_ROTATE_MS,
  MANUAL_HOLD_MS,
  NEW_BADGE_MS,
  NEWS_SECTIONS,
  PRESET_WATCH_WORDS,
  WATCH_WORD_MAX_LEN,
  findItemHits,
  formatCountdown,
  formatHM,
  formatMastheadDate,
  formatNewsDue,
  formatNewsWhen,
  isPresetWatchWord,
  matchesWatchWord,
  safeHttpUrl,
  type NormalizedNewsItem,
  type PresetWatchWord,
} from "./model";
import { BeatHeartIcon } from "./NewsOverlays";
import type { NewsArtKey, NewsRadarDirectory, NewsSectionKey, NewsWatch } from "./types";

type NewsBoardProps = {
  items: readonly NormalizedNewsItem[];
  focusItems: readonly NormalizedNewsItem[];
  leadArts: ReadonlyMap<string, NewsArtKey>;
  watch: NewsWatch;
  readIds: ReadonlySet<string>;
  arrivedIds: ReadonlySet<string>;
  arrivedSections: ReadonlySet<NewsSectionKey>;
  arrivedPulse: number;
  updatedAtMs: number;
  stale: boolean;
  nextRefreshAtMs: number;
  hasRefreshedOnce: boolean;
  lastArrivedCount: number;
  turnPulse: number;
  refreshing: boolean;
  radarUrl: string | null;
  radar?: NewsRadarDirectory | null;
  isAdmin: boolean;
  overlayOpen: boolean;
  onRefresh: () => void;
  onToggleWatch: (word: string) => void;
  onAddWatch: (word: string) => boolean;
  onOpenItem: (item: NormalizedNewsItem, fromSection?: NewsSectionKey) => void;
  onOpenSection: (section: NewsSectionKey) => void;
  onOpenRadar: () => void;
  onOpenSettings: () => void;
};

type PeekState = {
  dir: number;
  page: number;
  cur: HTMLDivElement;
  sheet: HTMLDivElement;
};

type SectionRuntime = {
  key: NewsSectionKey;
  list: NormalizedNewsItem[];
  pages: number[];
  page: number;
  holdUntil: number;
  peek: PeekState | null;
};

const SVG_NS = "http://www.w3.org/2000/svg";
const PHONE_QUERY = "(max-width: 699px)";
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

const segmenter =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter("zh", { granularity: "word" })
    : null;

function keepChineseWords(text: string): string {
  if (!segmenter) return text;
  let out = "";
  for (const { segment: w } of segmenter.segment(text)) {
    if (/[\u4e00-\u9fff]{2,4}/.test(w) && w.length < 5) {
      out += [...w].join("\u2060");
    } else {
      out += w;
    }
  }
  return out;
}

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function createBeatSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 32 26");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "news-heart news-beat");

  const waves = document.createElementNS(SVG_NS, "g");
  waves.setAttribute("class", "waves");
  waves.setAttribute("fill", "none");
  waves.setAttribute("stroke", "currentColor");
  waves.setAttribute("stroke-width", "2.2");
  waves.setAttribute("stroke-linecap", "round");
  for (const d of ["M2.6 13.4A12.5 12.5 0 0 1 5.6 2.4", "M29.4 13.4A12.5 12.5 0 0 0 26.4 2.4"]) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    waves.append(path);
  }

  const body = document.createElementNS(SVG_NS, "path");
  body.setAttribute(
    "d",
    "M16 25.6 6.9 16.3C4 13.3 4.2 8.6 7.2 6.1c2.8-2.3 6.8-1.8 8.8 1.3 2-3.1 6-3.6 8.8-1.3 3 2.5 3.2 7.2.3 10.2z",
  );

  const gloss = document.createElementNS(SVG_NS, "path");
  gloss.setAttribute("d", "M9 10.6c.6-1.4 1.7-2.1 3-2");
  gloss.setAttribute("fill", "none");
  gloss.setAttribute("stroke", "#fff");
  gloss.setAttribute("stroke-opacity", ".8");
  gloss.setAttribute("stroke-width", "1.9");
  gloss.setAttribute("stroke-linecap", "round");

  svg.append(waves, body, gloss);
  return svg;
}

function paintDomText(
  container: HTMLElement,
  text: string,
  found: readonly string[],
  mark: boolean,
  hitSrFormatter: (words: readonly string[]) => string,
): void {
  container.textContent = "";
  let rest = text;
  while (rest) {
    let at = -1;
    let word = "";
    const lower = rest.toLowerCase();
    for (const w of found) {
      const k = lower.indexOf(w.toLowerCase());
      if (k >= 0 && (at < 0 || k < at)) {
        at = k;
        word = w;
      }
    }
    if (at < 0) {
      container.append(rest);
      break;
    }
    if (at > 0) container.append(rest.slice(0, at));
    container.append(createEl("span", "news-hit", rest.slice(at, at + word.length)));
    rest = rest.slice(at + word.length);
  }

  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    node.data = keepChineseWords(node.data);
  }

  if (found.length && mark) {
    const tail = createEl("span", "news-tail");
    let at: HTMLElement = container;
    while (at.lastChild && at.lastChild.nodeType === 1) at = at.lastChild as HTMLElement;
    const textNode = at.lastChild as Text | null;
    if (textNode && textNode.nodeType === 3 && textNode.data) {
      const lastChar = [...textNode.data].at(-1) ?? "";
      textNode.data = textNode.data.slice(0, -lastChar.length);
      if (at !== container) {
        tail.append(createEl("span", at.className, lastChar));
        container.append(tail);
      } else {
        tail.append(lastChar);
        at.append(tail);
      }
    } else {
      container.append(tail);
    }
    tail.append(createBeatSvg());
    container.append(createEl("span", "sr-only", hitSrFormatter(found)));
  }
}

function fitDomTitle(
  heading: HTMLElement,
  item: NormalizedNewsItem,
  found: readonly string[],
  lines: number,
  hitSrFormatter: (words: readonly string[]) => string,
): void {
  const text = item.text;
  paintDomText(heading, text, found, true, hitSrFormatter);
  if (!lines) return;
  const lineHeight = parseFloat(getComputedStyle(heading).lineHeight);
  if (!lineHeight || Number.isNaN(lineHeight)) return;
  const max = lineHeight * lines + 3;
  if (heading.offsetHeight <= max) return;

  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    const candidate = `${text.slice(0, mid).replace(/[\s，。、：；,.:;（(【《“]+$/, "")}…`;
    paintDomText(heading, candidate, found, true, hitSrFormatter);
    if (heading.offsetHeight <= max) lo = mid;
    else hi = mid - 1;
  }
  const finalText = `${text.slice(0, lo).replace(/[\s，。、：；,.:;（(【《“]+$/, "")}…`;
  paintDomText(heading, finalText, found, true, hitSrFormatter);
}

function attachSwipe(
  box: HTMLElement,
  handlers: {
    start: () => boolean;
    move: (dx: number, width: number) => void;
    end: (dx: number, width: number, commit: boolean) => void;
  },
): () => void {
  let pointerId: number | null = null;
  let x0 = 0;
  let y0 = 0;
  let t0 = 0;
  let active = false;
  let dx = 0;
  let clearSwipeTimer: number | null = null;

  const onDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse" || pointerId !== null) return;
    pointerId = e.pointerId;
    x0 = e.clientX;
    y0 = e.clientY;
    t0 = e.timeStamp;
    dx = 0;
    active = false;
  };

  const onMove = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    dx = e.clientX - x0;
    if (!active) {
      if (Math.abs(dx) < 9 || Math.abs(dx) < Math.abs(e.clientY - y0) * 1.2 || !handlers.start()) return;
      active = true;
      try {
        box.setPointerCapture(pointerId);
      } catch {
        /* 合成事件无真实指针 */
      }
    }
    handlers.move(dx, box.clientWidth);
  };

  const onEnd = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    pointerId = null;
    if (!active) return;
    const fast = Math.abs(dx) / Math.max(1, e.timeStamp - t0) > 0.35;
    const commit =
      e.type === "pointerup" && (Math.abs(dx) > box.clientWidth * 0.22 || (fast && Math.abs(dx) > 24));
    handlers.end(dx, box.clientWidth, commit);
    box.dataset.swiped = "1";
    if (clearSwipeTimer !== null) window.clearTimeout(clearSwipeTimer);
    clearSwipeTimer = window.setTimeout(() => {
      delete box.dataset.swiped;
      clearSwipeTimer = null;
    }, 350);
  };

  const onClick = (e: MouseEvent) => {
    if (box.dataset.swiped) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  const onDragStart = (e: DragEvent) => e.preventDefault();

  box.addEventListener("pointerdown", onDown);
  box.addEventListener("pointermove", onMove);
  box.addEventListener("pointerup", onEnd);
  box.addEventListener("pointercancel", onEnd);
  box.addEventListener("click", onClick, true);
  box.addEventListener("dragstart", onDragStart);

  return () => {
    if (clearSwipeTimer !== null) window.clearTimeout(clearSwipeTimer);
    box.removeEventListener("pointerdown", onDown);
    box.removeEventListener("pointermove", onMove);
    box.removeEventListener("pointerup", onEnd);
    box.removeEventListener("pointercancel", onEnd);
    box.removeEventListener("click", onClick, true);
    box.removeEventListener("dragstart", onDragStart);
  };
}

function watchChipLabel(word: string, t: Translator): string {
  if (isPresetWatchWord(word)) {
    return t(`news.preset.${word as PresetWatchWord}`);
  }
  return word;
}

function isInteractiveBusy(el: HTMLElement | null): boolean {
  if (!el) return false;
  if (el.matches(":hover")) return true;
  const active = document.activeElement;
  return Boolean(active && el.contains(active) && active.matches(":focus-visible"));
}

export function NewsBoard({
  items,
  focusItems,
  leadArts,
  watch,
  readIds,
  arrivedIds,
  arrivedSections,
  arrivedPulse,
  updatedAtMs,
  stale,
  nextRefreshAtMs,
  hasRefreshedOnce,
  lastArrivedCount,
  turnPulse,
  refreshing,
  radarUrl,
  radar,
  isAdmin,
  overlayOpen,
  onRefresh,
  onToggleWatch,
  onAddWatch,
  onOpenItem,
  onOpenSection,
  onOpenRadar,
  onOpenSettings,
}: NewsBoardProps) {
  const { locale, t } = useI18n();
  const { theme } = useTheme();

  const [paused, setPaused] = useState(false);
  const [addingWatch, setAddingWatch] = useState(false);
  const [watchDraft, setWatchDraft] = useState("");
  const [curLead, setCurLead] = useState(0);
  const [leadTurning, setLeadTurning] = useState(false);
  const [stampTurned, setStampTurned] = useState(false);
  const [nowDate, setNowDate] = useState(() => new Date());

  const frontRef = useRef<HTMLDivElement>(null);
  const leadSectionRef = useRef<HTMLElement>(null);
  const slabRef = useRef<HTMLButtonElement>(null);
  const slabTextRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const waitSpanRef = useRef<HTMLSpanElement>(null);
  const watchInputRef = useRef<HTMLInputElement>(null);
  const runBarRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const colRefs = useRef<Record<NewsSectionKey, HTMLElement | null>>({
    free: null, deal: null, open: null, dev: null, x: null, news: null,
  });
  const rollRefs = useRef<Record<NewsSectionKey, HTMLDivElement | null>>({
    free: null, deal: null, open: null, dev: null, x: null, news: null,
  });
  const placeRefs = useRef<Record<NewsSectionKey, HTMLSpanElement | null>>({
    free: null, deal: null, open: null, dev: null, x: null, news: null,
  });
  const morePageRefs = useRef<Record<NewsSectionKey, HTMLSpanElement | null>>({
    free: null, deal: null, open: null, dev: null, x: null, news: null,
  });
  const moreBtnRefs = useRef<Record<NewsSectionKey, HTMLButtonElement | null>>({
    free: null, deal: null, open: null, dev: null, x: null, news: null,
  });

  const runtimeRef = useRef<Record<NewsSectionKey, SectionRuntime>>({
    free: { key: "free", list: [], pages: [], page: 0, holdUntil: 0, peek: null },
    deal: { key: "deal", list: [], pages: [], page: 0, holdUntil: 0, peek: null },
    open: { key: "open", list: [], pages: [], page: 0, holdUntil: 0, peek: null },
    dev: { key: "dev", list: [], pages: [], page: 0, holdUntil: 0, peek: null },
    x: { key: "x", list: [], pages: [], page: 0, holdUntil: 0, peek: null },
    news: { key: "news", list: [], pages: [], page: 0, holdUntil: 0, peek: null },
  });

  const leadRunRef = useRef(0);
  const leadHeldRef = useRef(false);
  const flipRunRef = useRef(0);
  const turnAtRef = useRef(0);
  const curLeadRef = useRef(0);
  const leadTimerRef = useRef<number | null>(null);
  const rafRef = useRef(0);
  const fromDotsRef = useRef<number[] | null>(null);
  const toDotsRef = useRef<number[] | null>(null);

  const watchSet = useMemo(() => new Set(watch.selected), [watch.selected]);
  const allWatchWords = useMemo(() => {
    const out: string[] = [...PRESET_WATCH_WORDS];
    for (const w of watch.custom) {
      if (!out.includes(w)) out.push(w);
    }
    for (const w of watch.selected) {
      if (!out.includes(w)) out.push(w);
    }
    return out;
  }, [watch.custom, watch.selected]);

  const focusIdSet = useMemo(() => new Set(focusItems.map((i) => i.key)), [focusItems]);
  const itemsBySection = useMemo(() => {
    const map: Record<NewsSectionKey, NormalizedNewsItem[]> = {
      free: [], deal: [], open: [], dev: [], x: [], news: [],
    };
    for (const item of items) map[item.section].push(item);
    return map;
  }, [items]);

  const safeRadarUrl = useMemo(() => safeHttpUrl(radarUrl), [radarUrl]);
  const hasRadarEntry = Boolean(safeRadarUrl || (radar && radar.groups?.length));
  const recentHourCount = useMemo(() => {
    const now = Date.now();
    return items.filter((item) => item.at > 0 && now - item.at < HOUR_MS).length;
  }, [items]);

  const watchCounts = useMemo(() => {
    const now = Date.now();
    const map = new Map<string, number>();
    for (const w of allWatchWords) {
      let c = 0;
      for (const item of items) {
        if (matchesWatchWord(item, w, now)) c++;
      }
      map.set(w, c);
    }
    return map;
  }, [allWatchWords, items]);

  const sectionHitCounts = useMemo(() => {
    const now = Date.now();
    const out: Record<NewsSectionKey, number> = { free: 0, deal: 0, open: 0, dev: 0, x: 0, news: 0 };
    if (!watchSet.size) return out;
    for (const sec of NEWS_SECTIONS) {
      let count = 0;
      for (const item of itemsBySection[sec.key]) {
        if (findItemHits(item, watchSet, now).length > 0) count++;
      }
      out[sec.key] = count;
    }
    return out;
  }, [itemsBySection, watchSet]);

  // Keep refs to latest props/callbacks for imperative DOM helpers & interval tick
  const stateRef = useRef({
    items,
    itemsBySection,
    focusItems,
    focusIdSet,
    leadArts,
    watchSet,
    readIds,
    arrivedIds,
    arrivedSections,
    locale,
    t,
    paused,
    overlayOpen,
    refreshing,
    nextRefreshAtMs,
    onRefresh,
    onOpenItem,
  });
  stateRef.current = {
    items,
    itemsBySection,
    focusItems,
    focusIdSet,
    leadArts,
    watchSet,
    readIds,
    arrivedIds,
    arrivedSections,
    locale,
    t,
    paused,
    overlayOpen,
    refreshing,
    nextRefreshAtMs,
    onRefresh,
    onOpenItem,
  };

  useEffect(() => {
    curLeadRef.current = curLead;
  }, [curLead]);

  // Keep curLead valid when focusItems change
  useEffect(() => {
    if (curLead >= focusItems.length) {
      setCurLead(0);
      curLeadRef.current = 0;
      leadRunRef.current = 0;
    }
  }, [focusItems.length, curLead]);

  // Restart stamp red ink flash when a refresh completes
  useEffect(() => {
    if (!turnPulse) return;
    setStampTurned(false);
    const id = window.requestAnimationFrame(() => setStampTurned(true));
    const off = window.setTimeout(() => setStampTurned(false), 2700);
    return () => {
      window.cancelAnimationFrame(id);
      window.clearTimeout(off);
    };
  }, [turnPulse]);

  // Update date at midnight if tab stays open across days
  useEffect(() => {
    const id = window.setInterval(() => setNowDate(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Focus inline watch input when opened
  useEffect(() => {
    if (addingWatch) watchInputRef.current?.focus();
  }, [addingWatch]);

  const isPhoneViewport = () => window.matchMedia(PHONE_QUERY).matches;
  const isReducedMotion = () => window.matchMedia(REDUCED_MOTION_QUERY).matches;

  const formatHitSr = useCallback((words: readonly string[]) => {
    const { locale: loc, t: tr } = stateRef.current;
    return tr("news.watchHitSr", words.join(loc === "zh" ? "、" : ", "));
  }, []);

  const buildItemNode = useCallback(
    (item: NormalizedNewsItem, isTop: boolean): HTMLAnchorElement => {
      const { watchSet: wSet, readIds: rIds, arrivedIds: aIds, locale: loc, t: tr, onOpenItem: openItem } = stateRef.current;
      const now = Date.now();
      const found = findItemHits(item, wSet, now);
      const a = createEl("a", `news-item${isTop ? " is-top" : ""}${rIds.has(item.key) ? " is-read" : ""}`);
      a.href = item.safeUrl ?? "#";
      if (item.safeUrl) {
        a.target = "_blank";
        a.rel = "noreferrer noopener";
      }
      a.onclick = (e) => {
        if (item.safeUrl && (e.metaKey || e.ctrlKey || e.shiftKey)) return;
        e.preventDefault();
        openItem(item, item.section);
      };
      a.append(createEl("h3"));
      if (isTop && item.note) {
        const p = createEl("p", "news-note");
        paintDomText(p, item.note, found, false, formatHitSr);
        a.append(p);
      }
      const meta = createEl("p", "news-meta");
      if (aIds.has(item.key) || (item.at > 0 && now - item.at < NEW_BADGE_MS)) {
        meta.append(createEl("span", "news-new", tr("news.justArrived")));
      }
      if (item.at > 0) meta.append(createEl("time", "", formatNewsWhen(item.at, loc, now)));
      if (item.displaySource) meta.append(createEl("span", "", item.displaySource));
      const due = formatNewsDue(item.dueAt, loc);
      if (due) meta.append(createEl("span", "news-due", due));
      a.append(meta);
      return a;
    },
    [formatHitSr],
  );

  const fillSheet = useCallback(
    (sheet: HTMLDivElement, list: readonly NormalizedNewsItem[], start: number): { n: number; short: boolean } => {
      const { watchSet: wSet, t: tr } = stateRef.current;
      if (!list.length) {
        sheet.append(createEl("p", "news-col-empty", tr("news.columnEmpty")));
        return { n: 0, short: false };
      }
      const phone = isPhoneViewport();
      const room = sheet.clientHeight;
      let n = 0;
      let short = true;
      let used = 0;
      const now = Date.now();
      const rows: Array<[HTMLAnchorElement, NormalizedNewsItem, string[]]> = [];

      for (let k = start; k < list.length; k++) {
        const item = list[k];
        const found = findItemHits(item, wSet, now);
        const a = buildItemNode(item, n === 0);
        sheet.append(a);
        const h3 = a.querySelector("h3") as HTMLHeadingElement;
        fitDomTitle(h3, item, found, phone ? (room >= 57 ? 2 : 1) : n === 0 ? 3 : 2, formatHitSr);
        const h = a.offsetHeight + (n ? 8 : 0);
        if (n && used + h > room) {
          fitDomTitle(h3, item, found, 1, formatHitSr);
          const slim = a.offsetHeight + 8;
          if (used + slim > room) {
            a.remove();
            short = false;
            break;
          }
          used += slim;
          n++;
          continue;
        }
        used += h;
        n++;
        rows.push([a, item, found]);
        if (phone) {
          short = false;
          break;
        }
      }

      if (!phone) {
        for (const [a, item, found] of rows.slice(1)) {
          if (!item.note) continue;
          const p = createEl("p", "news-note");
          paintDomText(p, item.note, found, false, formatHitSr);
          a.insertBefore(p, a.lastChild);
          if (used + p.offsetHeight + 3 > room) p.remove();
          else used += p.offsetHeight + 3;
        }
      }
      return { n, short };
    },
    [buildItemNode, formatHitSr],
  );

  const updatePlaceText = useCallback((key: NewsSectionKey) => {
    const rt = runtimeRef.current[key];
    const { t: tr } = stateRef.current;
    const totalPages = rt.pages.length;
    const text = totalPages > 1 ? `${rt.page + 1}/${totalPages}` : "";
    const placeEl = placeRefs.current[key];
    if (placeEl) placeEl.textContent = text;
    const morePageEl = morePageRefs.current[key];
    if (morePageEl) morePageEl.textContent = text;
    const moreBtn = moreBtnRefs.current[key];
    if (moreBtn) {
      moreBtn.setAttribute(
        "aria-label",
        tr("news.mobileMoreAria", tr(`news.section.${key}`), Math.min(rt.page + 1, Math.max(1, totalPages)), Math.max(1, totalPages)),
      );
    }
    const colEl = colRefs.current[key];
    if (colEl) {
      colEl.dataset.page = String(rt.page);
      colEl.dataset.pages = rt.pages.join(",");
      colEl.dataset.total = String(rt.list.length);
    }
  }, []);

  const makeSheet = useCallback(
    (key: NewsSectionKey, page: number): HTMLDivElement | null => {
      const roll = rollRefs.current[key];
      if (!roll) return null;
      const rt = runtimeRef.current[key];
      const sheet = createEl("div", "news-sheet");
      roll.append(sheet);
      fillSheet(sheet, rt.list, rt.pages[page] ?? 0);
      return sheet;
    },
    [fillSheet],
  );

  const paginateSection = useCallback(
    (key: NewsSectionKey) => {
      const roll = rollRefs.current[key];
      if (!roll) return;
      const rt = runtimeRef.current[key];
      const { itemsBySection: map, focusIdSet: fIds } = stateRef.current;
      rt.list = map[key].filter((i) => !fIds.has(i.key));
      rt.pages = [];
      if (!rt.list.length) {
        rt.page = 0;
        return;
      }
      const probe = createEl("div", "news-sheet news-probe");
      roll.append(probe);
      for (let start = 0; start < rt.list.length; ) {
        probe.textContent = "";
        let r = fillSheet(probe, rt.list, start);
        let at = start;
        if (r.short && rt.pages.length) {
          const prevStart = rt.pages[rt.pages.length - 1];
          while (r.short && at > prevStart + 1) {
            probe.textContent = "";
            const q = fillSheet(probe, rt.list, at - 1);
            if (at - 1 + q.n < rt.list.length) break;
            at--;
            r = q;
          }
        }
        rt.pages.push(at);
        start = at + r.n;
        if (!r.n) break;
      }
      probe.remove();
      rt.page = Math.min(rt.page, Math.max(0, rt.pages.length - 1));
    },
    [fillSheet],
  );

  const showSheet = useCallback(
    (key: NewsSectionKey, page: number, move: boolean, dir = 1) => {
      const roll = rollRefs.current[key];
      if (!roll) return;
      const rt = runtimeRef.current[key];
      rt.page = page;
      rt.peek = null;
      const old = roll.querySelector<HTMLDivElement>(".news-sheet:last-child");
      const sheet = makeSheet(key, page);
      if (!sheet) return;
      updatePlaceText(key);
      for (const child of [...roll.children]) {
        if (child !== sheet && child !== old) child.remove();
      }
      if (!old) return;
      if (!move || isReducedMotion()) {
        old.remove();
        return;
      }
      const phone = isPhoneViewport();
      const at = (n: number) => ({ transform: phone ? `translateX(${n * 104}%)` : `translateY(${n * 104}%)` });
      const timing: KeyframeAnimationOptions = { duration: 720, easing: "cubic-bezier(.62,.02,.2,1)", fill: "both" };
      old.inert = true;
      const outAnim = old.animate([at(0), at(-dir)], timing);
      outAnim.onfinish = () => old.remove();
      const inAnim = sheet.animate([at(dir), at(0)], timing);
      inAnim.onfinish = () => inAnim.cancel();
    },
    [makeSheet, updatePlaceText],
  );

  const turnSection = useCallback(
    (key: NewsSectionKey, dir = 1, manual = false) => {
      const rt = runtimeRef.current[key];
      if (manual) rt.holdUntil = performance.now() + MANUAL_HOLD_MS;
      const n = rt.pages.length;
      if (n > 1) showSheet(key, (rt.page + dir + n) % n, true, dir);
    },
    [showSheet],
  );

  const jumpToNextHit = useCallback(
    (key: NewsSectionKey) => {
      const rt = runtimeRef.current[key];
      const { watchSet: wSet } = stateRef.current;
      const now = Date.now();
      const ends = rt.pages.map((p, k) => [p, k + 1 < rt.pages.length ? rt.pages[k + 1] : rt.list.length] as const);
      for (let k = 1; k <= ends.length; k++) {
        const p = (rt.page + k) % ends.length;
        const slice = rt.list.slice(ends[p][0], ends[p][1]);
        if (slice.some((item) => findItemHits(item, wSet, now).length > 0)) {
          rt.holdUntil = performance.now() + MANUAL_HOLD_MS;
          if (p !== rt.page) showSheet(key, p, true, 1);
          return;
        }
      }
    },
    [showSheet],
  );

  /* ---------- 头条文案 + 网点图渲染 ---------- */
  const paintLeadText = useCallback(
    (index: number) => {
      const slab = slabRef.current;
      const box = slabTextRef.current;
      const { focusItems: fItems, watchSet: wSet, locale: loc, t: tr } = stateRef.current;
      if (!slab || !box) return;
      box.textContent = "";
      const item = fItems[index];
      if (!item) return;

      const phone = isPhoneViewport();
      const found = findItemHits(item, wSet);
      const meta = createEl("div", "news-slab-meta");
      meta.append(
        createEl("em", "", tr(`news.sectionShort.${item.section}`)),
        createEl("time", "", formatNewsWhen(item.at, loc)),
        createEl("span", "", item.displaySource),
      );
      const h = createEl("h2");
      box.append(meta, h);
      if (item.note) {
        const p = createEl("p", "news-note");
        paintDomText(p, item.note, found, false, formatHitSr);
        box.append(p);
      }

      const paintClauses = () => {
        const parts = item.text.split(/(?<=[，。！？：；!?])/).filter(Boolean);
        h.textContent = "";
        parts.forEach((part, k) => {
          const span = createEl("span", "news-clause");
          paintDomText(span, part, found, k === parts.length - 1, formatHitSr);
          h.append(span);
        });
      };

      const lines = phone ? 2 : 3;
      const room = slab.clientHeight * (phone ? 0.95 : 0.62);
      const big = phone ? 27 : Math.min(58, Math.max(34, slab.clientWidth * 0.108));

      if (!phone && /[，。！？：；].+/.test(item.text)) {
        for (let size = big; size >= 27; size -= 1) {
          h.style.fontSize = `${size}px`;
          paintClauses();
          const eachSingleLine = [...h.children].every((c) => (c as HTMLElement).offsetHeight < size * 1.6);
          if (eachSingleLine && h.offsetHeight <= size * 1.24 * lines + 3 && box.offsetHeight <= room) return;
        }
      }

      const minSize = phone ? 18 : 21;
      for (let size = big; ; size -= 1) {
        h.style.fontSize = `${size}px`;
        paintClauses();
        if (size <= minSize || (h.offsetHeight <= size * 1.24 * lines + 3 && box.offsetHeight <= room)) break;
      }
      if (phone && h.offsetHeight > parseFloat(h.style.fontSize) * 1.24 * 3 + 3) {
        fitDomTitle(h, item, found, 3, formatHitSr);
      }
    },
    [formatHitSr],
  );

  const computeLeadDots = useCallback((index: number): number[] => {
    const slab = slabRef.current;
    const box = slabTextRef.current;
    const { focusItems: fItems, leadArts: arts } = stateRef.current;
    const item = fItems[index];
    if (!slab || !box || !item) return [];
    const artKey = arts.get(item.key) ?? "chip";
    return buildHalftoneDots(artKey, slab.clientWidth, slab.clientHeight, box.offsetTop, isPhoneViewport());
  }, []);

  const drawLeadCanvas = useCallback((tValue: number, dots: readonly number[]) => {
    const slab = slabRef.current;
    const canvas = canvasRef.current;
    if (!slab || !canvas || !dots.length) return;
    const dotColor = getComputedStyle(slab).getPropertyValue("--news-slab-dot").trim() || "#7f97ff";
    drawHalftoneFrame(canvas, dotColor, slab.clientWidth, slab.clientHeight, tValue, dots, fromDotsRef.current);
  }, []);

  const morphLeadCanvas = useCallback(
    (index: number) => {
      window.cancelAnimationFrame(rafRef.current);
      fromDotsRef.current = toDotsRef.current;
      const nextDots = computeLeadDots(index);
      toDotsRef.current = nextDots;
      const t0 = performance.now();
      const step = (now: number) => {
        const progress = Math.min(1, (now - t0) / 1050);
        drawLeadCanvas(progress, nextDots);
        if (progress < 1) rafRef.current = window.requestAnimationFrame(step);
      };
      rafRef.current = window.requestAnimationFrame(step);
    },
    [computeLeadDots, drawLeadCanvas],
  );

  const goLead = useCallback(
    (nextIndex: number) => {
      const len = stateRef.current.focusItems.length;
      if (!len) return;
      const target = ((nextIndex % len) + len) % len;
      curLeadRef.current = target;
      leadRunRef.current = 0;
      setCurLead(target);
      runBarRefs.current.forEach((bar, k) => {
        if (bar && k !== target) bar.style.transform = "scaleX(0)";
      });
      if (leadTimerRef.current !== null) {
        window.clearTimeout(leadTimerRef.current);
        leadTimerRef.current = null;
      }
      if (isReducedMotion()) {
        paintLeadText(target);
        const dots = computeLeadDots(target);
        toDotsRef.current = dots;
        fromDotsRef.current = null;
        drawLeadCanvas(1, dots);
        return;
      }
      setLeadTurning(true);
      leadTimerRef.current = window.setTimeout(() => {
        leadTimerRef.current = null;
        paintLeadText(target);
        setLeadTurning(false);
        morphLeadCanvas(target);
      }, 280);
    },
    [computeLeadDots, drawLeadCanvas, morphLeadCanvas, paintLeadText],
  );

  const layoutAll = useCallback(
    (resetPagesFor?: ReadonlySet<NewsSectionKey>) => {
      for (const sec of NEWS_SECTIONS) {
        paginateSection(sec.key);
        const reset = Boolean(resetPagesFor?.has(sec.key));
        const targetPage = reset ? 0 : runtimeRef.current[sec.key].page;
        showSheet(sec.key, targetPage, reset, 1);
      }
      paintLeadText(curLeadRef.current);
      fromDotsRef.current = null;
      const dots = computeLeadDots(curLeadRef.current);
      toDotsRef.current = dots;
      drawLeadCanvas(1, dots);
    },
    [computeLeadDots, drawLeadCanvas, paginateSection, paintLeadText, showSheet],
  );

  // Full layout whenever feed / focus / watch / locale / readIds change
  const lastArrivedPulseRef = useRef(0);
  useLayoutEffect(() => {
    const resetSections = arrivedPulse !== lastArrivedPulseRef.current ? arrivedSections : undefined;
    lastArrivedPulseRef.current = arrivedPulse;
    layoutAll(resetSections);
  }, [items, focusItems, watchSet, readIds, locale, arrivedIds, arrivedPulse, arrivedSections, layoutAll]);

  // Repaint halftone dots immediately on light/dark theme change
  useEffect(() => {
    if (toDotsRef.current) drawLeadCanvas(1, toDotsRef.current);
  }, [theme, drawLeadCanvas]);

  // Re-layout on viewport resize & when self-hosted font slices finish loading
  useEffect(() => {
    const front = frontRef.current;
    if (!front) return;
    let timer: number | null = null;
    const schedule = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        layoutAll();
      }, 120);
    };
    const ro = new ResizeObserver(schedule);
    ro.observe(front);
    const fonts = document.fonts;
    fonts?.addEventListener?.("loadingdone", schedule);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      ro.disconnect();
      fonts?.removeEventListener?.("loadingdone", schedule);
    };
  }, [layoutAll]);

  // Attach mobile touch swipe handlers to all 6 rolls and the lead slab
  useEffect(() => {
    const cleanups: Array<() => void> = [];
    for (const sec of NEWS_SECTIONS) {
      const roll = rollRefs.current[sec.key];
      if (!roll) continue;
      const key = sec.key;
      cleanups.push(
        attachSwipe(roll, {
          start: () => runtimeRef.current[key].pages.length > 1,
          move: (dx, w) => {
            const rt = runtimeRef.current[key];
            const dir = dx < 0 ? 1 : -1;
            if (rt.peek?.dir !== dir) {
              rt.peek?.sheet.remove();
              const page = (rt.page + dir + rt.pages.length) % rt.pages.length;
              const cur = roll.querySelector<HTMLDivElement>(".news-sheet:last-child");
              const sheet = makeSheet(key, page);
              if (cur && sheet) rt.peek = { dir, page, cur, sheet };
            }
            if (rt.peek) {
              rt.peek.cur.style.transform = `translateX(${dx}px)`;
              rt.peek.sheet.style.transform = `translateX(${dx + dir * (w + 14)}px)`;
            }
          },
          end: (dx, w, commit) => {
            const rt = runtimeRef.current[key];
            const k = rt.peek;
            rt.peek = null;
            rt.holdUntil = performance.now() + MANUAL_HOLD_MS;
            if (!k || !k.sheet.isConnected) return;
            const far = k.dir * (w + 14);
            const out = commit ? k.cur : k.sheet;
            const stay = commit ? k.sheet : k.cur;
            if (isReducedMotion()) {
              out.remove();
              stay.style.transform = "";
            } else {
              const timing: KeyframeAnimationOptions = { duration: 240, easing: "cubic-bezier(.2,.8,.3,1)", fill: "forwards" };
              const x = (n: number) => ({ transform: `translateX(${n}px)` });
              out.animate([x(commit ? dx : dx + far), x(commit ? -far : far)], timing).onfinish = () => out.remove();
              const anim = stay.animate([x(commit ? dx + far : dx), x(0)], timing);
              anim.onfinish = () => {
                stay.style.transform = "";
                anim.cancel();
              };
            }
            if (commit) {
              rt.page = k.page;
              if (stay !== roll.lastElementChild) roll.append(stay);
              updatePlaceText(key);
            }
          },
        }),
      );
    }

    const slab = slabRef.current;
    if (slab) {
      const follow = (dx: number) => {
        const text = slabTextRef.current;
        if (!text) return;
        text.style.transform = dx ? `translateX(${dx * 0.55}px)` : "";
        text.style.opacity = dx ? String(Math.max(0.25, 1 - Math.abs(dx) / 260)) : "";
      };
      cleanups.push(
        attachSwipe(slab, {
          start: () => {
            if (stateRef.current.focusItems.length < 2) return false;
            leadHeldRef.current = true;
            return true;
          },
          move: (dx) => follow(dx),
          end: (dx, _w, commit) => {
            follow(0);
            leadHeldRef.current = false;
            if (commit) goLead(curLeadRef.current + (dx < 0 ? 1 : -1));
            leadRunRef.current = -4000;
          },
        }),
      );
    }

    return () => {
      for (const fn of cleanups) fn();
    };
  }, [goLead, makeSheet, updatePlaceText]);

  // 200ms heartbeat tick: countdown, auto-refresh, lead rotation, staggered column flip
  useEffect(() => {
    let last = performance.now();
    const tick = () => {
      const nowPerf = performance.now();
      const dt = Math.min(1000, nowPerf - last);
      last = nowPerf;

      const s = stateRef.current;
      const waitMs = s.nextRefreshAtMs - Date.now();
      if (waitSpanRef.current) {
        waitSpanRef.current.textContent = s.t("news.nextRefresh", formatCountdown(waitMs, s.locale));
      }
      if (waitMs <= 0 && !document.hidden && !s.refreshing) {
        s.onRefresh();
      }

      if (s.paused || document.hidden || s.overlayOpen || isReducedMotion()) return;

      if (s.focusItems.length > 1 && !isInteractiveBusy(leadSectionRef.current) && !leadHeldRef.current) {
        leadRunRef.current += dt;
        const bar = runBarRefs.current[curLeadRef.current];
        if (bar) bar.style.transform = `scaleX(${Math.min(1, Math.max(0, leadRunRef.current / LEAD_ROTATE_MS))})`;
        if (leadRunRef.current >= LEAD_ROTATE_MS) goLead(curLeadRef.current + 1);
      }

      flipRunRef.current += dt;
      if (flipRunRef.current >= FLIP_ROTATE_MS) {
        flipRunRef.current = 0;
        for (let k = 0; k < NEWS_SECTIONS.length; k++) {
          const sec = NEWS_SECTIONS[turnAtRef.current++ % NEWS_SECTIONS.length];
          const rt = runtimeRef.current[sec.key];
          const colEl = colRefs.current[sec.key];
          if (
            isInteractiveBusy(colEl)
            || rt.peek
            || nowPerf < rt.holdUntil
            || s.arrivedSections.has(sec.key)
            || rt.pages.length < 2
          ) {
            continue;
          }
          turnSection(sec.key, 1, false);
          break;
        }
      }
    };

    tick();
    const id = window.setInterval(tick, 200);
    return () => {
      window.clearInterval(id);
      window.cancelAnimationFrame(rafRef.current);
      if (leadTimerRef.current !== null) window.clearTimeout(leadTimerRef.current);
    };
  }, [goLead, turnSection]);

  const dateParts = useMemo(() => formatMastheadDate(nowDate, locale), [nowDate, locale]);
  const updatedHm = formatHM(updatedAtMs);

  function commitWatchInput(submit: boolean) {
    setAddingWatch(false);
    const val = watchDraft.trim();
    setWatchDraft("");
    if (submit && val) onAddWatch(val);
  }

  const radarTotal = radar?.total ?? items.length;
  const freshText = stale
    ? updatedAtMs
      ? t("news.staleNotice", updatedHm)
      : t("news.staleNoCache")
    : !hasRefreshedOnce
      ? t("news.recentHour", recentHourCount)
      : lastArrivedCount > 0
        ? t("news.arrivedCount", lastArrivedCount)
        : t("news.noNewItems");

  return (
    <div className="news-front" ref={frontRef}>
      <div className="news-mast">
        <h1>{t("news.masthead")}</h1>
        <p>
          <b>{dateParts.primary}</b>
          {dateParts.secondary}
        </p>
      </div>

      <div className="news-ear">
        <div className="news-clock">
          <div className="news-clock-main">
            <div className={`news-stamp${stampTurned ? " is-turned" : ""}`}>
              <span>{updatedHm}</span>
              <small>{t("news.updatedLabel")}</small>
            </div>
            <p className={`news-fresh-line${stale ? " is-stale" : ""}`} role={stale ? "status" : undefined}>
              <b className="news-got">{freshText}</b>
              {!stale && (
                <span className="news-opt">
                  {locale === "zh" ? "，" : " · "}
                  <span className="news-wait" ref={waitSpanRef}>
                    {t("news.nextRefresh", formatCountdown(nextRefreshAtMs - Date.now(), locale))}
                  </span>
                </span>
              )}
            </p>
          </div>
          <div className="news-clock-act">
            <button
              className="news-pause"
              type="button"
              aria-pressed={paused}
              aria-label={paused ? t("news.resume") : t("news.pause")}
              title={paused ? t("news.resume") : t("news.pause")}
              onClick={() => setPaused((p) => !p)}
            >
              {paused ? (
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M8 5v14l11-7z" fill="currentColor" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M7 5h3.4v14H7zM13.6 5H17v14h-3.4z" fill="currentColor" />
                </svg>
              )}
            </button>
            <button
              className={`news-refresh${refreshing ? " is-busy" : ""}`}
              type="button"
              disabled={refreshing}
              aria-label={refreshing ? t("news.refreshing") : t("news.refreshNow")}
              title={refreshing ? t("news.refreshing") : t("news.refreshNow")}
              onClick={onRefresh}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M20 12a8 8 0 1 1-2.6-5.9M20 3.5v4.7h-4.7" fill="none" stroke="currentColor" strokeWidth="2.2" />
              </svg>
            </button>
            {isAdmin && (
              <button
                className="news-settings-btn"
                type="button"
                aria-label={t("news.settingsTrigger")}
                title={t("news.settingsTrigger")}
                onClick={onOpenSettings}
              >
                <SlidersHorizontal aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div className="news-tools">
          <div className="news-watch" role="group" aria-label={t("news.watchGroupAria")}>
            {allWatchWords.map((word) => {
              const active = watchSet.has(word);
              const count = watchCounts.get(word) ?? 0;
              return (
                <button
                  key={word}
                  className="news-chip"
                  type="button"
                  aria-pressed={active}
                  onClick={() => onToggleWatch(word)}
                >
                  {active ? (
                    <BeatHeartIcon />
                  ) : (
                    <svg className="news-heart" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M12 20.6 4.2 13C1.9 10.7 2 7 4.3 5a5.2 5.2 0 0 1 7.7.9A5.2 5.2 0 0 1 19.7 5c2.3 2 2.4 5.7.1 8z" />
                    </svg>
                  )}
                  <span>{watchChipLabel(word, t)}</span>
                  <i>{count}</i>
                </button>
              );
            })}
            {addingWatch ? (
              <input
                ref={watchInputRef}
                className="news-chip-input"
                type="text"
                maxLength={WATCH_WORD_MAX_LEN}
                value={watchDraft}
                placeholder={t("news.watchInputPlaceholder")}
                aria-label={t("news.watchInputAria")}
                onChange={(e) => setWatchDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitWatchInput(true);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    commitWatchInput(false);
                  }
                }}
                onBlur={() => commitWatchInput(true)}
              />
            ) : (
              <button
                className="news-chip news-chip-add"
                type="button"
                title={t("news.watchAddTitle")}
                onClick={() => setAddingWatch(true)}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="2.2" />
                </svg>
                <span>{t("news.watchAdd")}</span>
              </button>
            )}
          </div>
          {hasRadarEntry && (
            <button className="news-radar-mini" type="button" onClick={onOpenRadar}>
              {t("news.radarMini")}
            </button>
          )}
        </div>
      </div>

      <div className="news-rule" aria-hidden="true" />

      <section className={`news-lead${hasRadarEntry ? "" : " no-radar"}`} ref={leadSectionRef} aria-label={t("news.leadRegionAria")}>
        <button
          ref={slabRef}
          className={`news-slab${leadTurning ? " is-turning" : ""}`}
          type="button"
          onClick={() => {
            const current = focusItems[curLead];
            if (current) onOpenItem(current, current.section);
          }}
        >
          <canvas ref={canvasRef} aria-hidden="true" />
          <div className="news-slab-text" ref={slabTextRef} />
        </button>

        <ul className="news-guide">
          {focusItems.map((item, k) => {
            const active = k === curLead;
            const hasHit = findItemHits(item, watchSet).length > 0;
            return (
              <li key={item.key}>
                <button
                  type="button"
                  aria-current={active ? "true" : undefined}
                  aria-label={t("news.leadItemAria", k + 1, item.text)}
                  onClick={() => goLead(k)}
                >
                  <span className="news-tag">{t(`news.sectionShort.${item.section}`)}</span>
                  <span className="news-t">{item.text}</span>
                  {hasHit && <BeatHeartIcon />}
                  <time>{formatHM(item.at)}</time>
                  <span
                    className="news-run"
                    ref={(node) => {
                      runBarRefs.current[k] = node;
                    }}
                  />
                </button>
              </li>
            );
          })}
        </ul>

        {hasRadarEntry && (
          <button className="news-radar" type="button" onClick={onOpenRadar}>
            <b>{t("news.radarLabel")}</b>
            <span>{t("news.radarCount", radarTotal)}</span>
            <em>{t("news.radarBrowse")}</em>
          </button>
        )}
      </section>

      <div className="news-cols">
        {NEWS_SECTIONS.map((sec) => {
          const label = t(`news.section.${sec.key}`);
          const totalInSec = itemsBySection[sec.key].length;
          const hitCount = sectionHitCounts[sec.key];
          const isArrived = arrivedSections.has(sec.key);

          return (
            <section
              key={sec.key}
              ref={(node) => {
                colRefs.current[sec.key] = node;
              }}
              className={`news-col${isArrived ? " is-arrived" : ""}${hitCount > 0 ? " has-hits" : ""}`}
              aria-label={label}
            >
              <div className="news-strip">
                <button
                  className="news-strip-name"
                  type="button"
                  title={t("news.stripAllTitle", label)}
                  onClick={() => onOpenSection(sec.key)}
                >
                  <span>
                    {locale === "zh" && sec.zhLead ? (
                      <>
                        <b>{sec.zhLead}</b>
                        {sec.zhRest}
                      </>
                    ) : (
                      label
                    )}
                  </span>
                  <i className="news-strip-all">
                    {t("news.stripAll")}
                    <small>{totalInSec}</small>
                  </i>
                </button>

                <button
                  className="news-strip-hits"
                  type="button"
                  hidden={hitCount <= 0}
                  title={hitCount > 0 ? t("news.stripHitsTitle", hitCount) : undefined}
                  aria-label={hitCount > 0 ? t("news.stripHitsAria", label, hitCount) : undefined}
                  onClick={() => jumpToNextHit(sec.key)}
                >
                  {hitCount > 0 && (
                    <>
                      <BeatHeartIcon />
                      {hitCount}
                    </>
                  )}
                </button>

                <div className="news-strip-pager">
                  <button
                    className="news-strip-flip news-strip-up"
                    type="button"
                    title={t("news.stripPrev")}
                    aria-label={t("news.stripPrevAria", label)}
                    onClick={() => turnSection(sec.key, -1, true)}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="m6 14.5 6-6 6 6" fill="none" stroke="currentColor" strokeWidth="2.2" />
                    </svg>
                  </button>
                  <span
                    className="news-strip-page"
                    ref={(node) => {
                      placeRefs.current[sec.key] = node;
                    }}
                  />
                  <button
                    className="news-strip-flip news-strip-down"
                    type="button"
                    title={t("news.stripNext")}
                    aria-label={t("news.stripNextAria", label)}
                    onClick={() => turnSection(sec.key, 1, true)}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="m6 9.5 6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.2" />
                    </svg>
                  </button>
                </div>
              </div>

              <div
                className="news-roll"
                ref={(node) => {
                  rollRefs.current[sec.key] = node;
                }}
              />

              <button
                className="news-more"
                type="button"
                ref={(node) => {
                  moreBtnRefs.current[sec.key] = node;
                }}
                onClick={() => onOpenSection(sec.key)}
              >
                <span
                  ref={(node) => {
                    morePageRefs.current[sec.key] = node;
                  }}
                />
                <b>{t("news.stripAll")}</b>
              </button>
            </section>
          );
        })}
      </div>
    </div>
  );
}
