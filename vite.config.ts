import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const projectRoot = fileURLToPath(new URL("./src", import.meta.url));

export default defineConfig({
  root: projectRoot,
  plugins: [
    react(),
    {
      name: "navi-demo-flag",
      transformIndexHtml(html) {
        return html.replace(
          "/*__NAVI_DEMO_FLAG__*/",
          process.env.VITE_DEMO_MODE === "true" ? "window.__NAVI_DEMO__ = true;" : "",
        );
      },
    },
  ],
  resolve: {
    alias: { "@": projectRoot },
  },
  server: {
    host: "0.0.0.0",
    proxy: {
      "^/api/": {
        target: `http://127.0.0.1:${process.env.NAVI_API_PORT || 8787}`,
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: fileURLToPath(new URL("./frontend", import.meta.url)),
    emptyOutDir: true,
  },
});
