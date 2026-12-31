import { useEffect, useRef } from "react";
import { FolderPlus, Lock, Star } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import type { ViewSection } from "./view";

type NavIndexProps = {
  sections: ViewSection[];
  activeKey: string | null;
  showPrivacy: boolean;
  editing: boolean;
  onSelect: (key: string) => void;
  onAddGroup: () => void;
};

/** 左侧分类目录；窄屏（<= 1023px）变成横向吸顶滚动条。 */
export function NavIndex({ sections, activeKey, showPrivacy, editing, onSelect, onAddGroup }: NavIndexProps) {
  const { t } = useI18n();
  const tocRef = useRef<HTMLElement>(null);

  // 目录自身可滚动时让当前分类保持可见（桌面纵滚 / 窄屏横滚），不动整页滚动
  useEffect(() => {
    const toc = tocRef.current;
    const link = toc?.querySelector<HTMLElement>("a.is-active");
    if (!toc || !link) return;
    if (window.innerWidth < 1024) {
      if (toc.scrollWidth > toc.clientWidth) {
        toc.scrollTo({ left: Math.max(0, link.offsetLeft - 60), behavior: "smooth" });
      }
      return;
    }
    if (toc.scrollHeight <= toc.clientHeight) return;
    const box = toc.getBoundingClientRect();
    const item = link.getBoundingClientRect();
    if (item.top < box.top) toc.scrollTop += item.top - box.top;
    else if (item.bottom > box.bottom) toc.scrollTop += item.bottom - box.bottom;
  }, [activeKey]);

  return (
    <div className="nav-index">
      {sections.length > 0 && (
        <nav ref={tocRef} className="nav-toc" aria-label={t("nav.tocAria")}>
          {sections.map((section) => {
            const active = activeKey === section.key;
            return (
              <a
                key={section.key}
                href={`#${section.key}`}
                className={active ? "is-active" : undefined}
                aria-current={active ? "true" : undefined}
                onClick={() => onSelect(section.key)}
              >
                <span className="nav-toc-main">
                  {section.kind === "favorites" && <Star aria-hidden="true" />}
                  <span className="nav-toc-name">{section.kind === "favorites" ? t("nav.favorites") : section.title}</span>
                  {showPrivacy && !section.isPublic && <Lock aria-label={t("nav.privateGroupAria")} />}
                </span>
                <i className="nav-toc-count">{section.sites.length}</i>
              </a>
            );
          })}
        </nav>
      )}
      {editing && (
        <button type="button" className="nav-toc-add" onClick={onAddGroup}>
          <FolderPlus aria-hidden="true" />{t("nav.addGroup")}
        </button>
      )}
    </div>
  );
}
