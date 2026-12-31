import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";
import {
  PRESET_WATCH_WORDS,
  WATCH_MAX_CUSTOM,
  WATCH_MAX_SELECTED,
  addCustomWatchWord,
  assignLeadArts,
  buildRadarCategoryUrl,
  cleanNewsTitle,
  detectArrivedItems,
  findItemHits,
  formatCountdown,
  formatMastheadDate,
  formatNewsDue,
  formatNewsSource,
  matchesWatchWord,
  normalizeNewsItems,
  normalizeWatchState,
  parseTokenList,
  safeHttpUrl,
  selectFocusItems,
  toggleWatchWord,
} from "../src/features/news/model.ts";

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

test("news page uses self-hosted fonts, live route, Overlay reuse, and zero backdrop blur", async () => {
  const [fontsCss, routes, overlays, newsCss, ofl] = await Promise.all([
    readFile(new URL("../src/features/news/fonts.css", import.meta.url), "utf8"),
    readFile(new URL("../src/app/routes.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/features/news/NewsOverlays.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/features/news/news.css", import.meta.url), "utf8"),
    readFile(new URL("../src/public/fonts/OFL-1.1.txt", import.meta.url), "utf8"),
  ]);

  assert.doesNotMatch(fontsCss, /https?:\/\//);
  assert.match(routes, /path:\s*"\/news"[^}]*status:\s*"live"/);
  assert.match(overlays, /from "@\/shared\/ui\/Overlay"/);
  assert.doesNotMatch(overlays, /dangerouslySetInnerHTML/);
  assert.doesNotMatch(newsCss.replace(/\/\*[\s\S]*?\*\//g, ""), /backdrop-filter/);
  assert.match(ofl, /SIL OPEN FONT LICENSE Version 1\.1/);

  const fontsDir = new URL("../src/public/fonts/", import.meta.url);
  const files = await readdir(fontsDir);
  assert.ok(files.includes("paper-brush.woff2"));
  let totalBytes = 0;
  for (const name of files) {
    if (!name.endsWith(".woff2")) continue;
    const info = await stat(new URL(name, fontsDir));
    totalBytes += info.size;
  }
  assert.ok(totalBytes > 100_000, "Expected self-hosted font slices");
  assert.ok(totalBytes <= 12 * 1024 * 1024, `Self-hosted fonts exceeded 12 MB: ${totalBytes}`);
});
