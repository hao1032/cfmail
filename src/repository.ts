import type { Attachment, Mailbox, MailDetail, MailPage, MailQuery, MailRepository, MailSummary } from "./types";

const DAY = 86_400_000;
const now = Date.now();
const demoBoxes: Mailbox[] = [
  { id: "box-work", localPart: "hello", address: "hello@samplemail.net", active: true, unreadCount: 2, createdAt: new Date(now - 10 * DAY).toISOString() },
  { id: "box-shop", localPart: "orders", address: "orders@samplemail.net", active: true, unreadCount: 1, createdAt: new Date(now - 5 * DAY).toISOString() },
  { id: "box-news", localPart: "updates", address: "updates@samplemail.net", active: false, unreadCount: 0, createdAt: new Date(now - 2 * DAY).toISOString() },
];
const detailData: Array<Omit<MailDetail, "preview" | "attachmentCount">> = [
  { id: "mail-1", mailboxId: "box-work", from: "Mia Chen <mia@studio.example>", to: "hello@samplemail.net", subject: "周五的设计评审安排", receivedAt: new Date(now - 35 * 60_000).toISOString(), unread: true, text: "嗨，\n\n周五下午三点我们一起过一下新版首页。我把相关素材和流程整理在附件里了。\n\n如果时间需要调整，告诉我一声。\n\nMia", html: "<div style='font-family:Arial,sans-serif;color:#253248'><p>嗨，</p><p>周五下午三点我们一起过一下新版首页。我把相关素材和流程整理在附件里了。</p><p>如果时间需要调整，告诉我一声。</p><p>Mia</p></div>", attachments: [{ id: "att-1", filename: "评审议程.pdf", contentType: "application/pdf", size: 428_000 }] },
  { id: "mail-2", mailboxId: "box-shop", from: "订单通知 <orders@shop.example>", to: "orders@samplemail.net", subject: "你的订单已发货", receivedAt: new Date(now - 2 * 60 * 60_000).toISOString(), unread: true, text: "订单 #58310 已交给物流。预计周四送达。\n\n追踪号：SF123456789", html: "<p>订单 <strong>#58310</strong> 已交给物流。预计周四送达。</p><p>追踪号：SF123456789</p>", attachments: [] },
  { id: "mail-3", mailboxId: "box-work", from: "Noah <noah@team.example>", to: "hello@samplemail.net", subject: "Re: 周五的设计评审安排", receivedAt: new Date(now - 4 * 60 * 60_000).toISOString(), unread: true, text: "我也会参加，已经把初版反馈加到文档里了。", html: "<p>我也会参加，已经把初版反馈加到文档里了。</p>", attachments: [] },
  { id: "mail-4", mailboxId: "box-work", from: "GitHub <noreply@github.com>", to: "hello@samplemail.net", subject: "[cfmail] Build completed successfully", receivedAt: new Date(now - DAY).toISOString(), unread: false, text: "Your workflow completed successfully.", html: "<p>Your workflow completed successfully.</p>", attachments: [] },
  { id: "mail-5", mailboxId: "box-shop", from: "Weekly Notes <notes@letter.example>", to: "orders@samplemail.net", subject: "本周值得收藏的好文章", receivedAt: new Date(now - 2 * DAY).toISOString(), unread: false, text: "本周精选内容已经准备好了。", html: "<p>本周精选内容已经准备好了。</p>", attachments: [{ id: "att-2", filename: "本周精选.png", contentType: "image/png", size: 91_000 }] },
];

const excerpt = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 140);
const summarize = (item: Omit<MailDetail, "preview" | "attachmentCount">): MailSummary => ({
  id: item.id, mailboxId: item.mailboxId, from: item.from, to: item.to,
  subject: item.subject, preview: excerpt(item.text || item.html.replace(/<[^>]*>/g, " ")),
  receivedAt: item.receivedAt, unread: item.unread, attachmentCount: item.attachments.length,
});

export class DemoRepository implements MailRepository {
  private boxes = structuredClone(demoBoxes);
  private mail = structuredClone(detailData);
  async domain() { return "samplemail.net"; }
  async mailboxes() { return structuredClone(this.boxes.map((box) => ({ ...box, unreadCount: this.mail.filter((mail) => mail.mailboxId === box.id && mail.unread).length }))); }
  async createMailbox(localPart: string) {
    const part = localPart.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._+-]{0,63}$/.test(part) || this.boxes.some((box) => box.localPart === part)) throw new Error("地址格式无效或已经存在");
    const box: Mailbox = { id: crypto.randomUUID(), localPart: part, address: `${part}@samplemail.net`, active: true, unreadCount: 0, createdAt: new Date().toISOString() };
    this.boxes.unshift(box);
    return box;
  }
  async setMailboxActive(id: string, active: boolean) { const box = this.boxes.find((item) => item.id === id); if (box) box.active = active; }
  async messages(query: MailQuery): Promise<MailPage> {
    let rows = this.mail.filter((item) => (!query.mailboxId || item.mailboxId === query.mailboxId) && (query.unread === undefined || item.unread === query.unread));
    if (query.search) { const needle = query.search.toLowerCase(); rows = rows.filter((item) => `${item.from} ${item.to} ${item.subject} ${item.text}`.toLowerCase().includes(needle)); }
    rows.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
    const page = Math.max(1, query.page || 1);
    return { items: rows.slice((page - 1) * 20, page * 20).map(summarize), total: rows.length };
  }
  async message(id: string) { const item = this.mail.find((mail) => mail.id === id); if (!item) throw new Error("邮件不存在"); return structuredClone({ ...item, preview: excerpt(item.text), attachmentCount: item.attachments.length }); }
  async setRead(id: string, read: boolean) { const item = this.mail.find((mail) => mail.id === id); if (item) item.unread = !read; }
  async deleteMessage(id: string) { this.mail = this.mail.filter((mail) => mail.id !== id); }
  attachmentUrl(messageId: string, attachmentId: string) { return `#demo-attachment-${encodeURIComponent(messageId)}-${encodeURIComponent(attachmentId)}`; }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, { ...init, headers: { "content-type": "application/json", ...init?.headers } });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error || `请求失败 (${response.status})`);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export class ApiRepository implements MailRepository {
  domain() { return request<{ domain: string }>("/config").then((value) => value.domain); }
  mailboxes() { return request<Mailbox[]>("/mailboxes"); }
  createMailbox(localPart: string) { return request<Mailbox>("/mailboxes", { method: "POST", body: JSON.stringify({ localPart }) }); }
  async setMailboxActive(id: string, active: boolean) { await request(`/mailboxes/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ active }) }); }
  messages(query: MailQuery) {
    const params = new URLSearchParams();
    if (query.mailboxId) params.set("mailbox", query.mailboxId);
    if (query.search) params.set("q", query.search);
    if (query.unread !== undefined) params.set("unread", String(query.unread));
    params.set("page", String(query.page || 1));
    return request<MailPage>(`/messages?${params}`);
  }
  message(id: string) { return request<MailDetail>(`/messages/${encodeURIComponent(id)}`); }
  async setRead(id: string, read: boolean) { await request(`/messages/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ read }) }); }
  async deleteMessage(id: string) { await request(`/messages/${encodeURIComponent(id)}`, { method: "DELETE" }); }
  attachmentUrl(messageId: string, attachmentId: string) { return `/api/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`; }
}

export const repository: MailRepository = import.meta.env.DEV && new URLSearchParams(location.search).get("live") !== "1"
  ? new DemoRepository()
  : new ApiRepository();

export function fileSize(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(0)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export function senderName(value: string) {
  const match = value.match(/^\s*(.*?)\s*<[^>]+>\s*$/);
  return match?.[1]?.replace(/^"|"$/g, "") || value;
}

export type { Attachment };
