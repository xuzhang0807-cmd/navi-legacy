import { useEffect, useRef, useState } from "react";
import { Outlet, useMatch } from "react-router";
import { Eye, LogOut } from "lucide-react";
import { useSession } from "@/features/auth/SessionProvider";
import { resolveActiveBackground, useBackgroundPreference } from "@/shared/config/backgrounds";
import { useSiteConfig } from "@/shared/config/SiteConfigProvider";
import { useI18n } from "@/shared/i18n";
import type { MastheadPage } from "@/shared/lib/halftone";
import { isImageIcon } from "@/shared/lib/site-icons";
import { NAVIGATION_PATH } from "../routes";
import { InkMasthead } from "./InkMasthead";
import { LoginErrorBanner } from "./LoginErrorBanner";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";
import "./layout.css";

const DESKTOP_HEADER_HEIGHT = 60;
const MOBILE_BREAKPOINT = 700;

export function SiteLayout() {
  const { t } = useI18n();
  const { isOwner, previewAsGuest, setPreviewAsGuest, blogLogoutOffer, dismissBlogLogoutOffer } = useSession();
  const { siteConfig, configKnown } = useSiteConfig();
  const { mode: localBgMode, opacity: localBgOpacity } = useBackgroundPreference();
  const bandRef = useRef<HTMLDivElement>(null);
  const [headerStuck, setHeaderStuck] = useState(false);

  const onSearch = Boolean(useMatch({ path: "/", end: true }));
  const onNav = Boolean(useMatch({ path: NAVIGATION_PATH, end: true }));
  const onNews = Boolean(useMatch({ path: "/news", end: true }));
  const pageKind: MastheadPage = onSearch ? "search" : onNav ? "nav" : onNews ? "news" : "other";

  const activeBg = resolveActiveBackground(
    localBgMode,
    localBgOpacity,
    siteConfig.backgroundImage,
    siteConfig.backgroundOpacity,
  );

  // 跟随站点默认时，等拿到真实配置（缓存或服务端）再绘制网点，避免先闪默认图再切换
  const bgReady = localBgMode !== "site" || configKnown;
  const mastheadSrc = bgReady && activeBg.src && isImageIcon(activeBg.src) && activeBg.opacity > 0
    ? activeBg.src
    : null;

  // 电脑端在搜索/导航页滚动出蓝墨顶带后，顶栏切换为蓝墨实底；资讯页与手机端不吸顶
  useEffect(() => {
    if (onNews) {
      setHeaderStuck(false);
      return;
    }
    const sync = () => {
      if (window.innerWidth < MOBILE_BREAKPOINT) {
        setHeaderStuck(false);
        return;
      }
      const band = bandRef.current;
      if (!band) {
        setHeaderStuck(window.scrollY > 0);
        return;
      }
      setHeaderStuck(band.getBoundingClientRect().bottom <= DESKTOP_HEADER_HEIGHT + 1);
    };
    sync();
    window.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("resize", sync, { passive: true });
    return () => {
      window.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
    };
  }, [onNews, pageKind]);

  return (
    <div className={`site-shell${onNews ? " is-news-page" : ""}`} data-page={pageKind}>
      <a className="skip-link" href="#main">{t("header.skipToContent")}</a>
      <div className="site-banners">
        <LoginErrorBanner />
        {previewAsGuest && (
          <div className="preview-banner" role="status">
            <div className="site-container">
              <Eye aria-hidden="true" />
              <span>{isOwner ? t("banner.previewOwner") : t("banner.previewMember")}</span>
              <button type="button" onClick={() => setPreviewAsGuest(false)}>
                {isOwner ? t("banner.returnOwner") : t("banner.returnMember")}
              </button>
            </div>
          </div>
        )}
        {blogLogoutOffer && (
          <div className="preview-banner logout-banner" role="status">
            <div className="site-container">
              <LogOut aria-hidden="true" />
              <span>{t("banner.loggedOut")}</span>
              <div className="banner-actions">
                <a className="banner-link" href={blogLogoutOffer}>{t("banner.logoutBlog")}</a>
                <button type="button" onClick={dismissBlogLogoutOffer}>{t("common.close")}</button>
              </div>
            </div>
          </div>
        )}
      </div>
      <div className="site-stage">
        <InkMasthead src={mastheadSrc} opacity={activeBg.opacity} page={pageKind} bandRef={bandRef} />
        <SiteHeader stuck={headerStuck} />
        <main id="main" className="site-main">
          <Outlet />
        </main>
      </div>
      {!onNews && <SiteFooter />}
    </div>
  );
}
