import { isImageIcon, normalizeIconInput, normalizeWebsiteUrl } from '../../src/shared/lib/site-icons.ts';
import { HttpError } from '../http/errors.js';
import { object } from './navigation-validation.js';

const invalid = (message, code = 'INVALID_INPUT') => new HttpError(400, code, message);

const ALLOWED_FIELDS = [
  'siteName',
  'siteTitle',
  'siteDescription',
  'siteIcon',
  'blogUrl',
  'defaultTheme',
  'backgroundImage',
  'backgroundOpacity',
];

const THEMES = new Set(['system', 'light', 'dark']);
const MAX_DATA_URI_BYTES = 256 * 1024;

function validateDataUriSize(value, label, codes) {
  if (!/^data:/i.test(value)) return;
  const encoded = value.slice(value.indexOf(',') + 1).replace(/[\r\n]/g, '');
  const unpadded = encoded.replace(/={1,2}$/, '');
  if (!unpadded || unpadded.includes('=') || unpadded.length % 4 === 1
    || (unpadded !== encoded && encoded.length % 4 !== 0)) {
    throw invalid(`${label}的 Base64 数据无效`, codes.format);
  }
  if (Math.floor(unpadded.length * 3 / 4) > MAX_DATA_URI_BYTES) {
    throw invalid(`${label}最大为 256 KiB`, codes.tooLarge);
  }
}

function validateText(value, label, max, required = false, codes = {}) {
  if (typeof value !== 'string') throw invalid(`${label}必须是文字`);
  const result = value.trim();
  if (required && !result) throw invalid(`${label}不能为空`, codes.required ?? 'INVALID_INPUT');
  if ([...result].length > max) throw invalid(`${label}最多 ${max} 个字符`, codes.tooLong ?? 'INVALID_INPUT');
  return result;
}

function validateIcon(value) {
  if (value === null) return null;
  if (typeof value !== 'string') throw invalid('站点图标必须是文字或图片地址', 'ICON_FORMAT_INVALID');
  let normalized;
  try {
    normalized = normalizeIconInput(value);
  } catch (error) {
    throw invalid(error.message, typeof error?.code === 'string' ? error.code : 'ICON_FORMAT_INVALID');
  }
  if (!normalized) return null;
  validateDataUriSize(normalized, '站点图标', { format: 'ICON_FORMAT_INVALID', tooLarge: 'ICON_TOO_LARGE' });
  return normalized;
}

function validateBackgroundImage(value) {
  if (value === null) return null;
  if (typeof value !== 'string') throw invalid('背景图片必须是图片地址', 'BACKGROUND_IMAGE_INVALID');
  const trimmed = value.trim();
  if (!trimmed) return null;
  let normalized;
  try {
    normalized = normalizeIconInput(trimmed);
  } catch (error) {
    const code = error?.code === 'ICON_TOO_LARGE' ? 'BACKGROUND_IMAGE_TOO_LARGE' : 'BACKGROUND_IMAGE_INVALID';
    throw invalid(error.message.replace(/^图标/, '背景图片'), code);
  }
  if (!normalized || !isImageIcon(normalized)) {
    throw invalid('背景图片请填写 http(s):// 图片地址、站内路径或上传图片', 'BACKGROUND_IMAGE_INVALID');
  }
  validateDataUriSize(normalized, '背景图片', {
    format: 'BACKGROUND_IMAGE_INVALID',
    tooLarge: 'BACKGROUND_IMAGE_TOO_LARGE',
  });
  return normalized;
}

function validateBlogUrl(value) {
  if (value === null) return null;
  if (typeof value !== 'string') throw invalid('博客地址必须是文字', 'URL_INVALID');
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    return normalizeWebsiteUrl(trimmed);
  } catch (error) {
    throw invalid(error.message, typeof error?.code === 'string' ? error.code : 'URL_INVALID');
  }
}

function validateTheme(value) {
  if (typeof value !== 'string' || !THEMES.has(value)) {
    throw invalid('默认主题必须为 system、light 或 dark', 'INVALID_THEME');
  }
  return value;
}

function validateOpacity(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw invalid('背景不透明度必须是 0 到 1 之间的数字', 'INVALID_OPACITY');
  }
  return Math.round(value * 100) / 100;
}

export function defaultSiteConfig(config = {}) {
  return {
    siteName: 'KazeRush',
    siteTitle: '导航',
    siteDescription: '常用工具、自建服务和社区入口。博客首页的导航读的是同一份数据。',
    siteIcon: null,
    blogUrl: config.blogIssuer || config.oauth?.issuer || 'https://zxublog.com',
    defaultTheme: 'system',
    backgroundImage: '/backgrounds/beach.webp',
    backgroundOpacity: 1,
  };
}

export function siteConfigPatchInput(body) {
  object(body);
  const keys = Object.keys(body);
  if (!keys.length) throw invalid('请至少提供一个站点配置字段');
  if (keys.some(key => !ALLOWED_FIELDS.includes(key))) throw invalid('请求中包含未知站点配置字段');

  const patch = {};
  if (Object.hasOwn(body, 'siteName')) {
    patch.siteName = validateText(body.siteName, '站点名称', 40, true, {
      required: 'SITE_CONFIG_NAME_REQUIRED',
      tooLong: 'SITE_CONFIG_NAME_TOO_LONG',
    });
  }
  if (Object.hasOwn(body, 'siteTitle')) {
    patch.siteTitle = validateText(body.siteTitle, '导航页标题', 40, true, {
      required: 'SITE_CONFIG_TITLE_REQUIRED',
      tooLong: 'SITE_CONFIG_TITLE_TOO_LONG',
    });
  }
  if (Object.hasOwn(body, 'siteDescription')) {
    patch.siteDescription = validateText(body.siteDescription, '站点简介', 180, false, {
      tooLong: 'SITE_CONFIG_DESCRIPTION_TOO_LONG',
    });
  }
  if (Object.hasOwn(body, 'siteIcon')) patch.siteIcon = validateIcon(body.siteIcon);
  if (Object.hasOwn(body, 'blogUrl')) patch.blogUrl = validateBlogUrl(body.blogUrl);
  if (Object.hasOwn(body, 'defaultTheme')) patch.defaultTheme = validateTheme(body.defaultTheme);
  if (Object.hasOwn(body, 'backgroundImage')) patch.backgroundImage = validateBackgroundImage(body.backgroundImage);
  if (Object.hasOwn(body, 'backgroundOpacity')) patch.backgroundOpacity = validateOpacity(body.backgroundOpacity);
  return patch;
}

function mergeStoredConfig(defaults, stored) {
  if (!stored || typeof stored !== 'object') return { ...defaults };
  const result = { ...defaults };
  const tryField = (key, validator) => {
    if (!Object.hasOwn(stored, key)) return;
    try {
      result[key] = validator(stored[key]);
    } catch {
      // 忽略损坏的旧值，回退默认值
    }
  };
  tryField('siteName', value => validateText(value, '站点名称', 40, true));
  tryField('siteTitle', value => validateText(value, '导航页标题', 40, true));
  tryField('siteDescription', value => validateText(value, '站点简介', 180, false));
  tryField('siteIcon', validateIcon);
  tryField('blogUrl', validateBlogUrl);
  tryField('defaultTheme', validateTheme);
  tryField('backgroundImage', validateBackgroundImage);
  tryField('backgroundOpacity', validateOpacity);
  return result;
}

export function createSiteConfigService(store, config = {}) {
  const defaults = defaultSiteConfig(config);
  return {
    get() {
      return mergeStoredConfig(defaults, store.get());
    },
    update(body) {
      const patch = siteConfigPatchInput(body);
      const apply = () => {
        const next = { ...this.get(), ...patch };
        store.set(next);
        return next;
      };
      return typeof store.transaction === 'function' ? store.transaction(apply) : apply();
    },
  };
}
