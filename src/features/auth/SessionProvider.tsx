import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { discardPreloadedRequests, errorMessage } from "@/shared/api/http";
import { getLocale, translate } from "@/shared/i18n";
import { clearNewsCache } from "@/shared/lib/news-cache";
import { useToast } from "@/shared/ui/Toast";
import { getSession, logout as logoutRequest, safeExternalUrl, startBlogLogin, type Session } from "./api";
import { loginNotice, loginReturnTo } from "./urls";
import type { SessionStatus } from "./SessionCheck";
import { LoginDialog } from "./LoginDialog";

type SessionContextValue = {
  /** null 表示还在加载 */
  session: Session | null;
  status: SessionStatus;
  notice: ReturnType<typeof loginNotice>;
  dismissNotice: () => void;
  /** 已登录（navi:use 成员或 navi:manage 站长，不论是否在预览访客视图） */
  isAuthenticated: boolean;
  /** 已作为站长/编辑登录（拥有 navi:manage 或紧急密码会话，不论是否在预览访客视图） */
  isOwner: boolean;
  /** 当前展示私密内容：已登录且没有开启访客预览 */
  canViewPrivate: boolean;
  /** 当前按站长视图展示：有编辑权限且没有开启访客预览 */
  isAdmin: boolean;
  /** 当前为博客只读登录，可发起二次授权以启用编辑 */
  canEnableEdit: boolean;
  /** 博客返回 owner 角色时作为界面提示（权限仍严格由 navi:manage scope 决定） */
  isBlogOwner: boolean;
  previewAsGuest: boolean;
  setPreviewAsGuest: (value: boolean) => void;
  /** 退出 Navi 后提供的 Xublog 退出链接 */
  blogLogoutOffer: string | null;
  dismissBlogLogoutOffer: () => void;
  /** 身份变化时变化，用来让数据重新加载并丢弃旧的私密数据 */
  identityKey: string;
  refresh: () => Promise<void>;
  openLogin: () => void;
  startBlogAuth: () => Promise<boolean>;
  enableEdit: () => Promise<void>;
  logout: () => Promise<boolean>;
  /** 接口返回 401 时调用：刷新会话并提示重新登录 */
  handleUnauthorized: () => void;
};

const GUEST: Session = { authenticated: false, role: "guest", user: null, loginMethods: { blog: false, password: false } };

function guestSession(current: Session | null): Session {
  return {
    ...GUEST,
    loginMethods: current?.loginMethods ?? GUEST.loginMethods,
    blogLogoutUrl: current?.blogLogoutUrl,
  };
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const [session, setSession] = useState<Session | null>(null);
  const [notice, setNotice] = useState(() => loginNotice(new URL(window.location.href)));
  const dismissNotice = useCallback(() => setNotice(null), []);
  const [status, setStatus] = useState<SessionStatus>("checking");
  const [previewAsGuest, setPreviewAsGuestState] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [blogLogoutOffer, setBlogLogoutOffer] = useState<string | null>(null);
  const seq = useRef(0);

  const setPreviewAsGuest = useCallback((value: boolean) => {
    if (value) {
      clearNewsCache();
      discardPreloadedRequests(["/news", "/news/watch"]);
    }
    setPreviewAsGuestState(value);
  }, []);

  const refresh = useCallback(async () => {
    const id = ++seq.current;
    try {
      const next = await getSession();
      if (id !== seq.current) return;
      if (next.blogUnavailable || next.role === "guest") {
        clearNewsCache();
        discardPreloadedRequests(["/news", "/news/watch"]);
      }
      setStatus(next.blogUnavailable ? "unavailable" : "ready");
      setSession(next.blogUnavailable ? guestSession(next) : next);
    } catch {
      // 拿不到会话时按访客处理，绝不沿用旧的登录身份
      if (id !== seq.current) return;
      clearNewsCache();
      discardPreloadedRequests(["/news", "/news/watch"]);
      setStatus("unavailable");
      setSession(guestSession);
    }
  }, []);

  useEffect(() => {
    void refresh();
    // 回到页面时复核一次，博客端撤销授权后能及时退回访客视图
    const onFocus = () => { if (!document.hidden) void refresh(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [refresh]);

  const isAuthenticated = session?.role === "admin" || session?.role === "viewer";
  const isOwner = session?.role === "admin";
  const canEnableEdit = session?.role === "viewer" && session.user?.method === "blog" && Boolean(session.loginMethods.blog);
  const isBlogOwner = session?.blogRole === "owner";

  useEffect(() => {
    if (!isAuthenticated) setPreviewAsGuest(false);
    else setBlogLogoutOffer(null);
  }, [isAuthenticated]);

  const startBlogAuth = useCallback(async () => {
    const next = await startBlogLogin(loginReturnTo(new URL(window.location.href)));
    if (next) {
      seq.current++;
      setNotice(null);
      setStatus("ready");
      setSession(next);
      setLoginOpen(false);
      toast(translate(getLocale(), next.role === "admin" ? "auth.toastSignedInAdmin" : "auth.toastSignedInViewer"));
      return true;
    }
    return false;
  }, [toast]);

  const enableEdit = useCallback(async () => {
    try {
      const next = await startBlogLogin(loginReturnTo(new URL(window.location.href)), "manage");
      if (next) {
        seq.current++;
        setNotice(null);
        setStatus("ready");
        setSession(next);
        toast(translate(getLocale(), "auth.toastEditEnabled"));
      }
    } catch (reason) {
      toast(errorMessage(reason, "auth.toastEnableEditFailed"), "error");
    }
  }, [toast]);

  const logout = useCallback(async () => {
    const wasBlog = session?.user?.method === "blog";
    const logoutUrl = safeExternalUrl(session?.blogLogoutUrl);
    clearNewsCache();
    discardPreloadedRequests(["/news", "/news/watch"]);
    try {
      await logoutRequest();
      // 退出已生效，不等下一次会话请求就收起私密内容。
      seq.current++;
      setSession(guestSession);
      if (wasBlog && logoutUrl) {
        setBlogLogoutOffer(logoutUrl);
        toast(translate(getLocale(), "auth.toastLoggedOutBlog"));
      } else {
        setBlogLogoutOffer(null);
        toast(translate(getLocale(), "auth.toastLoggedOut"));
      }
    } catch (reason) {
      toast(errorMessage(reason, "auth.toastLogoutFailed"), "error");
      return false;
    } finally {
      await refresh();
    }
    return true;
  }, [session, refresh, toast]);

  const handleUnauthorized = useCallback(() => {
    clearNewsCache();
    discardPreloadedRequests(["/news", "/news/watch"]);
    toast(translate(getLocale(), "auth.toastSessionExpired"), "error");
    void refresh();
  }, [refresh, toast]);

  const dismissBlogLogoutOffer = useCallback(() => setBlogLogoutOffer(null), []);

  const value = useMemo<SessionContextValue>(() => ({
    session, status, notice, dismissNotice,
    isAuthenticated,
    isOwner,
    canViewPrivate: isAuthenticated && !previewAsGuest,
    isAdmin: isOwner && !previewAsGuest,
    canEnableEdit,
    isBlogOwner,
    previewAsGuest: isAuthenticated && previewAsGuest,
    setPreviewAsGuest,
    blogLogoutOffer,
    dismissBlogLogoutOffer,
    identityKey: session ? `${session.role}:${session.user?.method ?? ""}:${session.user?.name ?? ""}` : "loading",
    refresh,
    openLogin: () => setLoginOpen(true),
    startBlogAuth,
    enableEdit,
    logout,
    handleUnauthorized,
  }), [session, status, notice, dismissNotice, isAuthenticated, isOwner, canEnableEdit, isBlogOwner, previewAsGuest, blogLogoutOffer, dismissBlogLogoutOffer, refresh, startBlogAuth, enableEdit, logout, handleUnauthorized]);

  return (
    <SessionContext.Provider value={value}>
      {children}
      {loginOpen && (
        <LoginDialog
          status={status}
          retry={refresh}
          methods={session?.loginMethods ?? GUEST.loginMethods}
          returnTo={loginReturnTo(new URL(window.location.href))}
          onClose={() => setLoginOpen(false)}
          onBlogLogin={async () => { await startBlogAuth(); }}
        />
      )}
    </SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside SessionProvider");
  return value;
}
