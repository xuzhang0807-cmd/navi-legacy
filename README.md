# Navi

个人导航站，React + TypeScript 前端，Node.js 24 + SQLite 后端。可和博客在 bero 同机托管。Wrangler 用于从历史 D1 库导出数据。

## 本地开发

需要 Node.js 24、pnpm 10。开发数据库存放在 `.local-data/`，临时验证文件存放在 `.tmp/`。两处均被 Git 忽略。

```bash
pnpm install --frozen-lockfile
cp .env.example .dev.vars
# 默认即可启动（AUTH_SECRET 留空时会在 .local-data/.auth-secret 自动生成并持久化）；
# 对接本地博客时在 .dev.vars 中设置 BLOG_OAUTH_ISSUER（或紧急调试时设置 AUTH_PASSWORD_LOGIN=true 及 AUTH_USERNAME/AUTH_PASSWORD）。
# 本地使用 PUBLIC_ORIGIN=http://localhost:5173 和 NODE_ENV=development。
pnpm dev:server  # http://localhost:8787，自动初始化 .local-data/navi.sqlite
pnpm dev         # http://localhost:5173，/api 代理到 8787
pnpm test
```

在 Paseo 里用 Scripts 启动（`paseo.json` → `scripts/paseo.sh`），前后端一起启停：看页面用 `dev`（自动端口，可以几个分支同时开，但不能登录）；要登录，或要让本地博客首页读到导航数据，用 `dev-5173`，同一时间只能开一个。Paseo 新建的 worktree 会自动装依赖，并复制一份开发数据库。人在手机上时用 `phone`：经 Tailscale 临时转发，手机打开 `http://<本机 Tailscale IP>:4300`，关掉终端就断开，不留配置、不开公网；博客的 `phone` 固定从它的 4301 读导航。

`pnpm start` 用于已构建的服务器运行环境，读取 `.env`。`pnpm dev:server` 读取 `.dev.vars` 和 `.env.local`，使用 Node watch。开发来源默认是 `http://localhost:5173`。验证本地登录时从 `pnpm dev` 打开的地址访问。本地 SQLite 独立于历史 D1。

`pnpm dev:demo` 只启动前端，用 `src/demo/` 里的浏览器内假后端和示例数据，不调用 `/api`。点「登录 → 使用 Xublog 账号登录」可切到只读成员视图，再点「启用编辑」切到站长视图，适合单独改页面。

### 页面

页头依次是搜索、导航、资讯（规划中）和博客外链，窄屏时四个入口单独占一行。

- 首页 `/` 是网页搜索：Google（默认）、Bing、DuckDuckGo 三选一，回车或点「搜索」在当前标签页打开结果。浏览器只记住选中的引擎，查询词不保存。按 `/` 聚焦输入框。
- 搜索框下方：站长看到自己的收藏（按收藏顺序，带私密标记）；访客、成员和访客预览看到「常用站点」，即公开分类里排在前面的 8 个公开站点。
- 导航 `/navigation` 是目录视图：左侧目录与筛选（按 `/` 聚焦，匹配分类名、站点名、介绍、网址，站长视图还匹配备注），右侧按分类展示卡片。旧链接 `/search`、`/#group-<id>`、`/#favorites` 仍然可用。

目录页按身份显示：

- 访客：只看到公开分类里的公开站点，由服务端过滤。
- 成员（`navi:use`）：看到公开及私密分类与站点（只读，不含站长备注与收藏），可在页头「个人配置」弹窗中切到「访客预览」。
- 站长（`navi:manage`）：在成员基础上查看备注、收藏、编辑全站站点配置与数据备份，并可启用编辑模式。私密内容带虚线框和锁标记。卡片右上角的齿轮在悬停时出现，触屏常显。点击齿轮可打开「网站设置」弹窗，修改名称、链接、图标、描述、备注、分类和可见范围，也可删除站点。页头「编辑」进入编辑模式后，可点卡片打开同一弹窗、拖动或用方向键排序、收藏、增删分类。访客预览会隐藏齿轮。
- 站点图标可以按网址自动获取、填图片地址或短文字、上传图片（≤256 KB），加载失败时显示名称首字。网址可省略 `https://`。
- 亮色、暗色、跟随系统主题，四套内置场景壁纸（海滩／宇宙／美女／跑车）与站点名称、图标等均在页头「个人配置」弹窗内统一设置。
- 界面支持简体中文、英文（English）和印尼文（Bahasa Indonesia），通过页头语言菜单即时切换，选择保存在浏览器 `localStorage` 的 `commerce-locale`（默认简体中文，跨标签页同步，不影响表单草稿）。站长录入的分类、站点数据与品牌名原样展示。

新增页面（例如资讯）按 [架构约定第 2、3 节](docs/architecture.md) 在路由表加一项并新建 `src/pages/<名称>/`。

## 后端与博客首页导航

`GET /api/v1/session` 返回可用登录方式和当前身份。`GET /api/v1/navigation` 按身份过滤分类、站点和备注。登录、管理、排序、收藏及备份接口见 [架构与接口约定](docs/architecture.md)。生产写请求的 `Origin` 必须等于 `PUBLIC_ORIGIN`，`ALLOWED_ORIGINS` 可指定额外的跨域读取来源。

Navi 是导航内容的唯一来源。blog 的 `/api/navigation` 验证 blog 自有会话后调用服务端接口：

```text
GET /api/integrations/blog/navigation
```

- 无服务端凭据：只返回公开分类中的公开网站。
- `Authorization: Bearer <BLOG_NAVIGATION_TOKEN>`：返回公开及私密分类／网站。
- 错误凭据返回 401；这个凭据没有 Navi 管理或写入权限。
- 响应不含管理员 `notes`，并禁止缓存。

博客设置 `NAVI_INTERNAL_URL=http://navi:8787` 和 `NAVI_INTEGRATION_TOKEN`，Navi 的 `BLOG_NAVIGATION_TOKEN` 使用同一个值。令牌只写入服务端环境。博客首页的可见范围由博客会话决定。Navi 通过博客 OAuth 统一登录：`navi:use` 授予私密导航只读查看权限，`navi:manage` 授予编辑与管理权限。

本地对接时，博客开发进程设置 `NAVI_INTERNAL_URL=http://127.0.0.1:8787`。生产两个 Compose 通过 `navi-blog-link` 外部网络互通，可用双方一致的 `NAVI_NETWORK` 覆盖名称。博客用 `NAVI_PUBLIC_ORIGIN=https://dh.kazerush.xyz` 解析站内图标路径。

## 连接博客（一键配对与 OAuth 登录）

Navi 仅通过博客（Xublog）登录，前端不提供账号密码表单，凭据只在博客域名输入。新装实例只需配置公开地址（`PUBLIC_ORIGIN`）和信任的博客发行方（`BLOG_OAUTH_ISSUER`，默认 `https://zxublog.com`）即可启动：

1. 启动 Navi 后，访客可正常浏览公开导航，页头登录位置显示「等待在博客后台连接」。
2. 在博客后台「应用」页面开启并连接 Navi（若不在同一容器网络，填写 Navi 的公开域名即可）。
3. 博客向 Navi 的 `/.well-known/xublog-pairing` 发起配对；Navi 只认本地配置的 `BLOG_OAUTH_ISSUER`，主动向博客领取 OAuth 客户端凭据与导航集成令牌，使用 `AUTH_SECRET` 经 HKDF 派生的独立密钥做 AES-256-GCM 加密后写入 SQLite 并**立即生效（无需重启）**。
4. 同机容器部署时，可选配置 `BLOG_OAUTH_INTERNAL_URL=http://xublog:3100`，使配对领取、换令牌、复核身份与撤销授权走 `navi-blog-link` 内网，浏览器授权页仍走公网域名。

- **凭据优先级**：数据库已配对记录 → 环境变量（旧部署升级后无需操作即可照常运行）→ 未连接。更换 `AUTH_SECRET` 导致数据库配对无法解密时，Navi 会安全降级为未配对（或回落到环境变量），不会崩溃，在博客后台重新连接即可。
- **Scope 策略**：常规登录（`/api/v1/auth/blog/start`）只申请 `navi:use`，登录后可查看私密导航（只读）；需要编辑时再点「启用编辑」（`/api/v1/auth/blog/start?scope=manage`）申请 `navi:use navi:manage`。为博客成员开放编辑时，需同时授予「使用导航」和「管理导航」。
- **退出登录**：在 Navi 点「退出登录」会先结束 Navi 会话并撤销当前 OAuth 授权，随后提供「同时退出 Xublog」链接（`<BLOG_OAUTH_ISSUER>/logout?return_to=<PUBLIC_ORIGIN>`）。
- **手工配置备用方式**：若需脱离一键配对（或对接尚未支持配对协议的旧版博客），可向博客 `POST /oauth/register` 手工注册机密客户端（回调地址 `<PUBLIC_ORIGIN>/api/v1/auth/blog/callback`）并在博客后台绑定为第一方客户端，随后将 `BLOG_OAUTH_CLIENT_ID`、`BLOG_OAUTH_CLIENT_SECRET` 与 `BLOG_NAVIGATION_TOKEN`（与博客 `NAVI_INTEGRATION_TOKEN` 一致，至少 32 字符且与 `AUTH_SECRET` 互不相同）写入 `.env` 并重启。
- **紧急密码备用开关**：`AUTH_PASSWORD_LOGIN` 默认为 `false`（关闭），且正常 UI 永不渲染密码表单。仅在紧急运维需要直接调用 `POST /api/v1/auth/login` 时才临时设置 `AUTH_PASSWORD_LOGIN=true` 并填写 `AUTH_USERNAME` 和 `AUTH_PASSWORD`。升级旧数据库时，即使关闭密码登录，首次启动仍可用 `AUTH_USERNAME` 指定原站长用户名以迁移收藏。

本地对接开发博客时，在 `.dev.vars` 或 `.env.local` 设置 `BLOG_OAUTH_ISSUER`（必要时配 `BLOG_OAUTH_INTERNAL_URL`），从 `http://localhost:5173` 访问即可在本地博客后台一键连接。本地博客要用生产构建运行（`npm run build` 后 `node --env-file=.env.local dist/standalone/server.js`，并设 `XUBLOG_SESSION_COOKIE_SECURE=true`）。`vinext dev` 在 workerd 里写不了审计日志，客户端注册和授权会返回 500。浏览器把 `http://localhost` 视为安全上下文，Secure Cookie 在本地可用。

## bero 部署

以下为切换步骤，执行前先检查本地页面与迁移快照。代码在 GitHub 的 `navi-legacy` 仓库维护，不直接在服务器修改源码。

1. 在 bero 的 `/home/docker/navi` 检出审核后的提交，保留上一版运行环境与数据库备份用于回滚。
2. 使用 `docker network create navi-blog-link` 创建共享网络。已有网络可复用。让 Navi 和博客容器 `xublog` 加入该网络。
3. 复制 `.env.example` 到 `.env`。全新安装只需设置 `PUBLIC_ORIGIN`（若博客非 `https://zxublog.com` 再设 `BLOG_OAUTH_ISSUER`，同机容器通信可设 `BLOG_OAUTH_INTERNAL_URL=http://xublog:3100`）；`AUTH_SECRET` 留空时首次启动会自动生成并持久化到 `/app/data/.auth-secret`（权限 `600`），也可在 `.env` 显式提供。已在 `.env` 填写旧 OAuth 与 `BLOG_NAVIGATION_TOKEN` 的部署升级后无需改动。
4. 已有 SQLite 卷先做一致备份，启动时自动按编号迁移。首次从 D1 切换时，按下节将 D1 快照导入新卷。空站可直接初始化。数据库卷挂载到 `/app/data`。
5. 使用 `docker compose up -d --build --wait` 启动。检查 `http://127.0.0.1:8787/healthz`、访客导航及博客集成的可见范围。将 Nginx 指向 Navi 后，用登记的公开域名验证站长登录、私密数据及退出。反代示例见 `deploy/nginx-navi.conf.example`。

容器在 `127.0.0.1:8787` 发布 HTTP，TLS 由 Nginx 终止。生产 Cookie 使用 Secure。常驻容器使用只读根文件系统并移除所有 Linux capabilities。保留卷与迁移 SQL 备份，回滚时使用上一版镜像与对应的数据库快照。

默认后端不信任客户端转发头。部署时确认容器看到的反代地址（例如 `docker network inspect navi-blog-link` 的网关），设置 `TRUST_PROXY=true`、`TRUSTED_PROXY_CIDRS=<反代精确地址>/32`，由 Nginx 覆盖 `X-Real-IP`，确保登录限流按真实 IP 区分。不要填写整个不受控网段，也不要让公众绕过 Nginx 直连后端。

### 资讯雷达配置

- 设置 `NEWS_RADAR_URL` 为 Navi 可达的雷达内网地址，例如 `http://radar:<容器监听端口>`。留空时关闭资讯服务。`NEWS_RADAR_PUBLIC_URL` 可填浏览器能访问的雷达站点地址，用于页面原站和分类链接。
- 雷达也在 Docker 中时，通过叠加文件 `compose.radar.yaml` 让 Navi 加入雷达所在的外部网络：在 `.env` 设置 `COMPOSE_FILE=compose.yaml:compose.radar.yaml` 和 `NEWS_RADAR_NETWORK=<雷达所在网络>`，网络需已存在。单独使用 `compose.yaml` 时不影响原有部署。加入后从 Navi 容器确认可只读访问 `/api/items`、`/api/sources`、`/api/taxonomy`、`/api/stats`，再登录 `/news` 查看同步时间和分类计数。

## 从 Cloudflare D1 迁移数据

从 D1 切换时，使用完整 SQL 的只读导出保留两级可见范围、备注和全部旧表。旧 JSON 的可见范围可能缺失。

```bash
mkdir -p .local-data
pnpm exec wrangler d1 export navigation-db --remote --output .local-data/d1-export.sql
node scripts/import-d1.mjs .local-data/d1-export.sql .local-data/imported.sqlite
```

`--remote` 用于上述只读导出。导入脚本检查两级 `is_public`、数据库完整性和外键，目标已存在时拒绝覆盖。缺少可见范围时中止，避免私密数据变公开。

首次启动前，创建未运行容器和数据卷，再复制确认过的 `imported.sqlite`。容器用户为 `node`（UID 1000）。已有数据卷应先备份，并使用全新卷切换；不要覆盖使用中的数据库。

```bash
docker compose create navi
docker compose run --rm --no-deps --user 0 --cap-add DAC_OVERRIDE --cap-add CHOWN --entrypoint sh \
  -v "$PWD/.local-data/imported.sqlite:/migration/navi.sqlite:ro" navi \
  -c 'test ! -e /app/data/navi.sqlite && cp /migration/navi.sqlite /app/data/navi.sqlite && chmod 600 /app/data/navi.sqlite && chown node:node /app/data/navi.sqlite'
docker compose up -d --build --wait
```

上面的能力仅授予首次复制数据库的一次性容器，用于写入数据卷和设置所有者；常驻服务仍移除全部 Linux capabilities。

迁移按编号记录在 `schema_migrations`。首次升级按 `AUTH_USERNAME` 将旧站长收藏复制到 `owner_favorites`。旧偏好、设备收藏及访问记录保留在 SQLite 中。用升级前后的副本对比分组、站点和收藏计数，并验证匿名接口的可见范围。D1 SQL 与 SQLite 快照含私密内容，保存在忽略目录或受保护备份。本地 SQLite 可通过 `node:sqlite` 的 `backup()` 生成包含 WAL 数据的一致快照。

API v1 导出的 JSON 包含 `version`、`exportDate`、`groups`、`sites` 和 `favorites`。导入在事务内替换导航和收藏，旧 JSON 缺少可见标记的条目按私密处理。站长可在网页恢复不超过 32 MiB 的 JSON 备份。Node 和 Nginx 示例只对 `POST /api/v1/import` 放宽上限，其余写接口仍为 1 MiB。导出文件超过上限时，请在源站另做 SQLite 一致快照，按上文的数据卷迁移步骤恢复。

## 打包代码与本地站点数据

在 WSL 安装 Node.js 24、Git 和 tar，先验证并提交源码，再运行：

```bash
pnpm test
# 提交审核过的源码与 frontend/ 构建产物后：
pnpm package:server
# 可选：指定另一个数据库文件
# pnpm package:server /absolute/path/to/navi.sqlite
```

命令要求所有已跟踪源码没有未提交改动，使用 `git archive HEAD` 收集对应提交的文件，再通过 `node:sqlite` 的 `backup()` 读取本地数据库的一致快照，无需停止服务。输出为 `.local-data/releases/navi-server-<时间戳>-<编号>.tar.gz`；不会覆盖已有包。源码归档拒绝运行时数据、凭据和依赖目录，真实 `.env`、`.dev.vars` 不会进入包；服务器需按 `.env.example` 单独配置凭据。

包中包含 `navi-server/` 源码、`.local-data/imported.sqlite` 和 `release-manifest.json`，SQLite 副本会清理运行时会话。清单记录提交、表计数和快照 SHA-256。快照及归档权限为 `600`。包可能包含私密分类、站点和备注，应作为受保护的服务器迁移文件保存。

将包传到 bero 后，解压进入 `navi-server/`，按上方「bero 部署」设置环境变量和共享网络，再使用「从 Cloudflare D1 迁移数据」中的一次性容器复制命令，把包内 `.local-data/imported.sqlite` 导入全新数据卷。核对清单计数、公开/私密接口后启动；已有卷先备份，不覆盖正在运行的数据库。重复打包会从当前本地数据库生成新快照，包含之后在本地保存的站点改动。

## 结构与验证

```text
src/app/              应用骨架：Providers、路由表、页头页脚
src/pages/            每个路由一个目录（search、navigation、not-found）
src/features/         导航（卡片、目录、编辑器）、搜索与登录会话
src/shared/           接口封装、基础组件、设计令牌、纯函数、站点配置
src/demo/             pnpm dev:demo 的浏览器内假后端
server/               Node HTTP、API 路由、导航与鉴权服务、SQLite
migrations/           SQLite 基线与版本化迁移
scripts/import-d1.mjs 完整 SQL 快照导入（拒绝覆盖）
scripts/package-server.mjs 提交源码与一致数据库快照打包
tests/                API、隐私、图标、迁移回归
frontend/             Vite 构建产物
compose.yaml          bero/本地服务器容器配置
deploy/               Nginx 示例
```

`pnpm test` 运行 Node API、OAuth、SQLite 迁移、共享图标校验、多语言词典与回退逻辑、目录筛选与搜索页卡片逻辑、搜索 URL 编码测试；`pnpm check` 再加类型检查和构建。Docker 在构建阶段生成 `frontend/`，运行镜像启动 Node 服务。私密数据和凭据存放在运行环境。
