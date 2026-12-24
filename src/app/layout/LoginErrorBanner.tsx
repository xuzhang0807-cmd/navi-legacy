import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router";
import { useSession } from "@/features/auth/SessionProvider";
import { loginReturnTo } from "@/features/auth/urls";

export function LoginErrorBanner() {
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
          {notice.manage ? "申请编辑未成功。" : "登录未成功。"}{notice.message}
          {notice.manage && "编辑需要管理权限。"}{viewer ? "你仍可只读浏览私密导航。" : "公开导航可以照常浏览。"}
        </span>
        <div className="banner-actions">
          <button type="button" onClick={notice.manage ? () => void enableEdit() : openLogin}>
            {notice.manage ? "重新申请编辑" : "重试登录"}
          </button>
          <button type="button" onClick={dismissNotice}>关闭</button>
        </div>
      </div>
    </div>
  );
}
