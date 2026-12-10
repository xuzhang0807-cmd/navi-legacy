import { useEffect, useState } from "react";
import { Outlet } from "react-router";
import { Eye, LogOut } from "lucide-react";
import { useSession } from "@/features/auth/SessionProvider";
import { resolveActiveBackground, useBackgroundPreference } from "@/shared/config/backgrounds";
import { useSiteConfig } from "@/shared/config/SiteConfigProvider";
import { isImageIcon } from "@/shared/lib/site-icons";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";
import "./layout.css";

export function SiteLayout() {
  const { isOwner, previewAsGuest, setPreviewAsGuest, blogLogoutOffer, dismissBlogLogoutOffer } = useSession();
  const { siteConfig, loaded } = useSiteConfig();
  const { mode: localBgMode, opacity: localBgOpacity } = useBackgroundPreference();
  const [bgBroken, setBgBroken] = useState(false);

  const activeBg = resolveActiveBackground(
    localBgMode,
    localBgOpacity,
    siteConfig.backgroundImage,
    siteConfig.backgroundOpacity,
  );

  useEffect(() => {
    setBgBroken(false);
  }, [activeBg.src]);

  // 跟随站点默认时等待 /api/v1/site-config 返回，避免先闪烁默认壁纸再切换
  const bgReady = localBgMode !== "site" || loaded;
  const showBackground = Boolean(
    bgReady
    && activeBg.src
    && isImageIcon(activeBg.src)
    && activeBg.opacity > 0
    && !bgBroken,
  );

  return (
    <div className={`site-shell${showBackground ? " has-bg" : ""}`}>
      <div className="site-ambient" aria-hidden="true" />
      {showBackground && (
        <div className="site-bg" aria-hidden="true">
          <img
            key={activeBg.src}
            className="site-bg-img"
            src={activeBg.src!}
            alt=""
            referrerPolicy="no-referrer"
            style={{ opacity: activeBg.opacity }}
            onError={() => setBgBroken(true)}
          />
          <div className="site-bg-focus-scrim" />
        </div>
      )}
      <a className="skip-link" href="#main">跳到正文</a>
      <SiteHeader />
      {previewAsGuest && (
        <div className="preview-banner" role="status">
          <div className="site-container">
            <Eye aria-hidden="true" />
            <span>正在以访客身份预览：私密分类{isOwner ? "、私密站点和备注" : "和私密站点"}都不会显示。</span>
            <button type="button" onClick={() => setPreviewAsGuest(false)}>{isOwner ? "返回站长视图" : "返回成员视图"}</button>
          </div>
        </div>
      )}
      {blogLogoutOffer && (
        <div className="preview-banner logout-banner" role="status">
          <div className="site-container">
            <LogOut aria-hidden="true" />
            <span>已退出 Navi，当前为访客视图。</span>
            <div className="banner-actions">
              <a className="banner-link" href={blogLogoutOffer}>同时退出 Xublog</a>
              <button type="button" onClick={dismissBlogLogoutOffer}>关闭</button>
            </div>
          </div>
        </div>
      )}
      <main id="main" className="site-main">
        <Outlet />
      </main>
      <SiteFooter />
    </div>
  );
}
