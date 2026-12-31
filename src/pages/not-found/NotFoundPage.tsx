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
        <p className="not-found-code">404</p>
        <h1>{t("notFound.title")}</h1>
        <p>{t("notFound.description")}</p>
        <div className="not-found-actions">
          <Link className="btn-primary" to="/">{t("notFound.backSearch")}</Link>
          <Link className="btn" to="/navigation">{t("notFound.browseNavigation")}</Link>
        </div>
      </div>
    </section>
  );
}
