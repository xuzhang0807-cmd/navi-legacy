import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MESSAGES } from "../src/shared/i18n/messages.ts";
import {
  canManageIdentity,
  closeEditorByToken,
  createInitialGroupDraft,
  createInitialSiteDraft,
  isEditorBoundToIdentity,
  isGroupDraftDirty,
  isSiteDraftDirty,
  openEditorInstance,
  resolveActiveEditor,
} from "../src/features/navigation/editor-state.ts";

const readRepoFile = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");

test("editor binds to opening identity and immediately unmounts when session downgrades or changes", () => {
  const adminAlice = { identityKey: "admin:blog:alice", canManage: true };
  const adminBob = { identityKey: "admin:blog:bob", canManage: true };
  const guest = { identityKey: "guest::", canManage: false };
  const viewerAlice = { identityKey: "viewer:blog:alice", canManage: false };
  const guestPreview = { identityKey: "admin:blog:alice", canManage: false };
  const loading = { identityKey: "loading", canManage: false };

  assert.equal(canManageIdentity(adminAlice), true);
  assert.equal(canManageIdentity(guest), false);
  assert.equal(canManageIdentity(guestPreview), false);
  assert.equal(canManageIdentity(loading), false);

  const privateSite = {
    id: 7,
    groupId: 2,
    name: "Admin Panel",
    url: "https://internal.example/admin",
    icon: null,
    description: "内部面板",
    notes: "站长私密备注",
    isPublic: false,
    order: 1,
  };

  assert.equal(openEditorInstance({ kind: "site", site: privateSite }, guest, 1), null);
  assert.equal(openEditorInstance({ kind: "site", site: privateSite }, viewerAlice, 1), null);
  assert.equal(openEditorInstance({ kind: "site", site: privateSite }, guestPreview, 1), null);

  const instance = openEditorInstance({ kind: "site", site: privateSite }, adminAlice, 1);
  assert.ok(instance);
  assert.equal(instance.token, 1);
  assert.equal(instance.identityKey, "admin:blog:alice");

  assert.equal(resolveActiveEditor(instance, adminAlice), instance);
  assert.equal(isEditorBoundToIdentity(instance, guest), false);
  assert.equal(resolveActiveEditor(instance, guest), null);
  assert.equal(resolveActiveEditor(instance, viewerAlice), null);
  assert.equal(resolveActiveEditor(instance, guestPreview), null);
  assert.equal(resolveActiveEditor(instance, adminBob), null);
  assert.equal(resolveActiveEditor(instance, loading), null);
});

test("completion callback can only close the editor instance with a matching token", () => {
  const admin = { identityKey: "admin:blog:alice", canManage: true };
  const first = openEditorInstance({ kind: "group" }, admin, 1);
  const second = openEditorInstance({ kind: "site", groupId: 3 }, admin, 2);
  assert.ok(first && second);

  // 旧请求（token=1）完成时不能关闭后打开的编辑器（token=2）
  assert.equal(closeEditorByToken(second, first.token), second);
  // 令牌一致时关闭
  assert.equal(closeEditorByToken(second, second.token), null);
  // 已关闭时保持 null
  assert.equal(closeEditorByToken(null, first.token), null);
});

test("site and group draft dirty helpers distinguish edited drafts from initial values", () => {
  const groups = [{ id: 1 }, { id: 2 }];
  const initialNewSite = createInitialSiteDraft(undefined, 2, groups);
  assert.equal(initialNewSite.groupId, 2);
  assert.equal(initialNewSite.isPublic, true);
  assert.equal(isSiteDraftDirty({ ...initialNewSite }, initialNewSite), false);
  assert.equal(isSiteDraftDirty({ ...initialNewSite, name: "GitHub" }, initialNewSite), true);
  assert.equal(isSiteDraftDirty({ ...initialNewSite, url: "github.com" }, initialNewSite), true);
  assert.equal(isSiteDraftDirty({ ...initialNewSite, icon: "GH" }, initialNewSite), true);
  assert.equal(isSiteDraftDirty({ ...initialNewSite, description: "代码" }, initialNewSite), true);
  assert.equal(isSiteDraftDirty({ ...initialNewSite, notes: "私密" }, initialNewSite), true);
  assert.equal(isSiteDraftDirty({ ...initialNewSite, groupId: 1 }, initialNewSite), true);
  assert.equal(isSiteDraftDirty({ ...initialNewSite, isPublic: false }, initialNewSite), true);

  const existingSite = {
    id: 5,
    groupId: 1,
    name: "Docs",
    url: "https://docs.example/",
    icon: null,
    description: "",
    notes: "token",
    isPublic: false,
    order: 1,
  };
  const initialExisting = createInitialSiteDraft(existingSite, 2, groups);
  assert.equal(initialExisting.groupId, 1);
  assert.equal(initialExisting.isPublic, false);
  assert.equal(isSiteDraftDirty({ ...initialExisting }, initialExisting), false);
  assert.equal(isSiteDraftDirty({ ...initialExisting, notes: "token-2" }, initialExisting), true);

  const initialGroup = createInitialGroupDraft({ name: "常用", isPublic: true });
  assert.equal(isGroupDraftDirty({ ...initialGroup }, initialGroup), false);
  assert.equal(isGroupDraftDirty({ ...initialGroup, name: "工具" }, initialGroup), true);
  assert.equal(isGroupDraftDirty({ ...initialGroup, isPublic: false }, initialGroup), true);
});

test("SiteEditor and GroupEditor wire Overlay busy/dirty/requestClose and use native radio inputs", () => {
  const siteEditor = readRepoFile("src/features/navigation/SiteEditor.tsx");
  const groupEditor = readRepoFile("src/features/navigation/GroupEditor.tsx");
  const editorCss = readRepoFile("src/features/navigation/editor.css");
  const navigationPage = readRepoFile("src/pages/navigation/NavigationPage.tsx");

  for (const [label, source] of [["SiteEditor", siteEditor], ["GroupEditor", groupEditor]]) {
    assert.match(source, /busy=\{busy\}/, `${label} should pass busy to Overlay`);
    assert.match(source, /dirty=\{dirty\}/, `${label} should pass dirty to Overlay`);
    assert.match(source, /const footer = \(requestClose: \(\) => void\) =>/, `${label} should use footer(requestClose)`);
    assert.match(source, /onClick=\{requestClose\}/, `${label} cancel button should call requestClose`);
    assert.match(source, /type="radio"/, `${label} should use native radio inputs`);
    assert.doesNotMatch(source, /role="radio"/, `${label} should not use button role="radio"`);
  }

  assert.match(editorCss, /\.site-editor-option input:focus-visible \+ \.site-editor-option-body/);
  assert.match(editorCss, /\.editor-visibility-option input:focus-visible \+ \.editor-visibility-card/);

  assert.match(navigationPage, /key=\{activeEditor\.token\}/);
  assert.match(navigationPage, /nav\.retrySync/);
  assert.equal(MESSAGES.zh["nav.retrySync"], "重试同步");
});
