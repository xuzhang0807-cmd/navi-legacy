import { useEffect, useMemo, useRef } from "react";
import { Link } from "react-router";
import { Compass, LogIn, RotateCw, Star } from "lucide-react";
import { useSession } from "@/features/auth/SessionProvider";
import { onFavoritesChanged, onNavigationChanged } from "@/features/navigation/api";
import { QuickSites } from "@/features/navigation/QuickSites";
import { useNavigation } from "@/features/navigation/useNavigation";
import { buildQuickSites } from "@/features/navigation/view";
import { SearchForm } from "@/features/search/SearchForm";
import { useSiteConfig } from "@/shared/config/SiteConfigProvider";
import { useSlashFocus } from "@/shared/ui/useSlashFocus";
import "@/features/navigation/nav.css";
import "./search-page.css";

const NAVIGATION_PATH = "/navigation";

const skeleton = (
  <div className="nav-skeleton" aria-busy="true" aria-label="正在加载常用站点">
    <div className="nav-skeleton-title" />
    <div className="nav-grid">{Array.from({ length: 4 }, (_, index) => <div key={index} className="nav-skeleton-card" />)}</div>
  </div>
);

/** 首页：网页搜索 + 站长收藏或公开常用站点。卡片区的加载、失败和空态不影响搜索框。 */
export function SearchPage() {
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
    document.title = `搜索 · ${siteConfig.siteName}`;
  }, [siteConfig.siteName]);

  const mode = isAdmin ? "owner" : "public";
  const data = state.status === "ready" ? state.data : null;
  const quick = useMemo(() => (data ? buildQuickSites(data, mode) : null), [data, mode]);

  let content;
  if (state.status === "error") {
    content = (
      <div className="nav-empty" role="alert">
        <Compass aria-hidden="true" />
        <strong>{isAdmin ? "收藏暂时无法加载" : "常用站点暂时无法加载"}</strong>
        <p>{state.message}</p>
        <button className="btn" type="button" onClick={() => void reload()}><RotateCw />重试</button>
      </div>
    );
  } else if (!quick || !session) {
    content = skeleton;
  } else if (quick.sites.length) {
    content = (
      <>
        <QuickSites quick={quick} showPrivacy={mode === "owner"} manageTo={mode === "owner" ? `${NAVIGATION_PATH}#favorites` : undefined} />
        <Link className="search-more" to={NAVIGATION_PATH}>浏览全部导航</Link>
      </>
    );
  } else if (mode === "owner") {
    content = (
      <div className="nav-empty">
        <Star aria-hidden="true" />
        <strong>还没有收藏</strong>
        <p>在导航页点「编辑」，再点卡片上的星标收藏常用站点。</p>
        <Link className="btn" to={NAVIGATION_PATH}>去导航添加收藏</Link>
      </div>
    );
  } else {
    content = (
      <div className="nav-empty">
        <Compass aria-hidden="true" />
        <strong>还没有公开的站点</strong>
        <div className="search-empty-actions">
          <Link className="btn" to={NAVIGATION_PATH}>浏览导航</Link>
          {session.authenticated ? null : <button className="btn" type="button" onClick={openLogin}><LogIn />登录</button>}
        </div>
      </div>
    );
  }

  return (
    <div className="site-container search-page">
      <h1 className="sr-only">搜索</h1>
      <SearchForm ref={inputRef} />
      <div className="search-quick">{content}</div>
    </div>
  );
}
