import { useCallback, useEffect, useRef, type CSSProperties, type HTMLAttributes, type KeyboardEvent, type PointerEvent } from "react";
import { GripVertical, Lock, Settings, Star } from "lucide-react";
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

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * 导航卡片：磨砂玻璃层次 + 指针跟随 3D 透视倾斜 + 光学色差边缘与高光。
 */
export function NavCard({ site, isPrivate, showPrivacy, editing = false, favorite = false, preview = false, dragState = null, dragProps, onEdit, onSettings, onToggleFavorite, onMove }: NavCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const name = site.name.trim() || "网站名称";
  const showGear = Boolean(onSettings) && !editing && !preview;
  const interactiveTilt = !editing && !preview;
  const classes = [
    "nav-card",
    interactiveTilt && "is-tiltable",
    showPrivacy && isPrivate && "is-private",
    editing && "is-editing",
    showGear && "has-gear",
    dragState && `is-${dragState}`,
  ].filter(Boolean).join(" ");

  const resetTilt = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const node = cardRef.current;
    if (!node) return;
    delete node.dataset.tilting;
    node.style.removeProperty("--rx");
    node.style.removeProperty("--ry");
    node.style.removeProperty("--mx");
    node.style.removeProperty("--my");
    node.style.removeProperty("--dx");
    node.style.removeProperty("--dy");
  }, []);

  useEffect(() => {
    if (!interactiveTilt) resetTilt();
    return () => resetTilt();
  }, [interactiveTilt, resetTilt]);

  function onGripKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (!onMove) return;
    const delta = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
    if (delta) { event.preventDefault(); onMove(delta); }
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!interactiveTilt || event.pointerType !== "mouse" || prefersReducedMotion()) return;
    const clientX = event.clientX;
    const clientY = event.clientY;
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const node = cardRef.current;
      if (!node) return;
      const rect = node.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const px = (clientX - rect.left) / rect.width;
      const py = (clientY - rect.top) / rect.height;
      const nx = Math.max(-0.5, Math.min(0.5, px - 0.5));
      const ny = Math.max(-0.5, Math.min(0.5, py - 0.5));
      node.style.setProperty("--rx", `${(-ny * 14).toFixed(2)}deg`);
      node.style.setProperty("--ry", `${(nx * 16).toFixed(2)}deg`);
      node.style.setProperty("--mx", `${(px * 100).toFixed(1)}%`);
      node.style.setProperty("--my", `${(py * 100).toFixed(1)}%`);
      node.style.setProperty("--dx", `${(nx * 5).toFixed(2)}px`);
      node.style.setProperty("--dy", `${(ny * 5).toFixed(2)}px`);
      node.dataset.tilting = "true";
    });
  }

  const cardStyle = { "--card-h": cardHue(name) } as CSSProperties;

  return (
    <div
      ref={cardRef}
      className={classes}
      style={cardStyle}
      onPointerMove={interactiveTilt ? handlePointerMove : undefined}
      onPointerLeave={interactiveTilt ? resetTilt : undefined}
      onPointerCancel={interactiveTilt ? resetTilt : undefined}
      {...dragProps}
    >
      <span className="nav-card-chroma" aria-hidden="true" />
      <span className="nav-card-glare" aria-hidden="true" />
      {!preview && (editing
        ? <button className="nav-card-hit" type="button" aria-label={`编辑 ${name}`} onClick={onEdit} />
        : <a className="nav-card-hit" href={site.url} target="_blank" rel="noopener noreferrer" aria-label={`${name}（${displayHost(site.url)}）`} title={site.description || displayHost(site.url)} />)}
      <div className="nav-card-head">
        <SiteIcon icon={site.icon} name={name} />
        <h3>{name}</h3>
        {showPrivacy && isPrivate && <span className="nav-card-lock" title="私密：仅登录后可见"><Lock /><span>私密</span></span>}
      </div>
      {site.description && <p className="nav-card-note">{site.description}</p>}
      {showGear && (
        <button type="button" className="nav-card-gear" aria-label={`设置 ${name}`} title="网站设置" onClick={onSettings}>
          <Settings />
        </button>
      )}
      {editing && !preview && (
        <div className="nav-card-tools">
          {onMove && (
            <button type="button" className="is-grip" aria-label={`调整 ${name} 的顺序，用方向键移动`} title="拖动或用方向键调整顺序" onKeyDown={onGripKey}>
              <GripVertical />
            </button>
          )}
          <button type="button" className={favorite ? "is-on" : ""} aria-pressed={favorite} aria-label={favorite ? `取消收藏 ${name}` : `收藏 ${name}`} title={favorite ? "取消收藏" : "收藏"} onClick={onToggleFavorite}>
            <Star fill={favorite ? "currentColor" : "none"} />
          </button>
        </div>
      )}
    </div>
  );
}
