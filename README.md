# 收件台

一个个人使用的 Cloudflare 收件后台。前端使用 TypeScript、Vite 和 Pure.css，原型与正式版共用同一套界面和 `MailRepository` 接口。

## 本地原型

```sh
npm install
npm run dev
```

打开 Vite 输出的本地地址即可体验演示收件箱。演示数据只保存在当前页面运行期间。开发时加 `?live=1` 可连接本地 Worker API。

本地运行 API 需要配置 D1 与 R2。复制 `.dev.vars.example` 为 `.dev.vars`，填入开发域名，再执行：

```sh
npm run db:local
npm run build
npm run worker:dev
```

Worker 在 `http://127.0.0.1:8787` 提供 API。Email Worker 的实际收件事件由 Cloudflare Email Routing 触发，不能通过普通浏览器请求模拟。

## Cloudflare 部署

### 第一次部署

1. 在 Cloudflare DNS 中确认域名已接入。先检查是否已有 MX 记录或其他邮件服务。Email Routing 的启用过程可能需要调整 MX/SPF 记录，避免覆盖现有收件服务。
2. 在 Cloudflare Zero Trust 中创建 Self-hosted Access 应用，域名设为 `mail.<你的域名>`，登录方式启用 One-time PIN，并通过 Allow policy 只允许你的登录邮箱。将应用 Session Duration 设为一个月，并确认 Allow policy 没有另设更短的 Session Duration。后台用邮箱验证码登录，不需要 Cloudflare 账号。
3. 在 Cloudflare Email Routing 中为该域名启用收件。首次配置按 Cloudflare 页面提示检查 DNS。GitHub Actions 部署时 Wrangler 会依据配置管理 `*@<你的域名>` catch-all 并将邮件送入 Worker。
4. 在 GitHub 仓库 Settings → Secrets and variables → Actions 配置 Secret `CF_API_TOKEN` 和 Variable `CF_ACCOUNT_ID`。账户 ID 不是凭据，可以放在 Variable。若 Cloudflare 账户只有一个活动域名，`MAIL_DOMAIN` 会自动识别。账户有多个活动域名时，再添加 Variable `MAIL_DOMAIN` 指定收件域名。
5. 确认 `mail.<你的域名>` 的 Access 应用与 Allow policy 已生效，再推送到 `main`，或在 Actions 手动运行 `Deploy cfmail`。工作流会自动确保 D1 `cfmail-db` 和 R2 `cfmail-mail` 存在，写入域名、D1 ID、Worker 路由和邮件 catch-all 配置，应用远端 migration，再构建并部署。

先设置 Access 再部署即可，不需要额外的 `ACCESS_READY` 变量。GitHub Actions 需要一个 Cloudflare API Token 来自动创建 D1/R2 并部署。也可以改用 Cloudflare Workers Builds 的 GitHub 集成，由 Cloudflare 管理构建凭据。

### 本机手动部署

设置 `CF_API_TOKEN`、`CF_ACCOUNT_ID` 环境变量后运行。若账户有多个活动域名，再设置 `MAIL_DOMAIN`：

```sh
npm run cloudflare:bootstrap
npm run db:remote
npm run deploy
```

bootstrap 可重复运行，会自动创建缺少的 D1 和 R2 资源，并更新本机 `wrangler.jsonc`。域名 Email Routing 的 DNS 启用和 Access 登录邮箱策略仍需在 Cloudflare 控制台完成。

Email Routing 需要域名使用 Cloudflare DNS。收件 Worker 将未知或暂停地址拒收。原始邮件、提取后的正文和附件对象存入 R2，索引和状态存入 D1。删除邮件会移除对应 R2 对象和 D1 记录。投递端重试可能造成重复邮件，带 Message-ID 的情况目前不做强去重，避免误删合法邮件。

## 现有能力

- 单域名下创建多个地址，并可暂停或恢复收件。
- 邮件列表、按发件人/收件地址/主题搜索、未读筛选、已读状态和删除。
- 文本和 HTML 正文展示，附件受保护下载。HTML 邮件放在 sandbox iframe 中，并限制外部资源。
- API 与后台同源，不实现发送、回复、转发或多用户管理。

## 命令

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动演示原型 |
| `npm run typecheck` | TypeScript 检查 |
| `npm run build` | 检查并构建静态资源 |
| `npm run worker:dev` | 启动本地 Cloudflare Worker |
| `npm run db:local` | 应用本地 D1 migration |
| `npm run db:remote` | 应用远端 D1 migration |
| `npm run deploy` | 构建并部署 Worker |
| `npm run cloudflare:bootstrap` | 自动创建或复用 Cloudflare D1/R2，并配置 Wrangler |
