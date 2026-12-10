import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_ENGINE, SEARCH_ENGINES, buildSearchUrl, resolveEngineId } from "../src/features/search/engines.ts";

test("engine table is fixed HTTPS targets with Google as the default", () => {
  assert.equal(DEFAULT_ENGINE, "google");
  assert.deepEqual(SEARCH_ENGINES.map((engine) => engine.id), ["google", "bing", "duckduckgo"]);
  for (const engine of SEARCH_ENGINES) assert.equal(new URL(engine.action).protocol, "https:");
});

test("unknown or missing stored engine ids fall back to Google", () => {
  assert.equal(resolveEngineId("bing"), "bing");
  assert.equal(resolveEngineId("duckduckgo"), "duckduckgo");
  for (const value of ["baidu", "", null, undefined, 1, "Google"]) assert.equal(resolveEngineId(value), "google");
});

test("queries are trimmed and form-encoded, keeping Chinese and reserved characters intact", () => {
  const cases = [
    ["中文 搜索", "q=%E4%B8%AD%E6%96%87+%E6%90%9C%E7%B4%A2"],
    ["C++ & C#", "q=C%2B%2B+%26+C%23"],
    ["100% 真实", "q=100%25+%E7%9C%9F%E5%AE%9E"],
    ["a=b?c/d", "q=a%3Db%3Fc%2Fd"],
    ['"exact phrase" site:github.com', "q=%22exact+phrase%22+site%3Agithub.com"],
    ["😀 emoji", "q=%F0%9F%98%80+emoji"],
    ["  前后空格  ", "q=%E5%89%8D%E5%90%8E%E7%A9%BA%E6%A0%BC"],
    ["a  b", "q=a++b"],
  ];
  for (const [input, query] of cases) assert.equal(buildSearchUrl("google", input), `https://www.google.com/search?${query}`);
  assert.equal(buildSearchUrl("bing", "中文"), "https://www.bing.com/search?q=%E4%B8%AD%E6%96%87");
  assert.equal(buildSearchUrl("duckduckgo", "中文"), "https://duckduckgo.com/?q=%E4%B8%AD%E6%96%87");
  for (const engine of SEARCH_ENGINES) {
    const url = new URL(buildSearchUrl(engine.id, "C++ & C# 中文"));
    assert.equal(url.searchParams.get("q"), "C++ & C# 中文");
    assert.equal(url.hash, "");
  }
});

test("empty and whitespace-only queries do not build a URL", () => {
  for (const value of ["", "   ", "\t\n"]) assert.equal(buildSearchUrl("google", value), null);
});
