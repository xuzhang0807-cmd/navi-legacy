import { useId } from "react";
import type { SearchEngineId } from "./engines";

export type EngineVisual = {
  accent: string;
  glowA: string;
  glowB: string;
  glowC: string;
  tagline: string;
};

export const ENGINE_VISUALS: Record<SearchEngineId, EngineVisual> = {
  google: {
    accent: "#4285F4",
    glowA: "#4285F4",
    glowB: "#EA4335",
    glowC: "#34A853",
    tagline: "全球网页 · 即刻直达",
  },
  bing: {
    accent: "#0EA5E9",
    glowA: "#38BDF8",
    glowB: "#0284C7",
    glowC: "#14B8A6",
    tagline: "Microsoft Bing · 智搜图文",
  },
  duckduckgo: {
    accent: "#DE5833",
    glowA: "#FB923C",
    glowB: "#DE5833",
    glowC: "#FACC15",
    tagline: "DuckDuckGo · 无追踪隐私搜索",
  },
};

export function EngineLogo({ id, className }: { id: SearchEngineId; className?: string }) {
  const uid = useId();
  if (id === "google") {
    return (
      <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
        <path fill="#FBBC05" d="M5.84 14.09a6.97 6.97 0 0 1 0-4.18V7.07H2.18A11.01 11.01 0 0 0 1 12c0 1.78.43 3.46 1.18 4.93l3.66-2.84z" />
        <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
      </svg>
    );
  }
  if (id === "bing") {
    const gradA = `${uid}-bing-a`;
    const gradB = `${uid}-bing-b`;
    return (
      <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
        <defs>
          <linearGradient id={gradA} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#38BDF8" />
            <stop offset="100%" stopColor="#0284C7" />
          </linearGradient>
          <linearGradient id={gradB} x1="0" y1="1" x2="1" y2="0">
            <stop offset="0%" stopColor="#0D9488" />
            <stop offset="100%" stopColor="#38BDF8" />
          </linearGradient>
        </defs>
        <path fill={`url(#${gradA})`} d="M5.5 2.5 9.8 4v12.2l6.1-3.5-2.6-1.2-1.6-4.1 8.3 2.9v4.2L9.8 21.5 5.5 19V2.5z" />
        <path fill={`url(#${gradB})`} d="m9.8 16.2 10.2-5.9v4.2L9.8 21.5v-5.3z" opacity=".94" />
      </svg>
    );
  }
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10.5" fill="#DE5833" />
      <path fill="#FFFDF8" d="M12.2 5.4c-3.1 0-5.1 2.2-5.1 5.6 0 2.5.9 4.5 1.7 6.3.9.4 2 .7 3.2.7 1.4 0 2.7-.4 3.7-1-.3-1.4-.5-2.4-.5-3.6 0-1.2.4-2.1 1.4-2.6-.5-3.3-1.8-5.4-4.4-5.4z" />
      <circle cx="10.1" cy="10.4" r="1.05" fill="#1E293B" />
      <circle cx="13.5" cy="10.2" r="1.05" fill="#1E293B" />
      <path fill="#FBBF24" d="M12.4 11.7c1.9-.3 4.3.2 4.9 1.1.4.6-.3 1.4-1.6 1.5-1.5.1-3.1-.4-3.7-1.1-.4-.5-.2-1.4.4-1.5z" />
      <path fill="#22C55E" d="M8.8 15.8c1.1.8 2.4 1 3.7.7l-.5 1.8c-1.3.2-2.6 0-3.7-.7l.5-1.8z" />
    </svg>
  );
}

/** 居中特色引擎主视觉海报：选中不同引擎时展示对应品牌大徽标与定制艺术字标。 */
export function EnginePoster({ id }: { id: SearchEngineId }) {
  if (id === "google") {
    return (
      <div className="engine-poster is-google" key="google" aria-hidden="true">
        <span className="engine-poster-aura" />
        <div className="engine-poster-lockup">
          <span className="engine-poster-wordmark engine-wordmark-google">
            <span className="g-b">G</span>
            <span className="g-r">o</span>
            <span className="g-y">o</span>
            <span className="g-b">g</span>
            <span className="g-g">l</span>
            <span className="g-r">e</span>
          </span>
        </div>
        <span className="engine-poster-sub">
          <span className="engine-poster-dot" />
          {ENGINE_VISUALS.google.tagline}
        </span>
      </div>
    );
  }

  if (id === "bing") {
    return (
      <div className="engine-poster is-bing" key="bing" aria-hidden="true">
        <span className="engine-poster-aura" />
        <div className="engine-poster-lockup">
          <span className="engine-poster-emblem">
            <EngineLogo id="bing" className="engine-poster-emblem-svg" />
          </span>
          <span className="engine-poster-wordmark engine-wordmark-bing">
            <span className="bing-prefix">Microsoft</span>
            <span className="bing-main">Bing</span>
          </span>
        </div>
        <span className="engine-poster-sub">
          <span className="engine-poster-dot" />
          {ENGINE_VISUALS.bing.tagline}
        </span>
      </div>
    );
  }

  return (
    <div className="engine-poster is-duckduckgo" key="duckduckgo" aria-hidden="true">
      <span className="engine-poster-aura" />
      <div className="engine-poster-lockup">
        <span className="engine-poster-emblem">
          <EngineLogo id="duckduckgo" className="engine-poster-emblem-svg" />
        </span>
        <span className="engine-poster-wordmark engine-wordmark-ddg">
          DuckDuck<span>Go</span>
        </span>
      </div>
      <span className="engine-poster-sub">
        <span className="engine-poster-dot" />
        {ENGINE_VISUALS.duckduckgo.tagline}
      </span>
    </div>
  );
}
