import PostalMime from "postal-mime";

interface Env {
  DB: D1Database;
  MAIL: R2Bucket;
  ASSETS: Fetcher;
  MAIL_DOMAIN?: string;
}

type MailboxRow = { id: string; local_part: string; address: string; active: number; created_at: string; unread_count?: number };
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
  return { id: row.id, localPart: row.local_part, address: row.address, active: Boolean(row.active), unreadCount: Number(row.unread_count || 0), createdAt: row.created_at };
}

function messageView(row: MessageRow) {
  return {
    id: row.id, mailboxId: row.mailbox_id, from: row.from_address, to: row.to_address,
    subject: row.subject, preview: "", receivedAt: row.received_at,
    unread: Boolean(row.unread), attachmentCount: Number(row.attachment_count || 0),
  };
}

function quoteName(value: string) {
  const safe = value.replace(/[\r\n"\\]/g, "_").slice(0, 180) || "attachment";
  return `attachment; filename*=UTF-8''${encodeURIComponent(safe)}`;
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
      const rows = await env.DB.prepare(`SELECT b.*, COUNT(CASE WHEN m.unread = 1 THEN 1 END) AS unread_count
        FROM mailboxes b LEFT JOIN messages m ON m.mailbox_id = b.id GROUP BY b.id
        ORDER BY b.created_at DESC`).all<MailboxRow>();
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
      return json({ id: mailboxId, localPart, address, active: true, unreadCount: 0, createdAt: new Date().toISOString() }, 201);
    }
    if (request.method === "PATCH" && path.length === 2) {
      let body: { active?: unknown };
      try { body = await request.json() as { active?: unknown }; } catch { return error("请求内容不是有效 JSON"); }
      if (typeof body.active !== "boolean") return error("active 必须是布尔值");
      const result = await env.DB.prepare("UPDATE mailboxes SET active = ? WHERE id = ?").bind(body.active ? 1 : 0, path[1]).run();
      return result.meta.changes ? new Response(null, { status: 204 }) : error("邮箱地址不存在", 404);
    }
    return error("不支持的地址操作", 405);
  }

  if (path[0] === "messages" && request.method === "GET" && path.length === 1) {
    const mailboxId = url.searchParams.get("mailbox");
    const search = url.searchParams.get("q")?.trim().slice(0, 200) || "";
    const unread = url.searchParams.get("unread");
    const page = Math.max(1, Math.min(10_000, Number(url.searchParams.get("page")) || 1));
    const limit = 30;
    const where: string[] = [];
    const params: Array<string | number> = [];
    if (mailboxId) { where.push("m.mailbox_id = ?"); params.push(mailboxId); }
    if (unread === "true") where.push("m.unread = 1");
    if (search) {
      where.push("(m.from_address LIKE ? OR m.to_address LIKE ? OR m.subject LIKE ?)");
      const needle = `%${search}%`;
      params.push(needle, needle, needle);
    }
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const [rows, count] = await Promise.all([
      env.DB.prepare(`SELECT m.*, COUNT(a.id) AS attachment_count FROM messages m LEFT JOIN attachments a ON a.message_id = m.id ${clause} GROUP BY m.id ORDER BY m.received_at DESC, m.id DESC LIMIT ? OFFSET ?`)
        .bind(...params, limit, (page - 1) * limit).all<MessageRow>(),
      env.DB.prepare(`SELECT COUNT(*) AS total FROM messages m ${clause}`).bind(...params).first<{ total: number }>(),
    ]);
    return json({ items: rows.results.map(messageView), total: Number(count?.total || 0) });
  }

  if (path[0] === "messages" && path[1]) {
    const messageId = path[1];
    if (request.method === "GET" && path.length === 2) {
      const row = await env.DB.prepare(`SELECT m.*, COUNT(a.id) AS attachment_count FROM messages m LEFT JOIN attachments a ON a.message_id = m.id WHERE m.id = ? GROUP BY m.id`).bind(messageId).first<MessageRow>();
      if (!row) return error("邮件不存在", 404);
      const [bodyObject, attachments] = await Promise.all([
        env.MAIL.get(row.body_key),
        env.DB.prepare("SELECT id, filename, content_type, size FROM attachments WHERE message_id = ? ORDER BY filename").bind(messageId).all<Omit<AttachmentRow, "r2_key">>(),
      ]);
      if (!bodyObject) return error("邮件正文暂时不可用", 500);
      const body = await bodyObject.json<{ text: string; html: string }>();
      const preview = (body.text || body.html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 140);
      return json({ ...messageView(row), preview, text: body.text, html: body.html, attachments: attachments.results.map((item) => ({ id: item.id, filename: item.filename, contentType: item.content_type, size: item.size })) });
    }
    if (request.method === "PATCH" && path.length === 2) {
      let body: { read?: unknown };
      try { body = await request.json() as { read?: unknown }; } catch { return error("请求内容不是有效 JSON"); }
      if (typeof body.read !== "boolean") return error("read 必须是布尔值");
      const result = await env.DB.prepare("UPDATE messages SET unread = ? WHERE id = ?").bind(body.read ? 0 : 1, messageId).run();
      return result.meta.changes ? new Response(null, { status: 204 }) : error("邮件不存在", 404);
    }
    if (request.method === "DELETE" && path.length === 2) {
      const row = await env.DB.prepare("SELECT raw_key, body_key FROM messages WHERE id = ?").bind(messageId).first<{ raw_key: string; body_key: string }>();
      if (!row) return error("邮件不存在", 404);
      const attachmentRows = await env.DB.prepare("SELECT r2_key FROM attachments WHERE message_id = ?").bind(messageId).all<{ r2_key: string }>();
      await env.DB.batch([
        env.DB.prepare("DELETE FROM attachments WHERE message_id = ?").bind(messageId),
        env.DB.prepare("DELETE FROM messages WHERE id = ?").bind(messageId),
      ]);
      await env.MAIL.delete([row.raw_key, row.body_key, ...attachmentRows.results.map((item) => item.r2_key)]);
      return new Response(null, { status: 204 });
    }
    if (request.method === "GET" && path.length === 4 && path[2] === "attachments") {
      const attachment = await env.DB.prepare("SELECT filename, content_type, r2_key FROM attachments WHERE id = ? AND message_id = ?").bind(path[3], messageId).first<AttachmentRow>();
      if (!attachment) return error("附件不存在", 404);
      const object = await env.MAIL.get(attachment.r2_key);
      if (!object) return error("附件暂时不可用", 404);
      return new Response(object.body, { headers: {
        "content-type": attachment.content_type || "application/octet-stream",
        "content-disposition": quoteName(attachment.filename),
        "content-length": String(object.size),
        "x-content-type-options": "nosniff",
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
  headers.set("content-security-policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-src 'self' data: blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'");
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
