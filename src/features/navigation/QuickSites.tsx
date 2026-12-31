import { Link } from "react-router";
import { useI18n } from "@/shared/i18n";
import { NavCard } from "./NavCard";
import type { QuickSites as QuickSitesData } from "./view";

type QuickSitesProps = {
  quick: QuickSitesData;
  /** 站长视图显示私密标记 */
  showPrivacy: boolean;
  /** 站长才传：标题行右侧去目录页管理收藏的链接 */
  manageTo?: string;
  /** 浏览全部导航链接 */
  browseTo?: string;
};

/** 搜索页的只读站点格区：直接复用 NavCard，卡片只用来打开网站，管理统一在目录页。 */
export function QuickSites({ quick, showPrivacy, manageTo, browseTo }: QuickSitesProps) {
  const { t } = useI18n();
  const titleId = `quick-${quick.kind}-title`;
  const title = quick.kind === "favorites" ? t("nav.favorites") : t("nav.commonSites");
  return (
    <section className="nav-section is-favorites quick-sites" aria-labelledby={titleId}>
      <header className="nav-section-head">
        <h2 id={titleId}>{title}</h2>
        <span className="count">{t("nav.siteCount", quick.sites.length)}</span>
        {(manageTo || browseTo) && (
          <div className="quick-sites-links">
            {manageTo ? <Link className="quick-sites-link" to={manageTo}>{t("nav.manageInNavigation")}</Link> : null}
            {browseTo ? <Link className="quick-sites-link" to={browseTo}>{t("search.browseAll")}</Link> : null}
          </div>
        )}
      </header>
      <div className="nav-grid">
        {quick.sites.map(({ site, isPrivate }) => (
          <NavCard key={site.id} site={site} isPrivate={isPrivate} showPrivacy={showPrivacy} />
        ))}
      </div>
    </section>
  );
}
