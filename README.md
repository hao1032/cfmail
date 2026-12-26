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

cfmail 参考 [RssReader](https://github.com/hao1032/RssReader) 使用 Cloudflare Workers Builds 连接 GitHub。Cloudflare 管理构建授权，D1 和 R2 由 Wrangler 按配置自动创建。GitHub 仓库不需要 `CF_API_TOKEN`、`CF_ACCOUNT_ID`、`MAIL_DOMAIN` 或 `ACCESS_READY` Secrets/Variables。

### 部署前确认

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/)，选择将部署 cfmail 的账户和根域名。根域名状态需要是 Active。
2. 在 DNS → Records 检查 MX。若 MX 指向 Gmail、Google Workspace、Microsoft 365 或其他邮件服务，先决定是否迁移收件。Email Routing onboarding 会调整根域名邮件相关 DNS，不能直接覆盖仍在使用的邮件服务。
3. 后台网址会是 `mail.<根域名>`，收件地址会是 `<地址>@<根域名>`。检查 `mail.<根域名>` 是否已用于其他服务。

### 连接 GitHub 并自动部署

1. Cloudflare Dashboard → Workers & Pages → Create application → Workers → Connect to Git。
2. 首次使用时安装并授权 Cloudflare Workers & Pages GitHub App。仓库权限只勾选 `hao1032/cfmail`，然后选择它的 `main` 分支。
3. Build settings 填入以下值。

   | 设置 | 值 |
   | --- | --- |
   | Root directory | `/` |
   | Build command | 留空 |
   | Deploy command | `npm run deploy:cloudflare` |
   | Production branch | `main` |

4. 保存并启动第一次构建。无需在 GitHub Settings 添加 Cloudflare Secret 或 Variable。
5. 在 Workers & Pages → `cfmail` → Settings → Builds 确认仓库是 `hao1032/cfmail`、生产分支是 `main`。建议关闭 Preview Builds，避免临时分支创建额外的预览 Worker 和资源。

Wrangler 配置中的 D1 保留数据库名但不写 `database_id`，R2 binding 不写 `bucket_name`。Cloudflare 会在 Workers Builds 部署时创建它们。Build command 留空，由 `deploy:cloudflare` 统一完成前端构建、Worker 部署和远端 D1 migrations，避免重复构建。[Workers Builds 连接 Git](https://developers.cloudflare.com/workers/ci-cd/builds/) · [自动创建 D1/R2 等资源](https://developers.cloudflare.com/workers/wrangler/configuration/#automatic-provisioning)

### 配置 Access 邮箱验证码

建议在连接自定义域名之前配置 Access。这样 `mail.<根域名>` 首次对外开放时已有登录保护。

1. Cloudflare Dashboard → Zero Trust → Integrations → Identity providers → Add new identity provider → One-time PIN → Save。新建的 Zero Trust 组织可能默认只有 Cloudflare 登录方式，需要显式添加 One-time PIN。
2. Zero Trust → Access controls → Applications → Create new application → Self-hosted and private → Add public hostname。
3. Domain 选择根域名，Hostname 填 `mail`。如果界面要求完整主机名，填写 `mail.example.com`。
4. 新建 Allow policy。Include 选择 Emails，填你实际用于登录的完整邮箱地址。只允许这个地址，不要用整个邮箱域名。
5. 允许 One-time PIN 登录，并将应用 Session Duration 设为一个月。若 policy 单独指定了 Session Duration，也设为一个月或选择跟随应用。
6. 保存后确认应用 Enabled、Host 是 `mail.example.com`，Allow policy 只包含你的登录邮箱。

验证码发到 Allow policy 允许的邮箱。登录后台不需要 Cloudflare 账号。[One-time PIN 配置](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/) · [Access 自托管应用](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) · [会话时长](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/session-management/)

### 绑定后台域名

1. 等第一次 Workers Builds 成功，在 Cloudflare Dashboard → Workers & Pages → `cfmail` → Settings → Domains & Routes → Add → Custom Domain。
2. 输入 `mail.example.com` 并添加。Cloudflare 会自动创建 DNS 记录并申请证书。
3. 回到 Access → Applications，确认应用 Hostname 和 Worker Custom Domain 完全一致。

不要启用 `workers.dev` 作为公开备用入口。项目里的 `workers_dev` 保持 `false`，后台只通过受 Access 保护的自定义域名访问。

### 启用收件并建立 catch-all

1. Cloudflare Dashboard → Compute → Email Service → Email Routing，选择根域名并选 Onboard Domain。
2. 检查 Cloudflare 将添加的 MX、SPF 和 DKIM 记录。确认原有收件服务已准备迁移后再完成 onboarding。
3. 等 Email Routing 页面显示根域名已配置。
4. Email Routing → Routing Rules → Create address。选择 Catch-all，动作选 Send to a Worker，目标选择 `cfmail`，保存并确认规则为 Active。
5. 不用配置 GitHub 变量。前端访问 `mail.<根域名>` 时，Worker 会从访问主机名推导根域名。邮件 catch-all 在 Dashboard 中绑定一次。

### 确认部署完成

1. 在 GitHub 仓库的 `main` 最新 commit 打开 Checks，确认 Cloudflare Workers Builds 检查成功。也可以在 Cloudflare Dashboard → Workers & Pages → `cfmail` → Deployments 查看最新部署为 Active。
2. Workers & Pages → `cfmail` → Settings → Domains & Routes 应显示 Custom Domain `mail.example.com`。
3. D1 页面应出现 `cfmail-db`，并含 `mailboxes`、`messages`、`attachments` 三张表。它们由自动 provisioning 和 migration 创建。
4. R2 页面应出现 Cloudflare 为 `cfmail` Worker 创建的 bucket。应用通过私有 Worker binding 访问它，不要开启公开 `r2.dev` URL。
5. 浏览器打开 `https://mail.example.com`。先看到 Access 登录页，输入 Allow policy 中的邮箱并用验证码登录，成功后应显示收件台。
6. 点“我的地址”旁边的 `+` 建一个临时地址，例如 `check`。从另一个邮箱发信到 `check@example.com`。收件台刷新后应出现邮件。再发一封带附件的测试邮件并验证正文、附件下载。
7. Email Routing → Routing Rules 应显示 Active catch-all，动作目标为 `cfmail`。之后新建的 UI 地址会自动由 catch-all 交给 Worker，Worker 只接受 D1 中已创建且未暂停的地址。

### 常见失败

- GitHub 仓库没有出现在 Cloudflare 的 repository picker 中时，检查 GitHub 上 Cloudflare Workers & Pages App 是否已安装到 `hao1032` 账户，并授权了 `cfmail` 仓库。
- Build 失败并报告 Worker 名称不匹配时，确认 Cloudflare 项目名与 `wrangler.jsonc` 中的 `name` 一样是 `cfmail`。
- migration 失败时，先确认第一次 `wrangler deploy` 已成功自动创建 D1，然后在 Builds 页面 Retry。若 D1 页面没有 `cfmail-db`，检查构建日志里的 D1 provisioning 错误。
- Email Routing onboarding 提示已有非 Cloudflare MX 时，根域名仍可能由其他邮件服务收件。不要直接删除 MX，先完成迁移决定。
- 邮件未到达时，检查 Email Routing 域名已启用、catch-all Active 且目标为 `cfmail`。Worker 对尚未在后台创建或已暂停的地址会拒收。
- 访问时没有 Access 登录页时，不要继续输入邮件内容。检查 Access 应用 Hostname 精确为 `mail.<根域名>`，且 Worker 的 `workers.dev` 仍关闭。
- 验证码收不到时，检查 One-time PIN 已加入 Identity providers，并确认输入的邮箱完整匹配 Allow policy。

### 本机手动部署

本机运行时先执行 `npx wrangler login`，浏览器完成 Cloudflare 授权后运行：

```sh
npm run deploy:cloudflare
```

本机部署会创建远端 D1/R2 并运行 migration。线上 Custom Domain、Access 和 Email Routing catch-all 仍按上面的 Dashboard 步骤配置。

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
| `npm run deploy:cloudflare` | 构建、部署 Worker、自动创建资源并应用远端 D1 migrations |
