import { useEffect, useState } from "react";
import { Link, NavLink, useMatch } from "react-router";
import { LogIn, Pencil, SlidersHorizontal } from "lucide-react";
import { safeExternalUrl } from "@/features/auth/api";
import { useSession } from "@/features/auth/SessionProvider";
import { useEditMode } from "@/features/navigation/EditModeContext";
import { useSiteConfig } from "@/shared/config/SiteConfigProvider";
import { isImageIcon } from "@/shared/lib/site-icons";
import { APP_ROUTES, NAVIGATION_PATH } from "../routes";
import { ProfileSettingsDialog, userInitials } from "./ProfileSettingsDialog";

export function SiteHeader() {
  const { session, status, isAuthenticated, isOwner, isAdmin, canEnableEdit, isBlogOwner, openLogin } = useSession();
  const { editing, setEditing } = useEditMode();
  const { siteConfig } = useSiteConfig();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [brandIconBroken, setBrandIconBroken] = useState(false);
  // 与路由表同一套匹配规则（忽略大小写和末尾斜杠），/navigation/ 也能看到编辑入口
  const onNavigation = Boolean(useMatch({ path: NAVIGATION_PATH, end: true }));

  useEffect(() => {
    setBrandIconBroken(false);
  }, [siteConfig.siteIcon]);

  const accountName = session?.user?.name || (isOwner ? "站长" : "成员");
  const waitingBlogConnect = status === "ready" && session !== null && !session.loginMethods.blog;
  const iconValue = siteConfig.siteIcon;
  const blogHref = safeExternalUrl(siteConfig.blogUrl);
  const showImageBrand = Boolean(iconValue && isImageIcon(iconValue) && !brandIconBroken);
  const showTextBrand = Boolean(iconValue && !isImageIcon(iconValue));

  return (
    <>
      <header className="site-header">
        <div className="site-container site-header-inner">
          <Link to="/" className="site-brand">
            {showImageBrand && (
              <img
                className="site-brand-icon"
                src={iconValue!}
                alt=""
                aria-hidden="true"
                referrerPolicy="no-referrer"
                onError={() => setBrandIconBroken(true)}
              />
            )}
            {showTextBrand && (
              <span className="site-brand-icon is-text" aria-hidden="true">{iconValue}</span>
            )}
            <span>{siteConfig.siteName}</span>
          </Link>
          <nav className="site-nav" aria-label="站点">
            {APP_ROUTES.filter((route) => route.inHeader).map((route) => route.status === "live"
              ? <NavLink key={route.path} to={route.path} end className={({ isActive }) => `site-nav-link${isActive ? " is-active" : ""}`}>{route.label}</NavLink>
              : <span key={route.path} className="site-nav-link is-planned" aria-disabled="true" title="规划中">{route.label}<span className="tag-planned">规划</span></span>)}
            {blogHref && (
              <a className="site-nav-link is-external" href={blogHref}>博客</a>
            )}
          </nav>
          <div className="site-actions">
            {isAdmin && onNavigation && (
              <button className="btn" type="button" aria-pressed={editing} onClick={() => setEditing(!editing)}>
                <Pencil /><span className="site-action-label">{editing ? "完成编辑" : "编辑"}</span>
              </button>
            )}
            {!isOwner && canEnableEdit && isBlogOwner && onNavigation && (
              <button className="btn" type="button" onClick={() => setSettingsOpen(true)}>
                <Pencil /><span className="site-action-label">启用编辑</span>
              </button>
            )}
            {isAuthenticated ? (
              <button
                className="btn profile-trigger is-signed-in"
                type="button"
                aria-haspopup="dialog"
                aria-expanded={settingsOpen}
                onClick={() => setSettingsOpen(true)}
                title={`${accountName} · 个人与站点配置`}
              >
                <span className="account-avatar" aria-hidden="true">{userInitials(accountName)}</span>
                <span className="site-action-label profile-trigger-name">{accountName}</span>
                <SlidersHorizontal className="profile-trigger-gear" aria-hidden="true" />
              </button>
            ) : (
              <>
              {waitingBlogConnect ? (
                <button className="btn guest-login" type="button" disabled title="请在博客后台连接 Navi 后登录">
                  <span>等待在博客后台连接</span>
                </button>
              ) : (
                <button className="btn guest-login" type="button" aria-haspopup="dialog" onClick={openLogin}><LogIn /><span>登录</span></button>
              )}
              <button
                className="btn profile-trigger"
                type="button"
                aria-haspopup="dialog"
                aria-expanded={settingsOpen}
                onClick={() => setSettingsOpen(true)}
                title="打开个人与站点配置" aria-label="个人配置"
              >
                <SlidersHorizontal aria-hidden="true" />
              </button>
              </>
            )}
          </div>
        </div>
      </header>
      {settingsOpen && <ProfileSettingsDialog onClose={() => setSettingsOpen(false)} />}
    </>
  );
}
