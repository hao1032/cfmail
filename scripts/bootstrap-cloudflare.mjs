import { readFile, writeFile } from "node:fs/promises";

const accountId = process.env.CF_ACCOUNT_ID;
const token = process.env.CF_API_TOKEN || process.env.CLOUDFLARE_API_TOKEN;
const domain = (process.env.MAIL_DOMAIN || "").trim().toLowerCase();

if (!accountId || !token || !domain) {
  throw new Error("需要设置 CF_ACCOUNT_ID、CF_API_TOKEN 和 MAIL_DOMAIN。MAIL_DOMAIN 需为已接入 Cloudflare DNS 的域名。");
}
if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) {
  throw new Error(`MAIL_DOMAIN 看起来不是有效域名：${domain}`);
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
config.routes = [{ pattern: `inbox.${domain}/*`, zone_name: domain }];
config.addresses = [`*@${domain}`];
config.d1_databases = config.d1_databases.map((binding) =>
  binding.database_name === "cfmail-db" ? { ...binding, database_id: database.uuid } : binding,
);
await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`);
console.log(`Cloudflare 资源已就绪：D1 cfmail-db (${database.uuid})、R2 cfmail-mail。`);
console.log(`已配置 Worker 路由 inbox.${domain}/* 和收件 catch-all *@${domain}。`);
