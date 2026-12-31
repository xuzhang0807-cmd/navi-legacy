import type { Locale, MessageKey, Translator } from "@/shared/i18n";
import { MESSAGES } from "@/shared/i18n/messages";
import { fineCategoryKey, isBaseSectionKey } from "./model";
import type { NewsCategoryOption, NewsColumnKey } from "./types";

export function buildCategoryLabelMap(categories: readonly NewsCategoryOption[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const cat of categories) {
    map.set(cat.key, cat.label);
  }
  return map;
}

/**
 * 解析栏位显示名称：
 * - 6 个基础栏目走三语词典；
 * - 细类在中文界面优先使用雷达 /api/taxonomy 的中文名，英文/印尼文优先使用词典译名并回退到原标签。
 */
export function resolveColumnLabel(
  key: NewsColumnKey,
  categoryLabels: ReadonlyMap<string, string>,
  locale: Locale,
  t: Translator,
): string {
  if (isBaseSectionKey(key)) {
    return t(`news.section.${key}`);
  }
  const cat = fineCategoryKey(key);
  if (!cat) return key;
  const catMsgKey = `news.cat.${cat}` as MessageKey;
  if (locale === "zh") {
    const fromTaxonomy = categoryLabels.get(cat);
    if (fromTaxonomy) return fromTaxonomy;
    if (Object.hasOwn(MESSAGES.zh, catMsgKey)) return MESSAGES.zh[catMsgKey] as string;
    return cat;
  }
  if (Object.hasOwn(MESSAGES[locale], catMsgKey)) {
    return MESSAGES[locale][catMsgKey] as string;
  }
  return categoryLabels.get(cat) ?? cat;
}
