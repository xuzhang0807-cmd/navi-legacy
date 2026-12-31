/** 点击站点格子后的开场：实心纸卡浮起放大 → 从点击处炸成蓝墨与纸粒 → 打开网站。 */
const LIFT_MS = 1080;
const BURST_MS = 880;
/** 从点击到打开网站的总时长（保持在 1.5–2 秒区间） */
export const LAUNCH_MS = LIFT_MS + BURST_MS;
const PEAK_SCALE = 1.32;
/** 粉粒边长与飞散留白（CSS 像素） */
const GRAIN = 3;
const SPREAD = 280;
const DRAG = 3.2;
const EDGE_GAP = 16;
const SHADOW_FADE_MS = 320;

type Point = { x: number; y: number };

/** 同一时间只播一张：浏览器每次点击只放行一个新标签页，后点的取代先点的。 */
let cancelActive: (() => void) | null = null;

/** 元素相对卡面的布局位置，不受正在播放的变换影响。 */
function offsetIn(element: HTMLElement, face: HTMLElement): Point {
  let x = 0;
  let y = 0;
  for (let node: HTMLElement | null = element; node && node !== face; node = node.offsetParent as HTMLElement | null) {
    x += node.offsetLeft;
    y += node.offsetTop;
  }
  return { x, y };
}

function drawText(ctx: CanvasRenderingContext2D, element: HTMLElement, face: HTMLElement, maxLines: number, centered = false) {
  const style = getComputedStyle(element);
  const { x, y } = offsetIn(element, face);
  const width = element.clientWidth;
  if (width <= 0) return;
  ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  ctx.fillStyle = style.color;
  const lines: string[] = [];
  let line = "";
  for (const char of element.textContent ?? "") {
    if (line && ctx.measureText(line + char).width > width + 1) {
      if (lines.length === maxLines - 1) {
        while (line && ctx.measureText(`${line}…`).width > width) line = line.slice(0, -1);
        line += "…";
        break;
      }
      lines.push(line);
      line = "";
    }
    line += char;
  }
  lines.push(line);
  const lineHeight = parseFloat(style.lineHeight) || element.clientHeight / Math.max(1, lines.length);
  const metrics = ctx.measureText("国g");
  const ascent = metrics.fontBoundingBoxAscent;
  const top = centered ? y + (element.clientHeight - lineHeight) / 2 : y;
  lines.forEach((text, index) => {
    const left = centered ? x + (width - ctx.measureText(text).width) / 2 : x;
    ctx.fillText(text, left, top + index * lineHeight + (lineHeight - ascent - metrics.fontBoundingBoxDescent) / 2 + ascent);
  });
}

/**
 * 把卡面照原样画进画布，作为粉粒的取色来源。
 * 图标可能来自其他网站，画布会被标记为跨域而不能读像素，所以粉粒直接从这张画布上裁小块，不取颜色值。
 */
function snapshotCard(face: HTMLElement, ratio: number): HTMLCanvasElement {
  const width = Math.max(1, face.offsetWidth);
  const height = Math.max(1, face.offsetHeight);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const rootStyle = getComputedStyle(document.documentElement);
  const paper = rootStyle.getPropertyValue("--paper").trim() || "#f3f5fa";
  const ink = rootStyle.getPropertyValue("--ink").trim() || "#17224c";
  const slab = rootStyle.getPropertyValue("--slab").trim() || "#1d329c";

  ctx.scale(ratio, ratio);
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(0.75, 0.75, width - 1.5, height - 1.5);
  ctx.fillStyle = slab;
  ctx.fillRect(0, 0, width, 3);

  const icon = face.querySelector<HTMLElement>(".site-icon");
  const image = icon?.querySelector("img");
  if (icon && image?.naturalWidth) {
    const at = offsetIn(icon, face);
    const fit = Math.min(icon.offsetWidth / image.naturalWidth, icon.offsetHeight / image.naturalHeight);
    const w = image.naturalWidth * fit;
    const h = image.naturalHeight * fit;
    ctx.drawImage(image, at.x + (icon.offsetWidth - w) / 2, at.y + (icon.offsetHeight - h) / 2, w, h);
  } else if (icon?.textContent) {
    const at = offsetIn(icon, face);
    ctx.fillStyle = getComputedStyle(icon).backgroundColor;
    ctx.beginPath();
    ctx.roundRect(at.x, at.y, icon.offsetWidth, icon.offsetHeight, 5);
    ctx.fill();
    drawText(ctx, icon, face, 1, true);
  }
  const title = face.querySelector<HTMLElement>("h3");
  const note = face.querySelector<HTMLElement>(".nav-card-note");
  if (title) drawText(ctx, title, face, 1);
  if (note) drawText(ctx, note, face, 1);
  return canvas;
}

/** 混入部分蓝墨色调粉粒，呼应蓝墨套印风格，浅/深纸面上都清晰。 */
function tintSnapshot(source: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return source;
  const rootStyle = getComputedStyle(document.documentElement);
  const slab = rootStyle.getPropertyValue("--slab").trim() || "#1d329c";
  const slabDot = rootStyle.getPropertyValue("--slab-dot").trim() || "#7f97ff";
  const ink = rootStyle.getPropertyValue("--ink").trim() || "#17224c";
  ctx.drawImage(source, 0, 0);
  ctx.globalCompositeOperation = "source-atop";
  const tint = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  tint.addColorStop(0, slab);
  tint.addColorStop(0.55, slabDot);
  tint.addColorStop(1, ink);
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

/** 卡片外围阴影单独成图（中间挖空），粉碎开始后淡出。 */
function snapshotShadow(face: HTMLElement, ratio: number, margin: number): HTMLCanvasElement {
  const width = Math.max(1, face.offsetWidth) * ratio;
  const height = Math.max(1, face.offsetHeight) * ratio;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width + margin * 2);
  canvas.height = Math.ceil(height + margin * 2);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const style = getComputedStyle(face);
  const away = canvas.width * 2;
  for (const [, color, x, y, blur, spread] of style.boxShadow.matchAll(/([a-z]+\([^)]*\)) (-?[\d.]+)px (-?[\d.]+)px ([\d.]+)px (-?[\d.]+)px(?! inset)/g)) {
    const grow = Number(spread) * ratio;
    ctx.shadowColor = color;
    ctx.shadowBlur = Number(blur) * ratio;
    ctx.shadowOffsetX = Number(x) * ratio + away;
    ctx.shadowOffsetY = Number(y) * ratio;
    ctx.fillRect(margin - grow - away, margin - grow, width + grow * 2, height + grow * 2);
  }
  ctx.shadowColor = "transparent";
  ctx.globalCompositeOperation = "destination-out";
  ctx.fillRect(margin, margin, width, height);
  return canvas;
}

type Grain = {
  source: HTMLCanvasElement;
  sx: number; sy: number;
  vx: number; vy: number; vz: number;
  delay: number; life: number; phase: number;
};

/** 在卡片放大后的位置 (left, top) 播放粉碎，返回停止函数。 */
function shatter(face: HTMLElement, left: number, top: number, origin: Point): () => void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const card = snapshotCard(face, PEAK_SCALE * dpr);
  const tinted = tintSnapshot(card);
  const shadowMargin = Math.round(90 * dpr);
  const shadow = snapshotShadow(face, PEAK_SCALE * dpr, shadowMargin);

  const x0 = Math.max(0, Math.floor(left - SPREAD));
  const y0 = Math.max(0, Math.floor(top - SPREAD));
  const x1 = Math.min(window.innerWidth, Math.ceil(left + card.width / dpr + SPREAD));
  const y1 = Math.min(window.innerHeight, Math.ceil(top + card.height / dpr + SPREAD));
  if (x1 <= x0 || y1 <= y0) return () => undefined;

  const stage = document.createElement("canvas");
  stage.className = "card-burst";
  stage.setAttribute("aria-hidden", "true");
  stage.width = Math.round((x1 - x0) * dpr);
  stage.height = Math.round((y1 - y0) * dpr);
  Object.assign(stage.style, { left: `${x0}px`, top: `${y0}px`, width: `${x1 - x0}px`, height: `${y1 - y0}px` });
  const ctx = stage.getContext("2d");
  if (!ctx) return () => undefined;

  const baseX = Math.round((left - x0) * dpr);
  const baseY = Math.round((top - y0) * dpr);
  const size = Math.max(2, Math.round(GRAIN * dpr));
  const epicenter = { x: origin.x * card.width, y: origin.y * card.height };
  const reach = Math.hypot(card.width, card.height);
  const grains: Grain[] = [];
  for (let sy = 0; sy < card.height; sy += size) {
    for (let sx = 0; sx < card.width; sx += size) {
      const dx = sx - epicenter.x;
      const dy = sy - epicenter.y;
      const distance = Math.hypot(dx, dy);
      const angle = Math.atan2(dy, dx) + (Math.random() - 0.5) * 1.5;
      const speed = (110 + Math.random() ** 2 * 620) * dpr;
      const delay = distance / Math.max(1, reach) * 230 + Math.random() * 80;
      grains.push({
        source: Math.random() < 0.36 ? tinted : card,
        sx, sy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 50 * dpr,
        vz: (Math.random() - 0.35) * 900 * dpr,
        delay,
        life: Math.min(560 + Math.random() * 400, BURST_MS - delay - 20),
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  const centerX = baseX + card.width / 2;
  const centerY = baseY + card.height / 2;
  const depth = 900 * dpr;
  const start = performance.now();
  let frame = 0;

  function draw(now: number) {
    const elapsed = Math.max(0, now - start);
    ctx!.globalAlpha = 1;
    ctx!.clearRect(0, 0, stage.width, stage.height);
    if (elapsed < SHADOW_FADE_MS) {
      ctx!.globalAlpha = 1 - elapsed / SHADOW_FADE_MS;
      ctx!.drawImage(shadow, baseX - shadowMargin, baseY - shadowMargin);
      ctx!.globalAlpha = 1;
    }
    if (elapsed < 260) {
      const flash = elapsed / 260;
      const radius = (26 + 150 * flash) * dpr;
      const x = baseX + epicenter.x;
      const y = baseY + epicenter.y;
      const glow = ctx!.createRadialGradient(x, y, 0, x, y, radius);
      glow.addColorStop(0, `rgb(127 151 255 / ${0.65 * (1 - flash)})`);
      glow.addColorStop(1, "rgb(29 50 156 / 0)");
      ctx!.fillStyle = glow;
      ctx!.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }
    for (const grain of grains) {
      const age = elapsed - grain.delay;
      if (age <= 0) {
        ctx!.globalAlpha = 1;
        ctx!.drawImage(grain.source === tinted ? card : grain.source, grain.sx, grain.sy, size, size, baseX + grain.sx, baseY + grain.sy, size, size);
        continue;
      }
      const progress = age / grain.life;
      if (progress >= 1) continue;
      const seconds = age / 1000;
      const travel = (1 - Math.exp(-DRAG * seconds)) / DRAG;
      const swirl = 26 * dpr * seconds;
      const x = baseX + grain.sx + grain.vx * travel + Math.cos(grain.phase + seconds * 7) * swirl;
      const y = baseY + grain.sy + grain.vy * travel + Math.sin(grain.phase + seconds * 6) * swirl + 70 * dpr * seconds * seconds;
      const near = depth / (depth - Math.min(grain.vz * travel, depth * 0.6));
      const side = Math.max(1, size * near * (1 - 0.72 * progress));
      ctx!.globalAlpha = (1 - progress) ** 1.3;
      ctx!.drawImage(grain.source, grain.sx, grain.sy, size, size, centerX + (x - centerX) * near, centerY + (y - centerY) * near, side, side);
    }
    if (elapsed < BURST_MS) frame = requestAnimationFrame(draw);
  }

  document.body.append(stage);
  draw(start);
  return () => { cancelAnimationFrame(frame); stage.remove(); };
}

/**
 * 播放开场，结束时调用 onOpen。pointer 为点击位置（键盘触发时不传，从中心炸开）。
 * 返回取消函数：卡片恢复原样且不再打开网站。
 */
export function launchCard(card: HTMLElement, face: HTMLElement, pointer: Point | null, onOpen: () => void): () => void {
  cancelActive?.();
  const rect = card.getBoundingClientRect();
  const origin = pointer
    ? { x: Math.min(1, Math.max(0, (pointer.x - rect.left) / Math.max(1, rect.width))), y: Math.min(1, Math.max(0, (pointer.y - rect.top) / Math.max(1, rect.height))) }
    : { x: 0.5, y: 0.5 };

  const width = rect.width * PEAK_SCALE;
  const height = rect.height * PEAK_SCALE;
  const headerRect = document.querySelector(".site-header")?.getBoundingClientRect();
  const headerBottom = headerRect ? Math.max(0, headerRect.bottom) : 0;
  const place = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
  const left = place(rect.left + (rect.width - width) / 2, EDGE_GAP, document.documentElement.clientWidth - width - EDGE_GAP);
  const top = place(rect.top + (rect.height - height) / 2 - 24, headerBottom + EDGE_GAP, window.innerHeight - height - EDGE_GAP);
  const dx = left - (rect.left + (rect.width - width) / 2);
  const dy = top - (rect.top + (rect.height - height) / 2);
  const side = origin.x < 0.5 ? -1 : 1;
  const turn = (x: number, y: number) => `perspective(860px) rotateX(${x}deg) rotateY(${y}deg)`;

  card.dataset.launch = "lift";
  const lift = [
    face.animate(
      [{ translate: "0px 0px", scale: "1" }, { translate: `${dx}px ${dy}px`, scale: PEAK_SCALE }],
      { duration: LIFT_MS, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" },
    ),
    face.animate([
      { transform: turn(0, 0), easing: "ease-in-out" },
      { offset: 0.42, transform: turn(9, side * 12), easing: "ease-in-out" },
      { transform: turn(0, 0) },
    ], { duration: LIFT_MS, fill: "forwards" }),
  ];

  let stopShatter: (() => void) | null = null;
  const burstTimer = window.setTimeout(() => {
    stopShatter = shatter(face, left, top, origin);
    card.dataset.launch = "burst";
  }, LIFT_MS);
  const openTimer = window.setTimeout(() => {
    reset();
    face.animate([{ opacity: 0, scale: 0.94 }, { opacity: 1, scale: 1 }], { duration: 400, easing: "cubic-bezier(.22, 1, .36, 1)" });
    onOpen();
  }, LAUNCH_MS);

  function reset() {
    window.clearTimeout(burstTimer);
    window.clearTimeout(openTimer);
    stopShatter?.();
    lift.forEach((animation) => animation.cancel());
    delete card.dataset.launch;
    if (cancelActive === reset) cancelActive = null;
  }
  cancelActive = reset;
  return reset;
}
