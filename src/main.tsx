import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@/app/App";
import { loadNewsPage } from "@/app/routes";
import "@/shared/theme/fonts.css";
import "@/shared/theme/tokens.css";
import "@/shared/theme/base.css";

// 异步激活 Google Fonts 样式表：不阻塞首屏渲染与脚本执行，且不使用内联事件处理（不改动现有 CSP）。
const asyncFontLink = document.querySelector<HTMLLinkElement>("link[data-async-fonts]");
if (asyncFontLink) {
  const activateFonts = () => { asyncFontLink.media = "all"; };
  if (asyncFontLink.sheet) activateFonts();
  else asyncFontLink.addEventListener("load", activateFonts, { once: true });
}

if (/^\/news\/?$/i.test(window.location.pathname)) {
  void loadNewsPage();
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
