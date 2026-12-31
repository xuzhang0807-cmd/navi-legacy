import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useI18n } from "@/shared/i18n";
import {
  computeDotRadius,
  computeLuminanceQuantiles,
  computeMastheadGeometry,
  mapBrightnessToHalftone,
  resolveWallpaperFocus,
  type MastheadPage,
} from "@/shared/lib/halftone";
import { useTheme } from "@/shared/theme/ThemeProvider";

type InkMastheadProps = {
  /** 壁纸图片地址；null 表示无壁纸（纯蓝墨色带） */
  src: string | null;
  /** 壁纸亮度（0–1），映射为网点深浅；0 表示纯蓝墨色带 */
  opacity: number;
  /** 当前页面类型，决定顶带高度与文字保护压淡区域 */
  page: MastheadPage;
  /** 供外部监听顶带底边位置，决定电脑端顶栏何时切为实底 */
  bandRef?: React.RefObject<HTMLDivElement | null>;
};

type CachedImage =
  | { status: "ok"; image: HTMLImageElement }
  | { status: "cors-failed" }
  | { status: "broken" };

type CachedSample = {
  key: string;
  lum: Float32Array;
  lo: number;
  hi: number;
  gw: number;
  gh: number;
};

type PixelBuffer = {
  width: number;
  height: number;
  imageData: ImageData;
  u32: Uint32Array;
  cov: Uint8Array;
};

type DotMask = {
  half: number;
  /** 扁平三元组列表：[dx, dy, coverage(1..255), ...] */
  pixels: Int16Array;
};

/** 同一张图不重复拉取（按 URL 缓存解码结果、跨域降级或彻底失效状态）。 */
const imageCache = new Map<string, Promise<CachedImage>>();

function loadCorsImage(src: string): Promise<CachedImage> {
  const existing = imageCache.get(src);
  if (existing) return existing;

  const promise = new Promise<CachedImage>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.referrerPolicy = "no-referrer";
    img.decoding = "async";
    img.onload = async () => {
      try {
        if (typeof img.decode === "function") await img.decode();
      } catch {
        /* 某些浏览器 decode 偶发拒绝，onload 后图像仍可用 */
      }
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve({ status: "ok", image: img });
      } else {
        resolve({ status: "cors-failed" });
      }
    };
    img.onerror = () => {
      resolve({ status: "cors-failed" });
    };
    img.src = src;
  });

  if (imageCache.size > 24) imageCache.clear();
  imageCache.set(src, promise);
  return promise;
}

const IS_LITTLE_ENDIAN = (() => {
  const buf = new ArrayBuffer(4);
  new Uint32Array(buf)[0] = 0x0a0b0c0d;
  return new Uint8Array(buf)[0] === 0x0d;
})();

function packRgba(r: number, g: number, b: number): number {
  return IS_LITTLE_ENDIAN
    ? (0xff000000 | (b << 16) | (g << 8) | r) >>> 0
    : ((r << 24) | (g << 16) | (b << 8) | 0xff) >>> 0;
}

const colorParseCache = new Map<string, [number, number, number]>();

function parseCssRgb(color: string, fallback: [number, number, number]): [number, number, number] {
  const cached = colorParseCache.get(color);
  if (cached) return cached;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (hex) {
    const raw = hex[1];
    const rgb: [number, number, number] = raw.length === 3
      ? [parseInt(raw[0] + raw[0], 16), parseInt(raw[1] + raw[1], 16), parseInt(raw[2] + raw[2], 16)]
      : [parseInt(raw.slice(0, 2), 16), parseInt(raw.slice(2, 4), 16), parseInt(raw.slice(4, 6), 16)];
    colorParseCache.set(color, rgb);
    return rgb;
  }
  const probe = document.createElement("canvas");
  probe.width = 1;
  probe.height = 1;
  const ctx = probe.getContext("2d");
  if (!ctx) return fallback;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const d = ctx.getImageData(0, 0, 1, 1).data;
  const rgb: [number, number, number] = [d[0], d[1], d[2]];
  colorParseCache.set(color, rgb);
  return rgb;
}

/** 预计算 32 档抗锯齿圆点覆盖掩码，用单次 putImageData 代替上万次 Canvas2D 路径/精灵调用。 */
const MASK_LEVELS = 32;
let maskCache: { key: string; masks: DotMask[]; maxR: number } | null = null;

function getDotMasks(dpr: number, maxR: number): DotMask[] {
  const key = `${dpr}|${maxR.toFixed(2)}`;
  if (maskCache?.key === key) return maskCache.masks;
  const masks: DotMask[] = [];
  for (let i = 0; i < MASK_LEVELS; i++) {
    const r = ((i + 1) / MASK_LEVELS) * maxR * dpr;
    const half = Math.ceil(r + 0.6);
    const list: number[] = [];
    for (let dy = -half; dy <= half; dy++) {
      for (let dx = -half; dx <= half; dx++) {
        const dist = Math.hypot(dx, dy);
        const cov = Math.max(0, Math.min(1, r + 0.5 - dist));
        const byte = Math.round(cov * 255);
        if (byte > 0) list.push(dx, dy, byte);
      }
    }
    masks.push({ half, pixels: Int16Array.from(list) });
  }
  maskCache = { key, masks, maxR };
  return masks;
}

function buildBlendLut(slab: [number, number, number], dot: [number, number, number], dotAlpha: number): Uint32Array {
  const lut = new Uint32Array(256);
  const [sr, sg, sb] = slab;
  const dr = dot[0] - sr;
  const dg = dot[1] - sg;
  const db = dot[2] - sb;
  for (let i = 0; i < 256; i++) {
    const t = (i / 255) * dotAlpha;
    lut[i] = packRgba(Math.round(sr + dr * t), Math.round(sg + dg * t), Math.round(sb + db * t));
  }
  return lut;
}

function measureHeaderSafeZones(width: number, phone: boolean): { left: number; right: number } {
  if (phone || typeof document === "undefined") return { left: 430, right: 250 };
  const nav = document.querySelector<HTMLElement>(".site-header .site-nav");
  const actions = document.querySelector<HTMLElement>(".site-header .site-actions");
  const left = nav ? Math.max(430, Math.ceil(nav.getBoundingClientRect().right + 18)) : 430;
  const right = actions ? Math.max(250, Math.ceil(width - actions.getBoundingClientRect().left + 18)) : 250;
  return { left, right };
}

/**
 * 蓝墨套印顶带：先铺 --slab 蓝墨底色，壁纸解码后再以 45° 网点淡入。
 * - 支持站外图片：先 crossOrigin="anonymous" 取像素画网点，失败退回 CSS 灰度叠层，再失败纯蓝墨底。
 * - 同一张图同一尺寸缓存采样与像素缓冲，窗口缩放防抖重画，切深浅色即时重画，无常驻动画。
 */
export function InkMasthead({ src, opacity, page, bandRef }: InkMastheadProps) {
  const { locale } = useI18n();
  const { theme } = useTheme();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sampleRef = useRef<CachedSample | null>(null);
  const pixelBufRef = useRef<PixelBuffer | null>(null);
  const lastDrawKeyRef = useRef("");
  const lastSrcRef = useRef<string | null>(null);
  const [resizeTick, setResizeTick] = useState(0);
  const [renderMode, setRenderMode] = useState<"solid" | "canvas" | "fallback">("solid");
  const [canvasReady, setCanvasReady] = useState(false);
  const [fallbackReady, setFallbackReady] = useState(false);

  const strength = mapBrightnessToHalftone(opacity);
  const activeSrc = strength.active && src ? src : null;

  useEffect(() => {
    let timer = 0;
    const onResize = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setResizeTick((n) => n + 1), 150);
    };
    window.addEventListener("resize", onResize, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  useEffect(() => {
    if (!activeSrc) {
      setRenderMode("solid");
      setCanvasReady(false);
      setFallbackReady(false);
      lastDrawKeyRef.current = "";
      lastSrcRef.current = null;
      return;
    }

    let cancelled = false;
    const switchingSrc = lastSrcRef.current !== activeSrc;
    if (switchingSrc) {
      lastSrcRef.current = activeSrc;
      setRenderMode("solid");
      setCanvasReady(false);
      setFallbackReady(false);
      lastDrawKeyRef.current = "";
    }

    async function paint() {
      const loaded = await loadCorsImage(activeSrc!);
      if (cancelled) return;
      if (loaded.status === "broken") {
        setRenderMode("solid");
        return;
      }
      if (loaded.status === "cors-failed") {
        setRenderMode("fallback");
        return;
      }

      const canvas = canvasRef.current;
      if (!canvas) return;
      const clientW = document.documentElement.clientWidth;
      const phone = window.innerWidth < 700;
      const geo = computeMastheadGeometry(clientW, phone);
      if (!geo || geo.width <= 0 || geo.height <= 0) return;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const focus = resolveWallpaperFocus(activeSrc);
      const sampleKey = `${activeSrc}|${geo.width}|${geo.height}|${geo.step}|${focus}`;
      const { left: headerLeftSafe, right: headerRightSafe } = measureHeaderSafeZones(geo.width, phone);

      let sample = sampleRef.current;
      if (!sample || sample.key !== sampleKey) {
        const off = document.createElement("canvas");
        off.width = geo.gw;
        off.height = geo.gh;
        const gc = off.getContext("2d", { willReadFrequently: true });
        if (!gc) {
          setRenderMode("fallback");
          return;
        }
        const img = loaded.image;
        const scale = Math.max(geo.gw / img.naturalWidth, (geo.gh / img.naturalHeight) * 1.12);
        const iw = img.naturalWidth * scale;
        const ih = img.naturalHeight * scale;
        gc.imageSmoothingQuality = "high";
        gc.drawImage(img, (geo.gw - iw) / 2, (geo.gh - ih) * focus, iw, ih);

        let data: Uint8ClampedArray;
        try {
          data = gc.getImageData(0, 0, geo.gw, geo.gh).data;
        } catch {
          // 跨域图片无法读像素时退回 CSS 灰度叠层，不抛错
          imageCache.set(activeSrc!, Promise.resolve({ status: "cors-failed" }));
          setRenderMode("fallback");
          return;
        }
        const quantiles = computeLuminanceQuantiles(data, geo.gw * geo.gh);
        sample = { key: sampleKey, ...quantiles, gw: geo.gw, gh: geo.gh };
        sampleRef.current = sample;
      }

      const drawKey = `${sampleKey}|${page}|${theme}|${strength.dotStrength}|${dpr}|${headerLeftSafe}|${headerRightSafe}`;
      if (lastDrawKeyRef.current === drawKey) {
        setRenderMode("canvas");
        setCanvasReady(true);
        return;
      }

      const t0 = performance.now();
      const rootStyle = getComputedStyle(document.documentElement);
      const slabCss = rootStyle.getPropertyValue("--slab").trim() || "#1d329c";
      const dotCss = rootStyle.getPropertyValue("--slab-dot").trim() || "#7f97ff";
      const slabRgb = parseCssRgb(slabCss, [29, 50, 156]);
      const dotRgb = parseCssRgb(dotCss, [127, 151, 255]);

      const targetW = Math.round(geo.width * dpr);
      const targetH = Math.round(geo.height * dpr);
      if (targetW <= 0 || targetH <= 0) return;
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      canvas.style.height = `${geo.height}px`;

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      let buf = pixelBufRef.current;
      if (!buf || buf.width !== targetW || buf.height !== targetH) {
        const imageData = ctx.createImageData(targetW, targetH);
        buf = {
          width: targetW,
          height: targetH,
          imageData,
          u32: new Uint32Array(imageData.data.buffer),
          cov: new Uint8Array(targetW * targetH),
        };
        pixelBufRef.current = buf;
      }

      const lut = buildBlendLut(slabRgb, dotRgb, strength.dotAlpha);
      const { u32, cov } = buf;
      u32.fill(lut[0]);
      cov.fill(0);

      const maxR = geo.step * 0.8;
      const masks = getDotMasks(dpr, maxR);
      const invMax = MASK_LEVELS / maxR;
      const dotCtx = {
        width: geo.width,
        head: geo.head,
        step: geo.step,
        phone,
        page,
        dotStrength: strength.dotStrength,
        headerLeftSafe,
        headerRightSafe,
      };

      const lum = sample.lum;
      const { lo, hi, gw, gh } = sample;
      const step = geo.step;

      for (let y = 0; y < gh; y++) {
        const yPos = y * step;
        const cy = Math.round(yPos * dpr);
        const row = y * gw;
        for (let x = y & 1; x < gw; x += 2) {
          const xPos = x * step;
          const r = computeDotRadius(lum[row + x], lo, hi, xPos, yPos, dotCtx);
          if (r <= 0) continue;
          const cx = Math.round(xPos * dpr);
          const idx = Math.min(MASK_LEVELS - 1, Math.max(0, Math.round(r * invMax) - 1));
          const mask = masks[idx];
          const pixels = mask.pixels;
          const len = pixels.length;
          // 多数点完全在画布内，快路径跳过逐像素越界检查
          if (cx >= mask.half && cx < targetW - mask.half && cy >= mask.half && cy < targetH - mask.half) {
            for (let k = 0; k < len; k += 3) {
              const p = (cy + pixels[k + 1]) * targetW + (cx + pixels[k]);
              const c = pixels[k + 2];
              if (c > cov[p]) {
                cov[p] = c;
                u32[p] = lut[c];
              }
            }
          } else {
            for (let k = 0; k < len; k += 3) {
              const px = cx + pixels[k];
              const py = cy + pixels[k + 1];
              if (px < 0 || px >= targetW || py < 0 || py >= targetH) continue;
              const p = py * targetW + px;
              const c = pixels[k + 2];
              if (c > cov[p]) {
                cov[p] = c;
                u32[p] = lut[c];
              }
            }
          }
        }
      }

      ctx.putImageData(buf.imageData, 0, 0);
      canvas.dataset.drawMs = (performance.now() - t0).toFixed(1);

      lastDrawKeyRef.current = drawKey;
      setRenderMode("canvas");
      setCanvasReady(true);
    }

    void paint();
    return () => {
      cancelled = true;
    };
  }, [activeSrc, opacity, page, theme, locale, resizeTick, strength.dotStrength, strength.dotAlpha]);

  const fallbackStyle = {
    "--masthead-fallback-opacity": String(strength.fallbackOpacity),
    objectPosition: `center ${Math.round(resolveWallpaperFocus(activeSrc) * 100)}%`,
  } as CSSProperties;

  return (
    <div className="ink-masthead" ref={bandRef} aria-hidden="true">
      <canvas
        ref={canvasRef}
        className={`ink-masthead-canvas${renderMode === "canvas" && canvasReady ? " is-ready" : ""}`}
      />
      {renderMode === "fallback" && activeSrc && (
        <img
          key={activeSrc}
          className={`ink-masthead-fallback${fallbackReady ? " is-ready" : ""}`}
          src={activeSrc}
          alt=""
          referrerPolicy="no-referrer"
          style={fallbackStyle}
          onLoad={() => setFallbackReady(true)}
          onError={() => {
            imageCache.set(activeSrc, Promise.resolve({ status: "broken" }));
            setFallbackReady(false);
            setRenderMode("solid");
          }}
        />
      )}
    </div>
  );
}
