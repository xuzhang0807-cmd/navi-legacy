import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router";
import { useSession } from "@/features/auth/SessionProvider";
import { loginReturnTo } from "@/features/auth/urls";
import { translateLoginError, useI18n } from "@/shared/i18n";

export function LoginErrorBanner() {
  const { locale, t } = useI18n();
  const { notice, dismissNotice, session, enableEdit, openLogin } = useSession();
  const location = useLocation();
  const navigate = useNavigate();

  // URL 只携带固定错误码和流程类型，刷新或在站内切页后仍可重试。
  useEffect(() => {
    const current = new URL(window.location.href);
    if (current.pathname !== location.pathname || current.search !== location.search || current.hash !== location.hash) return;
    if (!notice) {
      if (current.searchParams.has("loginError") || current.searchParams.has("loginScope")) {
        void navigate(loginReturnTo(current), { replace: true });
      }
      return;
    }
    current.searchParams.set("loginError", notice.code);
    if (notice.manage) current.searchParams.set("loginScope", "manage");
    else current.searchParams.delete("loginScope");
    if (current.search !== location.search) {
      void navigate({ ...location, search: current.search }, { replace: true });
    }
  }, [location, navigate, notice]);

  if (!notice) return null;
  const viewer = session?.role === "viewer";
  return (
    <div className="preview-banner" role="alert">
      <div className="site-container">
        <span>
          {notice.manage ? t("banner.manageRequestFailed") : t("banner.loginFailed")}
          {translateLoginError(locale, notice.code)}
          {notice.manage && t("banner.manageRequiresAdmin")}
          {viewer ? t("banner.viewerStillPrivate") : t("banner.publicStillAvailable")}
        </span>
        <div className="banner-actions">
          <button type="button" onClick={notice.manage ? () => void enableEdit() : openLogin}>
            {notice.manage ? t("banner.retryManage") : t("banner.retryLogin")}
          </button>
          <button type="button" onClick={dismissNotice}>{t("common.close")}</button>
        </div>
      </div>
    </div>
  );
}
