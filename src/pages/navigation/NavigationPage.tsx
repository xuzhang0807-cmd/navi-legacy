import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router";
import { Compass, FolderPlus, LogIn, RotateCw, SearchX } from "lucide-react";
import { useSiteConfig } from "@/shared/config/SiteConfigProvider";
import { useSession } from "@/features/auth/SessionProvider";
import { onNavigationChanged, reorderGroups, reorderSites, setFavorite } from "@/features/navigation/api";
import { useEditMode } from "@/features/navigation/EditModeContext";
import {
  closeEditorByToken,
  isEditorBoundToIdentity,
  openEditorInstance,
  resolveActiveEditor,
  type EditorIdentity,
  type EditorInstance,
  type EditorPayload,
} from "@/features/navigation/editor-state";
import { GroupEditor } from "@/features/navigation/GroupEditor";
import { NavIndex } from "@/features/navigation/NavIndex";
import { NavSection } from "@/features/navigation/NavSection";
import {
  beginFavoriteOp,
  beginGroupOrderOp,
  beginSiteOrderOp,
  commitOptimisticOp,
  createOptimisticLedger,
  ensureLedgerIdentity,
  failOptimisticOp,
  readEffectiveFavorite,
  readEffectiveGroupOrder,
  rebaseOptimisticLedger,
  type OptimisticLedger,
  type OptimisticOp,
} from "@/features/navigation/optimistic";
import { SiteEditor } from "@/features/navigation/SiteEditor";
import type { NavGroup, NavSite, NavigationData } from "@/features/navigation/types";
import { useNavigation } from "@/features/navigation/useNavigation";
import { buildNavigationView, moveId, resolveNavigationEmptyState, shouldIncludeEmptyGroups } from "@/features/navigation/view";
import { errorMessage, isUnauthorized } from "@/shared/api/http";
import { useToast } from "@/shared/ui/Toast";
import { useSlashFocus } from "@/shared/ui/useSlashFocus";
import "@/features/navigation/nav.css";
import "./navigation.css";

const byOrder = (a: NavGroup, b: NavGroup) => a.order - b.order || a.id - b.id;

/** 跟踪当前滚动到的分类，用于目录高亮。 */
function useActiveSection(keys: string[]): [string | null, (key: string) => void] {
  const [active, setActive] = useState<string | null>(null);
  const joined = keys.join("|");
  useEffect(() => {
    const list = joined ? joined.split("|") : [];
    setActive((current) => (current && list.includes(current) ? current : list[0] ?? null));
    if (!list.length || typeof IntersectionObserver === "undefined") return;
    const visible = new Set<string>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target.id);
        else visible.delete(entry.target.id);
      }
      const first = list.find((key) => visible.has(key));
      if (first) setActive(first);
    }, { rootMargin: "-8% 0px -55% 0px" });
    for (const key of list) {
      const element = document.getElementById(key);
      if (element) observer.observe(element);
    }
    return () => observer.disconnect();
  }, [joined]);
  return [active, setActive];
}

/** 导航目录页（/navigation）：分类目录、站内筛选、编辑、排序与收藏。 */
export function NavigationPage() {
  const toast = useToast();
  const { session, isAdmin, canViewPrivate, identityKey, openLogin, handleUnauthorized } = useSession();
  const { siteConfig } = useSiteConfig();
  const { editing, setEditing } = useEditMode();
  const { hash } = useLocation();
  const identityKeyRef = useRef(identityKey);
  identityKeyRef.current = identityKey;
  const ledgerRef = useRef<OptimisticLedger>(createOptimisticLedger(identityKey));
  const rebaseNavigation = useCallback((serverData: NavigationData, key: string) => {
    const rebased = rebaseOptimisticLedger(ledgerRef.current, serverData, key);
    ledgerRef.current = rebased.ledger;
    return rebased.data;
  }, []);
  const { state, reload, update } = useNavigation(identityKey, { rebase: rebaseNavigation });
  const [query, setQuery] = useState("");
  const [editor, setEditor] = useState<EditorInstance | null>(null);
  const [syncError, setSyncError] = useState("");
  const [retryingSync, setRetryingSync] = useState(false);
  const editorTokenRef = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);

  const editorIdentity = useMemo<EditorIdentity>(() => ({ identityKey, canManage: isAdmin }), [identityKey, isAdmin]);
  const activeEditor = resolveActiveEditor(editor, editorIdentity);

  useEffect(() => {
    if (editor && !isEditorBoundToIdentity(editor, editorIdentity)) {
      setEditor(null);
    }
  }, [editor, editorIdentity]);

  useEffect(() => {
    ledgerRef.current = createOptimisticLedger(identityKey);
    setSyncError("");
    setRetryingSync(false);
  }, [identityKey]);

  const data = state.status === "ready" ? state.data : null;
  const includeEmptyGroups = useMemo(
    () => (data ? shouldIncludeEmptyGroups(data, { editing, isAdmin }) : editing),
    [data, editing, isAdmin],
  );
  const view = useMemo(
    () => (data ? buildNavigationView(data, { asGuest: !canViewPrivate, query, includeEmptyGroups }) : null),
    [data, canViewPrivate, query, includeEmptyGroups],
  );
  const favorites = useMemo(() => new Set(data?.favorites ?? []), [data]);
  const groups = useMemo(() => [...(data?.groups ?? [])].sort(byOrder), [data]);
  const groupById = useMemo(() => new Map(groups.map((group) => [group.id, group])), [groups]);
  const groupOf = useCallback((site: NavSite) => groupById.get(site.groupId), [groupById]);
  const [activeKey, setActiveKey] = useActiveSection(view?.sections.map((section) => section.key) ?? []);

  useSlashFocus(searchRef);

  useEffect(() => {
    document.title = `${siteConfig.siteTitle} · ${siteConfig.siteName}`;
  }, [siteConfig.siteTitle, siteConfig.siteName]);

  const syncAfterMutation = useCallback(async (prefix: string) => {
    const key = identityKeyRef.current;
    try {
      await reload({ silent: true });
      if (identityKeyRef.current === key) setSyncError("");
    } catch (reason) {
      if (identityKeyRef.current !== key) return;
      if (isUnauthorized(reason)) {
        setSyncError("");
        handleUnauthorized();
        return;
      }
      setSyncError(`${prefix}（${errorMessage(reason, "请检查网络后重试。")}）`);
    }
  }, [handleUnauthorized, reload]);

  useEffect(() => {
    if (identityKey === "loading") return;
    return onNavigationChanged(() => { void syncAfterMutation("导航数据已变更，但刷新列表失败"); });
  }, [identityKey, syncAfterMutation]);

  // 离开目录页就退出编辑，回来时是浏览状态
  useEffect(() => () => setEditing(false), [setEditing]);

  // 分类区块是异步渲染的，浏览器自带的锚点滚动拿不到元素：数据就绪后按 hash 补一次
  const scrolledHash = useRef<string | null>(null);
  useEffect(() => {
    if (!view || !hash || scrolledHash.current === hash) return;
    const key = hash.slice(1);
    const element = document.getElementById(key);
    if (!element) return;
    scrolledHash.current = hash;
    element.scrollIntoView();
    setActiveKey(key);
  }, [view, hash, setActiveKey]);

  function openEditor(payload: EditorPayload) {
    const next = openEditorInstance(payload, editorIdentity, ++editorTokenRef.current);
    if (next) setEditor(next);
  }

  function closeEditor(token: number) {
    setEditor((current) => closeEditorByToken(current, token));
  }

  async function retrySync() {
    if (retryingSync) return;
    const key = identityKeyRef.current;
    setRetryingSync(true);
    try {
      await reload({ silent: true });
      if (identityKeyRef.current === key) {
        setSyncError("");
        toast("已重新同步导航列表");
      }
    } catch (reason) {
      if (identityKeyRef.current !== key) return;
      if (isUnauthorized(reason)) {
        setSyncError("");
        handleUnauthorized();
        return;
      }
      setSyncError(`重新同步失败（${errorMessage(reason, "请检查网络后重试。")}）`);
    } finally {
      if (identityKeyRef.current === key) setRetryingSync(false);
    }
  }

  /** 乐观更新后提交；失败时仅回滚该次改动，并尝试与服务端重新同步。 */
  async function commitOptimistic(op: OptimisticOp, action: () => Promise<unknown>, success?: string) {
    try {
      await action();
      ledgerRef.current = commitOptimisticOp(ledgerRef.current, op);
      if (success && identityKeyRef.current === op.identityKey) toast(success);
    } catch (reason) {
      const { ledger: nextLedger, rollback } = failOptimisticOp(ledgerRef.current, op);
      ledgerRef.current = nextLedger;
      if (rollback) update(rollback, op.identityKey);
      if (identityKeyRef.current !== op.identityKey) return;
      if (isUnauthorized(reason)) {
        setSyncError("");
        handleUnauthorized();
        return;
      }
      toast(errorMessage(reason), "error");
      await syncAfterMutation("操作未保存，已撤回本次本地改动，但重新同步失败");
    }
  }

  function toggleFavorite(siteId: number) {
    if (!data) return;
    const ledger = ensureLedgerIdentity(ledgerRef.current, identityKey);
    const next = !readEffectiveFavorite(data, ledger, siteId);
    const started = beginFavoriteOp(ledger, data, siteId, next);
    ledgerRef.current = started.ledger;
    update(started.patch, identityKey);
    void commitOptimistic(started.op, () => setFavorite(siteId, next), next ? "已收藏" : "已取消收藏");
  }

  function reorder(groupId: number, ids: number[]) {
    if (!data) return;
    const ledger = ensureLedgerIdentity(ledgerRef.current, identityKey);
    const started = beginSiteOrderOp(ledger, data, groupId, ids);
    ledgerRef.current = started.ledger;
    update(started.patch, identityKey);
    void commitOptimistic(started.op, () => reorderSites(groupId, ids));
  }

  function moveGroup(groupId: number, delta: number) {
    if (!data) return;
    const ledger = ensureLedgerIdentity(ledgerRef.current, identityKey);
    const ids = readEffectiveGroupOrder(data, ledger);
    const next = moveId(ids, groupId, ids.indexOf(groupId) + delta);
    if (next === ids) return;
    const started = beginGroupOrderOp(ledger, data, next);
    ledgerRef.current = started.ledger;
    update(started.patch, identityKey);
    void commitOptimistic(started.op, () => reorderGroups(next));
  }

  function editorDone(token: number, openedBy: string, message: string) {
    setEditor((current) => closeEditorByToken(current, token));
    if (identityKeyRef.current !== openedBy) return;
    toast(message);
    void syncAfterMutation("已保存，但刷新列表失败，当前显示可能不是最新状态");
  }

  const groupSections = view?.sections.filter((section) => section.kind === "group") ?? [];
  const firstGroupId = groups[0]?.id;
  const lastGroupId = groups[groups.length - 1]?.id;
  const emptyState = view ? resolveNavigationEmptyState(view, isAdmin) : "none";

  let content;
  if (state.status === "loading" || !session) {
    content = (
      <div className="nav-skeleton" aria-busy="true" aria-label="正在加载导航">
        <div className="nav-skeleton-title" />
        <div className="nav-grid">{Array.from({ length: 8 }, (_, index) => <div key={index} className="nav-skeleton-card" />)}</div>
      </div>
    );
  } else if (state.status === "error") {
    content = (
      <div className="nav-empty" role="alert">
        <Compass aria-hidden="true" />
        <strong>导航暂时无法加载</strong>
        <p>{state.message}</p>
        <button className="btn" type="button" onClick={() => void reload()}><RotateCw />重试</button>
      </div>
    );
  } else if (view && emptyState !== "none") {
    content = emptyState === "search" ? (
      <div className="nav-empty">
        <SearchX aria-hidden="true" />
        <strong>没有找到和「{query.trim()}」有关的站点</strong>
        <p>换个短一点的关键词，或者清空筛选。</p>
        <button className="btn" type="button" onClick={() => setQuery("")}>清空筛选</button>
      </div>
    ) : emptyState === "admin-no-groups" ? (
      <div className="nav-empty">
        <FolderPlus aria-hidden="true" />
        <strong>还没有分类</strong>
        <p>先新建一个分类，再往里添加站点。</p>
        <button className="btn-primary" type="button" onClick={() => openEditor({ kind: "group" })}><FolderPlus />新建分类</button>
      </div>
    ) : (
      <div className="nav-empty">
        <Compass aria-hidden="true" />
        <strong>还没有公开的导航</strong>
        <p>站长还没有公开任何站点。</p>
        {!session.authenticated && <button className="btn" type="button" onClick={openLogin}><LogIn />登录</button>}
      </div>
    );
  } else if (view) {
    content = (
      <>
        {view.query && <p className="home-result" role="status">找到 {view.matched} 个站点</p>}
        {view.sections.map((section) => (
          <NavSection
            key={section.key}
            section={section}
            groupOf={groupOf}
            showPrivacy={canViewPrivate}
            editing={editing}
            canConfigure={isAdmin}
            favorites={favorites}
            canReorder={!view.query && section.kind === "group"}
            isFirstGroup={section.group?.id === firstGroupId}
            isLastGroup={section.group?.id === lastGroupId}
            onEditSite={(site) => openEditor({ kind: "site", site })}
            onAddSite={(groupId) => openEditor({ kind: "site", groupId })}
            onEditGroup={(group) => openEditor({ kind: "group", group })}
            onMoveGroup={moveGroup}
            onToggleFavorite={toggleFavorite}
            onReorder={reorder}
          />
        ))}
        {editing && !view.query && (
          <button className="home-add-group" type="button" onClick={() => openEditor({ kind: "group" })}><FolderPlus />新建分类</button>
        )}
      </>
    );
  }

  return (
    <div className={`home${editing ? " is-editing-page" : ""}`}>
      <h1 className="sr-only">{siteConfig.siteTitle}</h1>
      {editing && (
        <p className="site-container home-edit-hint">编辑中：点卡片修改内容，拖动卡片或用方向键调整顺序，点星标收藏。改动会立即保存。</p>
      )}
      {syncError && state.status === "ready" && (
        <div className="site-container home-sync-wrap">
          <div className="home-sync-alert" role="alert">
            <p>{syncError}</p>
            <button className="btn" type="button" disabled={retryingSync} onClick={() => void retrySync()}>
              <RotateCw />{retryingSync ? "正在同步…" : "重试同步"}
            </button>
          </div>
        </div>
      )}
      <div className="site-container home-layout">
        <aside className="home-index">
          <NavIndex
            ref={searchRef}
            sections={view?.sections ?? []}
            activeKey={activeKey}
            query={query}
            showPrivacy={canViewPrivate}
            editing={editing}
            onQueryChange={setQuery}
            onSelect={setActiveKey}
            onAddGroup={() => openEditor({ kind: "group" })}
          />
        </aside>
        <div className="home-sections">{content}</div>
      </div>

      {activeEditor?.kind === "site" && (
        <SiteEditor
          key={activeEditor.token}
          site={activeEditor.site}
          groups={groups}
          defaultGroupId={activeEditor.groupId ?? groupSections[0]?.group?.id}
          onClose={() => closeEditor(activeEditor.token)}
          onDone={(message) => editorDone(activeEditor.token, activeEditor.identityKey, message)}
          onUnauthorized={handleUnauthorized}
        />
      )}
      {activeEditor?.kind === "group" && (
        <GroupEditor
          key={activeEditor.token}
          group={activeEditor.group}
          onClose={() => closeEditor(activeEditor.token)}
          onDone={(message) => editorDone(activeEditor.token, activeEditor.identityKey, message)}
          onUnauthorized={handleUnauthorized}
        />
      )}
    </div>
  );
}
