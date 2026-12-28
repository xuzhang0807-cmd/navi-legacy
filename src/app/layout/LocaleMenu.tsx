import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown } from "lucide-react";
import { LOCALE_OPTIONS, useI18n } from "@/shared/i18n";
import "./locale-menu.css";

export function LocaleMenu() {
  const { locale, setLocale, t } = useI18n();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const current = LOCALE_OPTIONS.find((option) => option.locale === locale) ?? LOCALE_OPTIONS[0];

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    root.current?.querySelector<HTMLButtonElement>(`[data-locale="${locale}"]`)?.focus();
    return () => document.removeEventListener("pointerdown", outside);
  }, [open, locale]);

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "Escape") {
      if (open) {
        event.preventDefault();
        setOpen(false);
        trigger.current?.focus();
      }
      return;
    }
    if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      setOpen(true);
      return;
    }
    if (open && ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const buttons = [...(root.current?.querySelectorAll<HTMLButtonElement>("[data-locale]") ?? [])];
      if (!buttons.length) return;
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const nextIndex = event.key === "Home"
        ? 0
        : event.key === "End"
          ? buttons.length - 1
          : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
      buttons[nextIndex]?.focus();
    }
  }

  return (
    <div
      className="locale-menu"
      role="group"
      aria-label={t("header.language")}
      ref={root}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        className="btn locale-trigger"
        type="button"
        ref={trigger}
        onKeyDown={handleKeyDown}
        aria-label={t("header.language")}
        title={t("header.language")}
        aria-expanded={open}
        aria-controls={menuId}
        aria-haspopup="true"
        onClick={() => setOpen((value) => !value)}
      >
        <img className="locale-flag" src={`/icons/flag-${current.flag}.svg`} width={18} height={14} alt="" aria-hidden="true" />
        <span className="locale-code">{current.code}</span>
        <ChevronDown className={`locale-chevron${open ? " is-open" : ""}`} aria-hidden="true" />
      </button>

      {open && (
        <div className="locale-options" id={menuId} role="group" aria-label={t("header.chooseLanguage")}>
          {LOCALE_OPTIONS.map((option) => {
            const active = option.locale === locale;
            return (
              <button
                type="button"
                key={option.locale}
                data-locale={option.locale}
                className={`locale-option${active ? " is-active" : ""}`}
                onKeyDown={handleKeyDown}
                aria-pressed={active}
                onClick={() => {
                  setLocale(option.locale);
                  setOpen(false);
                  trigger.current?.focus();
                }}
              >
                <img className="locale-flag" src={`/icons/flag-${option.flag}.svg`} width={20} height={15} alt="" aria-hidden="true" />
                <span className="locale-option-text">
                  <span className="locale-option-name">{option.name}</span>
                  <small className="locale-option-code">{option.code}</small>
                </span>
                <span className="locale-option-check" aria-hidden="true">{active ? "✓" : ""}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
