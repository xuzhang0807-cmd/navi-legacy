/*
 * 报头与搜索页日期格式纯函数：公历毛笔字、星期与农历算法（三页共用）。
 * 不依赖 React 或路径别名，node --test 可直接导入。
 */
import type { Locale } from "../i18n/locale.ts";

const CN_DIGITS = "一二三四五六七八九";
const CN_WEEKDAYS = "日一二三四五六";

/** 把 1–31 转成报头中文数字：一..十、十一..十九、二十、廿一..廿九、三十、卅一。 */
export function formatChineseNumeral(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 31) return String(n);
  if (n <= 10) return n === 10 ? "十" : CN_DIGITS[n - 1];
  if (n < 20) return `十${CN_DIGITS[n - 11]}`;
  if (n === 20) return "二十";
  if (n === 30) return "三十";
  const prefix = n < 30 ? "廿" : "卅";
  return `${prefix}${CN_DIGITS[(n % 10) - 1]}`;
}

/** 计算给定本地日期对应的农历字符串（如「农历十一月廿三」），不支持时回退公历年份。 */
export function formatLunarDate(date: Date): string {
  try {
    const parts = new Intl.DateTimeFormat("zh-CN-u-ca-chinese", {
      month: "long",
      day: "numeric",
    }).formatToParts(date);
    const dayRaw = parts.find((p) => p.type === "day")?.value ?? "";
    const monthRaw = parts.find((p) => p.type === "month")?.value ?? "";
    const n = parseInt(dayRaw, 10);
    const num = "十一二三四五六七八九";
    const day = Number.isNaN(n)
      ? dayRaw
      : n === 10
        ? "初十"
        : n === 20
          ? "二十"
          : n === 30
            ? "三十"
            : "初十廿"[Math.floor(n / 10)] + num[n % 10];
    if (monthRaw && day) return `农历${monthRaw}${day}`;
  } catch {
    /* 某些运行时不含农历日历数据时回退公历年份 */
  }
  return `${date.getFullYear()}年`;
}

/** 资讯日报刊头日期（公历 + 星期 + 农历 / 年份）。 */
export function formatMastheadDate(date: Date, locale: Locale): { primary: string; secondary: string } {
  if (locale === "zh") {
    const primary = `${date.getMonth() + 1}月${date.getDate()}日 星期${CN_WEEKDAYS[date.getDay()]}`;
    return { primary, secondary: formatLunarDate(date) };
  }
  const tag = locale === "id" ? "id-ID" : "en-US";
  const primary = new Intl.DateTimeFormat(tag, {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(date);
  return { primary, secondary: String(date.getFullYear()) };
}

export type SearchMastheadDate = {
  /** 主标题：中文为毛笔日期（如「十二月卅一日」），英/印尼文为本地长日期 */
  headline: string;
  /** 星期 */
  weekday: string;
  /** 副信息：中文为农历，英/印尼文为年份 */
  secondary: string;
  /** 是否使用毛笔字体（仅中文） */
  isBrush: boolean;
};

/** 搜索页顶部日期刊头：中文用毛笔字 + 星期 + 农历；英/印尼文用宋体粗体本地日期。 */
export function formatSearchDate(date: Date, locale: Locale): SearchMastheadDate {
  if (locale === "zh") {
    const month = formatChineseNumeral(date.getMonth() + 1);
    const day = formatChineseNumeral(date.getDate());
    return {
      headline: `${month}月${day}日`,
      weekday: `星期${CN_WEEKDAYS[date.getDay()]}`,
      secondary: formatLunarDate(date),
      isBrush: true,
    };
  }
  const tag = locale === "id" ? "id-ID" : "en-US";
  const headline = new Intl.DateTimeFormat(tag, { month: "long", day: "numeric" }).format(date);
  const weekday = new Intl.DateTimeFormat(tag, { weekday: "long" }).format(date);
  return {
    headline,
    weekday,
    secondary: String(date.getFullYear()),
    isBrush: false,
  };
}

/** 本地自然日键，用于检测跨零点。 */
export function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/** 距下一次本地零点的毫秒数（额外留 1 秒余量避免边界抖动）。 */
export function msUntilNextMidnight(now: Date): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1, 0);
  return Math.max(1000, next.getTime() - now.getTime());
}
