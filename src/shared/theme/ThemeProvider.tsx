import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type ThemeName = "light" | "dark";
export type ThemePreference = "system" | ThemeName;

/** 与 index.html 里首屏脚本使用的键名一致。 */
const STORAGE_KEY = "navi.theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

type ThemeContextValue = {
  /** 当前实际生效的亮/暗主题 */
  theme: ThemeName;
  /** 本机浏览器偏好（system 表示跟随站点默认或系统） */
  preference: ThemePreference;
  setPreference: (next: ThemePreference) => void;
  toggleTheme: () => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readStoredPreference(): ThemePreference {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === "light" || value === "dark" ? value : "system";
  } catch {
    return "system";
  }
}

function systemTheme(): ThemeName {
  return window.matchMedia(DARK_QUERY).matches ? "dark" : "light";
}

/** 未手动选择时遵循站点默认主题（若站点默认也是 system，则跟随系统）；手动切换后记住本机选择。 */
export function ThemeProvider({ defaultTheme = "system", children }: { defaultTheme?: ThemePreference; children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(readStoredPreference);
  const [system, setSystem] = useState<ThemeName>(systemTheme);

  useEffect(() => {
    const media = window.matchMedia(DARK_QUERY);
    const onChange = () => setSystem(media.matches ? "dark" : "light");
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  const resolvedPreference: ThemePreference = preference !== "system" ? preference : defaultTheme;
  const theme: ThemeName = resolvedPreference === "system" ? system : resolvedPreference;

  useEffect(() => {
    const root = document.documentElement;
    if (resolvedPreference === "light" || resolvedPreference === "dark") {
      root.dataset.theme = resolvedPreference;
    } else {
      delete root.dataset.theme;
    }
  }, [resolvedPreference]);

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    try {
      if (next === "system") localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, next);
    } catch { /* 无法保存时仅本页生效 */ }
  }, []);

  const toggleTheme = useCallback(() => {
    setPreference(theme === "dark" ? "light" : "dark");
  }, [theme, setPreference]);

  const value = useMemo(() => ({ theme, preference, setPreference, toggleTheme }), [theme, preference, setPreference, toggleTheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error("useTheme must be used inside ThemeProvider");
  return value;
}
