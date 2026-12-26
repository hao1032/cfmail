import { previewType } from "../src/preview";
import type { MailQuery, MailScope } from "../src/types";
import PostalMime from "postal-mime";

interface Env {
  DB: D1Database;
  MAIL: R2Bucket;
  ASSETS: Fetcher;
  MAIL_DOMAIN?: string;
}

type MailboxRow = { id: string; local_part: string; address: string; active: number; created_at: string; unread_count?: number; latest_at?: string };
type MessageRow = { id: string; mailbox_id: string; from_address: string; to_address: string; subject: string; received_at: string; unread: number; raw_key: string; body_key: string; size: number; attachment_count?: number };
type AttachmentRow = { id: string; filename: string; content_type: string; size: number; r2_key: string };

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const error = (message: string, status = 400) => json({ error: message }, status);
const id = () => crypto.randomUUID();
const localPartPattern = /^[a-z0-9][a-z0-9._+-]{0,63}$/i;

function mailDomain(request: Request, env: Env) {
  const configured = env.MAIL_DOMAIN?.trim().toLowerCase();
  if (configured) return configured;
  const hostname = new URL(request.url).hostname.toLowerCase();
  return hostname.startsWith("mail.") ? hostname.slice("mail.".length) : "";
}

function mailboxView(row: MailboxRow) {
  return { id: row.id, localPart: row.local_part, address: row.address, active: Boolean(row.active), unreadCount: Number(row.unread_count || 0), latestAt: row.latest_at || "", createdAt: row.created_at };
}

function messageView(row: MessageRow) {
  return {
    id: row.id, mailboxId: row.mailbox_id, from: row.from_address, to: row.to_address,
    subject: row.subject, preview: "", receivedAt: row.received_at,
    unread: Boolean(row.unread), attachmentCount: Number(row.attachment_count || 0),
  };
}

// A mailbox only advances to its newest delivery when the user refreshes it.
// Use the same cutoffs for filtering, paging and bulk updates.
function scopeFilter(scope: MailScope) {
  const { mailboxId, snapshot } = scope;
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)
    || !Object.values(snapshot).every(value => typeof value === "string")) return;
  if (mailboxId !== undefined) {
    if (!mailboxId || typeof mailboxId !== "string" || !Object.hasOwn(snapshot, mailboxId)) return;
    return { sql: "mailbox_id = ? AND received_at <= ?", params: [mailboxId, snapshot[mailboxId]] };
  }
  return { sql: "received_at <= json_extract(?, '$.' || mailbox_id)", params: [JSON.stringify(snapshot)] };
}

async function handleApi(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  if (request.method === "GET" && path[0] === "config" && path.length === 1) {
    const domain = mailDomain(request, env);
    return domain ? json({ domain }) : error("无法从当前主机名读取收件域名", 503);
  }
  if (path[0] === "mailboxes") {
    if (request.method === "GET" && path.length === 1) {
      const mailbox = url.searchParams.get("mailbox");
      const query = env.DB.prepare(`SELECT b.*,
        (SELECT COUNT(*) FROM messages WHERE mailbox_id = b.id AND unread = 1) AS unread_count,
        (SELECT MAX(received_at) FROM messages WHERE mailbox_id = b.id) AS latest_at
        FROM mailboxes b ${mailbox ? "WHERE b.id = ?" : ""} ORDER BY b.created_at DESC`);
      const rows = await (mailbox ? query.bind(mailbox) : query).all<MailboxRow>();
      return json(rows.results.map(mailboxView));
    }
    if (request.method === "POST" && path.length === 1) {
      let body: { localPart?: unknown };
      try { body = await request.json() as { localPart?: unknown }; } catch { return error("请求内容不是有效 JSON"); }
      const localPart = typeof body.localPart === "string" ? body.localPart.trim().toLowerCase() : "";
      const domain = mailDomain(request, env);
      if (!domain || !/^[a-z0-9.-]+$/.test(domain)) return error("请先配置有效的 MAIL_DOMAIN", 503);
      if (!localPartPattern.test(localPart)) return error("地址部分格式无效", 400);
      const mailboxId = id();
      const address = `${localPart}@${domain}`;
      try {
        await env.DB.prepare("INSERT INTO mailboxes (id, local_part, address, active, created_at) VALUES (?, ?, ?, 1, ?)")
          .bind(mailboxId, localPart, address, new Date().toISOString()).run();
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : "";
        return error(message.includes("UNIQUE") ? "这个收件地址已经存在" : "创建地址失败", message.includes("UNIQUE") ? 409 : 500);
      }
      return json({ id: mailboxId, localPart, address, active: true, unreadCount: 0, latestAt: "", createdAt: new Date().toISOString() }, 201);
    }
    if (request.method === "PATCH" && path.length <= 2) {
      const body = await request.json<{ active?: boolean }>().catch(() => null);
      if (typeof body?.active !== "boolean") return error("active 必须是布尔值");
      const value = Number(body.active);
      const result = path[1]
        ? await env.DB.prepare("UPDATE mailboxes SET active = ? WHERE id = ?").bind(value, path[1]).run()
        : await env.DB.prepare("UPDATE mailboxes SET active = ? WHERE active != ?").bind(value, value).run();
      if (path[1] && !result.meta.changes) return error("邮箱地址不存在", 404);
      return new Response(null, { status: 204 });
    }
    return error("不支持的地址操作", 405);
  }

  if (request.method === "POST" && path[0] === "messages" && path[1] === "read-all" && path.length === 2) {
    const body = await request.json<MailScope>().catch(() => null);
    const scope = body && scopeFilter(body);
    if (!scope) return error("无效的邮箱范围");
    await env.DB.prepare(`UPDATE messages SET unread = 0 WHERE unread = 1 AND ${scope.sql}`).bind(...scope.params).run();
    return new Response(null, { status: 204 });
  }

  if (path[0] === "messages" && path.length === 1 && (request.method === "GET" || request.method === "POST")) {
    const where: string[] = [];
    const params: Array<string | number> = [];
    const limit = 30;
    const legacy = request.method === "GET";
    const query = legacy ? null : await request.json<MailQuery>().catch(() => null);
    if (legacy) {
      const mailbox = url.searchParams.get("mailbox");
      if (mailbox) { where.push("mailbox_id = ?"); params.push(mailbox); }
    } else {
      const scope = query && scopeFilter(query);
      if (!scope) return error("无效的邮箱范围");
      where.push(scope.sql);
      params.push(...scope.params);
    }
    if (query?.unread || url.searchParams.get("unread") === "true") where.push("unread = 1");
    const search = String(query?.search || url.searchParams.get("q") || "").trim().slice(0, 200);
    if (search) {
      where.push("(from_address LIKE ? ESCAPE '!' OR to_address LIKE ? ESCAPE '!' OR subject LIKE ? ESCAPE '!')");
      const needle = '%' + search.replace(/[!%_]/g, "!$&") + '%';
      params.push(needle, needle, needle);
    }
    if (query?.before) {
      if (!Array.isArray(query.before) || query.before.length !== 2 || !query.before.every(x => typeof x === "string")) return error("分页参数无效");
      where.push("(received_at, id) < (?, ?)");
      params.push(...query.before);
    }
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const page = Math.max(1, Math.min(10_000, Math.floor(Number(url.searchParams.get("page")) || 1)));
    const rows = await env.DB.prepare(`SELECT m.*,
      (SELECT COUNT(*) FROM attachments a WHERE a.message_id = m.id) AS attachment_count
      ${legacy ? ", COUNT(*) OVER() AS result_total" : ""}
      FROM messages m ${clause} ORDER BY received_at DESC, id DESC LIMIT ? OFFSET ?`)
      .bind(...params, limit + 1, legacy ? (page - 1) * limit : 0).all<MessageRow & { result_total?: number }>();
    return json({ items: rows.results.slice(0, limit).map(messageView), hasMore: rows.results.length > limit,
      total: legacy ? rows.results[0]?.result_total || 0 : undefined });
  }

  if (path[0] === "messages" && path[1]) {
    const messageId = path[1];
    if (request.method === "GET" && path.length === 2) {
      const result = await env.DB.prepare(`SELECT m.*, a.id AS attachment_id, a.filename AS attachment_filename,
        a.content_type AS attachment_content_type, a.size AS attachment_size
        FROM messages m LEFT JOIN attachments a ON a.message_id = m.id
        WHERE m.id = ? ORDER BY a.filename`).bind(messageId).all<MessageRow & {
          attachment_id: string | null; attachment_filename: string | null;
          attachment_content_type: string | null; attachment_size: number | null;
        }>();
      const row = result.results[0];
      if (!row) return error("邮件不存在", 404);
      const bodyObject = await env.MAIL.get(row.body_key);
      if (!bodyObject) return error("邮件正文暂时不可用", 500);
      const body = await bodyObject.json<{ text: string; html: string }>();
      const preview = (body.text || body.html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 140);
      const attachments = result.results.filter((item) => item.attachment_id).map((item) => ({
        id: item.attachment_id!, filename: item.attachment_filename!,
        contentType: item.attachment_content_type || "application/octet-stream", size: item.attachment_size || 0,
      }));
      return json({ ...messageView({ ...row, attachment_count: attachments.length }), preview, text: body.text, html: body.html, attachments });
    }
    if (request.method === "PATCH" && path.length === 2) {
      let body: { read?: unknown };
      try { body = await request.json() as { read?: unknown }; } catch { return error("请求内容不是有效 JSON"); }
      if (typeof body.read !== "boolean") return error("read 必须是布尔值");
      const result = await env.DB.prepare("UPDATE messages SET unread = ? WHERE id = ?").bind(body.read ? 0 : 1, messageId).run();
      return result.meta.changes ? new Response(null, { status: 204 }) : error("邮件不存在", 404);
    }
    if (request.method === "DELETE" && path.length === 2) {
      const rows = await env.DB.prepare(`SELECT m.raw_key, m.body_key, a.r2_key
        FROM messages m LEFT JOIN attachments a ON a.message_id = m.id WHERE m.id = ?`).bind(messageId)
        .all<{ raw_key: string; body_key: string; r2_key: string | null }>();
      const row = rows.results[0];
      if (!row) return error("邮件不存在", 404);
      // attachments.message_id has ON DELETE CASCADE.
      await env.DB.prepare("DELETE FROM messages WHERE id = ?").bind(messageId).run();
      await env.MAIL.delete([...new Set(rows.results.flatMap((item) => [item.raw_key, item.body_key, item.r2_key].filter((key): key is string => Boolean(key))))]);
      return new Response(null, { status: 204 });
    }
    if (request.method === "GET" && path.length === 4 && path[2] === "attachments") {
      const attachment = await env.DB.prepare("SELECT filename, content_type, r2_key FROM attachments WHERE id = ? AND message_id = ?").bind(path[3], messageId).first<AttachmentRow>();
      if (!attachment) return error("附件不存在", 404);
      const object = await env.MAIL.get(attachment.r2_key);
      if (!object) return error("附件暂时不可用", 404);
      const inline = url.searchParams.get("inline") === "1" && previewType(attachment.content_type);
      return new Response(object.body, { headers: {
        "content-type": inline || "application/octet-stream",
        "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(attachment.filename.replace(/[\r\n"\\]/g, "_").slice(0, 180) || "attachment")}`,
        "content-length": String(object.size),
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "cache-control": "private, no-store",
      } });
    }
  }
  return error("接口不存在", 404);
}

function secureAsset(response: Response) {
  const headers = new Headers(response.headers);
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "no-referrer");
  headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
  headers.set("content-security-policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-src 'self' data: blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function bytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (typeof value === "string") return new TextEncoder().encode(value);
  return new Uint8Array();
}

function addressOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "address" in value) return String((value as { address: unknown }).address || "");
  return "";
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try { return await handleApi(request, env); }
      catch (cause) {
        console.error("API request failed", cause instanceof Error ? cause.message : "unknown error");
        return error("服务暂时不可用", 500);
      }
    }
    return secureAsset(await env.ASSETS.fetch(request));
  },

  async email(message: ForwardableEmailMessage, env: Env): Promise<void> {
    const recipient = message.to.trim().toLowerCase();
    const mailbox = await env.DB.prepare("SELECT id FROM mailboxes WHERE address = ? AND active = 1").bind(recipient).first<{ id: string }>();
    if (!mailbox) {
      message.setReject("Unknown or disabled recipient");
      return;
    }
    const messageId = id();
    const rawKey = `raw/${messageId}.eml`;
    const bodyKey = `body/${messageId}.json`;
    const attachmentKeys: string[] = [];
    try {
      const raw = await new Response(message.raw).arrayBuffer();
      const parsed = await PostalMime.parse(raw);
      const text = parsed.text || "";
      const html = typeof parsed.html === "string" ? parsed.html : "";
      const attachmentData = parsed.attachments || [];
      await env.MAIL.put(rawKey, raw, { httpMetadata: { contentType: "message/rfc822" } });
      await env.MAIL.put(bodyKey, JSON.stringify({ text, html }), { httpMetadata: { contentType: "application/json; charset=utf-8" } });
      const attachmentRows: D1PreparedStatement[] = [];
      for (const item of attachmentData) {
        const attachmentId = id();
        const attachmentKey = `attachments/${messageId}/${attachmentId}`;
        const content = bytes(item.content);
        const filename = String(item.filename || "attachment");
        const contentType = String(item.mimeType || "application/octet-stream");
        await env.MAIL.put(attachmentKey, content, { httpMetadata: { contentType } });
        attachmentKeys.push(attachmentKey);
        attachmentRows.push(env.DB.prepare("INSERT INTO attachments (id, message_id, filename, content_type, size, r2_key) VALUES (?, ?, ?, ?, ?, ?)")
          .bind(attachmentId, messageId, filename, contentType, content.byteLength, attachmentKey));
      }
      const sender = addressOf(parsed.from) || message.from;
      const subject = String(parsed.subject || message.headers.get("subject") || "").slice(0, 998);
      const receivedAt = new Date().toISOString();
      const statements = [
        env.DB.prepare("INSERT INTO messages (id, mailbox_id, from_address, to_address, subject, received_at, header_message_id, unread, raw_key, body_key, size) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)")
          .bind(messageId, mailbox.id, sender, recipient, subject, receivedAt, message.headers.get("message-id"), rawKey, bodyKey, message.rawSize),
        ...attachmentRows,
      ];
      await env.DB.batch(statements);
    } catch (cause) {
      await env.MAIL.delete([rawKey, bodyKey, ...attachmentKeys]).catch(() => undefined);
      console.error("Inbound email storage failed", cause instanceof Error ? cause.message : "unknown error");
      throw cause;
    }
  },
} satisfies ExportedHandler<Env>;
