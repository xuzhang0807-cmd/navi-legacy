/*
 * 蓝墨套印 45° 网点纯函数算法：亮度映射、焦点位置、分位拉伸、文本区压淡与点径计算。
 * 不依赖 React 或 DOM，node --test 可直接导入单测。
 */

export type MastheadPage = "search" | "nav" | "news" | "other";

export type HalftoneStrength = {
  /** 是否应绘制壁纸网点（false 表示纯蓝墨色带） */
  active: boolean;
  /** 映射到采样亮度的乘数（0–1，1.0 与设计稿完全一致） */
  dotStrength: number;
  /** 映射到网点图层的不透明度（0–1，1.0 与设计稿完全一致） */
  dotAlpha: number;
  /** 跨域图片降级为 CSS 灰度叠加时的不透明度（0–0.22） */
  fallbackOpacity: number;
};

export type MastheadGeometry = {
  width: number;
  height: number;
  head: number;
  step: number;
  gw: number;
  gh: number;
};

/** 内置四张壁纸的纵向焦点（与设计稿 build.py 一致）。 */
export const WALLPAPER_FOCUS: Readonly<Record<string, number>> = {
  "/backgrounds/cosmos.webp": 0.5,
  "/backgrounds/beach.webp": 0.22,
  "/backgrounds/supercar.webp": 0.3,
  "/backgrounds/portrait.webp": 0.22,
};

export const DEFAULT_WALLPAPER_FOCUS = 0.5;
export const HALFTONE_MIN_RADIUS = 0.32;
export const HALFTONE_QUANTILE_LO = 0.04;
export const HALFTONE_QUANTILE_HI = 0.985;

/** 根据壁纸地址取裁剪纵向焦点（0 顶，0.5 居中，1 底）。 */
export function resolveWallpaperFocus(src: string | null | undefined): number {
  if (!src) return DEFAULT_WALLPAPER_FOCUS;
  const trimmed = src.trim();
  if (Object.hasOwn(WALLPAPER_FOCUS, trimmed)) return WALLPAPER_FOCUS[trimmed];
  try {
    const pathname = new URL(trimmed, "https://navi.local").pathname;
    if (Object.hasOwn(WALLPAPER_FOCUS, pathname)) return WALLPAPER_FOCUS[pathname];
  } catch {
    /* 非标准 URL 回退默认焦点 */
  }
  return DEFAULT_WALLPAPER_FOCUS;
}

/**
 * 将设置中的壁纸亮度（0–1）映射为网点深浅。
 * - opacity <= 0 或无效值：纯蓝墨色带，无网点；
 * - opacity === 1：完整网点强度，与设计稿基准一致；
 * - (0, 1)：网点半径与显色同步柔和减弱。
 */
export function mapBrightnessToHalftone(opacity: number): HalftoneStrength {
  if (!Number.isFinite(opacity) || opacity <= 0) {
    return { active: false, dotStrength: 0, dotAlpha: 0, fallbackOpacity: 0 };
  }
  const clamped = Math.min(1, opacity);
  return {
    active: true,
    dotStrength: Math.round(clamped * 1000) / 1000,
    dotAlpha: Math.round((0.35 + 0.65 * clamped) * 1000) / 1000,
    fallbackOpacity: Math.round(0.18 * clamped * 1000) / 1000,
  };
}

/** 计算蓝墨网点画布尺寸与采样网格；宽高无效时返回 null。 */
export function computeMastheadGeometry(width: number, phone: boolean): MastheadGeometry | null {
  if (!Number.isFinite(width) || width <= 0) return null;
  const safeW = Math.round(width);
  const head = phone ? 97 : 60;
  const height = head + (phone ? 250 : 430);
  const step = phone ? 4 : 4.6;
  const gw = Math.ceil(safeW / step) + 2;
  const gh = Math.ceil(height / step) + 2;
  return { width: safeW, height, head, step, gw, gh };
}

/**
 * 计算灰度亮度数组及 4% / 98.5% 分位点。
 * 用 1024 桶直方图以 O(N) 计算分位，避免大数组排序开销。
 */
export function computeLuminanceQuantiles(
  rgba: Uint8ClampedArray | ArrayLike<number>,
  pixelCount: number,
): { lum: Float32Array; lo: number; hi: number } {
  const count = Math.max(0, Math.min(pixelCount, Math.floor(rgba.length / 4)));
  const lum = new Float32Array(count);
  if (count === 0) return { lum, lo: 0, hi: 1 };

  const BINS = 1024;
  const hist = new Uint32Array(BINS);
  for (let i = 0; i < count; i++) {
    const base = i * 4;
    const v = (rgba[base] * 0.3 + rgba[base + 1] * 0.55 + rgba[base + 2] * 0.15) / 255;
    lum[i] = v;
    const bin = Math.min(BINS - 1, Math.max(0, (v * (BINS - 1) + 0.5) | 0));
    hist[bin]++;
  }

  const loTarget = Math.floor(count * HALFTONE_QUANTILE_LO);
  const hiTarget = Math.floor(count * HALFTONE_QUANTILE_HI);
  let acc = 0;
  let lo = 0;
  let hi = 1;
  let loFound = false;
  for (let b = 0; b < BINS; b++) {
    acc += hist[b];
    if (!loFound && acc > loTarget) {
      lo = b / (BINS - 1);
      loFound = true;
    }
    if (acc > hiTarget) {
      hi = b / (BINS - 1);
      break;
    }
  }
  return { lum, lo, hi };
}

export type DotAttenuationContext = {
  width: number;
  head: number;
  step: number;
  phone: boolean;
  page: MastheadPage;
  dotStrength: number;
  /** 电脑端顶栏左侧品牌+栏目安全边界（像素），此范围以内网点压淡以保证对比度 */
  headerLeftSafe?: number;
  /** 电脑端顶栏右侧操作区安全宽度（像素），此范围以内网点压淡以保证对比度 */
  headerRightSafe?: number;
};

/** 计算某网格坐标处的文字保护衰减因子（0–1），保证顶栏与标题区清晰可读。 */
export function computeAttenuation(xPos: number, yPos: number, ctx: DotAttenuationContext): number {
  const { width, head, phone, page } = ctx;
  const leftSafe = ctx.headerLeftSafe ?? 430;
  const rightSafe = ctx.headerRightSafe ?? 250;

  const top = Math.min(1, Math.max(0, (yPos - head * 0.72) / 70));
  const mid = phone
    ? 0
    : Math.max(0, Math.min(1, (xPos - leftSafe) / 160, (width - rightSafe - xPos) / 160)) * 0.5;
  let factor = 0.14 + mid + (0.86 - mid) * top;

  if (page === "search") {
    const dx = (xPos - width / 2) / (phone ? width * 0.64 : 600);
    const dy = (yPos - head - (phone ? 96 : 162)) / (phone ? 118 : 172);
    const d2 = dx * dx + dy * dy;
    factor *= 1 - 0.92 * Math.exp(-d2 * d2 * 1.2 - d2 * 0.22);
  } else if (page === "nav") {
    if (phone) {
      factor *= 0.3;
    } else {
      // 左侧「站点导航」与统计数字区域适度压淡，右侧保留完整网点起伏，兼顾画面与 4.5:1 对比度
      const base = 0.52 + 0.3 * Math.min(1, xPos / Math.max(1, width));
      const ramp = Math.min(1, Math.max(0, (xPos - 420) / 220));
      factor *= 0.28 + (base - 0.28) * ramp;
    }
  } else {
    factor *= phone ? 0.3 : 0.52 + 0.3 * Math.min(1, xPos / Math.max(1, width));
  }

  return factor * ctx.dotStrength;
}

/** 计算单个 45° 网点的绘制半径；过小（< 0.32px）或无效亮度区间时返回 0。 */
export function computeDotRadius(
  lumValue: number,
  lo: number,
  hi: number,
  xPos: number,
  yPos: number,
  ctx: DotAttenuationContext,
): number {
  const span = hi - lo;
  if (span <= 1e-6 || ctx.dotStrength <= 0) return 0;
  const normalized = Math.max(0, Math.min(1, (lumValue - lo) / span));
  const v = normalized * computeAttenuation(xPos, yPos, ctx);
  if (v <= 0) return 0;
  const r = Math.pow(v, 0.72) * ctx.step * 0.8;
  return r < HALFTONE_MIN_RADIUS ? 0 : r;
}
