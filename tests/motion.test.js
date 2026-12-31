import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { LAUNCH_MS } from "../src/features/navigation/card-burst.ts";
import { parseCachedSiteConfig } from "../src/shared/config/site-config-cache.ts";

const src = new URL("../src/", import.meta.url);
const read = (path) => readFile(new URL(path, src), "utf8");
const withoutComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

/** 拆出 [选择器, 声明] 列表；@media 等外层只取里面的规则。 */
function rules(css) {
  return [...withoutComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => [selector.trim(), body]);
}

const validConfig = {
  siteName: "Navi", siteTitle: "导航", siteDescription: "", siteIcon: null, blogUrl: null,
  defaultTheme: "dark", backgroundImage: "/backgrounds/beach.webp", backgroundOpacity: 0.8,
};

test("cached site config round-trips, and malformed or outdated caches are ignored", () => {
  assert.deepEqual(parseCachedSiteConfig(JSON.stringify(validConfig)), validConfig);
  assert.deepEqual(parseCachedSiteConfig(JSON.stringify({ ...validConfig, unexpected: 1 })), validConfig);
  for (const raw of [null, "", "{", "null", "[]", "1"]) assert.equal(parseCachedSiteConfig(raw), null);
  for (const [key, value] of [["siteName", undefined], ["siteIcon", 3], ["defaultTheme", "sepia"], ["backgroundOpacity", 9], ["backgroundOpacity", "1"], ["backgroundImage", undefined]]) {
    assert.equal(parseCachedSiteConfig(JSON.stringify({ ...validConfig, [key]: value })), null, `${key} = ${String(value)}`);
  }
});

test("the card hover target never moves, so hover cannot oscillate at its edges", async () => {
  const moving = /(?:^|[;\s])(?:transform|translate|scale|rotate|margin(?:-\w+)?|top|bottom)\s*:/;
  for (const [selector, body] of rules(await read("features/navigation/nav.css"))) {
    for (const part of selector.split(/,(?![^(]*\))/)) {
      // 以 .nav-card 自身（而不是其内部元素）结尾的选择器
      if (/\.nav-card(?:\.[\w-]+|:[\w-]+(?:\((?:[^()]|\([^()]*\))*\))?)*$/.test(part.trim())) assert.doesNotMatch(body, moving, part.trim());
    }
  }
});

test("hovering never creates a pseudo-element, which would swallow the card's pointerleave", async () => {
  for (const [selector, body] of rules(await read("features/navigation/nav.css"))) {
    if (/:hover/.test(selector) && /::(?:before|after)/.test(selector)) assert.doesNotMatch(body, /(?:^|[;\s])content\s*:/, selector);
  }
});

test("the card opening effect stays within 1.5 to 2 seconds, and zero backdrop blur remains", async () => {
  assert.ok(LAUNCH_MS >= 1500 && LAUNCH_MS <= 2000, String(LAUNCH_MS));
  const files = (await readdir(src, { recursive: true })).filter((name) => name.endsWith(".css"));
  for (const file of files) {
    assert.doesNotMatch(withoutComments(await read(file)), /backdrop-filter/, file);
  }
});

test("a lifted card is solid paper, and hovering never dims neighbouring cards", async () => {
  const css = rules(await read("features/navigation/nav.css"));
  const face = css.find(([selector]) => selector === ".nav-card[data-launch] .nav-card-face");
  assert.match(face?.[1] ?? "", /background-color:\s*var\(--(?:paper|card-solid)\)/);
  const dim = css.filter(([selector, body]) => /:has\(\.nav-card[^)]*:hover\)/.test(selector) && /opacity/.test(body));
  assert.equal(dim.length, 0);
});

test("no idle animation loops except loading skeletons, no heartbeat loop, and no legacy glass/wallpaper filter transitions", async () => {
  const allowedInfinite = new Set([".nav-skeleton-card", ".news-skeleton-bar"]);
  const files = (await readdir(src, { recursive: true })).filter((name) => name.endsWith(".css"));
  for (const file of files) {
    const css = withoutComments(await read(file));
    assert.doesNotMatch(css, /\.news-beat\b|@keyframes\s+news-(?:beat|waves)\b/, `${file}: stale heartbeat style`);
    assert.doesNotMatch(css, /\.has-bg\b|\.site-bg\b|\.site-ambient\b|--glass-|--chroma-|--ambient-/, `${file}: stale glass/wallpaper rule`);
    for (const [selector, body] of rules(css)) {
      if (/\binfinite\b/.test(body)) assert.ok(allowedInfinite.has(selector), `${file}: ${selector}`);
    }
  }
  for (const [selector, body] of rules(await read("app/layout/layout.css"))) {
    if (selector.includes(".ink-masthead")) assert.doesNotMatch(body, /transition[^;]*filter/, selector);
  }
});
