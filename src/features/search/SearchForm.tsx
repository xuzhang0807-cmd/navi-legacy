import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState,
  type CSSProperties, type FormEvent, type KeyboardEvent,
} from "react";
import { ArrowRight } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { ENGINE_VISUALS, EngineLogo, EnginePoster } from "./EngineLogo";
import { SEARCH_ENGINES, buildSearchUrl, engineById, type SearchEngineId } from "./engines";
import { useSearchEngine } from "./useSearchEngine";
import "./search.css";

/**
 * 网页搜索表单：居中特色引擎海报 + 精致紧凑搜索胶囊（聚焦平滑延展）+ 底部居中引擎切换条。
 * 引擎仍为原生单选框：方向键切换、整组一个 Tab 位，在单选上按 Enter 同样提交。
 */
export const SearchForm = forwardRef<HTMLInputElement>(function SearchForm(_props, ref) {
  const { t } = useI18n();
  const [engineId, setEngineId] = useSearchEngine();
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Partial<Record<SearchEngineId, HTMLLabelElement | null>>>({});
  const [indicator, setIndicator] = useState<{ left: number; width: number; ready: boolean }>({ left: 0, width: 0, ready: false });

  /** 输入法正在组词（compositionstart 到 compositionend 之间） */
  const composing = useRef(false);
  /** 刚确认了候选：挡住同一轮事件里紧跟着的提交（有的浏览器先发 compositionend 再发回车） */
  const confirmingCandidate = useRef(false);

  function holdSubmitThisTick() {
    confirmingCandidate.current = true;
    setTimeout(() => { confirmingCandidate.current = false; }, 0);
  }
  useImperativeHandle(ref, () => inputRef.current as HTMLInputElement);

  const engine = engineById(engineId);
  const visual = ENGINE_VISUALS[engineId];

  const syncIndicator = useCallback(() => {
    const active = tabRefs.current[engineId];
    const track = trackRef.current;
    if (!active || !track) return;
    setIndicator({ left: active.offsetLeft, width: active.offsetWidth, ready: true });
  }, [engineId]);

  useLayoutEffect(() => {
    syncIndicator();
  }, [syncIndicator]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => syncIndicator());
    observer.observe(track);
    return () => observer.disconnect();
  }, [syncIndicator]);

  function cycleEngine() {
    const index = SEARCH_ENGINES.findIndex((item) => item.id === engineId);
    const next = SEARCH_ENGINES[(index + 1) % SEARCH_ENGINES.length];
    setEngineId(next.id);
    inputRef.current?.focus();
  }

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

  const themeVars = {
    "--engine-accent": visual.accent,
    "--engine-glow-a": visual.glowA,
    "--engine-glow-b": visual.glowB,
    "--engine-glow-c": visual.glowC,
  } as CSSProperties;

  return (
    <form className="search-form" role="search" data-engine={engineId} style={themeVars} onSubmit={submit}>
      {/* 居中特色引擎主视觉海报 */}
      <div className="engine-poster-stage">
        <EnginePoster id={engineId} />
      </div>

      {/* 精致居中检索胶囊（聚焦自动舒展并触发背景景深） */}
      <div className="search-field-shell">
        <div className="search-field">
          <button
            className="search-field-badge"
            type="button"
            onClick={cycleEngine}
            title={t("search.switchEngineTitle", engine.name)}
            aria-label={t("search.switchEngineAria", engine.name)}
          >
            <span className="search-field-badge-inner" key={engineId}>
              <EngineLogo id={engineId} className="search-field-logo" />
            </span>
          </button>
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
          {query ? null : <kbd aria-hidden="true">/</kbd>}
          <button className="search-submit" type="submit" aria-label={t("search.submitAria", engine.name)}>
            <span className="search-submit-label">{t("search.submit")}</span>
            <ArrowRight aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* 紧凑居中引擎切换条 */}
      <fieldset className="search-engines">
        <legend className="sr-only">{t("search.enginesLegend")}</legend>
        <div className="search-engines-track" ref={trackRef}>
          {indicator.ready && (
            <span
              className="search-engine-pill"
              aria-hidden="true"
              style={{ transform: `translate3d(${indicator.left}px, 0, 0)`, width: `${indicator.width}px` }}
            />
          )}
          {SEARCH_ENGINES.map((item) => {
            const active = item.id === engineId;
            return (
              <label
                key={item.id}
                ref={(node) => { tabRefs.current[item.id] = node; }}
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
    </form>
  );
});
