// 界面双语与三套主题状态上下文（持久化至本机存储，切换即时生效）
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { AppLocale, UiThemeMode } from "../shared/contracts.js";
import { enUS } from "./locales/en.js";
import { type TranslationDictionary, zhCN } from "./locales/zh-CN.js";

const LOCALE_STORAGE_KEY = "meowa:locale";
const THEME_STORAGE_KEY = "meowa:ui-theme";

interface PreferencesContextValue {
  readonly locale: AppLocale;
  readonly dict: TranslationDictionary;
  readonly theme: UiThemeMode;
  setLocale(next: AppLocale): void;
  toggleLocale(): void;
  setTheme(next: UiThemeMode): void;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

function readInitialLocale(): AppLocale {
  try {
    const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (saved === "zh-CN" || saved === "en") return saved;
  } catch {
    // 忽略受限环境读取异常
  }
  return navigator.language.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
}

function readInitialTheme(): UiThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "dark" || saved === "light" || saved === "eyecare") return saved;
  } catch {
    // 忽略受限环境读取异常
  }
  return "light"; // Version B 暖调浅色为默认主题
}

export function StudioPreferencesProvider({
  children,
}: {
  readonly children: React.ReactNode;
}): React.ReactElement {
  const [locale, setLocaleState] = useState<AppLocale>(readInitialLocale);
  const [theme, setThemeState] = useState<UiThemeMode>(readInitialTheme);

  useEffect(() => {
    document.documentElement.setAttribute("data-ui-theme", theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // 忽略写入异常
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = locale;
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
      // 忽略写入异常
    }
  }, [locale]);

  const setLocale = useCallback((next: AppLocale) => {
    setLocaleState(next);
  }, []);

  const toggleLocale = useCallback(() => {
    setLocaleState((prev) => (prev === "zh-CN" ? "en" : "zh-CN"));
  }, []);

  const setTheme = useCallback((next: UiThemeMode) => {
    setThemeState(next);
  }, []);

  const value = useMemo<PreferencesContextValue>(
    () => ({
      locale,
      dict: locale === "zh-CN" ? zhCN : enUS,
      theme,
      setLocale,
      toggleLocale,
      setTheme,
    }),
    [locale, theme, setLocale, toggleLocale, setTheme],
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function useStudioPreferences(): PreferencesContextValue {
  const ctx = useContext(PreferencesContext);
  if (!ctx) {
    throw new Error("useStudioPreferences 必须在 StudioPreferencesProvider 内部调用");
  }
  return ctx;
}
