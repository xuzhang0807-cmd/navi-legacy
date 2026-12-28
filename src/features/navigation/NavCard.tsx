import { useCallback, useEffect, useRef, type CSSProperties, type HTMLAttributes, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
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
  /** 站长才传：卡片右上角的齿轮，打开网站设置 */
  onSettings?: () => void;
  onToggleFavorite?: () => void;
  /** 方向键调整顺序；不能排序时不传 */
  onMove?: (delta: number) => void;
};

function displayHost(url: string): string {
  try { return new URL(url).host; } catch { return url; }
}

function cardHue(seed: string): number {
  let hash = 0;
  for (const ch of seed) hash = (hash * 31 + ch.codePointAt(0)!) % 360;
  return hash;
}

const reducedMotion = typeof window === "undefined" ? null : window.matchMedia("(prefers-reduced-motion: reduce)");
/** 倾斜追随指针的时间常数：越大越柔，越小越跟手 */
const TILT_EASE_MS = 70;

/**
 * 指针跟随倾斜。位置按静止的外框计算（量倾斜后的卡面会自己反馈自己，产生抖动），
 * 每帧向目标缓动，所以进入、移动、离开都是同一条连续曲线。
 */
function useTilt(enabled: boolean) {
  const faceRef = useRef<HTMLDivElement>(null);
  const tilt = useRef({ frame: 0, last: 0, x: 0, y: 0, targetX: 0, targetY: 0, width: 0, height: 0 });

  const step = useCallback((now: number) => {
    const t = tilt.current;
    const face = faceRef.current;
    if (!face) { t.frame = 0; return; }
    const ease = 1 - Math.exp(-Math.min(Math.max(now - t.last, 0), 64) / TILT_EASE_MS);
    t.last = now;
    t.x += (t.targetX - t.x) * ease;
    t.y += (t.targetY - t.y) * ease;
    const settled = Math.abs(t.targetX - t.x) + Math.abs(t.targetY - t.y) < 0.002;
    if (settled) { t.x = t.targetX; t.y = t.targetY; }
    face.style.setProperty("--rx", `${(-t.y * 14).toFixed(2)}deg`);
    face.style.setProperty("--ry", `${(t.x * 16).toFixed(2)}deg`);
    face.style.setProperty("--gx", `${(t.x * t.width).toFixed(1)}px`);
    face.style.setProperty("--gy", `${(t.y * t.height).toFixed(1)}px`);
    t.frame = settled ? 0 : requestAnimationFrame(step);
  }, []);

  const aim = useCallback((x: number, y: number) => {
    const t = tilt.current;
    t.targetX = x;
    t.targetY = y;
    if (t.frame) return;
    t.last = performance.now();
    t.frame = requestAnimationFrame(step);
  }, [step]);

  const onPointerMove = useCallback((event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse" || reducedMotion?.matches) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    tilt.current.width = rect.width;
    tilt.current.height = rect.height;
    const clamp = (value: number) => Math.max(-0.5, Math.min(0.5, value));
    aim(clamp((event.clientX - rect.left) / rect.width - 0.5), clamp((event.clientY - rect.top) / rect.height - 0.5));
  }, [aim]);

  const release = useCallback(() => {
    if (tilt.current.x || tilt.current.y || tilt.current.frame) aim(0, 0);
  }, [aim]);

  useEffect(() => {
    if (!enabled) release();
    return () => { cancelAnimationFrame(tilt.current.frame); tilt.current.frame = 0; };
  }, [enabled, release]);

  return { faceRef, handlers: enabled ? { onPointerMove, onPointerLeave: release, onPointerCancel: release } : undefined };
}

/**
 * 导航卡片：半透明层次 + 指针跟随 3D 透视倾斜 + 光学色差边缘与高光。
 * 外层 .nav-card 只负责占位和接收悬停，永远不动；位移和倾斜都在内层 .nav-card-face 上，
 * 否则卡片抬起后指针会落到卡片外，悬停状态反复开合。
 */
export function NavCard({ site, isPrivate, showPrivacy, editing = false, favorite = false, preview = false, dragState = null, dragProps, onEdit, onSettings, onToggleFavorite, onMove }: NavCardProps) {
  const { t } = useI18n();
  const name = site.name.trim() || t("nav.defaultSiteName");
  const showGear = Boolean(onSettings) && !editing && !preview;
  const interactiveTilt = !editing && !preview;
  const { faceRef, handlers } = useTilt(interactiveTilt);
  const classes = [
    "nav-card",
    interactiveTilt && "is-tiltable",
    showPrivacy && isPrivate && "is-private",
    editing && "is-editing",
    showGear && "has-gear",
    dragState && `is-${dragState}`,
  ].filter(Boolean).join(" ");

  function onGripKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (!onMove) return;
    const delta = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
    if (delta) { event.preventDefault(); onMove(delta); }
  }

  const hue = cardHue(name);
  const cardStyle = { "--card-h": hue } as CSSProperties;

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
    cancelLaunch.current = launchCard(card, faceRef.current, hue, event.detail ? { x: event.clientX, y: event.clientY } : null, () => {
      // 重放一次原生点击来打开，保留链接自身的 target 和 rel
      opening.current = true;
      link.click();
      opening.current = false;
    });
  }

  return (
    <div className={classes} style={cardStyle} {...handlers} {...dragProps}>
      <div ref={faceRef} className="nav-card-face">
        <span className="nav-card-chroma" aria-hidden="true" />
        <span className="nav-card-glare" aria-hidden="true" />
        {!preview && (editing
          ? <button className="nav-card-hit" type="button" aria-label={t("nav.cardEditAria", name)} onClick={onEdit} />
          : <a className="nav-card-hit" href={site.url} target="_blank" rel="noopener noreferrer" aria-label={t("nav.cardLinkAria", name, displayHost(site.url))} title={site.description || displayHost(site.url)} onClick={onLinkClick} />)}
        <div className="nav-card-head">
          <SiteIcon icon={site.icon} name={name} />
          <h3>{name}</h3>
          {showPrivacy && isPrivate && <span className="nav-card-lock" title={t("nav.privateLockTitle")}><Lock aria-hidden="true" /><span>{t("nav.privateBadge")}</span></span>}
        </div>
        {site.description && <p className="nav-card-note">{site.description}</p>}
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
