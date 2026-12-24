/** 点击卡片后的开场：3D 浮起放大 → 从点击处炸成粉末 → 打开网站。 */
const LIFT_MS = 1080;
const BURST_MS = 880;
/** 从点击到打开网站的总时长 */
export const LAUNCH_MS = LIFT_MS + BURST_MS;
const PEAK_SCALE = 1.36;
/** 粉粒边长与飞散留白（CSS 像素） */
const GRAIN = 3;
const SPREAD = 300;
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
  const lineHeight = parseFloat(style.lineHeight) || element.clientHeight / lines.length;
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
function snapshotCard(face: HTMLElement, hue: string, ratio: number): HTMLCanvasElement {
  const width = face.offsetWidth;
  const height = face.offsetHeight;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const style = getComputedStyle(face);
  ctx.scale(ratio, ratio);
  ctx.beginPath();
  ctx.roundRect(0.5, 0.5, width - 1, height - 1, parseFloat(style.borderTopLeftRadius) || 0);
  ctx.fillStyle = style.backgroundColor;
  ctx.fill();
  const wash = ctx.createLinearGradient(0, 0, width * 0.55, height);
  wash.addColorStop(0, `hsl(${hue} 80% 62% / .16)`);
  wash.addColorStop(0.6, `hsl(${hue} 80% 62% / 0)`);
  ctx.fillStyle = wash;
  ctx.fill();
  // 边框和色差流光与 .nav-card-chroma 一致（130deg，四个颜色等距），切换到画布时颜色不跳
  ctx.strokeStyle = style.borderTopColor;
  ctx.stroke();
  const angle = 130 * Math.PI / 180;
  const along = { x: Math.sin(angle), y: -Math.cos(angle) };
  const half = (width * Math.abs(along.x) + height * Math.abs(along.y)) / 2;
  const rim = ctx.createLinearGradient(width / 2 - along.x * half, height / 2 - along.y * half, width / 2 + along.x * half, height / 2 + along.y * half);
  [style.getPropertyValue("--chroma-cyan"), `hsl(${hue} 85% 64% / .78)`, style.getPropertyValue("--chroma-magenta"), style.getPropertyValue("--chroma-amber")]
    .forEach((color, index) => rim.addColorStop(index / 3, color.trim() || "transparent"));
  ctx.strokeStyle = rim;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(0.75, 0.75, width - 1.5, height - 1.5, parseFloat(style.borderTopLeftRadius) || 0);
  ctx.stroke();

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
    ctx.roundRect(at.x, at.y, icon.offsetWidth, icon.offsetHeight, 7);
    ctx.fill();
    drawText(ctx, icon, face, 1, true);
  }
  const title = face.querySelector<HTMLElement>("h3");
  const note = face.querySelector<HTMLElement>(".nav-card-note");
  if (title) drawText(ctx, title, face, 1);
  if (note) drawText(ctx, note, face, 2);
  return canvas;
}

/** 同一张快照染上卡片色相：混进一部分彩色粉粒，浅色背景上也看得清。 */
function tintSnapshot(source: HTMLCanvasElement, hue: string): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return source;
  ctx.drawImage(source, 0, 0);
  ctx.globalCompositeOperation = "source-atop";
  const tint = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  tint.addColorStop(0, "rgb(56 210 255 / .8)");
  tint.addColorStop(0.5, `hsl(${hue} 88% 62% / .8)`);
  tint.addColorStop(1, "rgb(244 114 182 / .8)");
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

/** 卡片外围的阴影单独成图（中间挖空），粉碎开始后淡出，不会在切换的一瞬间消失。 */
function snapshotShadow(face: HTMLElement, ratio: number, margin: number): HTMLCanvasElement {
  const width = face.offsetWidth * ratio;
  const height = face.offsetHeight * ratio;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width + margin * 2);
  canvas.height = Math.ceil(height + margin * 2);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const style = getComputedStyle(face);
  const radius = (parseFloat(style.borderTopLeftRadius) || 0) * ratio;
  const shadows = `${getComputedStyle(face, "::before").boxShadow}, ${style.boxShadow}`;
  const away = canvas.width * 2;
  for (const [, color, x, y, blur, spread] of shadows.matchAll(/([a-z]+\([^)]*\)) (-?[\d.]+)px (-?[\d.]+)px ([\d.]+)px (-?[\d.]+)px(?! inset)/g)) {
    const grow = Number(spread) * ratio;
    // 图形画在画布外，只让阴影落进来
    ctx.shadowColor = color;
    ctx.shadowBlur = Number(blur) * ratio;
    ctx.shadowOffsetX = Number(x) * ratio + away;
    ctx.shadowOffsetY = Number(y) * ratio;
    ctx.beginPath();
    ctx.roundRect(margin - grow - away, margin - grow, width + grow * 2, height + grow * 2, Math.max(0, radius + grow));
    ctx.fill();
  }
  ctx.shadowColor = "transparent";
  ctx.globalCompositeOperation = "destination-out";
  ctx.beginPath();
  ctx.roundRect(margin, margin, width, height, radius);
  ctx.fill();
  return canvas;
}

type Grain = {
  source: HTMLCanvasElement;
  sx: number; sy: number;
  vx: number; vy: number; vz: number;
  delay: number; life: number; phase: number;
};

/** 在卡片放大后的位置 (left, top) 播放粉碎，返回停止函数。 */
function shatter(face: HTMLElement, hue: string, left: number, top: number, origin: Point): () => void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const card = snapshotCard(face, hue, PEAK_SCALE * dpr);
  const tinted = tintSnapshot(card, hue);
  const shadowMargin = Math.round(120 * dpr);
  const shadow = snapshotShadow(face, PEAK_SCALE * dpr, shadowMargin);

  // 画布只覆盖卡片四周，不铺满整屏；全部按设备像素取整，静止的粉粒之间才不会有细缝
  const x0 = Math.max(0, Math.floor(left - SPREAD));
  const y0 = Math.max(0, Math.floor(top - SPREAD));
  const x1 = Math.min(window.innerWidth, Math.ceil(left + card.width / dpr + SPREAD));
  const y1 = Math.min(window.innerHeight, Math.ceil(top + card.height / dpr + SPREAD));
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
      const delay = distance / reach * 230 + Math.random() * 80;
      grains.push({
        source: Math.random() < 0.34 ? tinted : card,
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
      const radius = (30 + 170 * flash) * dpr;
      const x = baseX + epicenter.x;
      const y = baseY + epicenter.y;
      const glow = ctx!.createRadialGradient(x, y, 0, x, y, radius);
      glow.addColorStop(0, `hsl(${hue} 100% 88% / ${0.7 * (1 - flash)})`);
      glow.addColorStop(1, `hsl(${hue} 95% 66% / 0)`);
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
export function launchCard(card: HTMLElement, face: HTMLElement, hue: number, pointer: Point | null, onOpen: () => void): () => void {
  cancelActive?.();
  const rect = card.getBoundingClientRect();
  const origin = pointer
    ? { x: Math.min(1, Math.max(0, (pointer.x - rect.left) / rect.width)), y: Math.min(1, Math.max(0, (pointer.y - rect.top) / rect.height)) }
    : { x: 0.5, y: 0.5 };

  // 放大后仍完整留在视口内：贴边的卡片向内挪一点
  const width = rect.width * PEAK_SCALE;
  const height = rect.height * PEAK_SCALE;
  const headerBottom = document.querySelector(".site-header")?.getBoundingClientRect().bottom ?? 0;
  const place = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
  const left = place(rect.left + (rect.width - width) / 2, EDGE_GAP, document.documentElement.clientWidth - width - EDGE_GAP);
  const top = place(rect.top + (rect.height - height) / 2 - 26, headerBottom + EDGE_GAP, window.innerHeight - height - EDGE_GAP);
  const dx = left - (rect.left + (rect.width - width) / 2);
  const dy = top - (rect.top + (rect.height - height) / 2);
  const side = origin.x < 0.5 ? -1 : 1;
  const turn = (x: number, y: number) => `perspective(860px) rotateX(${x}deg) rotateY(${y}deg)`;

  // 从悬停时的实际姿态接着动，起步不跳
  const pose = getComputedStyle(face);
  const from = {
    translate: pose.translate === "none" ? "0px 0px" : pose.translate,
    scale: pose.scale === "none" ? "1" : pose.scale,
    transform: turn(parseFloat(pose.getPropertyValue("--rx")) || 0, parseFloat(pose.getPropertyValue("--ry")) || 0),
  };

  card.dataset.launch = "lift";
  // 上升放大是一整段曲线，中间没有停顿点；倾斜只起伏一次，末尾放平后再炸开
  const lift = [
    face.animate(
      [{ translate: from.translate, scale: from.scale }, { translate: `${dx}px ${dy}px`, scale: PEAK_SCALE }],
      { duration: LIFT_MS, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" },
    ),
    face.animate([
      { transform: from.transform, easing: "ease-in-out" },
      { offset: 0.42, transform: turn(11, side * 15), easing: "ease-in-out" },
      { transform: turn(0, 0) },
    ], { duration: LIFT_MS, fill: "forwards" }),
  ];

  let stopShatter: (() => void) | null = null;
  const burstTimer = window.setTimeout(() => {
    stopShatter = shatter(face, String(hue), left, top, origin);
    card.dataset.launch = "burst";
  }, LIFT_MS);
  const openTimer = window.setTimeout(() => {
    reset();
    // 卡片原地重新凝聚，从新标签页回来时已经复原
    face.animate([{ opacity: 0, scale: 0.92 }, { opacity: 1, scale: 1 }], { duration: 420, easing: "cubic-bezier(.22, 1, .36, 1)" });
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
