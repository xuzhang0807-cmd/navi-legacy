import { useState } from "react";
import { isImageIcon } from "@/shared/lib/site-icons";

/** 提取站点名首个有效字母或汉字，跳过前缀符号（如 -IDC Flare -> I）。 */
function initialGlyph(name: string): string {
  const cleaned = name.trim().replace(/^[^\p{L}\p{N}]+/u, "");
  return [...(cleaned || name.trim())][0]?.toUpperCase() || "?";
}

/** 图片图标保留原样；文字图标或加载失败时显示报面淡底首字。 */
export function SiteIcon({ icon, name }: { icon: string | null; name: string }) {
  const value = icon?.trim() ?? "";
  const [failed, setFailed] = useState("");
  if (value && isImageIcon(value) && failed !== value) {
    return (
      <span className="site-icon is-image" aria-hidden="true">
        <img src={value} alt="" width={32} height={32} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(value)} />
      </span>
    );
  }
  const text = value && !isImageIcon(value) ? value : initialGlyph(name);
  const chars = [...text].length;
  return (
    <span className={`site-icon is-text${chars > 2 ? " is-long" : chars === 2 ? " is-pair" : ""}`} aria-hidden="true">
      {text}
    </span>
  );
}
