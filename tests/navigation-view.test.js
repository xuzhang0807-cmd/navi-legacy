import test from "node:test";
import assert from "node:assert/strict";
import {
  COMMON_SITES_LIMIT,
  applyGroupOrder,
  applySiteOrder,
  buildNavigationView,
  buildQuickSites,
  legacyNavigationHash,
  moveId,
  normalizeQuery,
  resolveNavigationEmptyState,
  shouldIncludeEmptyGroups,
} from "../src/features/navigation/view.ts";

const site = (id, groupId, name, extra = {}) => ({ id, groupId, name, url: `https://${name.toLowerCase()}.example/`, icon: null, description: "", isPublic: true, order: id, ...extra });

function sample() {
  return {
    visibility: "private",
    favorites: [12, 21],
    groups: [
      { id: 2, name: "私密后台", isPublic: false, order: 2, sites: [site(21, 2, "Panel", { notes: "限 IP" })] },
      { id: 1, name: "常用", isPublic: true, order: 1, sites: [site(12, 1, "Notion", { order: 2, description: "笔记" }), site(11, 1, "GitHub", { order: 1 }), site(13, 1, "Secret", { isPublic: false, order: 3, notes: "账号在密码库" })] },
      { id: 3, name: "空分类", isPublic: true, order: 3, sites: [] },
    ],
  };
}

test("guest preview drops private groups, private sites and favorites", () => {
  const view = buildNavigationView(sample(), { asGuest: true, query: "", includeEmptyGroups: false });
  assert.deepEqual(view.sections.map((section) => section.key), ["group-1"]);
  assert.deepEqual(view.sections[0].sites.map((item) => item.name), ["GitHub", "Notion"]);
  assert.deepEqual(view.totals, { groups: 2, sites: 2, privateSites: 0 });
});

test("owner view sorts by order, counts private sites and puts favorites first", () => {
  const view = buildNavigationView(sample(), { asGuest: false, query: "", includeEmptyGroups: false });
  assert.deepEqual(view.sections.map((section) => section.key), ["favorites", "group-1", "group-2"]);
  assert.deepEqual(view.sections[0].sites.map((item) => item.id), [12, 21]);
  assert.deepEqual(view.sections[1].sites.map((item) => item.name), ["GitHub", "Notion", "Secret"]);
  assert.deepEqual(view.totals, { groups: 3, sites: 4, privateSites: 2 });
});

test("empty groups appear only while editing without a search", () => {
  assert.ok(buildNavigationView(sample(), { asGuest: false, query: "", includeEmptyGroups: true }).sections.some((section) => section.key === "group-3"));
  assert.ok(!buildNavigationView(sample(), { asGuest: false, query: "git", includeEmptyGroups: true }).sections.some((section) => section.key === "group-3"));
});

test("search matches every term across name, description and url, and notes only for the owner", () => {
  const owner = buildNavigationView(sample(), { asGuest: false, query: "  密码库 ", includeEmptyGroups: false });
  assert.equal(owner.matched, 1);
  assert.ok(!owner.sections.some((section) => section.kind === "favorites"));
  assert.equal(buildNavigationView(sample(), { asGuest: true, query: "密码库", includeEmptyGroups: false }).matched, 0);
  assert.equal(buildNavigationView(sample(), { asGuest: true, query: "notion 笔记", includeEmptyGroups: false }).matched, 1);
  assert.equal(buildNavigationView(sample(), { asGuest: true, query: "notion github", includeEmptyGroups: false }).matched, 0);
  assert.equal(buildNavigationView(sample(), { asGuest: true, query: "常用 git", includeEmptyGroups: false }).matched, 1);
  assert.equal(buildNavigationView(sample(), { asGuest: false, query: "私密后台", includeEmptyGroups: false }).matched, 1);
  assert.equal(buildNavigationView(sample(), { asGuest: true, query: "私密后台", includeEmptyGroups: false }).matched, 0);
  assert.equal(normalizeQuery("  A   b "), "a b");
});

test("ordering helpers move ids and renumber orders", () => {
  assert.deepEqual(moveId([1, 2, 3], 1, 2), [2, 3, 1]);
  assert.deepEqual(moveId([1, 2, 3], 3, -5), [3, 1, 2]);
  const same = [1, 2, 3];
  assert.equal(moveId(same, 2, 1), same);
  const reordered = applySiteOrder(sample(), 1, [13, 11, 12]);
  assert.deepEqual(reordered.groups.find((group) => group.id === 1).sites.map((item) => [item.id, item.order]), [[13, 1], [11, 2], [12, 3]]);
  assert.deepEqual(applyGroupOrder(sample(), [3, 1, 2]).groups.map((group) => [group.id, group.order]), [[2, 3], [1, 2], [3, 1]]);
});

test("owner quick sites keep favorites order, mark private sites and skip deleted or repeated ids", () => {
  const data = { ...sample(), favorites: [21, 99, 12, 21, 13] };
  const quick = buildQuickSites(data, "owner");
  assert.equal(quick.kind, "favorites");
  assert.equal(quick.title, "收藏");
  assert.deepEqual(quick.sites.map((item) => [item.site.id, item.isPrivate]), [[21, true], [12, false], [13, true]]);
  assert.deepEqual(buildQuickSites({ ...sample(), favorites: [] }, "owner").sites, []);
});

test("public quick sites take the first 8 public sites in public groups by order, ignoring favorites", () => {
  const many = Array.from({ length: 7 }, (_, index) => site(40 + index, 4, `Tool${index}`, { order: 7 - index }));
  const data = {
    ...sample(),
    favorites: [21, 13],
    groups: [...sample().groups, { id: 4, name: "工具", isPublic: true, order: 0, sites: many }],
  };
  const quick = buildQuickSites(data, "public");
  assert.equal(COMMON_SITES_LIMIT, 8);
  assert.equal(quick.kind, "common");
  assert.equal(quick.title, "常用站点");
  assert.deepEqual(quick.sites.map((item) => item.site.id), [46, 45, 44, 43, 42, 41, 40, 11]);
  assert.ok(quick.sites.every((item) => !item.isPrivate));
  const small = buildQuickSites(sample(), "public");
  assert.deepEqual(small.sites.map((item) => item.site.name), ["GitHub", "Notion"]);
  assert.deepEqual(buildQuickSites({ visibility: "public", favorites: [], groups: [] }, "public").sites, []);
});

test("only old directory anchors are treated as legacy navigation hashes", () => {
  assert.equal(legacyNavigationHash("#favorites"), "#favorites");
  assert.equal(legacyNavigationHash("#group-3"), "#group-3");
  for (const hash of ["", "#", "#main", "#group-", "#group-0", "#group-3x", "#favorites-1"]) assert.equal(legacyNavigationHash(hash), null);
});

test("first empty group is shown directly in admin normal view while guest and viewer stay unchanged", () => {
  const onlyEmptyGroup = {
    visibility: "private",
    favorites: [],
    groups: [{ id: 10, name: "常用", isPublic: true, order: 1, sites: [] }],
  };

  assert.equal(shouldIncludeEmptyGroups(onlyEmptyGroup, { editing: false, isAdmin: true }), true);
  const adminView = buildNavigationView(onlyEmptyGroup, {
    asGuest: false,
    query: "",
    includeEmptyGroups: shouldIncludeEmptyGroups(onlyEmptyGroup, { editing: false, isAdmin: true }),
  });
  assert.deepEqual(adminView.sections.map((section) => section.key), ["group-10"]);
  assert.equal(resolveNavigationEmptyState(adminView, true), "none");

  // 站长在已有空分类时搜索，仍走搜索无结果提示
  const adminSearch = buildNavigationView(onlyEmptyGroup, {
    asGuest: false,
    query: "github",
    includeEmptyGroups: shouldIncludeEmptyGroups(onlyEmptyGroup, { editing: false, isAdmin: true }),
  });
  assert.equal(adminSearch.sections.length, 0);
  assert.equal(resolveNavigationEmptyState(adminSearch, true), "search");

  // 访客和只读成员保持原样：不展示空分类，仍走 public 空态
  assert.equal(shouldIncludeEmptyGroups(onlyEmptyGroup, { editing: false, isAdmin: false }), false);
  const guestView = buildNavigationView(onlyEmptyGroup, { asGuest: true, query: "", includeEmptyGroups: false });
  assert.equal(guestView.sections.length, 0);
  assert.equal(resolveNavigationEmptyState(guestView, false), "public");
  const viewerView = buildNavigationView(onlyEmptyGroup, { asGuest: false, query: "", includeEmptyGroups: false });
  assert.equal(viewerView.sections.length, 0);
  assert.equal(resolveNavigationEmptyState(viewerView, false), "public");
});

test("admin empty state checks real group count instead of filtered sections", () => {
  const zeroGroups = { visibility: "private", favorites: [], groups: [] };
  const zeroView = buildNavigationView(zeroGroups, { asGuest: false, query: "", includeEmptyGroups: false });
  assert.equal(resolveNavigationEmptyState(zeroView, true), "admin-no-groups");

  // 即使未开启 includeEmptyGroups，只要真实分类数 > 0 也不应再误判为「还没有分类」
  const onlyEmptyGroup = {
    visibility: "private",
    favorites: [],
    groups: [{ id: 10, name: "私密", isPublic: false, order: 1, sites: [] }],
  };
  const filteredView = buildNavigationView(onlyEmptyGroup, { asGuest: false, query: "", includeEmptyGroups: false });
  assert.equal(filteredView.totals.groups, 1);
  assert.equal(resolveNavigationEmptyState(filteredView, true), "none");

  // 一旦已有站点，普通视图保持隐藏其他空分类
  assert.equal(shouldIncludeEmptyGroups(sample(), { editing: false, isAdmin: true }), false);
  assert.equal(shouldIncludeEmptyGroups(sample(), { editing: true, isAdmin: true }), true);
});
