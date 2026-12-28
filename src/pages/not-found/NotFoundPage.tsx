import { useEffect } from "react";
import { Link } from "react-router";
import { useSiteConfig } from "@/shared/config/SiteConfigProvider";
import { useI18n } from "@/shared/i18n";

export function NotFoundPage() {
  const { t } = useI18n();
  const { siteConfig } = useSiteConfig();

  useEffect(() => {
    document.title = t("notFound.pageTitle", siteConfig.siteName);
  }, [siteConfig.siteName, t]);

  return (
    <section className="site-container not-found-section">
      <div className="not-found-card">
        <p style={{ color: "var(--faint)", font: "12px/1 var(--font-mono)" }}>404</p>
        <h1 style={{ font: "700 32px/1.2 var(--font-serif)" }}>{t("notFound.title")}</h1>
        <p style={{ color: "var(--muted)" }}>{t("notFound.description")}</p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <Link className="btn" to="/">{t("notFound.backSearch")}</Link>
          <Link className="btn" to="/navigation">{t("notFound.browseNavigation")}</Link>
        </div>
      </div>
    </section>
  );
}
