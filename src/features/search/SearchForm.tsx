import {
  forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState,
  type FormEvent, type KeyboardEvent,
} from "react";
import { useI18n } from "@/shared/i18n";
import { formatSearchDate, localDateKey, msUntilNextMidnight } from "@/shared/lib/date-format";
import { EngineLogo } from "./EngineLogo";
import { SEARCH_ENGINES, buildSearchUrl, engineById } from "./engines";
import { useSearchEngine } from "./useSearchEngine";
import "./search.css";

/**
 * 网页搜索表单：当天日期刊头（中文毛笔字 + 星期与农历）+ 引擎页签 + 横跨蓝墨与纸面的检索框。
 * 引擎为原生单选框：方向键切换、整组一个 Tab 位，在单选上按 Enter 同样提交。
 */
export const SearchForm = forwardRef<HTMLInputElement>(function SearchForm(_props, ref) {
  const { locale, t } = useI18n();
  const [engineId, setEngineId] = useSearchEngine();
  const [query, setQuery] = useState("");
  const [today, setToday] = useState(() => new Date());
  const inputRef = useRef<HTMLInputElement>(null);

  /** 输入法正在组词（compositionstart 到 compositionend 之间） */
  const composing = useRef(false);
  /** 刚确认了候选：挡住同一轮事件里紧跟着的提交（有的浏览器先发 compositionend 再发回车） */
  const confirmingCandidate = useRef(false);

  function holdSubmitThisTick() {
    confirmingCandidate.current = true;
    setTimeout(() => { confirmingCandidate.current = false; }, 0);
  }
  useImperativeHandle(ref, () => inputRef.current as HTMLInputElement);

  // 跨零点更新：一次性的午夜定时 + 页面重新可见/聚焦时核对自然日，不运行常驻轮询定时器
  useEffect(() => {
    const syncDate = () => {
      const now = new Date();
      setToday((prev) => (localDateKey(prev) === localDateKey(now) ? prev : now));
    };
    const onVisibility = () => {
      if (!document.hidden) syncDate();
    };
    const timer = window.setTimeout(syncDate, msUntilNextMidnight(today));
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", syncDate);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", syncDate);
    };
  }, [today]);

  const engine = engineById(engineId);
  const dateInfo = useMemo(() => formatSearchDate(today, locale), [today, locale]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (composing.current || confirmingCandidate.current) return;
    const url = buildSearchUrl(engineId, query);
    if (!url) {
      inputRef.current?.focus();
      return;
    }
    window.location.assign(url);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) {
      if (event.key === "Enter") {
        event.preventDefault();
        holdSubmitThisTick();
      }
      return;
    }
    if (event.key === "Escape" && query) {
      event.preventDefault();
      setQuery("");
    }
  }

  function focusInputSoon() {
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  return (
    <div className="search-stage">
      <div className="search-day">
        <h1 className={dateInfo.isBrush ? "is-brush" : undefined}>{dateInfo.headline}</h1>
        <p>
          <b>{dateInfo.weekday}</b>
          <span>{dateInfo.secondary}</span>
        </p>
      </div>

      <form className="search-form" role="search" data-engine={engineId} onSubmit={submit}>
        <fieldset className="search-engines">
          <legend className="sr-only">{t("search.enginesLegend")}</legend>
          <div className="search-engines-track">
            {SEARCH_ENGINES.map((item) => {
              const active = item.id === engineId;
              return (
                <label
                  key={item.id}
                  className={`search-engine${active ? " is-active" : ""}`}
                  onPointerUp={(event) => { if (event.pointerType === "mouse") focusInputSoon(); }}
                >
                  <input
                    className="sr-only"
                    type="radio"
                    name="navi-search-engine"
                    value={item.id}
                    checked={active}
                    onChange={() => setEngineId(item.id)}
                  />
                  <span className="search-engine-inner">
                    <EngineLogo id={item.id} className="search-engine-logo" />
                    <span className="search-engine-name">{item.name}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="search-find-row">
          <label className="sr-only" htmlFor="web-search">{t("search.inputLabel", engine.name)}</label>
          <input
            ref={inputRef}
            id="web-search"
            type="search"
            value={query}
            placeholder={t("search.inputPlaceholder", engine.name)}
            enterKeyHint="search"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            onCompositionStart={() => { composing.current = true; }}
            onCompositionEnd={() => { composing.current = false; holdSubmitThisTick(); }}
          />
          <button className="search-submit" type="submit" aria-label={t("search.submitAria", engine.name)}>
            {t("search.submit")}
          </button>
        </div>
      </form>
    </div>
  );
});
