import { readFile, writeFile } from "node:fs/promises";

const accountId = process.env.CF_ACCOUNT_ID;
const token = process.env.CF_API_TOKEN || process.env.CLOUDFLARE_API_TOKEN;
let domain = (process.env.MAIL_DOMAIN || "").trim().toLowerCase();

if (!accountId || !token) {
  throw new Error("需要设置 CF_ACCOUNT_ID 和 CF_API_TOKEN。MAIL_DOMAIN 可省略，账户只有一个活动域名时会自动识别。");
}

const apiBase = `https://api.cloudflare.com/client/v4/accounts/${accountId}`;
async function api(path, options = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.success === false) {
    const detail = (body.errors || []).map((item) => item.message).join("; ") || response.statusText;
    throw new Error(`Cloudflare API ${options.method || "GET"} ${path} 失败：${detail}`);
  }
  return body.result;
}

const zoneResponse = await fetch(`https://api.cloudflare.com/client/v4/zones?account.id=${encodeURIComponent(accountId)}&status=active&per_page=100`, {
  headers: { Authorization: `Bearer ${token}` },
});
const zoneBody = await zoneResponse.json().catch(() => ({}));
if (!zoneResponse.ok || zoneBody.success === false) {
  const detail = (zoneBody.errors || []).map((item) => item.message).join("; ") || zoneResponse.statusText;
  throw new Error(`读取 Cloudflare 域名失败：${detail}`);
}
const zones = (zoneBody.result || []).map((zone) => zone.name.toLowerCase());
if (!domain) {
  if (zones.length === 1) domain = zones[0];
  else if (zones.length === 0) throw new Error("此账户没有活动域名，请先将域名接入 Cloudflare DNS。");
  else throw new Error(`发现多个活动域名（${zones.join("、")}），请设置 MAIL_DOMAIN 指定收件域名。`);
}
if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) {
  throw new Error(`MAIL_DOMAIN 看起来不是有效域名：${domain}`);
}
if (!zones.includes(domain)) throw new Error(`域名 ${domain} 不在当前 Cloudflare 账户的活动域名中。`);

async function ensureD1(name) {
  const databases = await api("/d1/database?per_page=100");
  const existing = databases.find((item) => item.name === name);
  if (existing) return existing;
  try {
    return await api("/d1/database", { method: "POST", body: JSON.stringify({ name }) });
  } catch (error) {
    // A concurrent bootstrap may create the same resource. Re-list before failing.
    const retry = (await api("/d1/database?per_page=100")).find((item) => item.name === name);
    if (retry) return retry;
    throw error;
  }
}

async function ensureR2(name) {
  const buckets = await api("/r2/buckets?per_page=100");
  if (buckets.buckets?.some((item) => item.name === name)) return;
  try {
    await api("/r2/buckets", { method: "POST", body: JSON.stringify({ name }) });
  } catch (error) {
    const retry = await api("/r2/buckets?per_page=100");
    if (retry.buckets?.some((item) => item.name === name)) return;
    throw error;
  }
}

const database = await ensureD1("cfmail-db");
await ensureR2("cfmail-mail");
const configPath = new URL("../wrangler.jsonc", import.meta.url);
const config = JSON.parse(await readFile(configPath, "utf8"));
config.vars = { ...config.vars, MAIL_DOMAIN: domain };
config.routes = [{ pattern: `mail.${domain}`, custom_domain: true }];
config.addresses = [`*@${domain}`];
config.d1_databases = config.d1_databases.map((binding) =>
  binding.database_name === "cfmail-db" ? { ...binding, database_id: database.uuid } : binding,
);
await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`);
console.log(`Cloudflare 资源已就绪：D1 cfmail-db (${database.uuid})、R2 cfmail-mail。`);
console.log(`已配置 Worker Custom Domain mail.${domain} 和收件 catch-all *@${domain}。`);
