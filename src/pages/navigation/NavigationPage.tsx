import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router";
import { Compass, FolderPlus, LogIn, RotateCw, Search, SearchX, X } from "lucide-react";
import { DEFAULT_SITE_TITLE } from "@/shared/config/site-defaults";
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
import { errorMessage, isUnauthorized, localizeError } from "@/shared/api/http";
import { getLocale, resolveDisplaySiteTitle, translate, useI18n } from "@/shared/i18n";
import { useToast } from "@/shared/ui/Toast";
import { useSlashFocus } from "@/shared/ui/useSlashFocus";
import "@/features/navigation/nav.css";
import "./navigation.css";

const byOrder = (a: NavGroup, b: NavGroup) => a.order - b.order || a.id - b.id;

type SyncErrorKind = "nav.syncChangedFailed" | "nav.syncSavedFailed" | "nav.syncRevertedFailed" | "nav.syncRetryFailed";
type SyncErrorState = { kind: SyncErrorKind; reason: unknown };

/** 跟踪当前滚动到的分类，用于目录高亮。 */
function useActiveSection(keys: string[]): [string | null, (key: string) => void] {
  const [active, setActive] = useState<string | null>(null);
  const joined = keys.join("|");
  useEffect(() => {
    const list = joined ? joined.split("|") : [];
    setActive((current) => (current && list.includes(current) ? current : list[0] ?? null));
    if (!list.length) return;

    const spy = () => {
      const elements = list
        .map((key) => ({ key, el: document.getElementById(key) }))
        .filter((item): item is { key: string; el: HTMLElement } => Boolean(item.el));
      if (!elements.length) return;
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      if (atBottom) {
        setActive(elements[elements.length - 1].key);
        return;
      }
      const threshold = window.innerWidth < 1024 ? 150 : 190;
      let current = elements[0].key;
      for (const item of elements) {
        if (item.el.getBoundingClientRect().top < threshold) current = item.key;
      }
      setActive(current);
    };

    spy();
    window.addEventListener("scroll", spy, { passive: true });
    return () => window.removeEventListener("scroll", spy);
  }, [joined]);
  return [active, setActive];
}

/** 导航目录页（/navigation）：蓝墨刊头与筛选框 + 左侧目录 + 右侧细线站点格，保留编辑、排序与收藏。 */
export function NavigationPage() {
  const { locale, t } = useI18n();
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
  const [syncError, setSyncError] = useState<SyncErrorState | null>(null);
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
    setSyncError(null);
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

  const displayTitle = resolveDisplaySiteTitle(siteConfig.siteTitle, locale);
  const isDefaultTitle = !siteConfig.siteTitle.trim() || siteConfig.siteTitle.trim() === DEFAULT_SITE_TITLE;
  const mastheadHeading = isDefaultTitle ? t("nav.masthead") : displayTitle;
  const useBrushHeading = isDefaultTitle && locale === "zh";

  useEffect(() => {
    document.title = `${displayTitle} · ${siteConfig.siteName}`;
  }, [displayTitle, siteConfig.siteName]);

  const syncAfterMutation = useCallback(async (kind: SyncErrorKind) => {
    const key = identityKeyRef.current;
    try {
      await reload({ silent: true });
      if (identityKeyRef.current === key) setSyncError(null);
    } catch (reason) {
      if (identityKeyRef.current !== key) return;
      if (isUnauthorized(reason)) {
        setSyncError(null);
        handleUnauthorized();
        return;
      }
      setSyncError({ kind, reason });
    }
  }, [handleUnauthorized, reload]);

  useEffect(() => {
    if (identityKey === "loading") return;
    return onNavigationChanged(() => { void syncAfterMutation("nav.syncChangedFailed"); });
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
        setSyncError(null);
        toast(translate(getLocale(), "nav.toastSynced"));
      }
    } catch (reason) {
      if (identityKeyRef.current !== key) return;
      if (isUnauthorized(reason)) {
        setSyncError(null);
        handleUnauthorized();
        return;
      }
      setSyncError({ kind: "nav.syncRetryFailed", reason });
    } finally {
      if (identityKeyRef.current === key) setRetryingSync(false);
    }
  }

  /** 乐观更新后提交；失败时仅回滚该次改动，并尝试与服务端重新同步。 */
  async function commitOptimistic(op: OptimisticOp, action: () => Promise<unknown>, successKey?: "nav.toastFavorited" | "nav.toastUnfavorited") {
    try {
      await action();
      ledgerRef.current = commitOptimisticOp(ledgerRef.current, op);
      if (successKey && identityKeyRef.current === op.identityKey) toast(translate(getLocale(), successKey));
    } catch (reason) {
      const { ledger: nextLedger, rollback } = failOptimisticOp(ledgerRef.current, op);
      ledgerRef.current = nextLedger;
      if (rollback) update(rollback, op.identityKey);
      if (identityKeyRef.current !== op.identityKey) return;
      if (isUnauthorized(reason)) {
        setSyncError(null);
        handleUnauthorized();
        return;
      }
      toast(errorMessage(reason), "error");
      await syncAfterMutation("nav.syncRevertedFailed");
    }
  }

  function toggleFavorite(siteId: number) {
    if (!data) return;
    const ledger = ensureLedgerIdentity(ledgerRef.current, identityKey);
    const next = !readEffectiveFavorite(data, ledger, siteId);
    const started = beginFavoriteOp(ledger, data, siteId, next);
    ledgerRef.current = started.ledger;
    update(started.patch, identityKey);
    void commitOptimistic(started.op, () => setFavorite(siteId, next), next ? "nav.toastFavorited" : "nav.toastUnfavorited");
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
    void syncAfterMutation("nav.syncSavedFailed");
  }

  const groupSections = view?.sections.filter((section) => section.kind === "group") ?? [];
  const firstGroupId = groups[0]?.id;
  const lastGroupId = groups[groups.length - 1]?.id;
  const emptyState = view ? resolveNavigationEmptyState(view, isAdmin) : "none";

  let content;
  if (state.status === "loading" || !session) {
    content = (
      <div className="nav-skeleton" aria-busy="true" aria-label={t("nav.loading")}>
        <div className="nav-skeleton-title" />
        <div className="nav-grid">{Array.from({ length: 8 }, (_, index) => <div key={index} className="nav-skeleton-card" />)}</div>
      </div>
    );
  } else if (state.status === "error") {
    content = (
      <div className="nav-empty" role="alert">
        <Compass aria-hidden="true" />
        <strong>{t("nav.loadFailedTitle")}</strong>
        <p>{localizeError(locale, state.error, "nav.loadFailedFallback")}</p>
        <button className="btn" type="button" onClick={() => void reload()}><RotateCw aria-hidden="true" />{t("common.retry")}</button>
      </div>
    );
  } else if (view && emptyState !== "none") {
    content = emptyState === "search" ? (
      <div className="nav-empty">
        <SearchX aria-hidden="true" />
        <strong>{t("nav.emptySearchTitle", query.trim())}</strong>
        <p>{t("nav.emptySearchHint")}</p>
        <button className="btn" type="button" onClick={() => setQuery("")}>{t("nav.clearFilter")}</button>
      </div>
    ) : emptyState === "admin-no-groups" ? (
      <div className="nav-empty">
        <FolderPlus aria-hidden="true" />
        <strong>{t("nav.emptyAdminTitle")}</strong>
        <p>{t("nav.emptyAdminHint")}</p>
        <button className="btn-primary" type="button" onClick={() => openEditor({ kind: "group" })}><FolderPlus aria-hidden="true" />{t("nav.addGroup")}</button>
      </div>
    ) : (
      <div className="nav-empty">
        <Compass aria-hidden="true" />
        <strong>{t("nav.emptyPublicTitle")}</strong>
        <p>{t("nav.emptyPublicHint")}</p>
        {!session.authenticated && <button className="btn" type="button" onClick={openLogin}><LogIn aria-hidden="true" />{t("header.signIn")}</button>}
      </div>
    );
  } else if (view) {
    content = (
      <>
        {view.query && <p className="home-result" role="status">{t("nav.foundCount", view.matched)}</p>}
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
          <button className="home-add-group" type="button" onClick={() => openEditor({ kind: "group" })}><FolderPlus aria-hidden="true" />{t("nav.addGroup")}</button>
        )}
      </>
    );
  }

  return (
    <div className={`home${editing ? " is-editing-page" : ""}`}>
      <div className="nav-hero">
        <h1 className={useBrushHeading ? "is-brush" : undefined}>{mastheadHeading}</h1>
        {view && (
          <p className="nav-hero-stats">
            <b>{t("nav.siteCount", view.totals.sites)}</b>
            <span>{t("nav.groupCount", view.totals.groups)}</span>
          </p>
        )}
        <label className="nav-filter">
          <Search aria-hidden="true" />
          <span className="sr-only">{t("nav.filterLabel")}</span>
          <input
            ref={searchRef}
            id="nav-search"
            type="search"
            value={query}
            placeholder={t("nav.filterPlaceholder")}
            autoComplete="off"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query) {
                event.preventDefault();
                setQuery("");
              }
            }}
          />
          {query && (
            <button type="button" className="nav-search-clear" aria-label={t("nav.clearFilter")} onClick={() => setQuery("")}>
              <X aria-hidden="true" />
            </button>
          )}
        </label>
      </div>

      {editing && (
        <div className="home-notice-wrap">
          <p className="home-edit-hint">{t("nav.editingHint")}</p>
        </div>
      )}
      {syncError && state.status === "ready" && (
        <div className="home-notice-wrap">
          <div className="home-sync-alert" role="alert">
            <p>{t(syncError.kind, localizeError(locale, syncError.reason, "nav.syncNetworkHint"))}</p>
            <button className="btn" type="button" disabled={retryingSync} onClick={() => void retrySync()}>
              <RotateCw aria-hidden="true" />{retryingSync ? t("nav.syncing") : t("nav.retrySync")}
            </button>
          </div>
        </div>
      )}

      <div className="home-layout">
        <aside className="home-index">
          <NavIndex
            sections={view?.sections ?? []}
            activeKey={activeKey}
            showPrivacy={canViewPrivate}
            editing={editing}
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
