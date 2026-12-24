import { useRef, useState } from "react";

type WallpaperProps = {
  src: string;
  /** 亮度：低于 1 时透出深色画布 */
  opacity: number;
  onError: () => void;
};

const SOFT_WIDTH = 320;

/**
 * 把虚化效果一次性烘焙进小尺寸画布，放大显示就是柔焦。
 * 交互时只改这一层的透明度；若直接给全屏图片过渡 filter: blur()，每一帧都要重算整屏模糊。
 */
function bakeSoftCopy(image: HTMLImageElement, canvas: HTMLCanvasElement | null) {
  const context = canvas?.getContext("2d");
  if (!canvas || !context || !image.naturalWidth) return;
  canvas.width = SOFT_WIDTH;
  canvas.height = Math.max(1, Math.round(SOFT_WIDTH * image.naturalHeight / image.naturalWidth));
  context.imageSmoothingQuality = "high";
  // 先铺一层原图，避免模糊后边缘变透明；不支持 ctx.filter 的浏览器只靠缩放柔化
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  context.filter = "blur(1.4px) brightness(.9) saturate(1.06)";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
}

function WallpaperLayer({ src, opacity, onError, onSettled }: WallpaperProps & { onSettled: () => void }) {
  const softRef = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);

  async function reveal(image: HTMLImageElement) {
    try {
      await image.decode();
      bakeSoftCopy(image, softRef.current);
    } catch { /* 解码接口不可用或图片已被替换：照常显示，只是没有柔焦层 */ }
    setReady(true);
  }

  return (
    <div
      className={`site-bg-layer${ready ? " is-ready" : ""}`}
      onTransitionEnd={(event) => { if (event.target === event.currentTarget) onSettled(); }}
    >
      <div className="site-bg-photo" style={{ opacity }}>
        <img className="site-bg-img" src={src} alt="" referrerPolicy="no-referrer" onLoad={(event) => void reveal(event.currentTarget)} onError={onError} />
        <canvas ref={softRef} className="site-bg-soft" />
      </div>
    </div>
  );
}

/** 全屏壁纸：图片解码完才整体淡入，不先露出黑底；换壁纸时旧图垫在下面直到新图完全显示。 */
export function Wallpaper({ src, opacity, onError }: WallpaperProps) {
  const [settled, setSettled] = useState<string | null>(null);
  const layers = settled && settled !== src ? [settled, src] : [src];
  return (
    <div className="site-bg" aria-hidden="true">
      {layers.map((layer) => (
        <WallpaperLayer
          key={layer}
          src={layer}
          opacity={opacity}
          onError={() => { if (layer === src) onError(); }}
          onSettled={() => { if (layer === src) setSettled(src); }}
        />
      ))}
      <div className="site-bg-focus-scrim" />
    </div>
  );
}
