import { useEffect, useState } from "react";
import { Link, NavLink, useMatch } from "react-router";
import { LogIn, Pencil, SlidersHorizontal } from "lucide-react";
import { safeExternalUrl } from "@/features/auth/api";
import { useSession } from "@/features/auth/SessionProvider";
import { useEditMode } from "@/features/navigation/EditModeContext";
import { useSiteConfig } from "@/shared/config/SiteConfigProvider";
import { useI18n } from "@/shared/i18n";
import { isImageIcon } from "@/shared/lib/site-icons";
import { APP_ROUTES, NAVIGATION_PATH } from "../routes";
import { LocaleMenu } from "./LocaleMenu";
import { ProfileSettingsDialog, userInitials } from "./ProfileSettingsDialog";

export function SiteHeader({ stuck = false }: { stuck?: boolean }) {
  const { t } = useI18n();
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

  const accountName = session?.user?.name || (isOwner ? t("role.owner") : t("role.member"));
  const waitingBlogConnect = status === "ready" && session !== null && !session.loginMethods.blog;
  const iconValue = siteConfig.siteIcon;
  const blogHref = safeExternalUrl(siteConfig.blogUrl);
  const showImageBrand = Boolean(iconValue && isImageIcon(iconValue) && !brandIconBroken);
  const showTextBrand = Boolean(iconValue && !isImageIcon(iconValue));

  return (
    <>
      <header className={`site-header${stuck ? " is-stuck" : ""}`}>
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
            <span className="site-brand-name">{siteConfig.siteName}</span>
          </Link>
          <nav className="site-nav" aria-label={t("header.siteNav")}>
            {APP_ROUTES.filter((route) => route.inHeader).map((route) => route.status === "live"
              ? <NavLink key={route.path} to={route.path} end className={({ isActive }) => `site-nav-link${isActive ? " is-active" : ""}`}>{t(route.labelKey)}</NavLink>
              : <span key={route.path} className="site-nav-link is-planned" aria-disabled="true" title={t("header.plannedTitle")}>{t(route.labelKey)}<span className="tag-planned">{t("header.plannedTag")}</span></span>)}
            {blogHref && (
              <a className="site-nav-link is-external" href={blogHref}>{t("header.blog")}</a>
            )}
          </nav>
          <div className="site-actions">
            <LocaleMenu />
            {isAdmin && onNavigation && (
              <button
                className="ctl site-edit-trigger"
                type="button"
                aria-pressed={editing}
                aria-label={editing ? t("header.doneEditing") : t("header.edit")}
                title={editing ? t("header.doneEditing") : t("header.edit")}
                onClick={() => setEditing(!editing)}
              >
                <Pencil aria-hidden="true" /><span className="site-action-label">{editing ? t("header.doneEditing") : t("header.edit")}</span>
              </button>
            )}
            {!isOwner && canEnableEdit && isBlogOwner && onNavigation && (
              <button
                className="ctl site-edit-trigger"
                type="button"
                aria-label={t("header.enableEditing")}
                title={t("header.enableEditing")}
                onClick={() => setSettingsOpen(true)}
              >
                <Pencil aria-hidden="true" /><span className="site-action-label">{t("header.enableEditing")}</span>
              </button>
            )}
            {isAuthenticated ? (
              <button
                className="ctl profile-trigger is-signed-in"
                type="button"
                aria-haspopup="dialog"
                aria-expanded={settingsOpen}
                aria-label={t("header.accountSettingsTitle", accountName)}
                onClick={() => setSettingsOpen(true)}
                title={t("header.accountSettingsTitle", accountName)}
              >
                <i className="account-avatar" aria-hidden="true">{userInitials(accountName, t("role.fallbackInitial"))}</i>
                <span className="site-action-label profile-trigger-name">{accountName}</span>
              </button>
            ) : (
              <>
                {waitingBlogConnect ? (
                  <button className="ctl guest-login is-waiting" type="button" disabled title={t("header.waitingBlogConnectTitle")}>
                    <span>{t("header.waitingBlogConnect")}</span>
                  </button>
                ) : (
                  <button className="ctl guest-login" type="button" aria-haspopup="dialog" onClick={openLogin}>
                    <LogIn aria-hidden="true" /><span>{t("header.signIn")}</span>
                  </button>
                )}
                <button
                  className="ctl profile-trigger is-icon-only"
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={settingsOpen}
                  onClick={() => setSettingsOpen(true)}
                  title={t("header.settingsTitle")}
                  aria-label={t("header.settings")}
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
