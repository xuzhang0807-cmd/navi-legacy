import { useSession } from "@/features/auth/SessionProvider";
import { useSiteConfig } from "@/shared/config/SiteConfigProvider";
import { useI18n } from "@/shared/i18n";

export function SiteFooter() {
  const { t } = useI18n();
  const { isAdmin, canViewPrivate } = useSession();
  const { siteConfig } = useSiteConfig();
  const mode = isAdmin
    ? t("footer.ownerView")
    : canViewPrivate
      ? t("footer.memberView")
      : t("footer.guestView");
  return (
    <footer className="site-footer">
      <div className="site-container site-footer-inner">
        <span>© {new Date().getFullYear()} {siteConfig.siteName}</span>
        <span>{mode}</span>
      </div>
    </footer>
  );
}
