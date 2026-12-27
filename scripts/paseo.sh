#!/usr/bin/env bash
# Paseo 工作区脚本，由 paseo.json 调用。
#   setup  新 worktree 建好后执行一次：装依赖，复制一份开发数据库
#   dev    同时启动后端和前端，改代码立即更新；任意一个退出就整体停止
#   phone  给手机审核：同 dev，再经 Tailscale 临时转发给内网设备，手机打开 http://<本机 Tailscale IP>:4300
#          转发只跟着这个终端：关掉就断开，不留配置，也不开公网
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
  serve
}

phone() {
  export ts origin NAVI_API_PORT=4301   # 博客的 phone 固定从 4301 读导航
  ts=$(command -v tailscale || echo "/mnt/c/Program Files/Tailscale/tailscale.exe")
  local info
  info=$("$ts" status --json | node -pe 'const s=JSON.parse(fs.readFileSync(0)).Self; s.TailscaleIPs[0]+" "+s.DNSName.replace(/\.$/, "")')
  export phone_ip="${info% *}" host="${info#* }"
  origin="https://$host:1$PASEO_PORT"
  export __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS="$host" BLOG_OAUTH_ISSUER="https://$host:14100" BLOG_OAUTH_INTERNAL_URL=http://127.0.0.1:4100
  serve
}

serve() {
  exec systemd-run --scope --quiet --collect -p MemoryMax=4G -p MemorySwapMax=0 bash scripts/paseo.sh run
}

run() {
  trap 'trap - EXIT; kill $(jobs -p) 2>/dev/null; wait' EXIT
  trap 'exit 0' INT TERM HUP
  PORT="$NAVI_API_PORT" HOST=127.0.0.1 PUBLIC_ORIGIN="${origin:-http://localhost:$PASEO_PORT}" pnpm dev:server &
  pnpm exec vite --host 127.0.0.1 --port "$PASEO_PORT" --strictPort &
  [ -z "${origin:-}" ] || forward
  wait -n
}

# 几个项目同时启动时，Tailscale 一次只收一个登记，没登上的稍等再试。
share() {
  for _ in 1 2 3 4 5 6 7 8; do
    "$ts" serve "$@" < /dev/null > /dev/null &
    sleep "1.$RANDOM"
    ! kill -0 $! 2>/dev/null || return 0
    wait $! || true
  done
  return 1
}

# serve 不加 --bg 就只在前台有效，进程被强制结束也会断开。
# 直接用 http://IP 打开时，浏览器会禁用一部分加密功能，所以 IP 入口只负责跳到加密地址。
forward() {
  until curl -s -o /dev/null "http://127.0.0.1:$PASEO_PORT/"; do for job in $(jobs -p); do kill -0 "$job"; done; sleep 0.5; done
  node -e 'const [port, to] = process.argv.slice(1); require("http").createServer((q, r) => r.writeHead(302, { Location: to + q.url }).end()).listen(port, "127.0.0.1")' "2$PASEO_PORT" "$origin" &
  share --https="1$PASEO_PORT" "http://127.0.0.1:$PASEO_PORT"
  share --tcp="$PASEO_PORT" "tcp://127.0.0.1:2$PASEO_PORT"
  printf '\n手机打开：http://%s:%s\n关掉这个终端就断开。\n\n' "$phone_ip" "$PASEO_PORT"
}

case "${1:-}" in
  setup | dev | phone | run) "$1" ;;
  *) echo "用法：scripts/paseo.sh setup|dev|phone" >&2; exit 2 ;;
esac
