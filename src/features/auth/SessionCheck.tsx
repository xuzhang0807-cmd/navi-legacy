import { useI18n } from "@/shared/i18n";

export type SessionStatus = "checking" | "unavailable" | "ready";

export function SessionCheck({ status, retry }: { status: SessionStatus; retry: () => void }) {
  const { t } = useI18n();
  return (
    <div role="status">
      {status === "checking" ? t("auth.checking") : (
        <>{t("auth.unavailable")} <button type="button" className="btn is-compact" onClick={retry}>{t("auth.retryCheck")}</button></>
      )}
    </div>
  );
}
