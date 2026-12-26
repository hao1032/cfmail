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

### 部署前先检查域名

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/)，选择目标账户和根域名。确认域名状态为 Active，且该域名确实位于准备部署 Worker 的同一账户。
2. 打开该域名的 DNS → Records，检查现有 MX 记录。如果 MX 指向 Gmail、Google Workspace、Microsoft 365 或其他服务，先停止并确认要不要把该域名的收件切到 Cloudflare Email Routing。启用 Email Routing 会调整根域名的 MX 和邮件相关 TXT 记录，可能影响原有收件。
3. 下面步骤默认邮件地址使用根域名，例如 `orders@example.com`，后台网址使用 `mail.example.com`。把 `example.com` 替换成你的根域名。
4. 检查 DNS 中是否已经存在 `mail.example.com` 的 CNAME 或其他业务记录。Worker Custom Domain 会自动管理这个主机名的 DNS 和证书。若它已用于其他服务，先处理冲突再继续。

### 创建 GitHub 部署 Token

GitHub Actions 需要一个 Cloudflare API Token 才能自动创建 D1/R2 并部署 Worker。该 Token 只供这个仓库的自动部署使用。

1. 在 Cloudflare Dashboard 右上角打开头像菜单，进入 My Profile → API Tokens → Create Token → Create Custom Token。
2. Token name 填 `cfmail-deploy`。
3. 在 Permissions 中加入以下权限。

   | Resource | Permission | 用途 |
   | --- | --- | --- |
   | Account | Workers Scripts · Edit | 部署 Worker |
   | Account | D1 · Edit | 查找和创建 D1 数据库、执行 migration |
   | Account | Workers R2 Storage · Edit | 查找和创建邮件 R2 bucket |
   | Zone | Zone · Read | 查找已激活的根域名 |
   | Zone | Workers Routes · Edit | 将 `mail.<域名>` 绑定到 Worker Custom Domain |
   | Zone | Email Routing Rules · Edit | 由 Wrangler 管理 Worker 收件规则 |

4. Account Resources 只选择目标 Cloudflare 账户。Zone Resources 尽量只选目标域名所在的 Zone。
5. Continue to summary，检查权限和资源范围，再选择 Create Token。复制生成的 Token 并暂存到密码管理器。Cloudflare 只在创建时显示完整 Token。

若权限选择页面的名称略有差异，可在权限列表中搜索表格中的英文名称。Cloudflare API Token 是秘密值，不要放进仓库文件、README 或聊天记录。[Token 权限说明](https://developers.cloudflare.com/fundamentals/api/reference/permissions/)

### 配置 Access 邮箱验证码登录

先配置 Access，再首次部署应用。这样 `mail.<域名>` 第一次对外可访问时已经有登录保护。

1. Cloudflare Dashboard → Zero Trust → Integrations → Identity providers → Add new identity provider → One-time PIN → Save。新建的 Zero Trust 组织可能默认只有 Cloudflare 登录方式，需要显式添加 One-time PIN。
2. Zero Trust → Access controls → Applications → Create new application → Self-hosted and private → Add public hostname。
3. Domain 选择目标根域名，Hostname 填 `mail`。如果界面要求完整主机名，填写 `mail.example.com`。
4. 新建一个 Allow policy。Include 选择 Emails，填写你实际用于登录的邮箱完整地址。不要用 Email domain 规则放行整个邮箱域。
5. 选择 One-time PIN 作为应用允许的登录方式。将应用 Session Duration 设为一个月。若 Allow policy 有单独的 Session Duration，也设为一个月或选择跟随应用会话。
6. 保存后回到 Applications 列表，确认应用为 Enabled，Hostname 是 `mail.example.com`，且存在只包含你登录邮箱的 Allow policy。

验证码发到 Allow policy 允许的邮箱。输入验证码后访问后台不需要 Cloudflare 账号。[One-time PIN 配置说明](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/) · [Self-hosted Access 应用配置](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) · [会话时长说明](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/session-management/)

### 启用 Email Routing

1. Cloudflare Dashboard → Compute → Email Service → Email Routing，选择根域名并选择 Onboard Domain。
2. 检查 Cloudflare 将添加的 MX、SPF 和 DKIM 记录。确认这些变更符合你对现有邮件服务的安排，再完成启用。
3. 等待页面显示域名已配置。Cloudflare DNS 通常几分钟生效，全球传播在少数情况下可能需要更久。
4. 在 Email Routing → Routing Rules 检查是否已有启用的 catch-all。若它目前转发到其他地方，先确认是否要改由 cfmail 接收。首次 Worker 部署会按 Wrangler 配置建立 `*@example.com` 到 Worker 的 catch-all 规则。发生规则冲突时，GitHub Actions 会停止并在日志报告，先检查现有规则再处理。

### 设置 GitHub Actions

1. 打开 GitHub 仓库 `hao1032/cfmail` → Settings → Secrets and variables → Actions。
2. 在 Secrets 标签选择 New repository secret。Name 填 `CF_API_TOKEN`，Secret 填刚创建并复制的 Cloudflare Token，然后保存。
3. 在 Variables 标签选择 New repository variable。Name 填 `CF_ACCOUNT_ID`，Value 填 Cloudflare Dashboard 的 Account ID。可在账户 Overview 页复制 Account ID。它不是密码，所以放在 Variable 即可。
4. 如果该 Cloudflare 账户只有一个 Active Zone，不需要设置 `MAIL_DOMAIN`。初始化脚本会自动使用它。如果有多个 Active Zone，在 Variables 中增加 `MAIL_DOMAIN`，值填目标根域名，例如 `example.com`。
5. 不需要设置 `ACCESS_READY`，也不需要把登录邮箱配置成 GitHub Secret。登录邮箱只填在 Access Allow policy 中。

### 首次部署

1. 确认前面的 Access 应用和 Email Routing 域名都已就绪。
2. 在 GitHub 打开 Actions → Deploy cfmail → Run workflow，Branch 选择 `main` 后运行。也可以直接 push 到 `main`，push 会自动触发同一个工作流。
3. 打开这次 workflow run，确认以下步骤都是绿色勾号。
   - `npm ci` 安装依赖。
   - `Create or reconcile Cloudflare resources` 自动创建或复用 D1 `cfmail-db` 和 R2 `cfmail-mail`，并把域名、D1 ID、Worker Custom Domain 和 Email Routing 地址写入本次部署配置。
   - `Apply remote D1 migrations` 应用数据库表结构。
   - `Build and deploy Worker` 构建并部署 Worker 和静态界面。
4. 在 Cloudflare Dashboard → Workers & Pages 确认出现 `cfmail`，进入 Settings → Domains & Routes 确认 `mail.example.com` 已列为 Custom Domain。Worker Custom Domain 会自动创建相应 DNS 记录并申请证书。在 D1 确认 `cfmail-db` 中存在 `mailboxes`、`messages`、`attachments` 三张表。在 R2 确认存在 `cfmail-mail` bucket。
5. 在浏览器打开 `https://mail.example.com`。正确状态是先看到 Cloudflare Access 登录页。输入 Allow policy 允许的邮箱，收取一次性验证码并登录后，应进入收件台。
6. 在收件台点地址旁边的 `+` 创建测试地址，例如 `check`。从另一个可用邮箱向 `check@example.com` 发一封测试邮件。刷新收件台，确认邮件正文和发件信息可显示。有附件时也测试附件下载。
7. 在 Cloudflare Email Routing → Routing Rules 确认 Worker catch-all 规则处于 Active，目标为 `cfmail`。规则由 Wrangler 管理，后续不要在 Dashboard 手工改它。

### 失败时怎么查

- `Create or reconcile Cloudflare resources` 出现 401 或 403 时，检查 Token 是否复制完整、是否过期，以及 Account/Zone Resources 范围是否正确。按报错补齐缺少的权限，不要直接改用 Global API Key。
- 日志提示发现多个活动域名时，在 GitHub Variables 增加 `MAIL_DOMAIN`，填写目标根域名后重新运行 workflow。
- Email Routing 提示已有非 Cloudflare MX 时，说明根域名可能仍由另一个服务收件。不要直接删除 MX，先确认原有邮件是否需要迁移。
- Worker 部署成功但访问显示 404 时，先确认 GitHub run 中 `Build and deploy Worker` 为绿色，再检查 Worker 的 Settings → Domains & Routes 是否有 `mail.<域名>` Custom Domain，以及域名是否为 Active。
- 页面没有 Access 登录界面时，先别输入邮件或附件。检查 Access 应用的 Hostname 是否精确为 `mail.<域名>`、应用是否 Enabled，以及 `workers_dev` 是否仍为 `false`。
- 验证码没收到时，检查输入邮箱是否精确匹配 Allow policy，且 One-time PIN 已加入 Access Identity providers 并被该应用允许。
- 收件测试失败时，检查 Email Routing 域名状态、MX 记录、catch-all 是否 Active，以及目标是否为 `cfmail`。再检查 Worker 日志和 D1 是否出现测试地址与邮件记录。

### 本机手动部署

将 `CF_API_TOKEN` 和 `CF_ACCOUNT_ID` 放入当前 Shell 环境后运行。不要把 Token 写入 `.dev.vars` 或提交到 Git。若账户有多个活动域名，再设置 `MAIL_DOMAIN`：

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
