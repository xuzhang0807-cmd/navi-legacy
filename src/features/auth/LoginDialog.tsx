import { useState } from "react";
import { localizeError } from "@/shared/api/http";
import { useI18n } from "@/shared/i18n";
import { Overlay } from "@/shared/ui/Overlay";
import { blogStartUrl, type Session } from "./api";
import { SessionCheck, type SessionStatus } from "./SessionCheck";
import "./auth.css";

type Props = {
  status: SessionStatus;
  retry: () => void;
  methods: Session["loginMethods"];
  returnTo: string;
  onClose: () => void;
  onBlogLogin: () => Promise<void>;
};

export function LoginDialog({ status, retry, methods, returnTo, onClose, onBlogLogin }: Props) {
  const { locale, t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [errorReason, setErrorReason] = useState<unknown>(null);
  const startHref = blogStartUrl(returnTo);

  async function start() {
    setErrorReason(null);
    setBusy(true);
    try { await onBlogLogin(); }
    catch (reason) { setErrorReason(reason ?? new Error("login")); }
    finally { setBusy(false); }
  }

  return (
    <Overlay title={t("auth.dialogTitle")} description={t("auth.dialogDescription")} onClose={onClose}>
      {status !== "ready" ? <SessionCheck status={status} retry={retry} /> : methods.blog ? (
        <div className="login-blog">
          <button className="btn-primary btn-wide" type="button" data-autofocus disabled={busy} onClick={() => void start()}>
            {busy ? t("auth.redirectingBlog") : t("auth.blogSignIn")}
          </button>
          <a
            className="login-register-link"
            href={startHref}
            onClick={(event) => {
              event.preventDefault();
              if (!busy) void start();
            }}
          >
            {t("auth.registerWithInvite")}
          </a>
          <p className="form-note">{t("auth.blogRedirectNote")}</p>
        </div>
      ) : (
        <p className="form-note">{t("auth.blogNotConfigured")}</p>
      )}
      {errorReason !== null && (
        <div className="form-error" role="alert">
          {localizeError(locale, errorReason, "auth.loginFailedFallback")}
        </div>
      )}
      <p className="form-note">{t("auth.guestNote")}</p>
    </Overlay>
  );
}
