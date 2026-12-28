import { useEffect, useMemo, useRef } from "react";
import { Link } from "react-router";
import { Compass, LogIn, RotateCw, Star } from "lucide-react";
import { useSession } from "@/features/auth/SessionProvider";
import { onFavoritesChanged, onNavigationChanged } from "@/features/navigation/api";
import { QuickSites } from "@/features/navigation/QuickSites";
import { useNavigation } from "@/features/navigation/useNavigation";
import { buildQuickSites } from "@/features/navigation/view";
import { SearchForm } from "@/features/search/SearchForm";
import { localizeError } from "@/shared/api/http";
import { useSiteConfig } from "@/shared/config/SiteConfigProvider";
import { useI18n } from "@/shared/i18n";
import { useSlashFocus } from "@/shared/ui/useSlashFocus";
import "@/features/navigation/nav.css";
import "./search-page.css";

const NAVIGATION_PATH = "/navigation";

/** 首页：网页搜索 + 站长收藏或公开常用站点。卡片区的加载、失败和空态不影响搜索框。 */
export function SearchPage() {
  const { locale, t } = useI18n();
  const { session, isAdmin, identityKey, openLogin } = useSession();
  const { siteConfig } = useSiteConfig();
  const { state, reload } = useNavigation(identityKey);
  const inputRef = useRef<HTMLInputElement>(null);
  useSlashFocus(inputRef);

  useEffect(() => {
    if (identityKey === "loading") return;
    // 收藏写入或导入备份完成后静默同步常用站点。
    const offFav = onFavoritesChanged(() => { void reload({ silent: true }).catch(() => undefined); });
    const offNav = onNavigationChanged(() => { void reload({ silent: true }).catch(() => undefined); });
    return () => { offFav(); offNav(); };
  }, [identityKey, reload]);

  useEffect(() => {
    document.title = t("search.pageTitle", siteConfig.siteName);
  }, [siteConfig.siteName, t]);

  const mode = isAdmin ? "owner" : "public";
  const data = state.status === "ready" ? state.data : null;
  const quick = useMemo(() => (data ? buildQuickSites(data, mode) : null), [data, mode]);

  let content;
  if (state.status === "error") {
    content = (
      <div className="nav-empty" role="alert">
        <Compass aria-hidden="true" />
        <strong>{isAdmin ? t("search.loadFavoritesFailed") : t("search.loadCommonFailed")}</strong>
        <p>{localizeError(locale, state.error, "nav.loadFailedFallback")}</p>
        <button className="btn" type="button" onClick={() => void reload()}><RotateCw aria-hidden="true" />{t("common.retry")}</button>
      </div>
    );
  } else if (!quick || !session) {
    content = (
      <div className="nav-skeleton" aria-busy="true" aria-label={t("search.loadingQuickSites")}>
        <div className="nav-skeleton-title" />
        <div className="nav-grid">{Array.from({ length: 4 }, (_, index) => <div key={index} className="nav-skeleton-card" />)}</div>
      </div>
    );
  } else if (quick.sites.length) {
    content = (
      <>
        <QuickSites quick={quick} showPrivacy={mode === "owner"} manageTo={mode === "owner" ? `${NAVIGATION_PATH}#favorites` : undefined} />
        <Link className="search-more" to={NAVIGATION_PATH}>{t("search.browseAll")}</Link>
      </>
    );
  } else if (mode === "owner") {
    content = (
      <div className="nav-empty">
        <Star aria-hidden="true" />
        <strong>{t("search.emptyFavoritesTitle")}</strong>
        <p>{t("search.emptyFavoritesHint")}</p>
        <Link className="btn" to={NAVIGATION_PATH}>{t("search.goAddFavorites")}</Link>
      </div>
    );
  } else {
    content = (
      <div className="nav-empty">
        <Compass aria-hidden="true" />
        <strong>{t("search.emptyPublicTitle")}</strong>
        <div className="search-empty-actions">
          <Link className="btn" to={NAVIGATION_PATH}>{t("search.browseNavigation")}</Link>
          {session.authenticated ? null : <button className="btn" type="button" onClick={openLogin}><LogIn aria-hidden="true" />{t("header.signIn")}</button>}
        </div>
      </div>
    );
  }

  return (
    <div className="site-container search-page">
      <h1 className="sr-only">{t("route.search")}</h1>
      <SearchForm ref={inputRef} />
      <div className="search-quick">{content}</div>
    </div>
  );
}
