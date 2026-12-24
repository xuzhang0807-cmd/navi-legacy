#!/usr/bin/env bash
# Paseo 工作区脚本，由 paseo.json 调用。
#   setup  新 worktree 建好后执行一次：装依赖，复制一份开发数据库
#   dev    同时启动后端和前端，改代码立即更新；任意一个退出就整体停止
# 5173 配 8787 后端，是博客登录和博客首页导航用的固定组合；其他端口的后端端口自动分配。
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

setup() {
  pnpm install --frozen-lockfile
  FROM="${PASEO_SOURCE_CHECKOUT_PATH:-}" node --env-file-if-exists=.dev.vars --env-file-if-exists=.env.local --input-type=module -e '
    import fs from "node:fs"; import path from "node:path"; import { DatabaseSync } from "node:sqlite";
    const file = process.env.DATABASE_PATH || ".local-data/navi.sqlite", from = path.resolve(process.env.FROM, file), to = path.resolve(file);
    if (process.env.FROM && from !== to && fs.existsSync(from) && !fs.existsSync(to)) {
      process.umask(0o077);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      const db = new DatabaseSync(from, { readOnly: true });
      db.prepare("VACUUM INTO ?").run(to);
      db.close();
      console.log(`已复制开发数据库到 ${to}`);
    }'
}

dev() {
  export NAVI_API_PORT=8787
  [ "$PASEO_PORT" = 5173 ] || NAVI_API_PORT=$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
  exec systemd-run --scope --quiet --collect -p MemoryMax=4G -p MemorySwapMax=0 bash scripts/paseo.sh run
}

run() {
  trap 'kill $(jobs -p) 2>/dev/null' EXIT
  PORT="$NAVI_API_PORT" HOST=127.0.0.1 PUBLIC_ORIGIN="http://localhost:$PASEO_PORT" pnpm dev:server &
  pnpm exec vite --host 127.0.0.1 --port "$PASEO_PORT" --strictPort &
  wait -n
}

case "${1:-}" in
  setup | dev | run) "$1" ;;
  *) echo "用法：scripts/paseo.sh setup|dev" >&2; exit 2 ;;
esac
