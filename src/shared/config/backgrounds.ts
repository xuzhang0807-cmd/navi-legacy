import { useCallback, useEffect, useState } from "react";

export type BackgroundPresetId = "beach" | "cosmos" | "portrait" | "supercar";
export type LocalBackgroundMode = "site" | "none" | BackgroundPresetId;

export type BackgroundPreset = {
  id: BackgroundPresetId;
  src: string;
  /** 建议默认亮度（1 为原始全彩清晰） */
  recommendedOpacity: number;
};

export const BACKGROUND_PRESETS: readonly BackgroundPreset[] = [
  {
    id: "beach",
    src: "/backgrounds/beach.webp",
    recommendedOpacity: 1,
  },
  {
    id: "cosmos",
    src: "/backgrounds/cosmos.webp",
    recommendedOpacity: 1,
  },
  {
    id: "portrait",
    src: "/backgrounds/portrait.webp",
    recommendedOpacity: 1,
  },
  {
    id: "supercar",
    src: "/backgrounds/supercar.webp",
    recommendedOpacity: 1,
  },
];

const MODE_STORAGE_KEY = "navi.bg.mode";
const OPACITY_STORAGE_KEY = "navi.bg.opacity";
const bgChanges = new EventTarget();

const PRESET_IDS = new Set<string>(BACKGROUND_PRESETS.map((item) => item.id));

export function backgroundPresetById(id: string | null | undefined): BackgroundPreset | null {
  if (!id) return null;
  return BACKGROUND_PRESETS.find((item) => item.id === id) ?? null;
}

export function backgroundPresetBySrc(src: string | null | undefined): BackgroundPreset | null {
  if (!src) return null;
  return BACKGROUND_PRESETS.find((item) => item.src === src.trim()) ?? null;
}

export function resolveLocalBackgroundMode(raw: unknown): LocalBackgroundMode {
  if (raw === "none" || raw === "site") return raw;
  if (typeof raw === "string" && PRESET_IDS.has(raw)) return raw as BackgroundPresetId;
  return "site";
}

function readStoredMode(): LocalBackgroundMode {
  try {
    return resolveLocalBackgroundMode(localStorage.getItem(MODE_STORAGE_KEY));
  } catch {
    return "site";
  }
}

function readStoredOpacity(): number | null {
  try {
    const raw = localStorage.getItem(OPACITY_STORAGE_KEY);
    if (!raw) return null;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0 || value > 1) return null;
    return Math.round(value * 100) / 100;
  } catch {
    return null;
  }
}

export type ResolvedBackground = {
  src: string | null;
  opacity: number;
  preset: BackgroundPreset | null;
};

/** 结合本机偏好与站点默认配置，计算当前实际展示的背景。 */
export function resolveActiveBackground(
  localMode: LocalBackgroundMode,
  localOpacity: number | null,
  siteImage: string | null,
  siteOpacity: number,
): ResolvedBackground {
  if (localMode === "none") return { src: null, opacity: 0, preset: null };
  if (localMode !== "site") {
    const preset = backgroundPresetById(localMode);
    if (preset) {
      return {
        src: preset.src,
        opacity: localOpacity ?? preset.recommendedOpacity,
        preset,
      };
    }
  }
  const sitePreset = backgroundPresetBySrc(siteImage);
  return {
    src: siteImage,
    opacity: localOpacity ?? siteOpacity,
    preset: sitePreset,
  };
}

export function useBackgroundPreference() {
  const [mode, setModeState] = useState<LocalBackgroundMode>(readStoredMode);
  const [opacity, setOpacityState] = useState<number | null>(readStoredOpacity);

  useEffect(() => {
    const sync = () => {
      setModeState(readStoredMode());
      setOpacityState(readStoredOpacity());
    };
    bgChanges.addEventListener("change", sync);
    return () => bgChanges.removeEventListener("change", sync);
  }, []);

  const setMode = useCallback((next: LocalBackgroundMode) => {
    setModeState(next);
    try {
      if (next === "site") localStorage.removeItem(MODE_STORAGE_KEY);
      else localStorage.setItem(MODE_STORAGE_KEY, next);
    } catch { /* 存储不可用时仅本页生效 */ }
    bgChanges.dispatchEvent(new Event("change"));
  }, []);

  const setOpacity = useCallback((next: number | null) => {
    const clamped = next === null ? null : Math.round(Math.min(1, Math.max(0, next)) * 100) / 100;
    setOpacityState(clamped);
    try {
      if (clamped === null) localStorage.removeItem(OPACITY_STORAGE_KEY);
      else localStorage.setItem(OPACITY_STORAGE_KEY, String(clamped));
    } catch { /* 存储不可用时仅本页生效 */ }
    bgChanges.dispatchEvent(new Event("change"));
  }, []);

  return { mode, setMode, opacity, setOpacity };
}
