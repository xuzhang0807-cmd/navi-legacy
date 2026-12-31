/*
 * 头条网点图的灰度底稿与 45° 网点转换：保留定稿 art.js 全部 5 幅图形，并补 3 幅同风格图形
 * （terminal、globe、ticket）供正式数据按栏目/分类匹配。
 */
import type { NewsArtKey } from "./types";

type Origin = { x: number; y: number; r: number };
type ArtPainter = (c: CanvasRenderingContext2D, w: number, h: number, o: Origin) => void;

const g = (v: number) => {
  const n = Math.round(Math.max(0, Math.min(1, v)) * 255);
  return `rgb(${n},${n},${n})`;
};

const lin = (c: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, ...stops: Array<[number, number]>) => {
  const l = c.createLinearGradient(x0, y0, x1, y1);
  stops.forEach(([p, v]) => l.addColorStop(p, g(v)));
  return l;
};

const poly = (c: CanvasRenderingContext2D, pts: Array<[number, number]>, fill: string | CanvasGradient) => {
  c.beginPath();
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
  c.fillStyle = fill;
  c.fill();
};

/* 底子留一层由右上向左下减弱的淡网，块面不会死板 */
const sky = (c: CanvasRenderingContext2D, w: number, h: number, o: Origin) => {
  const r = c.createRadialGradient(o.x, o.y, o.r * 0.2, o.x, o.y, o.r * 2.3);
  r.addColorStop(0, g(0.11));
  r.addColorStop(0.6, g(0.055));
  r.addColorStop(1, g(0.02));
  c.fillStyle = r;
  c.fillRect(0, 0, w, h);
};

/* 等距投影：x 向右下，y 向左下，z 向上 */
const iso = (o: { x: number; y: number }, s: number) => (x: number, y: number, z = 0): [number, number] => [
  o.x + (x - y) * s * 0.866,
  o.y + (x + y) * s * 0.5 - z * s,
];

function box(
  c: CanvasRenderingContext2D,
  P: (x: number, y: number, z?: number) => [number, number],
  x: number, y: number, z: number,
  w: number, d: number, h: number,
  [top, left, right]: [string | CanvasGradient, string | CanvasGradient, string | CanvasGradient],
) {
  poly(c, [P(x, y + d, z), P(x + w, y + d, z), P(x + w, y + d, z + h), P(x, y + d, z + h)], left);
  poly(c, [P(x + w, y, z), P(x + w, y + d, z), P(x + w, y + d, z + h), P(x + w, y, z + h)], right);
  poly(c, [P(x, y, z + h), P(x + w, y, z + h), P(x + w, y + d, z + h), P(x, y + d, z + h)], top);
}

function chip(c: CanvasRenderingContext2D, w: number, h: number, o: Origin) {
  sky(c, w, h, o);
  const s = o.r * 0.98;
  const P = iso({ x: o.x, y: o.y + o.r * 0.06 }, s);
  c.strokeStyle = g(0.42);
  c.lineWidth = o.r * 0.035;
  for (let i = -4; i <= 4; i++) {
    const k = i * 0.145;
    const pairs: Array<[[number, number], [number, number]]> = [
      [[0.6, k], [1.9, k + Math.sign(i) * 0.35]],
      [[-0.6, k], [-1.9, k + Math.sign(i) * 0.35]],
      [[k, 0.6], [k + Math.sign(i) * 0.35, 1.9]],
      [[k, -0.6], [k + Math.sign(i) * 0.35, -1.9]],
    ];
    for (const [a, b] of pairs) {
      const m: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const swap = Math.abs(a[0]) < Math.abs(a[1]);
      c.beginPath();
      c.moveTo(...P(a[0], a[1]));
      c.lineTo(...P(swap ? a[0] : m[0], swap ? m[1] : a[1]));
      c.lineTo(...P(b[0], b[1]));
      c.stroke();
    }
  }
  for (let i = -4; i <= 4; i++) {
    box(c, P, 0.58, i * 0.13 - 0.035, 0, 0.13, 0.07, 0.05, [g(0.95), g(0.5), g(0.7)]);
    box(c, P, i * 0.13 - 0.035, 0.58, 0, 0.07, 0.13, 0.05, [g(0.95), g(0.5), g(0.7)]);
  }
  box(c, P, -0.6, -0.6, 0.02, 1.2, 1.2, 0.14, [lin(c, ...P(-0.6, -0.6), ...P(0.6, 0.6), [0, 0.3], [1, 0.52]), g(0.12), g(0.24)]);
  box(c, P, -0.38, -0.38, 0.16, 0.76, 0.76, 0.1, [lin(c, ...P(-0.38, 0, 0.26), ...P(0.38, 0, 0.26), [0, 1], [0.55, 0.82], [1, 0.58]), g(0.28), g(0.42)]);
  c.strokeStyle = g(0.28);
  c.lineWidth = Math.max(1.4, o.r * 0.016);
  for (let i = -2; i <= 2; i++) {
    const k = i * 0.127;
    c.beginPath();
    c.moveTo(...P(-0.38, k, 0.26));
    c.lineTo(...P(0.38, k, 0.26));
    c.moveTo(...P(k, -0.38, 0.26));
    c.lineTo(...P(k, 0.38, 0.26));
    c.stroke();
  }
}

function coin(c: CanvasRenderingContext2D, x: number, y: number, rx: number, th: number) {
  const ry = rx * 0.4;
  c.fillStyle = lin(c, x - rx, y, x + rx, y, [0, 0.1], [0.22, 0.8], [0.42, 0.34], [0.8, 0.1], [1, 0.02]);
  c.beginPath();
  c.ellipse(x, y + th, rx, ry, 0, 0, Math.PI);
  c.lineTo(x - rx, y);
  c.ellipse(x, y, rx, ry, 0, Math.PI, 0, true);
  c.closePath();
  c.fill();
  c.fillStyle = lin(c, x - rx, y - ry, x + rx, y + ry, [0, 1], [0.6, 0.9], [1, 0.5]);
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, 7);
  c.fill();
  c.strokeStyle = g(0);
  c.lineWidth = rx * 0.035;
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, 7);
  c.stroke();
  c.strokeStyle = g(0.08);
  c.lineWidth = rx * 0.075;
  c.beginPath();
  c.ellipse(x, y, rx * 0.72, ry * 0.72, 0, 0, 7);
  c.stroke();
}

function coins(c: CanvasRenderingContext2D, w: number, h: number, o: Origin) {
  sky(c, w, h, o);
  const R = o.r * 1.12;
  const rx = R * 0.5;
  const th = rx * 0.3;
  const y0 = o.y + R * 0.56;
  for (let i = 0; i < 4; i++) coin(c, o.x - R * 0.52 + Math.sin(i * 2.4) * rx * 0.07, y0 - i * th * 1.1, rx, th);
  const x = o.x + R * 0.42;
  const y = o.y + R * 0.06;
  const r = R * 0.66;
  c.fillStyle = lin(c, x - r, y, x + r * 1.2, y, [0, 0.4], [1, 0.16]);
  c.beginPath();
  c.arc(x + r * 0.13, y + r * 0.05, r, 0, 7);
  c.fill();
  c.strokeStyle = g(0);
  c.lineWidth = r * 0.05;
  c.beginPath();
  c.arc(x, y, r, 0, 7);
  c.stroke();
  c.fillStyle = lin(c, x - r * 0.7, y - r * 0.7, x + r * 0.7, y + r * 0.7, [0, 1], [0.55, 0.84], [1, 0.5]);
  c.beginPath();
  c.arc(x, y, r, 0, 7);
  c.fill();
  c.strokeStyle = g(0.1);
  c.lineWidth = r * 0.075;
  c.beginPath();
  c.arc(x, y, r * 0.78, 0, 7);
  c.stroke();
  c.fillStyle = g(0.02);
  c.fillRect(x - r * 0.4, y - r * 0.42, r * 0.8, r * 0.22);
  c.fillRect(x - r * 0.12, y - r * 0.42, r * 0.24, r * 0.88);
}

function dial(c: CanvasRenderingContext2D, w: number, h: number, o: Origin) {
  sky(c, w, h, o);
  const { x, y } = o;
  const r = o.r * 0.9;
  const cg = c.createConicGradient(-Math.PI * 0.32, x, y);
  cg.addColorStop(0, g(0.12));
  cg.addColorStop(0.12, g(0.2));
  cg.addColorStop(0.8, g(1));
  cg.addColorStop(1, g(1));
  c.strokeStyle = cg;
  c.lineWidth = r * 0.3;
  c.beginPath();
  c.arc(x, y, r * 0.82, -Math.PI * 0.3, Math.PI * 1.52);
  c.stroke();
  const a = Math.PI * 1.52;
  const tx = x + Math.cos(a) * r * 0.82;
  const ty = y + Math.sin(a) * r * 0.82;
  const d = a + Math.PI / 2;
  const at = (f: number, s: number): [number, number] => [
    tx + Math.cos(d) * r * f - Math.sin(d) * r * s,
    ty + Math.sin(d) * r * f + Math.cos(d) * r * s,
  ];
  poly(c, [at(-0.03, -0.34), at(-0.03, 0.34), at(0.46, 0)], g(1));
  c.fillStyle = lin(c, x, y - r * 0.5, x, y + r * 0.5, [0, 0.34], [1, 0.1]);
  c.beginPath();
  c.arc(x, y, r * 0.55, 0, 7);
  c.fill();
  c.strokeStyle = g(0.9);
  c.lineWidth = r * 0.045;
  for (let i = 0; i < 12; i++) {
    const t = (i * Math.PI) / 6;
    const q = i % 3 ? 0.47 : 0.42;
    c.beginPath();
    c.moveTo(x + Math.cos(t) * r * q, y + Math.sin(t) * r * q);
    c.lineTo(x + Math.cos(t) * r * 0.52, y + Math.sin(t) * r * 0.52);
    c.stroke();
  }
  c.strokeStyle = g(1);
  c.lineCap = "round";
  c.lineWidth = r * 0.1;
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(x, y - r * 0.34);
  c.moveTo(x, y);
  c.lineTo(x + r * 0.22, y + r * 0.14);
  c.stroke();
  c.lineCap = "butt";
}

function lock(c: CanvasRenderingContext2D, w: number, h: number, o: Origin) {
  sky(c, w, h, o);
  const r = o.r * 0.92;
  const x = o.x - r * 0.06;
  const y = o.y + r * 0.42;
  const bw = r * 0.7;
  const bh = r * 0.54;
  c.save();
  c.translate(x + bw * 0.62, y - bh * 0.55);
  c.rotate(0.3);
  c.translate(-(x + bw * 0.62), -(y - bh * 0.55));
  const tube = (lw: number, v: string) => {
    c.strokeStyle = v;
    c.lineWidth = lw;
    c.beginPath();
    c.moveTo(x - bw * 0.6, y - bh * 0.78);
    c.lineTo(x - bw * 0.6, y - bh * 1.35);
    c.arc(x, y - bh * 1.35, bw * 0.6, Math.PI, 0);
    c.lineTo(x + bw * 0.6, y - bh * 0.4);
    c.stroke();
  };
  tube(r * 0.23, g(0.34));
  tube(r * 0.13, g(0.72));
  tube(r * 0.05, g(1));
  c.restore();
  c.fillStyle = lin(c, x - bw, y, x + bw, y, [0, 0.5], [0.24, 1], [0.6, 0.7], [1, 0.22]);
  c.beginPath();
  c.roundRect(x - bw, y - bh * 0.7, bw * 2, bh * 1.75, r * 0.12);
  c.fill();
  c.fillStyle = g(0.2);
  c.fillRect(x - bw, y - bh * 0.44, bw * 2, r * 0.035);
  c.fillRect(x - bw, y + bh * 0.78, bw * 2, r * 0.035);
  c.fillStyle = g(0);
  c.beginPath();
  c.arc(x, y + bh * 0.06, r * 0.15, 0, 7);
  c.fill();
  poly(c, [[x - r * 0.07, y + bh * 0.1], [x + r * 0.07, y + bh * 0.1], [x + r * 0.13, y + bh * 0.62], [x - r * 0.13, y + bh * 0.62]], g(0));
}

function copper(c: CanvasRenderingContext2D, w: number, h: number, o: Origin) {
  sky(c, w, h, o);
  const r = o.r * 0.27;
  const L: [number, number] = [o.r * 0.95, -o.r * 0.5];
  const n = Math.hypot(L[0], L[1]);
  const nx = -L[1] / n;
  const ny = L[0] / n;
  const rod = (x: number, y: number) => {
    c.fillStyle = lin(c, x - nx * r, y - ny * r, x + nx * r, y + ny * r, [0, 0.5], [0.26, 1], [0.55, 0.55], [1, 0.06]);
    c.beginPath();
    c.moveTo(x - nx * r, y - ny * r);
    c.lineTo(x + L[0] - nx * r, y + L[1] - ny * r);
    c.lineTo(x + L[0] + nx * r, y + L[1] + ny * r);
    c.lineTo(x + nx * r, y + ny * r);
    c.closePath();
    c.fill();
    const f = c.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r);
    f.addColorStop(0, g(1));
    f.addColorStop(0.78, g(0.72));
    f.addColorStop(1, g(0.4));
    c.fillStyle = f;
    c.beginPath();
    c.arc(x, y, r, 0, 7);
    c.fill();
    c.strokeStyle = g(0.14);
    c.lineWidth = Math.max(1.6, r * 0.1);
    c.beginPath();
    c.arc(x, y, r * 0.97, 0, 7);
    c.stroke();
    c.strokeStyle = g(0.38);
    c.lineWidth = Math.max(1.2, r * 0.06);
    c.beginPath();
    c.arc(x, y, r * 0.55, 0, 7);
    c.stroke();
  };
  const step = r * 2.04;
  const x0 = o.x - o.r * 0.52;
  const y0 = o.y + o.r * 0.74;
  [[3, 0], [2, 1], [1, 2]].forEach(([m, row]) => {
    for (let i = m - 1; i >= 0; i--) rod(x0 + (i - (m - 1) / 2) * step, y0 - row * step * 0.87);
  });
}

/* 补绘 3 幅同风格网点图形：终端窗口、地球经纬、折扣券票 */
function terminal(c: CanvasRenderingContext2D, w: number, h: number, o: Origin) {
  sky(c, w, h, o);
  const r = o.r * 0.96;
  const bw = r * 1.06;
  const bh = r * 0.76;
  const x = o.x - bw;
  const y = o.y - bh * 0.92;
  c.fillStyle = lin(c, x, y, x + bw * 2, y + bh * 2, [0, 0.42], [0.55, 0.24], [1, 0.14]);
  c.beginPath();
  c.roundRect(x + r * 0.1, y + r * 0.1, bw * 2, bh * 2, r * 0.12);
  c.fill();
  c.fillStyle = lin(c, x, y, x + bw * 2, y + bh * 2, [0, 0.88], [0.6, 0.62], [1, 0.34]);
  c.beginPath();
  c.roundRect(x, y, bw * 2, bh * 2, r * 0.12);
  c.fill();
  c.fillStyle = g(0.14);
  c.beginPath();
  c.roundRect(x + r * 0.08, y + r * 0.32, bw * 2 - r * 0.16, bh * 2 - r * 0.4, r * 0.07);
  c.fill();
  for (let i = 0; i < 3; i++) {
    c.fillStyle = g(0.15);
    c.beginPath();
    c.arc(x + r * (0.24 + i * 0.18), y + r * 0.16, r * 0.055, 0, 7);
    c.fill();
  }
  c.strokeStyle = g(1);
  c.lineWidth = r * 0.13;
  c.lineCap = "round";
  c.lineJoin = "round";
  c.beginPath();
  c.moveTo(x + r * 0.32, y + r * 0.62);
  c.lineTo(x + r * 0.64, y + r * 0.86);
  c.lineTo(x + r * 0.32, y + r * 1.1);
  c.stroke();
  c.fillStyle = g(0.95);
  c.fillRect(x + r * 0.78, y + r * 1.02, r * 0.48, r * 0.13);
  c.fillStyle = g(0.55);
  c.fillRect(x + r * 0.32, y + r * 1.28, r * 1.12, r * 0.09);
  c.lineCap = "butt";
  c.lineJoin = "miter";
}

function globe(c: CanvasRenderingContext2D, w: number, h: number, o: Origin) {
  sky(c, w, h, o);
  const { x, y } = o;
  const r = o.r * 0.92;
  const grad = c.createRadialGradient(x - r * 0.34, y - r * 0.36, r * 0.1, x, y, r);
  grad.addColorStop(0, g(1));
  grad.addColorStop(0.55, g(0.68));
  grad.addColorStop(1, g(0.18));
  c.fillStyle = grad;
  c.beginPath();
  c.arc(x, y, r, 0, 7);
  c.fill();
  c.save();
  c.beginPath();
  c.arc(x, y, r, 0, 7);
  c.clip();
  c.strokeStyle = g(0.14);
  c.lineWidth = r * 0.065;
  for (const rx of [0.36, 0.72]) {
    c.beginPath();
    c.ellipse(x, y, r * rx, r, 0, 0, 7);
    c.stroke();
  }
  for (const dy of [-0.45, 0, 0.45]) {
    c.beginPath();
    c.moveTo(x - r, y + r * dy);
    c.lineTo(x + r, y + r * dy);
    c.stroke();
  }
  c.restore();
  c.strokeStyle = g(0.96);
  c.lineWidth = r * 0.08;
  c.beginPath();
  c.ellipse(x, y, r * 1.28, r * 0.34, -0.35, -0.45, Math.PI + 0.45);
  c.stroke();
}

function ticket(c: CanvasRenderingContext2D, w: number, h: number, o: Origin) {
  sky(c, w, h, o);
  const r = o.r * 0.96;
  const bw = r * 1.1;
  const bh = r * 0.66;
  c.save();
  c.translate(o.x, o.y);
  c.rotate(-0.14);
  c.fillStyle = lin(c, -bw, -bh, bw, bh, [0, 1], [0.55, 0.8], [1, 0.42]);
  c.beginPath();
  c.roundRect(-bw, -bh, bw * 2, bh * 2, r * 0.12);
  c.fill();
  // 左右半圆缺口
  c.fillStyle = g(0.06);
  c.beginPath();
  c.arc(-bw, 0, r * 0.22, 0, 7);
  c.arc(bw, 0, r * 0.22, 0, 7);
  c.fill();
  // 虚线撕口
  c.strokeStyle = g(0.14);
  c.lineWidth = r * 0.065;
  c.setLineDash([r * 0.14, r * 0.12]);
  c.beginPath();
  c.moveTo(bw * 0.34, -bh + r * 0.12);
  c.lineTo(bw * 0.34, bh - r * 0.12);
  c.stroke();
  c.setLineDash([]);
  // 百分比符号
  c.strokeStyle = g(0.06);
  c.lineWidth = r * 0.13;
  c.lineCap = "round";
  c.beginPath();
  c.moveTo(-bw * 0.46, bh * 0.42);
  c.lineTo(bw * 0.02, -bh * 0.42);
  c.stroke();
  c.beginPath();
  c.arc(-bw * 0.44, -bh * 0.26, r * 0.14, 0, 7);
  c.arc(bw * 0.02, bh * 0.26, r * 0.14, 0, 7);
  c.stroke();
  c.restore();
}

export const NEWS_ART: Record<NewsArtKey, ArtPainter> = {
  chip,
  coins,
  dial,
  lock,
  copper,
  terminal,
  globe,
  ticket,
};

/** 把灰度图采样成 45° 网点数组 [x, y, r, ...] */
export function buildHalftoneDots(
  artKey: NewsArtKey,
  width: number,
  height: number,
  textTop: number,
  isPhone: boolean,
): number[] {
  if (width <= 0 || height <= 0) return [];
  const offscreen = document.createElement("canvas");
  offscreen.width = width;
  offscreen.height = height;
  const c = offscreen.getContext("2d", { willReadFrequently: true });
  if (!c) return [];

  c.fillStyle = "#000";
  c.fillRect(0, 0, width, height);
  const free = Math.max(textTop, height * 0.3);
  const origin: Origin = isPhone
    ? { x: width * 0.74, y: height * 0.5, r: height * 0.46 }
    : { x: width * 0.52, y: free * 0.54, r: Math.min(width * 0.4, free * 0.47) };
  NEWS_ART[artKey](c, width, height, origin);

  const px = c.getImageData(0, 0, width, height).data;
  const gap = isPhone ? 4.4 : 5;
  const out: number[] = [];
  const cos = Math.SQRT1_2;
  const span = Math.hypot(width, height);
  for (let a = -span; a < span; a += gap) {
    for (let b = 0; b < span * 1.5; b += gap) {
      const x = (b - a) * cos;
      const y = (b + a) * cos;
      if (x < -gap || y < -gap || x > width + gap || y > height + gap) continue;
      const i = (Math.min(height - 1, Math.max(0, y | 0)) * width + Math.min(width - 1, Math.max(0, x | 0))) * 4;
      let v = px[i] / 255;
      if (isPhone) v *= Math.min(1, Math.max(0.2, (x - width * 0.3) / (width * 0.3)));
      else v *= Math.min(1, Math.max(0.1, (textTop + 18 - y) / 60));
      out.push(x, y, Math.sqrt(v) * gap * 0.66);
    }
  }
  return out;
}

/** 从左到右滚动上墨过渡 */
export function drawHalftoneFrame(
  canvas: HTMLCanvasElement,
  dotColor: string,
  width: number,
  height: number,
  t: number,
  toDots: readonly number[],
  fromDots: readonly number[] | null,
): void {
  if (width <= 0 || height <= 0) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const targetW = Math.round(width * dpr);
  const targetH = Math.round(height * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = dotColor;
  ctx.beginPath();
  const same = fromDots !== null && fromDots.length === toDots.length;
  for (let i = 0; i < toDots.length; i += 3) {
    const x = toDots[i];
    const y = toDots[i + 1];
    let k = t >= 1 ? 1 : Math.min(1, Math.max(0, t * 1.7 - (x / width) * 0.7));
    k = k * k * (3 - 2 * k);
    const r = (same ? fromDots[i + 2] : 0) * (1 - k) + toDots[i + 2] * k;
    if (r > 0.35) {
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, 6.283);
    }
  }
  ctx.fill();
}
