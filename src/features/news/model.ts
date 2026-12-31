/*
 * 资讯日报纯逻辑层：分栏与自选六栏去重/对调/补齐、标题清洗、关注词匹配与校验、焦点/到货识别、网点图映射与时间格式。
 * 不依赖 React 或路径别名，tests/daily-news-ui.test.js 可直接导入。
 */
import type { Locale } from "../../shared/i18n/locale.ts";
import type {
  NewsArtKey,
  NewsCategoryOption,
  NewsColumnKey,
  NewsFineColumnKey,
  NewsItem,
  NewsRadarGroup,
  NewsSectionKey,
  NewsWatch,
} from "./types.ts";

export type NormalizedNewsItem = NewsItem & {
  category: string;
  key: string;
  at: number;
  text: string;
  displaySource: string;
  safeUrl: string | null;
};

export type SectionMeta = {
  key: NewsSectionKey;
  zhLead?: string;
  zhRest?: string;
};

export const NEWS_SECTIONS: readonly SectionMeta[] = [
  { key: "free" },
  { key: "deal" },
  { key: "open" },
  { key: "dev", zhLead: "AI", zhRest: "开发" },
  { key: "x" },
  { key: "news" },
];

export const DEFAULT_NEWS_COLUMNS: readonly NewsSectionKey[] = ["free", "deal", "open", "dev", "x", "news"];

export const FINE_COLUMN_PREFIX = "c-";

export const EXCLUDED_FINE_CATEGORIES: ReadonlySet<string> = new Set(["noise", "other"]);

export const PRESET_WATCH_WORDS = [
  "最新",
  "福利",
  "羊毛",
  "新闻",
  "额度",
  "补货",
  "DeepSeek",
  "Claude",
  "Codex",
] as const;

export type PresetWatchWord = (typeof PRESET_WATCH_WORDS)[number];

export const WATCH_WORD_MAX_LEN = 16;
export const WATCH_MAX_SELECTED = 20;
export const WATCH_MAX_CUSTOM = 20;

export const LEAD_ROTATE_MS = 8000;
export const FLIP_ROTATE_MS = 3000;
export const REFRESH_INTERVAL_MS = 5 * 60_000;
export const NEW_BADGE_MS = 10 * 60_000;
export const HOUR_MS = 60 * 60_000;
export const ARRIVED_HIGHLIGHT_MS = 9000;
export const SWAP_HIGHLIGHT_MS = 1600;
export const MANUAL_HOLD_MS = 12000;

export const KNOWN_BLOCK_CATEGORIES = [
  "trade",
  "carpool",
  "ai",
  "dev",
  "security",
  "hardware",
  "software",
  "cloud",
  "vps",
  "domain",
  "media",
  "game",
  "goods",
  "bankcard",
  "lottery",
  "offline",
  "invite",
  "opensource",
  "design",
  "pan",
  "course",
  "edu",
  "finance",
  "stock",
  "tech",
  "news",
  "other",
] as const;

export const DEFAULT_RADAR_GROUPS: readonly NewsRadarGroup[] = [
  {
    label: "福利与交易",
    cats: [
      { key: "trade", label: "二手/交易" },
      { key: "ai", label: "AI 额度" },
      { key: "vps", label: "VPS/主机" },
      { key: "game", label: "游戏" },
      { key: "software", label: "软件授权" },
      { key: "lottery", label: "抽奖/抽选" },
      { key: "carpool", label: "拼车/合租" },
      { key: "goods", label: "实物/优惠" },
      { key: "cloud", label: "云服务" },
      { key: "media", label: "影音会员" },
      { key: "bankcard", label: "银行卡/支付" },
      { key: "invite", label: "邀请码" },
      { key: "domain", label: "域名/建站" },
      { key: "offline", label: "实物福利" },
    ],
  },
  {
    label: "技术与工具",
    cats: [
      { key: "opensource", label: "开源软件" },
      { key: "dev", label: "开发/工程" },
      { key: "security", label: "安全/网络" },
      { key: "hardware", label: "硬件/数码" },
      { key: "design", label: "设计/素材" },
    ],
  },
  {
    label: "内容与学习",
    cats: [
      { key: "pan", label: "网盘资源" },
      { key: "edu", label: "教育/考试" },
      { key: "course", label: "网课/教程" },
    ],
  },
  {
    label: "新闻与资讯",
    cats: [
      { key: "news", label: "综合资讯" },
      { key: "tech", label: "科技动态" },
      { key: "finance", label: "经济/商业" },
      { key: "stock", label: "股票/市场" },
    ],
  },
  {
    label: "其它",
    cats: [{ key: "other", label: "其它" }],
  },
];

const SECTION_SET = new Set<string>(DEFAULT_NEWS_COLUMNS);

export function normalizeCategoryKey(raw: string | null | undefined): string {
  return String(raw ?? "").normalize("NFKC").toLowerCase().trim();
}

export function isBaseSectionKey(key: string): key is NewsSectionKey {
  return SECTION_SET.has(key);
}

export function isFineColumnKey(key: string): key is NewsFineColumnKey {
  return key.startsWith(FINE_COLUMN_PREFIX) && key.length > FINE_COLUMN_PREFIX.length;
}

export function fineCategoryKey(key: NewsColumnKey): string | null {
  return isFineColumnKey(key) ? key.slice(FINE_COLUMN_PREFIX.length) : null;
}

export function fineColumnKey(categoryKey: string): NewsFineColumnKey {
  return `${FINE_COLUMN_PREFIX}${normalizeCategoryKey(categoryKey)}`;
}

export function normalizeCategoryOptions(
  raw: readonly NewsCategoryOption[] | null | undefined,
): NewsCategoryOption[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: NewsCategoryOption[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry.key !== "string") continue;
    const key = normalizeCategoryKey(entry.key);
    if (!key || EXCLUDED_FINE_CATEGORIES.has(key) || seen.has(key)) continue;
    seen.add(key);
    const label = typeof entry.label === "string" && entry.label.trim() ? entry.label.trim() : key;
    out.push({ key, label });
  }
  return out;
}

/**
 * 解析并补齐当前账号的六栏配置：
 * - 保留仍在允许集合中的不重复项在其原位置；
 * - 缺失、重复或已失效（如被站长屏蔽）的槽位按默认栏目顺序补齐；
 * - 始终返回恰好 6 个不重复的有效栏位键。
 */
export function resolveNewsColumns(
  saved: readonly string[] | null | undefined,
  allowedFineKeys: ReadonlySet<string>,
): NewsColumnKey[] {
  const valid = new Set<string>(DEFAULT_NEWS_COLUMNS);
  for (const key of allowedFineKeys) {
    const norm = normalizeCategoryKey(key);
    if (norm && !EXCLUDED_FINE_CATEGORIES.has(norm)) {
      valid.add(`${FINE_COLUMN_PREFIX}${norm}`);
    }
  }
  if (!Array.isArray(saved)) return [...DEFAULT_NEWS_COLUMNS];
  const slots: Array<NewsColumnKey | null> = new Array(DEFAULT_NEWS_COLUMNS.length).fill(null);
  const used = new Set<string>();
  for (let i = 0; i < DEFAULT_NEWS_COLUMNS.length; i++) {
    const candidate = saved[i];
    if (typeof candidate === "string" && valid.has(candidate) && !used.has(candidate)) {
      slots[i] = candidate as NewsColumnKey;
      used.add(candidate);
    }
  }
  const fallback = DEFAULT_NEWS_COLUMNS.filter((key) => !used.has(key));
  let nextFallback = 0;
  for (let i = 0; i < slots.length; i++) {
    if (slots[i] === null) slots[i] = fallback[nextFallback++];
  }
  return slots as NewsColumnKey[];
}

/** 切换某栏类别；若目标类别已在其它栏，则两栏对调。 */
export function chooseColumnSlot(
  current: readonly NewsColumnKey[],
  slotIndex: number,
  targetKey: NewsColumnKey,
): NewsColumnKey[] {
  if (slotIndex < 0 || slotIndex >= current.length || current[slotIndex] === targetKey) {
    return [...current];
  }
  const next = [...current];
  const otherIndex = next.indexOf(targetKey);
  if (otherIndex >= 0) {
    next[otherIndex] = next[slotIndex];
  }
  next[slotIndex] = targetKey;
  return next;
}

/**
 * 判断条目是否归属指定栏位：
 * - 细类单独成栏时，收录该细类的所有非 X 条目，且这些条目不再出现在大栏中；
 * - X 条目只属于 X 动态（x），绝不落入任何细类栏；
 * - 同一条在当前 6 栏中至多出现一次。
 */
export function belongsToColumn(
  item: Pick<NormalizedNewsItem, "section" | "category">,
  columnKey: NewsColumnKey,
  activeColumns: readonly NewsColumnKey[],
): boolean {
  if (isFineColumnKey(columnKey)) {
    const cat = columnKey.slice(FINE_COLUMN_PREFIX.length);
    return item.section !== "x" && item.category === cat;
  }
  if (columnKey === "x") return item.section === "x";
  if (item.section !== columnKey) return false;
  for (const active of activeColumns) {
    if (isFineColumnKey(active) && active.slice(FINE_COLUMN_PREFIX.length) === item.category) {
      return false;
    }
  }
  return true;
}

/** 返回条目在当前 6 栏中的归属栏；若不在当前 6 栏中，回退到其原始大栏。 */
export function ownerColumnOf(
  item: Pick<NormalizedNewsItem, "section" | "category">,
  activeColumns: readonly NewsColumnKey[],
): NewsColumnKey {
  for (const col of activeColumns) {
    if (belongsToColumn(item, col, activeColumns)) return col;
  }
  return item.section;
}

/** 计算选择面板中每个类别在近 24 小时内的条目数。 */
export function countItemsForOption(
  items: readonly Pick<NormalizedNewsItem, "section" | "category">[],
  optionKey: NewsColumnKey,
): number {
  if (isFineColumnKey(optionKey)) {
    const cat = optionKey.slice(FINE_COLUMN_PREFIX.length);
    let count = 0;
    for (const item of items) {
      if (item.section !== "x" && item.category === cat) count++;
    }
    return count;
  }
  let count = 0;
  for (const item of items) {
    if (item.section === optionKey) count++;
  }
  return count;
}

export function isDefaultColumns(columns: readonly NewsColumnKey[]): boolean {
  return (
    columns.length === DEFAULT_NEWS_COLUMNS.length
    && DEFAULT_NEWS_COLUMNS.every((key, i) => columns[i] === key)
  );
}

/** 拆解中文竖排栏头标签，支持 ASCII 前缀合字（如 AI、VPS）和较长标签分级缩小。 */
export function formatZhVerticalStrip(label: string): {
  lead?: string;
  rest: string;
  splitParts?: [string, string];
  sizeClass: "" | "is-long" | "is-xlong";
} {
  const trimmed = label.trim();
  const asciiLead = /^([A-Z]{2,3})[\s/]+(.+)$/.exec(trimmed) ?? /^([A-Z]{2,3})([\u4e00-\u9fff].+)$/.exec(trimmed);
  if (asciiLead) {
    const lead = asciiLead[1];
    const rest = asciiLead[2].trim();
    const units = 1 + [...rest].length;
    return {
      lead,
      rest,
      sizeClass: units >= 5 ? "is-xlong" : units >= 4 ? "is-long" : "",
    };
  }
  if (trimmed.includes("/")) {
    const [a, ...b] = trimmed.split("/");
    const head = a.trim();
    const tail = b.join("/").trim();
    if (head && tail) {
      const units = [...head].length + [...tail].length;
      return {
        rest: trimmed,
        splitParts: [head, tail],
        sizeClass: units >= 4 ? "is-xlong" : "is-long",
      };
    }
  }
  const compact = trimmed.replace(/\s+/g, "");
  const chars = [...compact].length;
  return {
    rest: compact,
    sizeClass: chars >= 5 ? "is-xlong" : chars >= 4 ? "is-long" : "",
  };
}

export function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export function buildRadarCategoryUrl(radarUrl: string, categoryKey?: string): string | null {
  const safe = safeHttpUrl(radarUrl);
  if (!safe) return null;
  const url = new URL(safe);
  url.searchParams.set("preset", "all");
  if (categoryKey) url.searchParams.set("category", categoryKey);
  return url.toString();
}

/** 仅去掉表情符号和「【快讯】」类栏目已说明的前缀，原文照样当文本渲染。 */
export function cleanNewsTitle(raw: string): string {
  const cleaned = raw
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "")
    .replace(/^【(快讯|开源|开源分享|开源推广|开源自荐|开发者自荐)】/, "")
    .trim();
  return cleaned || raw.trim();
}

export function formatNewsSource(source: string, section: NewsSectionKey): string {
  const trimmed = source.trim();
  if (!trimmed) return "";
  if (trimmed.includes(" · ")) {
    const [head, tail] = trimmed.split(" · ");
    return (section === "x" ? tail || head : head).trim();
  }
  return trimmed;
}

export function itemTimestamp(item: Pick<NewsItem, "publishedAt" | "firstSeenAt">): number {
  const pub = item.publishedAt ? Date.parse(item.publishedAt) : NaN;
  if (!Number.isNaN(pub)) return pub;
  const seen = item.firstSeenAt ? Date.parse(item.firstSeenAt) : NaN;
  return Number.isNaN(seen) ? 0 : seen;
}

export function normalizeNewsItems(items: readonly NewsItem[]): NormalizedNewsItem[] {
  const out: NormalizedNewsItem[] = [];
  for (const item of items) {
    if (!item || !SECTION_SET.has(item.section)) continue;
    out.push({
      ...item,
      category: normalizeCategoryKey(item.category),
      note: (item.note || "").trim(),
      summary: (item.summary || "").trim(),
      key: String(item.id),
      at: itemTimestamp(item),
      text: cleanNewsTitle(item.title || ""),
      displaySource: formatNewsSource(item.source || "", item.section),
      safeUrl: safeHttpUrl(item.url),
    });
  }
  out.sort((a, b) => b.at - a.at);
  return out;
}

const WATCH_RULES: Record<string, (item: NormalizedNewsItem, combined: string, now: number) => boolean> = {
  最新: (item, _t, now) => item.at > 0 && now - item.at < HOUR_MS,
  福利: (item) => item.section === "free",
  羊毛: (item, t) =>
    (item.section === "free" || item.section === "deal")
    && /羊毛|白嫖|免费|免绑卡|限免|喜加一|免工本费|送/.test(t),
  新闻: (item) => item.section === "news",
};

export function matchesWatchWord(item: NormalizedNewsItem, word: string, now = Date.now()): boolean {
  const combined = item.note ? `${item.text} ${item.note}` : item.text;
  const rule = WATCH_RULES[word];
  if (rule && rule(item, combined, now)) return true;
  return combined.toLowerCase().includes(word.toLowerCase());
}

export function findItemHits(
  item: NormalizedNewsItem,
  selected: ReadonlySet<string>,
  now = Date.now(),
): string[] {
  if (!selected.size) return [];
  const found: string[] = [];
  for (const word of selected) {
    if (matchesWatchWord(item, word, now)) found.push(word);
  }
  return found;
}

export function isPresetWatchWord(word: string): word is PresetWatchWord {
  return (PRESET_WATCH_WORDS as readonly string[]).includes(word);
}

export function sanitizeWatchList(list: readonly string[], max: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const trimmed = String(raw ?? "").trim();
    const len = [...trimmed].length;
    if (len < 1 || len > WATCH_WORD_MAX_LEN || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= max) break;
  }
  return out;
}

export function normalizeWatchState(raw: Partial<NewsWatch> | null | undefined): NewsWatch {
  const custom = sanitizeWatchList(
    (Array.isArray(raw?.custom) ? raw.custom : []).filter((w) => !isPresetWatchWord(String(w ?? "").trim())),
    WATCH_MAX_CUSTOM,
  );
  const selected = sanitizeWatchList(Array.isArray(raw?.selected) ? raw.selected : [], WATCH_MAX_SELECTED);
  return { selected, custom };
}

export function toggleWatchWord(
  current: NewsWatch,
  word: string,
): { ok: true; next: NewsWatch } | { ok: false; reason: "max-selected" } {
  const exists = current.selected.includes(word);
  if (exists) {
    return {
      ok: true,
      next: {
        selected: current.selected.filter((w) => w !== word),
        custom: current.custom,
      },
    };
  }
  if (current.selected.length >= WATCH_MAX_SELECTED) {
    return { ok: false, reason: "max-selected" };
  }
  return {
    ok: true,
    next: {
      selected: [...current.selected, word],
      custom: current.custom,
    },
  };
}

export function addCustomWatchWord(
  current: NewsWatch,
  rawInput: string,
): { ok: true; next: NewsWatch; word: string } | { ok: false; reason: "empty" | "too-long" | "max-custom" | "max-selected" } {
  const word = rawInput.trim();
  const len = [...word].length;
  if (!len) return { ok: false, reason: "empty" };
  if (len > WATCH_WORD_MAX_LEN) return { ok: false, reason: "too-long" };

  const alreadyPreset = isPresetWatchWord(word);
  const alreadyCustom = current.custom.includes(word);
  if (!alreadyPreset && !alreadyCustom && current.custom.length >= WATCH_MAX_CUSTOM) {
    return { ok: false, reason: "max-custom" };
  }
  const alreadySelected = current.selected.includes(word);
  if (!alreadySelected && current.selected.length >= WATCH_MAX_SELECTED) {
    return { ok: false, reason: "max-selected" };
  }
  return {
    ok: true,
    word,
    next: {
      custom: alreadyPreset || alreadyCustom ? current.custom : [...current.custom, word],
      selected: alreadySelected ? current.selected : [...current.selected, word],
    },
  };
}

export function selectFocusItems(
  items: readonly NormalizedNewsItem[],
  focusIds: readonly (number | string)[],
): NormalizedNewsItem[] {
  const byKey = new Map(items.map((item) => [item.key, item]));
  const picked: NormalizedNewsItem[] = [];
  const seen = new Set<string>();
  for (const id of focusIds) {
    const key = String(id);
    const hit = byKey.get(key);
    if (hit && !seen.has(key)) {
      seen.add(key);
      picked.push(hit);
      if (picked.length >= 5) return picked;
    }
  }
  if (picked.length > 0 || items.length === 0) return picked;

  // 兜底：若服务端 focus 为空但有条目，优先不同栏目按最新选 5 条
  const usedSections = new Set<NewsSectionKey>();
  for (const item of items) {
    if (!usedSections.has(item.section)) {
      usedSections.add(item.section);
      seen.add(item.key);
      picked.push(item);
      if (picked.length >= 5) return picked;
    }
  }
  for (const item of items) {
    if (!seen.has(item.key)) {
      seen.add(item.key);
      picked.push(item);
      if (picked.length >= 5) break;
    }
  }
  return picked;
}

export function detectArrivedItems(
  prevIds: ReadonlySet<string>,
  nextItems: readonly NormalizedNewsItem[],
  activeColumns: readonly NewsColumnKey[] = DEFAULT_NEWS_COLUMNS,
): {
  arrivedIds: Set<string>;
  arrivedSections: Set<NewsSectionKey>;
  arrivedColumns: Set<NewsColumnKey>;
  count: number;
} {
  const arrivedIds = new Set<string>();
  const arrivedSections = new Set<NewsSectionKey>();
  const arrivedColumns = new Set<NewsColumnKey>();
  for (const item of nextItems) {
    if (!prevIds.has(item.key)) {
      arrivedIds.add(item.key);
      arrivedSections.add(item.section);
      for (const col of activeColumns) {
        if (belongsToColumn(item, col, activeColumns)) {
          arrivedColumns.add(col);
          break;
        }
      }
    }
  }
  return { arrivedIds, arrivedSections, arrivedColumns, count: arrivedIds.size };
}

const ART_RULES: ReadonlyArray<[RegExp, NewsArtKey]> = [
  [/投毒|漏洞|安全|CVE|破解|锁|密码|密钥|劫持|security|malware|hack/i, "lock"],
  [/铜|金价|原油|股|债|通胀|央行|关税|FOMC|美元|财报|宏观|经济|进口税/i, "copper"],
  [/重置|额度|定时|倒计时|过期|限期|周期|schedule|reset|codex/i, "dial"],
  [/芯片|昇腾|算力|GPU|CPU|大模型|LLM|模型|参数|DeepSeek|Claude|GPT|Qwen|Gemini/i, "chip"],
  [/免绑卡|白嫖|免费领|token|credits|羊毛|红包|喜加一|白送|送/i, "coins"],
  [/折|优惠|补货|元旦|VPS|套餐|秒杀|券|特价|低价|月付|年付/i, "ticket"],
  [/开源|GitHub|终端|CLI|MCP|工具|编辑器|插件|仓库|协议|代码/i, "terminal"],
  [/全球|海外|出海|云服务|卫星|网络|国际|world|global|cloud/i, "globe"],
];

const SECTION_ART_FALLBACKS: Record<NewsSectionKey, readonly NewsArtKey[]> = {
  free: ["coins", "ticket", "lock", "dial", "chip", "terminal", "globe", "copper"],
  deal: ["ticket", "coins", "copper", "dial", "globe", "chip", "terminal", "lock"],
  open: ["terminal", "chip", "lock", "globe", "dial", "coins", "ticket", "copper"],
  dev: ["chip", "terminal", "lock", "dial", "globe", "coins", "ticket", "copper"],
  x: ["dial", "globe", "chip", "terminal", "coins", "lock", "ticket", "copper"],
  news: ["copper", "globe", "dial", "chip", "lock", "terminal", "coins", "ticket"],
};

export function pickLeadArtKey(item: Pick<NormalizedNewsItem, "section" | "text" | "note">, used: ReadonlySet<NewsArtKey>): NewsArtKey {
  const haystack = `${item.text} ${item.note}`;
  const candidates: NewsArtKey[] = [];
  for (const [pattern, art] of ART_RULES) {
    if (pattern.test(haystack) && !candidates.includes(art)) candidates.push(art);
  }
  for (const art of SECTION_ART_FALLBACKS[item.section]) {
    if (!candidates.includes(art)) candidates.push(art);
  }
  return candidates.find((art) => !used.has(art)) ?? candidates[0] ?? "chip";
}

export function assignLeadArts(focusItems: readonly NormalizedNewsItem[]): Map<string, NewsArtKey> {
  const used = new Set<NewsArtKey>();
  const map = new Map<string, NewsArtKey>();
  for (const item of focusItems) {
    const art = pickLeadArtKey(item, used);
    used.add(art);
    map.set(item.key, art);
  }
  return map;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

export function formatHM(ts: number): string {
  if (!ts || Number.isNaN(ts)) return "--:--";
  const d = new Date(ts);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function isSameDay(a: number, b: number): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

export function formatNewsWhen(ts: number, locale: Locale, now = Date.now()): string {
  if (!ts) return "";
  if (isSameDay(ts, now)) return formatHM(ts);
  if (isSameDay(ts, now - 86_400_000)) {
    const hm = formatHM(ts);
    if (locale === "zh") return `昨天 ${hm}`;
    if (locale === "en") return `Yesterday ${hm}`;
    return `Kemarin ${hm}`;
  }
  const d = new Date(ts);
  if (locale === "zh") return `${d.getMonth() + 1}月${d.getDate()}日`;
  const tag = locale === "id" ? "id-ID" : "en-US";
  return new Intl.DateTimeFormat(tag, { month: "short", day: "numeric" }).format(d);
}

export function formatNewsDue(dueAt: string | null | undefined, locale: Locale): string {
  if (!dueAt) return "";
  const ts = Date.parse(dueAt);
  if (Number.isNaN(ts)) return "";
  const d = new Date(ts);
  if (locale === "zh") return `${d.getMonth() + 1}月${d.getDate()}日截止`;
  const tag = locale === "id" ? "id-ID" : "en-US";
  const short = new Intl.DateTimeFormat(tag, { month: "short", day: "numeric" }).format(d);
  return locale === "en" ? `Ends ${short}` : `Hingga ${short}`;
}

export function formatCountdown(ms: number, locale: Locale): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const min = Math.floor(s / 60);
  const sec = s % 60;
  if (locale === "zh") {
    return min > 0 ? `${min} 分 ${pad2(sec)} 秒` : `${s} 秒`;
  }
  if (locale === "en") {
    return min > 0 ? `${min}m ${pad2(sec)}s` : `${s}s`;
  }
  return min > 0 ? `${min}m ${pad2(sec)}d` : `${s}d`;
}

export function formatMastheadDate(date: Date, locale: Locale): { primary: string; secondary: string } {
  if (locale === "zh") {
    const primary = `${date.getMonth() + 1}月${date.getDate()}日 星期${"日一二三四五六"[date.getDay()]}`;
    try {
      const parts = new Intl.DateTimeFormat("zh-CN-u-ca-chinese", { month: "long", day: "numeric" }).formatToParts(date);
      const dayRaw = parts.find((p) => p.type === "day")?.value ?? "";
      const monthRaw = parts.find((p) => p.type === "month")?.value ?? "";
      const n = parseInt(dayRaw, 10);
      const num = "十一二三四五六七八九";
      const day = Number.isNaN(n)
        ? dayRaw
        : n === 10 ? "初十" : n === 20 ? "二十" : n === 30 ? "三十" : "初十廿"[Math.floor(n / 10)] + num[n % 10];
      if (monthRaw && day) return { primary, secondary: `农历${monthRaw}${day}` };
    } catch {
      /* 某些运行时不含农历日历数据时回退公历年份 */
    }
    return { primary, secondary: `${date.getFullYear()}年` };
  }
  const tag = locale === "id" ? "id-ID" : "en-US";
  const primary = new Intl.DateTimeFormat(tag, { weekday: "short", month: "short", day: "numeric" }).format(date);
  return { primary, secondary: String(date.getFullYear()) };
}

/** 规范化屏蔽词或屏蔽分类输入（按行或逗号拆分，去首尾空格并去重）。 */
export function parseTokenList(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\n,，、]+/)) {
    const token = part.trim();
    if (!token || seen.has(token)) continue;
    seen.add(token);
    out.push(token);
  }
  return out;
}
