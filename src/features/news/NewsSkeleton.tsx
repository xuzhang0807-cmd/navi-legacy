import { useMemo } from "react";
import { useI18n } from "@/shared/i18n";
import { DEFAULT_NEWS_COLUMNS, formatMastheadDate } from "./model";

const GUIDE_PLACEHOLDERS = [0, 1, 2, 3, 4];
const CHIP_PLACEHOLDERS = [72, 64, 68, 76, 62, 70, 82, 74];

/** 资讯日报首次等待时的版面骨架：与正式 .news-front 一屏网格完全对齐，零跳动。 */
export function NewsBoardSkeleton() {
  const { locale, t } = useI18n();
  const dateParts = useMemo(() => formatMastheadDate(new Date(), locale), [locale]);

  return (
    <div className="news-front news-skeleton" role="status" aria-busy="true" aria-label={t("news.loading")}>
      <span className="sr-only">{t("news.loading")}</span>

      <div className="news-mast">
        <h1>{t("news.masthead")}</h1>
        <p>
          <b>{dateParts.primary}</b>
          {dateParts.secondary}
        </p>
      </div>

      <div className="news-ear" aria-hidden="true">
        <div className="news-clock">
          <div className="news-skeleton-bar news-sk-stamp" />
          <div className="news-skeleton-bar news-sk-sub" />
        </div>
        <div className="news-tools">
          <div className="news-watch">
            {CHIP_PLACEHOLDERS.map((width, i) => (
              <span key={i} className="news-skeleton-bar news-sk-chip" style={{ width: `${width}px` }} />
            ))}
          </div>
        </div>
      </div>

      <div className="news-rule" aria-hidden="true" />

      <section className="news-lead no-radar" aria-hidden="true">
        <div className="news-slab news-sk-slab">
          <div className="news-slab-text">
            <div className="news-skeleton-bar news-sk-meta" />
            <div className="news-skeleton-bar news-sk-lead-title" />
            <div className="news-skeleton-bar news-sk-lead-title is-short" />
            <div className="news-skeleton-bar news-sk-lead-note" />
          </div>
        </div>
        <ul className="news-guide">
          {GUIDE_PLACEHOLDERS.map((idx) => (
            <li key={idx}>
              <div className="news-sk-guide-row">
                <span className="news-skeleton-bar news-sk-tag" />
                <span className="news-skeleton-bar news-sk-line" />
                <span className="news-skeleton-bar news-sk-time" />
              </div>
            </li>
          ))}
        </ul>
      </section>

      <div className="news-cols" aria-hidden="true">
        {DEFAULT_NEWS_COLUMNS.map((key) => (
          <section key={key} className="news-col">
            <div className="news-strip news-sk-strip">
              <div className="news-sk-strip-pill" />
            </div>
            <div className="news-roll news-sk-roll">
              <div className="news-sk-item is-top">
                <span className="news-skeleton-bar news-sk-h3-lg" />
                <span className="news-skeleton-bar news-sk-h3-lg is-short" />
                <span className="news-skeleton-bar news-sk-meta-sm" />
              </div>
              <div className="news-sk-item news-sk-extra">
                <span className="news-skeleton-bar news-sk-h3" />
                <span className="news-skeleton-bar news-sk-meta-sm" />
              </div>
              <div className="news-sk-item news-sk-extra">
                <span className="news-skeleton-bar news-sk-h3" />
                <span className="news-skeleton-bar news-sk-meta-sm" />
              </div>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
