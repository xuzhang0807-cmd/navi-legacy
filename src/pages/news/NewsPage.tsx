import { useCallback, useEffect, useMemo, useState } from "react";
import { Eye, LogIn, RotateCw, SlidersHorizontal } from "lucide-react";
import { useSession } from "@/features/auth/SessionProvider";
import { NewsBoard } from "@/features/news/NewsBoard";
import {
  NewsRadarOverlay,
  NewsReaderOverlay,
  NewsSectionOverlay,
  NewsSettingsOverlay,
} from "@/features/news/NewsOverlays";
import { formatMastheadDate, safeHttpUrl, type NormalizedNewsItem } from "@/features/news/model";
import type { NewsSectionKey } from "@/features/news/types";
import { useNewsData } from "@/features/news/useNewsData";
import { localizeError } from "@/shared/api/http";
import { useSiteConfig } from "@/shared/config/SiteConfigProvider";
import { useI18n } from "@/shared/i18n";
import "@/features/news/fonts.css";
import "@/features/news/news.css";

type ActiveOverlay =
  | { kind: "reader"; item: NormalizedNewsItem; backSection: NewsSectionKey }
  | { kind: "section"; section: NewsSectionKey }
  | { kind: "radar" }
  | { kind: "settings" };

/** 资讯日报页（/news）：一屏六栏自动轮转、关注词心跳、阅读剪报与站长来源筛选。 */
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

  const news = useNewsData(identityKey, canViewPrivate, handleUnauthorized);
  const [overlay, setOverlay] = useState<ActiveOverlay | null>(null);
  const [readIds, setReadIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    document.title = t("news.pageTitle", siteConfig.siteName);
  }, [siteConfig.siteName, t]);

  // 切换账号、登出或进入访客预览时关闭弹层并清空本账号已读态
  useEffect(() => {
    setOverlay(null);
    setReadIds(new Set());
  }, [identityKey, canViewPrivate]);

  // 降权时立刻关闭站长设置弹层
  useEffect(() => {
    if (!isAdmin && overlay?.kind === "settings") setOverlay(null);
  }, [isAdmin, overlay]);

  const watchSet = useMemo(() => new Set(news.watch.selected), [news.watch.selected]);
  const safeRadarUrl = useMemo(() => safeHttpUrl(news.feed?.radarUrl), [news.feed?.radarUrl]);
  const hasRadarEntry = Boolean(safeRadarUrl || (news.radar && news.radar.groups?.length));
  const dateParts = useMemo(() => formatMastheadDate(new Date(), locale), [locale]);

  const openItem = useCallback((item: NormalizedNewsItem, fromSection?: NewsSectionKey) => {
    setReadIds((prev) => {
      if (prev.has(item.key)) return prev;
      const next = new Set(prev);
      next.add(item.key);
      return next;
    });
    setOverlay({ kind: "reader", item, backSection: fromSection ?? item.section });
  }, []);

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

  let body;
  if (sessionStatus === "checking" || !session) {
    body = renderStateFrame(t("news.masthead"), t("news.loading"));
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
    body = renderStateFrame(t("news.masthead"), t("news.loading"));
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
        watch={news.watch}
        readIds={readIds}
        arrivedIds={news.arrivedIds}
        arrivedSections={news.arrivedSections}
        arrivedPulse={news.arrivedPulse}
        updatedAtMs={news.updatedAtMs}
        stale={Boolean(news.feed?.stale)}
        nextRefreshAtMs={news.nextRefreshAtMs}
        hasRefreshedOnce={news.hasRefreshedOnce}
        lastArrivedCount={news.lastArrivedCount}
        turnPulse={news.turnPulse}
        refreshing={news.refreshing}
        radarUrl={news.feed?.radarUrl ?? null}
        radar={news.radar}
        isAdmin={isAdmin}
        overlayOpen={overlay !== null}
        onRefresh={() => void news.refresh()}
        onToggleWatch={news.toggleWatch}
        onAddWatch={news.addWatch}
        onOpenItem={openItem}
        onOpenSection={(section) => setOverlay({ kind: "section", section })}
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
          backSection={overlay.backSection}
          watchSet={watchSet}
          arrivedIds={news.arrivedIds}
          onClose={() => setOverlay(null)}
          onBackToSection={(section) => setOverlay({ kind: "section", section })}
        />
      )}

      {overlay?.kind === "section" && (
        <NewsSectionOverlay
          section={overlay.section}
          items={news.items}
          watchSet={watchSet}
          readIds={readIds}
          arrivedIds={news.arrivedIds}
          radarUrl={news.feed?.radarUrl ?? null}
          hasRadar={hasRadarEntry}
          onSwitchSection={(section) => setOverlay({ kind: "section", section })}
          onOpenItem={openItem}
          onOpenRadar={() => {
            if (hasRadarEntry) setOverlay({ kind: "radar" });
          }}
          onUnauthorized={handleUnauthorized}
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
