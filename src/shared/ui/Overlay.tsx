import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import "./overlay.css";

type OverlayProps = {
  /** dialog 居中弹窗；drawer 右侧抽屉（窄屏变为底部面板） */
  variant?: "dialog" | "drawer";
  /** 弹窗宽度：md 480px（默认），lg 560px */
  size?: "md" | "lg";
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
  /** 传函数可拿到 requestClose，让「取消」按钮和 Esc、遮罩走同一条关闭路径 */
  footer?: ReactNode | ((requestClose: () => void) => ReactNode);
  /** 请求提交中：关闭按钮、Esc、遮罩和 requestClose 都不生效 */
  busy?: boolean;
  /** 有未保存的改动：关闭前先问「继续编辑／放弃改动」 */
  dirty?: boolean;
  /** 表单提交；提供时整个面板是一个 <form> */
  onSubmit?: () => void;
  /** 可选附加样式类，供业务弹层定制外观 */
  className?: string;
};

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** 带焦点管理的弹层：打开时聚焦首个控件，Tab 不会跑出面板，Esc 和点击遮罩关闭；busy 时锁定，dirty 时先确认。 */
export function Overlay({ variant = "dialog", size = "md", title, description, onClose, children, footer, busy = false, dirty = false, onSubmit, className }: OverlayProps) {
  const { t } = useI18n();
  const panelRef = useRef<HTMLDivElement & HTMLFormElement>(null);
  const titleId = useId();
  const keepRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const [asking, setAsking] = useState(false);
  const discardId = useId();

  function requestClose() {
    if (busy) return;
    if (!dirty) { onClose(); return; }
    if (asking) return;
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    setAsking(true);
  }
  function keepEditing() {
    setAsking(false);
    returnFocusRef.current?.focus?.();
  }
  // Esc 在确认条打开时表示「继续编辑」，不会误丢草稿。
  const escapeRef = useRef<() => void>(() => undefined);
  escapeRef.current = asking ? keepEditing : requestClose;

  useEffect(() => { if (asking) keepRef.current?.focus(); }, [asking]);
  // 草稿已保存或开始提交后，确认条不再有意义。
  useEffect(() => { if (busy || !dirty) setAsking(false); }, [busy, dirty]);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>("[data-autofocus]") ?? panel?.querySelector<HTMLElement>("input, select, textarea") ?? panel?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    const rootStyle = document.documentElement.style;
    const overflow = rootStyle.overflow;
    rootStyle.overflow = "hidden";

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") { event.preventDefault(); escapeRef.current(); return; }
      const currentPanel = panelRef.current;
      if (event.key !== "Tab" || !currentPanel) return;
      const items = [...currentPanel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((item) => item.offsetParent !== null);
      if (!items.length) return;
      const [head, tail] = [items[0], items[items.length - 1]];
      if (event.shiftKey && document.activeElement === head) { event.preventDefault(); tail.focus(); }
      else if (!event.shiftKey && document.activeElement === tail) { event.preventDefault(); head.focus(); }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      rootStyle.overflow = overflow;
      previous?.focus?.();
    };
  }, []);

  const content = (
    <>
      <header className="overlay-head">
        <div>
          <h2 id={titleId}>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        <button className="icon-btn is-small" type="button" aria-label={t("common.close")} disabled={busy} onClick={requestClose}><X aria-hidden="true" /></button>
      </header>
      <div className="overlay-body">{children}</div>
      {asking ? (
        <div className="overlay-foot" role="alertdialog" aria-labelledby={discardId}>
          <p id={discardId} className="overlay-discard">{t("overlay.discardPrompt")}</p>
          <div className="overlay-foot-actions">
            <button ref={keepRef} className="btn" type="button" onClick={keepEditing}>{t("overlay.keepEditing")}</button>
            <button className="btn-danger" type="button" onClick={onClose}>{t("overlay.discardChanges")}</button>
          </div>
        </div>
      ) : footer && <footer className="overlay-foot">{typeof footer === "function" ? footer(requestClose) : footer}</footer>}
    </>
  );

  return (
    <div className={`overlay is-${variant} is-${size}${className ? ` ${className}` : ""}`} onMouseDown={(event) => { if (event.target === event.currentTarget) requestClose(); }}>
      {onSubmit ? (
        <form ref={panelRef} className="overlay-panel" role="dialog" aria-modal="true" aria-labelledby={titleId} noValidate
          onSubmit={(event) => { event.preventDefault(); if (!busy && !asking) onSubmit(); }}>
          {content}
        </form>
      ) : (
        <div ref={panelRef} className="overlay-panel" role="dialog" aria-modal="true" aria-labelledby={titleId}>{content}</div>
      )}
    </div>
  );
}
