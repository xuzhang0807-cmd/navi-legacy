import { useEffect, useState } from "react";
import { Outlet, useMatch } from "react-router";
import { Eye, LogOut } from "lucide-react";
import { useSession } from "@/features/auth/SessionProvider";
import { resolveActiveBackground, useBackgroundPreference } from "@/shared/config/backgrounds";
import { useSiteConfig } from "@/shared/config/SiteConfigProvider";
import { useI18n } from "@/shared/i18n";
import { isImageIcon } from "@/shared/lib/site-icons";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";
import { LoginErrorBanner } from "./LoginErrorBanner";
import { Wallpaper } from "./Wallpaper";
import "./layout.css";

export function SiteLayout() {
  const { t } = useI18n();
  const { isOwner, previewAsGuest, setPreviewAsGuest, blogLogoutOffer, dismissBlogLogoutOffer } = useSession();
  const { siteConfig, configKnown } = useSiteConfig();
  const { mode: localBgMode, opacity: localBgOpacity } = useBackgroundPreference();
  const [bgBroken, setBgBroken] = useState(false);
  const onNews = Boolean(useMatch({ path: "/news", end: true }));

  const activeBg = resolveActiveBackground(
    localBgMode,
    localBgOpacity,
    siteConfig.backgroundImage,
    siteConfig.backgroundOpacity,
  );

  useEffect(() => {
    setBgBroken(false);
  }, [activeBg.src]);

  // 跟随站点默认时，等拿到真实配置（缓存或服务端）再显示，避免先闪默认壁纸再切换
  const bgReady = localBgMode !== "site" || configKnown;
  const showBackground = Boolean(
    bgReady
    && activeBg.src
    && isImageIcon(activeBg.src)
    && activeBg.opacity > 0
    && !bgBroken,
  );

  return (
    <div className={`site-shell${showBackground ? " has-bg" : ""}${onNews ? " is-news-page" : ""}`}>
      <div className="site-ambient" aria-hidden="true" />
      {showBackground && (
        <Wallpaper src={activeBg.src!} opacity={activeBg.opacity} onError={() => setBgBroken(true)} />
      )}
      <a className="skip-link" href="#main">{t("header.skipToContent")}</a>
      <SiteHeader />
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
      <main id="main" className="site-main">
        <Outlet />
      </main>
      {!onNews && <SiteFooter />}
    </div>
  );
}
