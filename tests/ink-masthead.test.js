import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  DEFAULT_WALLPAPER_FOCUS,
  HALFTONE_MIN_RADIUS,
  computeAttenuation,
  computeDotRadius,
  computeLuminanceQuantiles,
  computeMastheadGeometry,
  mapBrightnessToHalftone,
  resolveWallpaperFocus,
} from "../src/shared/lib/halftone.ts";
import {
  formatChineseNumeral,
  formatLunarDate,
  formatSearchDate,
  localDateKey,
  msUntilNextMidnight,
} from "../src/shared/lib/date-format.ts";

const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/;

test("wallpaper focus lookup matches built-in presets and falls back safely for external URLs", () => {
  assert.equal(resolveWallpaperFocus("/backgrounds/cosmos.webp"), 0.5);
  assert.equal(resolveWallpaperFocus("/backgrounds/beach.webp"), 0.22);
  assert.equal(resolveWallpaperFocus("/backgrounds/supercar.webp"), 0.3);
  assert.equal(resolveWallpaperFocus("/backgrounds/portrait.webp"), 0.22);
  assert.equal(resolveWallpaperFocus("https://cdn.example/backgrounds/beach.webp"), 0.22);
  assert.equal(resolveWallpaperFocus("https://cdn.example/custom.jpg"), DEFAULT_WALLPAPER_FOCUS);
  assert.equal(resolveWallpaperFocus(null), DEFAULT_WALLPAPER_FOCUS);
  assert.equal(resolveWallpaperFocus(""), DEFAULT_WALLPAPER_FOCUS);
});

test("brightness maps monotonically to halftone strength and disables dots at zero", () => {
  assert.deepEqual(mapBrightnessToHalftone(0), { active: false, dotStrength: 0, dotAlpha: 0, fallbackOpacity: 0 });
  assert.deepEqual(mapBrightnessToHalftone(-0.2), { active: false, dotStrength: 0, dotAlpha: 0, fallbackOpacity: 0 });
  assert.deepEqual(mapBrightnessToHalftone(Number.NaN), { active: false, dotStrength: 0, dotAlpha: 0, fallbackOpacity: 0 });

  const full = mapBrightnessToHalftone(1);
  assert.equal(full.active, true);
  assert.equal(full.dotStrength, 1);
  assert.equal(full.dotAlpha, 1);
  assert.ok(full.fallbackOpacity > 0 && full.fallbackOpacity <= 0.22);

  // Over-range values clamp cleanly to full strength
  assert.deepEqual(mapBrightnessToHalftone(1.8), full);

  // Monotonic progression across slider range
  const samples = [0.2, 0.4, 0.6, 0.8, 1.0].map(mapBrightnessToHalftone);
  for (let i = 1; i < samples.length; i++) {
    assert.ok(samples[i].dotStrength > samples[i - 1].dotStrength);
    assert.ok(samples[i].dotAlpha > samples[i - 1].dotAlpha);
    assert.ok(samples[i].fallbackOpacity > samples[i - 1].fallbackOpacity);
  }
});

test("masthead geometry guards zero/invalid widths and uses phone step 4 vs desktop step 4.6", () => {
  assert.equal(computeMastheadGeometry(0, false), null);
  assert.equal(computeMastheadGeometry(-100, true), null);
  assert.equal(computeMastheadGeometry(Number.NaN, false), null);

  const desktop = computeMastheadGeometry(1440, false);
  assert.deepEqual(desktop, {
    width: 1440,
    height: 490,
    head: 60,
    step: 4.6,
    gw: Math.ceil(1440 / 4.6) + 2,
    gh: Math.ceil(490 / 4.6) + 2,
  });

  const phone = computeMastheadGeometry(390, true);
  assert.deepEqual(phone, {
    width: 390,
    height: 347,
    head: 97,
    step: 4,
    gw: Math.ceil(390 / 4) + 2,
    gh: Math.ceil(347 / 4) + 2,
  });
});

test("luminance quantiles stretch brightness, handle flat/empty buffers, and attenuate text zones", () => {
  // Empty input is safe
  const empty = computeLuminanceQuantiles(new Uint8ClampedArray(0), 0);
  assert.equal(empty.lum.length, 0);
  assert.equal(empty.lo, 0);
  assert.equal(empty.hi, 1);

  // Linear grayscale ramp 0..255
  const ramp = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i++) {
    ramp[i * 4] = i;
    ramp[i * 4 + 1] = i;
    ramp[i * 4 + 2] = i;
    ramp[i * 4 + 3] = 255;
  }
  const q = computeLuminanceQuantiles(ramp, 256);
  assert.equal(q.lum.length, 256);
  assert.ok(q.lo > 0.02 && q.lo < 0.06, `expected lo near 0.04, got ${q.lo}`);
  assert.ok(q.hi > 0.96 && q.hi <= 1, `expected hi near 0.985, got ${q.hi}`);

  // Uniform flat image never produces NaN
  const flat = new Uint8ClampedArray(16 * 4).fill(128);
  const fq = computeLuminanceQuantiles(flat, 16);
  const flatCtx = { width: 1440, head: 60, step: 4.6, phone: false, page: "search", dotStrength: 1 };
  assert.equal(computeDotRadius(fq.lum[0], fq.lo, fq.hi, 100, 200, flatCtx), 0);

  // Text quiet zones: search date center & header corners are heavily dimmed compared to open edges
  const searchCtx = { width: 1440, head: 60, step: 4.6, phone: false, page: "search", dotStrength: 1 };
  const atDateCenter = computeAttenuation(720, 190, searchCtx);
  const atOuterEdge = computeAttenuation(80, 260, searchCtx);
  const atHeaderLeft = computeAttenuation(120, 30, searchCtx);
  assert.ok(atDateCenter < 0.25, `date center should be muted, got ${atDateCenter}`);
  assert.ok(atHeaderLeft < 0.2, `header left should be muted, got ${atHeaderLeft}`);
  assert.ok(atOuterEdge > atDateCenter * 3, `outer edge (${atOuterEdge}) should exceed center (${atDateCenter})`);

  // Nav title area on left is quieter than open right side
  const navCtx = { width: 1440, head: 60, step: 4.6, phone: false, page: "nav", dotStrength: 1 };
  const navTitle = computeAttenuation(240, 120, navCtx);
  const navRight = computeAttenuation(1200, 120, navCtx);
  assert.ok(navTitle < 0.35 && navRight > 0.65, `nav attenuation expected quiet left (${navTitle}) and bright right (${navRight})`);

  // Radii below minimum threshold cull to 0; bright open spots draw crisp dots
  assert.equal(computeDotRadius(0.05, 0.04, 0.985, 720, 190, searchCtx), 0);
  const brightDot = computeDotRadius(0.98, 0.04, 0.985, 80, 260, searchCtx);
  assert.ok(brightDot >= HALFTONE_MIN_RADIUS && brightDot <= 4.6 * 0.8 + 0.01);
  assert.equal(computeDotRadius(0.98, 0.04, 0.985, 80, 260, { ...searchCtx, dotStrength: 0 }), 0);
});

test("search masthead date formats Chinese numerals, lunar date, and EN/ID locales accurately", async () => {
  assert.equal(formatChineseNumeral(1), "一");
  assert.equal(formatChineseNumeral(10), "十");
  assert.equal(formatChineseNumeral(11), "十一");
  assert.equal(formatChineseNumeral(19), "十九");
  assert.equal(formatChineseNumeral(20), "二十");
  assert.equal(formatChineseNumeral(21), "廿一");
  assert.equal(formatChineseNumeral(29), "廿九");
  assert.equal(formatChineseNumeral(30), "三十");
  assert.equal(formatChineseNumeral(31), "卅一");

  const dec31 = new Date(2026, 11, 31, 12, 0, 0);
  const zh = formatSearchDate(dec31, "zh");
  assert.equal(zh.headline, "十二月卅一日");
  assert.equal(zh.weekday, "星期四");
  assert.equal(zh.isBrush, true);
  assert.ok(zh.secondary.startsWith("农历") || zh.secondary === "2026年");
  assert.equal(zh.secondary, formatLunarDate(dec31));

  const jan20 = new Date(2026, 0, 20, 12, 0, 0);
  assert.equal(formatSearchDate(jan20, "zh").headline, "一月二十日");
  const apr30 = new Date(2026, 3, 30, 12, 0, 0);
  assert.equal(formatSearchDate(apr30, "zh").headline, "四月三十日");
  const oct10 = new Date(2026, 9, 10, 12, 0, 0);
  assert.equal(formatSearchDate(oct10, "zh").headline, "十月十日");

  const en = formatSearchDate(dec31, "en");
  assert.equal(en.isBrush, false);
  assert.equal(en.secondary, "2026");
  assert.doesNotMatch(en.headline + en.weekday, CJK_RE);
  assert.match(en.headline, /December\s+31|31\s+December/);

  const id = formatSearchDate(dec31, "id");
  assert.equal(id.isBrush, false);
  assert.equal(id.secondary, "2026");
  assert.doesNotMatch(id.headline + id.weekday, CJK_RE);
  assert.match(id.headline, /Desember/);

  assert.equal(localDateKey(dec31), "2026-12-31");
  const ms = msUntilNextMidnight(new Date(2026, 11, 31, 23, 59, 50, 0));
  assert.ok(ms >= 10_000 && ms <= 12_000);

  // Every required calligraphy glyph is included in paper-brush-2.woff2 unicode-range
  const fontsCss = await readFile(new URL("../src/shared/theme/fonts.css", import.meta.url), "utf8");
  const brushLine = fontsCss.split("\n").find((line) => line.includes("paper-brush-2.woff2")) ?? "";
  for (const ch of "资讯日报站点导航一二三四五六七八九十廿卅月") {
    const hex = ch.codePointAt(0).toString(16).toUpperCase().padStart(4, "0");
    assert.ok(brushLine.includes(`U+${hex}`), `Missing U+${hex} (${ch}) in Paper Brush unicode-range`);
  }
});
