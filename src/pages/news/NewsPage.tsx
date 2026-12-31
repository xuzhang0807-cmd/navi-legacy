import { useCallback, useEffect, useMemo, useState } from "react";
import { Eye, LogIn, RotateCw, SlidersHorizontal } from "lucide-react";
import { useSession } from "@/features/auth/SessionProvider";
import { NewsBoard } from "@/features/news/NewsBoard";
import {
  NewsColumnPickerOverlay,
  NewsRadarOverlay,
  NewsReaderOverlay,
  NewsSectionOverlay,
  NewsSettingsOverlay,
} from "@/features/news/NewsOverlays";
import { NewsBoardSkeleton } from "@/features/news/NewsSkeleton";
import { formatMastheadDate, ownerColumnOf, safeHttpUrl, type NormalizedNewsItem } from "@/features/news/model";
import type { NewsColumnKey } from "@/features/news/types";
import { useNewsData } from "@/features/news/useNewsData";
import { localizeError } from "@/shared/api/http";
import { useSiteConfig } from "@/shared/config/SiteConfigProvider";
import { useI18n } from "@/shared/i18n";
import "@/features/news/fonts.css";
import "@/features/news/news.css";

type ActiveOverlay =
  | { kind: "reader"; item: NormalizedNewsItem; backColumn: NewsColumnKey }
  | { kind: "section"; column: NewsColumnKey }
  | { kind: "picker"; slotIndex: number }
  | { kind: "radar" }
  | { kind: "settings" };

/** 资讯日报页（/news）：一屏六栏自选轮转、关注词红心、阅读剪报、本机即时缓存与站长来源筛选。 */
export function NewsPage() {
  const { locale, t } = useI18n();
  const { siteConfig } = useSiteConfig();
  const {
    session,
    status: sessionStatus,
    isAuthenticated,
    isOwner,
    isAdmin,
    canViewPrivate,
    previewAsGuest,
    setPreviewAsGuest,
    identityKey,
    openLogin,
    handleUnauthorized,
  } = useSession();

  const sessionChecking = sessionStatus === "checking" || !session;
  const news = useNewsData(identityKey, canViewPrivate, isAdmin, sessionChecking, handleUnauthorized);
  const [overlay, setOverlay] = useState<ActiveOverlay | null>(null);
  const [readIds, setReadIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    document.title = t("news.pageTitle", siteConfig.siteName);
  }, [siteConfig.siteName, t]);

  // 切换账号、登出或进入访客预览时关闭弹层并清空本账号已读态
  useEffect(() => {
    if (sessionChecking) return;
    setOverlay(null);
    setReadIds(new Set());
  }, [identityKey, canViewPrivate, sessionChecking]);

  // 降权时立刻关闭站长设置与雷达弹层
  useEffect(() => {
    if (!isAdmin && (overlay?.kind === "settings" || overlay?.kind === "radar")) setOverlay(null);
  }, [isAdmin, overlay]);

  const watchSet = useMemo(() => new Set(news.watch.selected), [news.watch.selected]);
  // 雷达入口完全由服务端响应决定（非 admin 时接口不返回 radarUrl 且 /news/radar 返回 403）
  const safeRadarUrl = useMemo(() => safeHttpUrl(news.feed?.radarUrl), [news.feed?.radarUrl]);
  const hasRadarEntry = Boolean(safeRadarUrl || (news.radar && news.radar.groups?.length));
  const dateParts = useMemo(() => formatMastheadDate(new Date(), locale), [locale]);

  const openItem = useCallback(
    (item: NormalizedNewsItem, fromColumn?: NewsColumnKey) => {
      setReadIds((prev) => {
        if (prev.has(item.key)) return prev;
        const next = new Set(prev);
        next.add(item.key);
        return next;
      });
      setOverlay({ kind: "reader", item, backColumn: fromColumn ?? ownerColumnOf(item, news.columns) });
    },
    [news.columns],
  );

  const renderStateFrame = (
    title: string,
    body: string,
    actions?: React.ReactNode,
    isAlert = false,
  ) => (
    <div className="news-state-shell">
      <div className="news-mast">
        <h1>{t("news.masthead")}</h1>
        <p>
          <b>{dateParts.primary}</b>
          {dateParts.secondary}
        </p>
      </div>
      <div className="news-rule" aria-hidden="true" />
      <div className="news-state-body">
        <div className="news-state-card" role={isAlert ? "alert" : "status"}>
          <h2>{title}</h2>
          <p>{body}</p>
          {actions && <div className="news-state-actions">{actions}</div>}
        </div>
      </div>
    </div>
  );

  const showCachedDuringSessionCheck = sessionChecking && !previewAsGuest && news.feed !== null && news.items.length > 0;

  let body;
  if (showCachedDuringSessionCheck) {
    body = (
      <NewsBoard
        items={news.items}
        focusItems={news.focusItems}
        leadArts={news.leadArts}
        columns={news.columns}
        categories={news.categories}
        watch={news.watch}
        readIds={readIds}
        arrivedIds={news.arrivedIds}
        arrivedColumns={news.arrivedColumns}
        arrivedPulse={news.arrivedPulse}
        swappedSlot={news.swappedSlot}
        updatedAtMs={news.updatedAtMs}
        stale={Boolean(news.feed?.stale)}
        nextRefreshAtMs={news.nextRefreshAtMs}
        hasRefreshedOnce={news.hasRefreshedOnce}
        lastArrivedCount={news.lastArrivedCount}
        turnPulse={news.turnPulse}
        refreshing={news.refreshing}
        hasRadarEntry={false}
        radar={null}
        isAdmin={false}
        overlayOpen={overlay !== null}
        onRefresh={() => void news.refresh()}
        onToggleWatch={news.toggleWatch}
        onAddWatch={news.addWatch}
        onOpenItem={openItem}
        onOpenColumn={(column) => setOverlay({ kind: "section", column })}
        onOpenPicker={(slotIndex) => setOverlay({ kind: "picker", slotIndex })}
        onOpenRadar={() => undefined}
        onOpenSettings={() => undefined}
      />
    );
  } else if (sessionChecking) {
    body = <NewsBoardSkeleton />;
  } else if (previewAsGuest) {
    body = renderStateFrame(
      t("news.previewHiddenTitle"),
      t("news.previewHiddenHint"),
      <button className="news-btn-solid" type="button" onClick={() => setPreviewAsGuest(false)}>
        <Eye aria-hidden="true" />
        {isOwner ? t("banner.returnOwner") : t("banner.returnMember")}
      </button>,
    );
  } else if (!isAuthenticated) {
    body = renderStateFrame(
      t("news.loginTitle"),
      session.loginMethods.blog ? t("news.loginHint") : t("auth.blogNotConfigured"),
      session.loginMethods.blog ? (
        <button className="news-btn-solid" type="button" onClick={openLogin}>
          <LogIn aria-hidden="true" />
          {t("auth.blogSignIn")}
        </button>
      ) : null,
    );
  } else if (news.status === "loading" && !news.feed) {
    body = <NewsBoardSkeleton />;
  } else if (news.status === "error" && !news.feed) {
    body = renderStateFrame(
      t("news.loadFailedTitle"),
      localizeError(locale, news.error, "news.loadFailedFallback"),
      <button className="news-btn-solid" type="button" onClick={() => void news.refresh({ silent: false })}>
        <RotateCw aria-hidden="true" />
        {t("common.retry")}
      </button>,
      true,
    );
  } else if (news.items.length === 0) {
    body = renderStateFrame(
      t("news.emptyTitle"),
      t("news.emptyHint"),
      <>
        <button className="news-btn-solid" type="button" onClick={() => void news.refresh({ silent: false })}>
          <RotateCw aria-hidden="true" />
          {t("news.refreshNow")}
        </button>
        {isAdmin && (
          <button className="news-btn-outline" type="button" onClick={() => setOverlay({ kind: "settings" })}>
            <SlidersHorizontal aria-hidden="true" />
            {t("news.settingsTrigger")}
          </button>
        )}
      </>,
    );
  } else {
    body = (
      <NewsBoard
        items={news.items}
        focusItems={news.focusItems}
        leadArts={news.leadArts}
        columns={news.columns}
        categories={news.categories}
        watch={news.watch}
        readIds={readIds}
        arrivedIds={news.arrivedIds}
        arrivedColumns={news.arrivedColumns}
        arrivedPulse={news.arrivedPulse}
        swappedSlot={news.swappedSlot}
        updatedAtMs={news.updatedAtMs}
        stale={Boolean(news.feed?.stale)}
        nextRefreshAtMs={news.nextRefreshAtMs}
        hasRefreshedOnce={news.hasRefreshedOnce}
        lastArrivedCount={news.lastArrivedCount}
        turnPulse={news.turnPulse}
        refreshing={news.refreshing}
        hasRadarEntry={hasRadarEntry}
        radar={news.radar}
        isAdmin={isAdmin}
        overlayOpen={overlay !== null}
        onRefresh={() => void news.refresh()}
        onToggleWatch={news.toggleWatch}
        onAddWatch={news.addWatch}
        onOpenItem={openItem}
        onOpenColumn={(column) => setOverlay({ kind: "section", column })}
        onOpenPicker={(slotIndex) => setOverlay({ kind: "picker", slotIndex })}
        onOpenRadar={() => {
          if (hasRadarEntry) setOverlay({ kind: "radar" });
        }}
        onOpenSettings={() => setOverlay({ kind: "settings" })}
      />
    );
  }

  return (
    <div className="news-page" data-locale={locale}>
      {body}

      {overlay?.kind === "reader" && (
        <NewsReaderOverlay
          item={overlay.item}
          backColumn={overlay.backColumn}
          columns={news.columns}
          categories={news.categories}
          watchSet={watchSet}
          arrivedIds={news.arrivedIds}
          onClose={() => setOverlay(null)}
          onBackToColumn={(column) => setOverlay({ kind: "section", column })}
        />
      )}

      {overlay?.kind === "section" && (
        <NewsSectionOverlay
          column={overlay.column}
          columns={news.columns}
          categories={news.categories}
          items={news.items}
          watchSet={watchSet}
          readIds={readIds}
          arrivedIds={news.arrivedIds}
          radarUrl={news.feed?.radarUrl ?? null}
          hasRadar={hasRadarEntry}
          waitForColumnsSync={news.waitForColumnsSync}
          onSwitchColumn={(column) => setOverlay({ kind: "section", column })}
          onOpenItem={openItem}
          onOpenRadar={() => {
            if (hasRadarEntry) setOverlay({ kind: "radar" });
          }}
          onUnauthorized={handleUnauthorized}
          onClose={() => setOverlay(null)}
        />
      )}

      {overlay?.kind === "picker" && (
        <NewsColumnPickerOverlay
          slotIndex={overlay.slotIndex}
          columns={news.columns}
          categories={news.categories}
          items={news.items}
          onSelect={news.selectColumn}
          onReset={news.resetColumns}
          onClose={() => setOverlay(null)}
        />
      )}

      {overlay?.kind === "radar" && hasRadarEntry && (
        <NewsRadarOverlay
          radarUrl={safeRadarUrl}
          radar={news.radar}
          onClose={() => setOverlay(null)}
        />
      )}

      {overlay?.kind === "settings" && isAdmin && (
        <NewsSettingsOverlay
          radar={news.radar}
          onClose={() => setOverlay(null)}
          onSaved={() => void news.refresh({ silent: true })}
          onUnauthorized={handleUnauthorized}
        />
      )}
    </div>
  );
}

export default NewsPage;
