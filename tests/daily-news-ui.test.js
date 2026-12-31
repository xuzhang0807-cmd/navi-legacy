import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";
import {
  DEFAULT_NEWS_COLUMNS,
  PRESET_WATCH_WORDS,
  WATCH_MAX_CUSTOM,
  WATCH_MAX_SELECTED,
  addCustomWatchWord,
  assignLeadArts,
  belongsToColumn,
  buildRadarCategoryUrl,
  chooseColumnSlot,
  cleanNewsTitle,
  countItemsForOption,
  detectArrivedItems,
  findItemHits,
  formatCountdown,
  formatMastheadDate,
  formatNewsDue,
  formatNewsSource,
  formatZhVerticalStrip,
  matchesWatchWord,
  normalizeNewsItems,
  normalizeWatchState,
  ownerColumnOf,
  parseTokenList,
  resolveNewsColumns,
  safeHttpUrl,
  selectFocusItems,
  toggleWatchWord,
} from "../src/features/news/model.ts";
import {
  NEWS_CACHE_KEY,
  NEWS_CACHE_TTL_MS,
  clearNewsCache,
  parseNewsCache,
  readNewsCache,
  writeNewsCache,
} from "../src/shared/lib/news-cache.ts";

const NOW = Date.parse("2026-12-31T09:16:00.000Z");

const sampleRaw = [
  {
    id: 1,
    section: "free",
    title: "🤯 10 亿 token 免费领！免绑卡。",
    note: "Articul8 免绑卡免费领10亿token",
    summary: "详细说明",
    source: "NodeLoc · 中文羊毛与VPS",
    url: "https://www.nodeloc.com/t/125173",
    publishedAt: "2026-12-31T09:00:00.000Z",
    firstSeenAt: "2026-12-31T09:01:00.000Z",
    dueAt: "2027-01-05T15:59:59.000Z",
    obtain: "conditional",
    hasImage: false,
  },
  {
    id: 2,
    section: "open",
    title: "【开源推广】8192 张昇腾芯片练出 285B AI 大模型",
    note: "国产开源大模型",
    summary: "",
    source: "LINUX DO · 前沿快讯",
    url: "https://linux.do/t/topic/3459360",
    publishedAt: "2026-12-31T07:00:00.000Z",
    firstSeenAt: "2026-12-31T07:02:00.000Z",
    dueAt: null,
    obtain: "free",
    hasImage: true,
  },
  {
    id: "x-codex",
    section: "x",
    title: "明天 Codex 有一次额度重置",
    note: "",
    summary: "",
    source: "X · @dotey",
    url: "https://x.com/dotey/status/1",
    publishedAt: "2026-12-31T08:50:00.000Z",
    firstSeenAt: "2026-12-31T08:50:00.000Z",
    dueAt: null,
    obtain: null,
    hasImage: false,
  },
  {
    id: 4,
    section: "dev",
    title: "AdalFlow 被投毒了，装过的先查版本",
    note: "开源包投毒预警",
    summary: "",
    source: "NodeSeek",
    url: "javascript:alert(1)",
    publishedAt: "2026-12-31T06:00:00.000Z",
    firstSeenAt: null,
    dueAt: null,
    obtain: null,
    hasImage: false,
  },
  {
    id: 5,
    section: "news",
    title: "LME铜价大涨5%，美国对精炼铜开征15%进口税",
    note: "铜价大涨",
    summary: "",
    source: "华尔街见闻",
    url: "https://wallstreetcn.com/articles/1",
    publishedAt: "2026-12-31T05:00:00.000Z",
    firstSeenAt: null,
    dueAt: null,
    obtain: null,
    hasImage: false,
  },
];

test("title cleaning, source formatting, and URL sanitization treat third-party text safely", () => {
  assert.equal(cleanNewsTitle("🤯 10 亿 token 免费领！免绑卡。"), "10 亿 token 免费领！免绑卡。");
  assert.equal(cleanNewsTitle("【开源推广】测试项目"), "测试项目");
  assert.equal(cleanNewsTitle("【快讯】重要动态"), "重要动态");
  assert.equal(formatNewsSource("NodeLoc · 中文羊毛与VPS", "free"), "NodeLoc");
  assert.equal(formatNewsSource("X · @dotey", "x"), "@dotey");
  assert.equal(formatNewsSource("华尔街见闻", "news"), "华尔街见闻");

  assert.equal(safeHttpUrl("https://example.com/a?b=1"), "https://example.com/a?b=1");
  assert.equal(safeHttpUrl("http://example.com/"), "http://example.com/");
  assert.equal(safeHttpUrl("javascript:alert(1)"), null);
  assert.equal(safeHttpUrl("data:text/html,<script>"), null);
  assert.equal(buildRadarCategoryUrl("https://ld.xublog.de", "ai"), "https://ld.xublog.de/?preset=all&category=ai");
  assert.equal(buildRadarCategoryUrl("javascript:void(0)", "ai"), null);

  const items = normalizeNewsItems(sampleRaw);
  assert.equal(items.length, 5);
  assert.equal(items[0].key, "1");
  assert.equal(items.find((i) => i.key === "4")?.safeUrl, null);
});

test("watch rules match recent, section, perk keywords, and case-insensitive text", () => {
  const items = normalizeNewsItems(sampleRaw);
  const byKey = new Map(items.map((i) => [i.key, i]));

  assert.equal(PRESET_WATCH_WORDS.length, 9);
  assert.equal(matchesWatchWord(byKey.get("1"), "最新", NOW), true);
  assert.equal(matchesWatchWord(byKey.get("2"), "最新", NOW), false);
  assert.equal(matchesWatchWord(byKey.get("1"), "福利", NOW), true);
  assert.equal(matchesWatchWord(byKey.get("1"), "羊毛", NOW), true);
  assert.equal(matchesWatchWord(byKey.get("5"), "新闻", NOW), true);
  assert.equal(matchesWatchWord(byKey.get("x-codex"), "codex", NOW), true);
  assert.equal(matchesWatchWord(byKey.get("x-codex"), "额度", NOW), true);

  assert.deepEqual(
    findItemHits(byKey.get("1"), new Set(["福利", "羊毛", "DeepSeek"]), NOW),
    ["福利", "羊毛"],
  );
});

test("watch mutations enforce 1-16 char length, deduplication, and 20-item caps", () => {
  let state = normalizeWatchState({ selected: [" 福利 ", "福利", "", "a".repeat(17)], custom: ["福利", " 银行 ", "银行"] });
  assert.deepEqual(state, { selected: ["福利"], custom: ["银行"] });

  const toggledOff = toggleWatchWord(state, "福利");
  assert.equal(toggledOff.ok, true);
  if (toggledOff.ok) state = toggledOff.next;
  assert.deepEqual(state.selected, []);

  const tooLong = addCustomWatchWord(state, "一二三四五六七八九十十一十二十三十四");
  assert.equal(tooLong.ok, false);
  if (!tooLong.ok) assert.equal(tooLong.reason, "too-long");

  const added = addCustomWatchWord(state, "  VPS  ");
  assert.equal(added.ok, true);
  if (added.ok) state = added.next;
  assert.deepEqual(state, { selected: ["VPS"], custom: ["银行", "VPS"] });

  const fullSelected = {
    selected: Array.from({ length: WATCH_MAX_SELECTED }, (_, i) => `w${i}`),
    custom: [],
  };
  assert.deepEqual(toggleWatchWord(fullSelected, "extra"), { ok: false, reason: "max-selected" });

  const fullCustom = {
    selected: [],
    custom: Array.from({ length: WATCH_MAX_CUSTOM }, (_, i) => `c${i}`),
  };
  assert.deepEqual(addCustomWatchWord(fullCustom, "newWord"), { ok: false, reason: "max-custom" });
});

test("focus selection, distinct lead art assignment, arrival detection, and localized formatters", () => {
  const items = normalizeNewsItems(sampleRaw);
  const focus = selectFocusItems(items, [1, 2, "x-codex", 4, 5]);
  assert.deepEqual(focus.map((i) => i.key), ["1", "2", "x-codex", "4", "5"]);

  const arts = assignLeadArts(focus);
  assert.equal(arts.get("1"), "coins");
  assert.equal(arts.get("2"), "chip");
  assert.equal(arts.get("x-codex"), "dial");
  assert.equal(arts.get("4"), "lock");
  assert.equal(arts.get("5"), "copper");
  assert.equal(new Set(arts.values()).size, 5);

  const fallbackFocus = selectFocusItems(items, []);
  assert.equal(fallbackFocus.length, 5);

  const arrived = detectArrivedItems(new Set(["1", "2", "x-codex"]), items);
  assert.equal(arrived.count, 2);
  assert.deepEqual([...arrived.arrivedSections].sort(), ["dev", "news"]);

  assert.equal(formatNewsDue("2027-01-05T15:59:59.000Z", "zh"), "1月5日截止");
  assert.match(formatNewsDue("2027-01-05T15:59:59.000Z", "en"), /^Ends /);
  assert.match(formatNewsDue("2027-01-05T15:59:59.000Z", "id"), /^Hingga /);
  assert.equal(formatCountdown(95_000, "zh"), "1 分 35 秒");
  assert.equal(formatCountdown(95_000, "en"), "1m 35s");
  assert.equal(formatCountdown(95_000, "id"), "1m 35d");

  const d = new Date("2026-12-31T08:00:00.000Z");
  assert.match(formatMastheadDate(d, "zh").primary, /12月31日/);
  assert.equal(formatMastheadDate(d, "en").secondary, "2026");
  assert.equal(formatMastheadDate(d, "id").secondary, "2026");

  assert.deepEqual(parseTokenList("代充, 出租\n拼车，代充"), ["代充", "出租", "拼车"]);
});

test("news page uses self-hosted fonts, live route, Overlay reuse, non-blocking Google Fonts, solid hearts, and zero backdrop blur", async () => {
  const [fontsCss, routes, overlays, board, newsCss, indexHtml, ofl] = await Promise.all([
    readFile(new URL("../src/shared/theme/fonts.css", import.meta.url), "utf8"),
    readFile(new URL("../src/app/routes.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/features/news/NewsOverlays.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/features/news/NewsBoard.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/features/news/news.css", import.meta.url), "utf8"),
    readFile(new URL("../src/index.html", import.meta.url), "utf8"),
    readFile(new URL("../src/public/fonts/OFL-1.1.txt", import.meta.url), "utf8"),
  ]);

  assert.doesNotMatch(fontsCss, /https?:\/\//);
  assert.match(routes, /path:\s*"\/news"[^}]*status:\s*"live"/);
  assert.match(overlays, /from "@\/shared\/ui\/Overlay"/);
  assert.doesNotMatch(overlays, /dangerouslySetInnerHTML/);
  assert.doesNotMatch(overlays, /BeatHeartIcon|news-beat/);
  assert.doesNotMatch(board, /BeatHeartIcon|createBeatSvg|news-beat/);
  assert.doesNotMatch(newsCss, /--news-beat|\.news-beat|@keyframes\s+news-(?:beat|waves)/);
  assert.doesNotMatch(newsCss.replace(/\/\*[\s\S]*?\*\//g, ""), /backdrop-filter/);
  assert.match(indexHtml, /<link\s+rel="stylesheet"\s+media="print"\s+data-async-fonts\s+href="https:\/\/fonts\.googleapis\.com/);
  assert.doesNotMatch(indexHtml, /onload=/i);
  assert.match(ofl, /SIL OPEN FONT LICENSE Version 1\.1/);

  const fontsDir = new URL("../src/public/fonts/", import.meta.url);
  const files = await readdir(fontsDir);
  assert.ok(files.includes("paper-brush-2.woff2"));
  assert.ok(!files.includes("paper-brush.woff2"));
  let totalBytes = 0;
  for (const name of files) {
    if (!name.endsWith(".woff2")) continue;
    const info = await stat(new URL(name, fontsDir));
    totalBytes += info.size;
  }
  assert.ok(totalBytes > 100_000, "Expected self-hosted font slices");
  assert.ok(totalBytes <= 12 * 1024 * 1024, `Self-hosted fonts exceeded 12 MB: ${totalBytes}`);
});

test("custom 6 columns enforce deduplication, X exclusivity, swap, backfill, and arrived column routing", () => {
  const allowed = new Set(["ai", "finance", "tech", "vps"]);
  assert.deepEqual(resolveNewsColumns(null, allowed), [...DEFAULT_NEWS_COLUMNS]);
  assert.deepEqual(
    resolveNewsColumns(["news", "c-finance", "c-blocked", "dev", "x", "news"], allowed),
    ["news", "c-finance", "free", "dev", "x", "deal"],
  );

  // Swap when target already occupies another slot; replace when unused
  const initial = [...DEFAULT_NEWS_COLUMNS];
  const replaced = chooseColumnSlot(initial, 0, "c-finance");
  assert.deepEqual(replaced, ["c-finance", "deal", "open", "dev", "x", "news"]);
  const swapped = chooseColumnSlot(replaced, 0, "news");
  assert.deepEqual(swapped, ["news", "deal", "open", "dev", "x", "c-finance"]);
  assert.equal(new Set(swapped).size, 6);

  const customItems = normalizeNewsItems([
    { ...sampleRaw[0], id: 101, section: "free", category: "ai" },
    { ...sampleRaw[0], id: 102, section: "free", category: "goods" },
    { ...sampleRaw[4], id: 103, section: "news", category: "finance" },
    { ...sampleRaw[4], id: 104, section: "news", category: "news" },
    { ...sampleRaw[2], id: "x-fin", section: "x", category: "finance" },
  ]);
  const cols = ["free", "c-finance", "c-ai", "dev", "x", "news"];

  // Every item appears in at most one column; X stays only in x
  for (const it of customItems) {
    const owners = cols.filter((col) => belongsToColumn(it, col, cols));
    assert.equal(owners.length, 1, `item ${it.key} should match exactly one column, got ${owners.join(",")}`);
  }
  assert.equal(ownerColumnOf(customItems.find((i) => i.key === "101"), cols), "c-ai");
  assert.equal(ownerColumnOf(customItems.find((i) => i.key === "102"), cols), "free");
  assert.equal(ownerColumnOf(customItems.find((i) => i.key === "103"), cols), "c-finance");
  assert.equal(ownerColumnOf(customItems.find((i) => i.key === "104"), cols), "news");
  assert.equal(ownerColumnOf(customItems.find((i) => i.key === "x-fin"), cols), "x");

  assert.equal(countItemsForOption(customItems, "c-finance"), 1);
  assert.equal(countItemsForOption(customItems, "x"), 1);

  const arrived = detectArrivedItems(new Set(["102", "104"]), customItems, cols);
  assert.deepEqual([...arrived.arrivedColumns].sort(), ["c-ai", "c-finance", "x"]);

  // Vertical Chinese label formatting handles ASCII leads and slash-separated taxonomy labels
  assert.deepEqual(formatZhVerticalStrip("AI 额度"), { lead: "AI", rest: "额度", sizeClass: "" });
  assert.deepEqual(formatZhVerticalStrip("VPS/主机"), { lead: "VPS", rest: "主机", sizeClass: "" });
  assert.deepEqual(formatZhVerticalStrip("经济/商业"), {
    rest: "经济/商业",
    splitParts: ["经济", "商业"],
    sizeClass: "is-xlong",
  });
});

test("account-scoped news cache isolates accounts, enforces 24h TTL, strips radar fields, and degrades safely on broken storage", () => {
  const map = new Map();
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
  const feed = {
    updatedAt: "2026-12-31T09:00:00.000Z",
    stale: false,
    nextSyncAt: "2026-12-31T09:05:00.000Z",
    radarUrl: "https://radar.secret.example",
    radar: { total: 99, groups: [] },
    columns: ["free", "c-finance", "open", "dev", "x", "news"],
    categories: [{ key: "finance", label: "经济/商业" }],
    focus: [1],
    items: [sampleRaw[0]],
  };
  const watch = { selected: ["福利"], custom: ["Codex"] };

  // Guest / loading keys are never persisted
  assert.equal(writeNewsCache("guest::", feed, watch, { storage, now: NOW }), false);
  assert.equal(writeNewsCache("loading", feed, watch, { storage, now: NOW }), false);
  assert.equal(map.size, 0);

  // Valid write strips radarUrl and radar from stored payload
  assert.equal(writeNewsCache("admin:blog:Alice", feed, watch, { storage, now: NOW }), true);
  assert.ok(!map.get(NEWS_CACHE_KEY).includes("radar.secret.example"));

  // Same account reads within 24h
  const hit = readNewsCache("admin:blog:Alice", { storage, now: NOW + NEWS_CACHE_TTL_MS - 1 });
  assert.ok(hit);
  assert.equal(hit.identityKey, "admin:blog:Alice");
  assert.deepEqual(hit.feed.columns, feed.columns);
  assert.deepEqual(hit.watch, watch);

  // Different account MUST NOT read Alice's cache and immediately clears it
  assert.equal(readNewsCache("viewer:blog:Bob", { storage, now: NOW + 1000 }), null);
  assert.equal(map.has(NEWS_CACHE_KEY), false);

  // Expired cache (> 24h) is rejected and cleared
  writeNewsCache("viewer:blog:Bob", feed, watch, { storage, now: NOW });
  assert.equal(readNewsCache("viewer:blog:Bob", { storage, now: NOW + NEWS_CACHE_TTL_MS }), null);
  assert.equal(map.has(NEWS_CACHE_KEY), false);

  // Logout / guest preview clear removes cache
  writeNewsCache("viewer:blog:Bob", feed, watch, { storage, now: NOW });
  clearNewsCache(storage);
  assert.equal(readNewsCache("viewer:blog:Bob", { storage, now: NOW + 100 }), null);

  // Corrupted JSON is rejected and cleared
  for (const broken of ["{bad", "null", "[]", JSON.stringify({ v: 2 }), JSON.stringify({ v: 1, identityKey: "guest::" })]) {
    assert.equal(parseNewsCache(broken, NOW), null);
  }
  map.set(NEWS_CACHE_KEY, "{corrupted");
  assert.equal(readNewsCache("viewer:blog:Bob", { storage, now: NOW }), null);
  assert.equal(map.has(NEWS_CACHE_KEY), false);

  // Unavailable / throwing storage never throws
  const brokenStorage = {
    getItem() { throw new Error("SecurityError"); },
    setItem() { throw new Error("QuotaExceededError"); },
    removeItem() { throw new Error("SecurityError"); },
  };
  assert.equal(writeNewsCache("viewer:blog:Bob", feed, watch, { storage: brokenStorage, now: NOW }), false);
  assert.equal(readNewsCache("viewer:blog:Bob", { storage: brokenStorage, now: NOW }), null);
  assert.doesNotThrow(() => clearNewsCache(brokenStorage));
});
