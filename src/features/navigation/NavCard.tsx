import { useEffect, useRef, type HTMLAttributes, type KeyboardEvent, type MouseEvent } from "react";
import { GripVertical, Lock, Settings, Star } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { launchCard } from "./card-burst";
import { SiteIcon } from "./SiteIcon";
import type { NavSite } from "./types";

type NavCardProps = {
  site: Pick<NavSite, "name" | "url" | "icon" | "description">;
  isPrivate: boolean;
  /** 站长视图里显示私密标记 */
  showPrivacy: boolean;
  editing?: boolean;
  favorite?: boolean;
  /** 表单里的预览：不可点击 */
  preview?: boolean;
  dragState?: "dragging" | "over" | null;
  dragProps?: HTMLAttributes<HTMLDivElement> & { draggable?: boolean };
  onEdit?: () => void;
  /** 站长才传：卡片右侧的齿轮，打开网站设置 */
  onSettings?: () => void;
  onToggleFavorite?: () => void;
  /** 方向键调整顺序；不能排序时不传 */
  onMove?: (delta: number) => void;
};

function displayHost(url: string): string {
  try { return new URL(url).host; } catch { return url; }
}

const reducedMotion = typeof window === "undefined" ? null : window.matchMedia("(prefers-reduced-motion: reduce)");

/**
 * 站点格子：细线分行，悬停上淡底色与标题下划线；外层 .nav-card 静止不位移，
 * 点击打开时内层 .nav-card-face 播放 1.5–2 秒的浮起碎裂动效。
 */
export function NavCard({ site, isPrivate, showPrivacy, editing = false, favorite = false, preview = false, dragState = null, dragProps, onEdit, onSettings, onToggleFavorite, onMove }: NavCardProps) {
  const { t } = useI18n();
  const faceRef = useRef<HTMLDivElement>(null);
  const name = site.name.trim() || t("nav.defaultSiteName");
  const description = site.description.trim();
  const showGear = Boolean(onSettings) && !editing && !preview;
  const classes = [
    "nav-card",
    !description && "is-solo",
    showPrivacy && isPrivate && "is-private",
    editing && "is-editing",
    editing && Boolean(onMove) && "is-sortable",
    showGear && "has-gear",
    dragState && `is-${dragState}`,
  ].filter(Boolean).join(" ");

  function onGripKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (!onMove) return;
    const delta = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
    if (delta) { event.preventDefault(); onMove(delta); }
  }

  const cancelLaunch = useRef<(() => void) | null>(null);
  const opening = useRef(false);
  useEffect(() => () => cancelLaunch.current?.(), []);

  /** 普通点击先播放粉碎动效再打开；组合键、中键和「减弱动态效果」保持浏览器原样行为。 */
  function onLinkClick(event: MouseEvent<HTMLAnchorElement>) {
    if (opening.current || reducedMotion?.matches || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.currentTarget;
    const card = link.closest<HTMLElement>(".nav-card");
    if (!card || !faceRef.current) return;
    event.preventDefault();
    if (card.dataset.launch) return;
    // detail 为 0 表示键盘触发，没有点击位置
    cancelLaunch.current = launchCard(card, faceRef.current, event.detail ? { x: event.clientX, y: event.clientY } : null, () => {
      // 重放一次原生点击来打开，保留链接自身的 target 和 rel
      opening.current = true;
      link.click();
      opening.current = false;
    });
  }

  return (
    <div className={classes} {...dragProps}>
      <div ref={faceRef} className="nav-card-face">
        {!preview && (editing
          ? <button className="nav-card-hit" type="button" aria-label={t("nav.cardEditAria", name)} onClick={onEdit} />
          : <a className="nav-card-hit" href={site.url} target="_blank" rel="noopener noreferrer" aria-label={t("nav.cardLinkAria", name, displayHost(site.url))} title={description || displayHost(site.url)} onClick={onLinkClick} />)}
        <SiteIcon icon={site.icon} name={name} />
        <div className="nav-card-title-row">
          <h3>{name}</h3>
          {showPrivacy && isPrivate && (
            <span className="nav-card-lock" title={t("nav.privateLockTitle")}>
              <Lock aria-hidden="true" />
              <span>{t("nav.privateBadge")}</span>
            </span>
          )}
        </div>
        {description && <p className="nav-card-note">{description}</p>}
        {showGear && (
          <button type="button" className="nav-card-gear" aria-label={t("nav.cardSettingsAria", name)} title={t("nav.cardSettingsTitle")} onClick={onSettings}>
            <Settings aria-hidden="true" />
          </button>
        )}
        {editing && !preview && (
          <div className="nav-card-tools">
            {onMove && (
              <button type="button" className="is-grip" aria-label={t("nav.cardReorderAria", name)} title={t("nav.cardReorderTitle")} onKeyDown={onGripKey}>
                <GripVertical aria-hidden="true" />
              </button>
            )}
            <button type="button" className={favorite ? "is-on" : ""} aria-pressed={favorite} aria-label={favorite ? t("nav.cardUnfavoriteAria", name) : t("nav.cardFavoriteAria", name)} title={favorite ? t("nav.unfavorite") : t("nav.favorite")} onClick={onToggleFavorite}>
              <Star fill={favorite ? "currentColor" : "none"} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
