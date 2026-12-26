import type { Attachment, Mailbox, MailDetail, MailPage, MailQuery, MailScope, MailRepository, MailSummary } from "./types";

const DAY = 86_400_000;
const now = Date.now();
const demoBoxes: Mailbox[] = [
  { id: "box-work", localPart: "hello", address: "hello@samplemail.net", active: true, unreadCount: 2, latestAt: "", createdAt: new Date(now - 10 * DAY).toISOString() },
  { id: "box-shop", localPart: "orders", address: "orders@samplemail.net", active: true, unreadCount: 1, latestAt: "", createdAt: new Date(now - 5 * DAY).toISOString() },
  { id: "box-news", localPart: "updates", address: "updates@samplemail.net", active: false, unreadCount: 0, latestAt: "", createdAt: new Date(now - 2 * DAY).toISOString() },
];
const detailData: Array<Omit<MailDetail, "preview" | "attachmentCount">> = [
  { id: "mail-1", mailboxId: "box-work", from: "Mia Chen <mia@studio.example>", to: "hello@samplemail.net", subject: "周五的设计评审安排", receivedAt: new Date(now - 35 * 60_000).toISOString(), unread: true, text: "嗨，\n\n周五下午三点我们一起过一下新版首页。我把相关素材和流程整理在附件里了。\n\n如果时间需要调整，告诉我一声。\n\nMia", html: "<div style='font-family:Arial,sans-serif;color:#253248'><p>嗨，</p><p>周五下午三点我们一起过一下新版首页。我把相关素材和流程整理在附件里了。</p><p>如果时间需要调整，告诉我一声。</p><p>Mia</p></div>", attachments: [{ id: "att-1", filename: "评审议程.pdf", contentType: "application/pdf", size: 428_000 }, { id: "att-notes", filename: "评审要点.txt", contentType: "text/plain", size: 56 }] },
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

export function matches(item: MailSummary, query: Pick<MailQuery, "mailboxId" | "unread" | "search">) {
  return (!query.mailboxId || item.mailboxId === query.mailboxId)
    && (!query.unread || item.unread)
    && (!query.search || [item.from, item.to, item.subject].some(value => value.toLowerCase().includes(query.search!.toLowerCase())));
}

export class DemoRepository implements MailRepository {
  private boxes = structuredClone(demoBoxes);
  private mail = structuredClone(detailData);
  async domain() { return "samplemail.net"; }
  async mailboxes(id?: string) {
    return this.boxes.filter(box => !id || box.id === id).map(box => {
      const mail = this.mail.filter(item => item.mailboxId === box.id);
      return { ...box, unreadCount: mail.filter(item => item.unread).length, latestAt: mail[0]?.receivedAt || "" };
    });
  }
  async createMailbox(localPart: string) {
    const part = localPart.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._+-]{0,63}$/.test(part) || this.boxes.some((box) => box.localPart === part)) throw new Error("地址格式无效或已经存在");
    const box: Mailbox = { id: crypto.randomUUID(), localPart: part, address: `${part}@samplemail.net`, active: true, unreadCount: 0, latestAt: "", createdAt: new Date().toISOString() };
    this.boxes.unshift(box);
    return { ...box };
  }
  async setMailboxActive(id: string | undefined, active: boolean) {
    for (const box of this.boxes) if (!id || id === box.id) box.active = active;
  }
  private scoped({ mailboxId, snapshot }: MailScope) {
    return this.mail.filter(item => (!mailboxId || item.mailboxId === mailboxId) && item.receivedAt <= snapshot[item.mailboxId]);
  }
  async markAllRead(scope: MailScope) { for (const item of this.scoped(scope)) item.unread = false; }
  async messages(query: MailQuery): Promise<MailPage> {
    const rows = this.scoped(query).map(summarize).filter(item => matches(item, query));
    const start = query.before ? rows.findIndex(item => item.id === query.before![1]) + 1 : 0;
    return { items: rows.slice(start, start + 30), hasMore: rows.length > start + 30 };
  }
  async message(id: string) { const item = this.mail.find((mail) => mail.id === id); if (!item) throw new Error("邮件不存在"); return structuredClone({ ...item, preview: excerpt(item.text), attachmentCount: item.attachments.length }); }
  async setRead(id: string, read: boolean) { const item = this.mail.find((mail) => mail.id === id); if (item) item.unread = !read; }
  async deleteMessage(id: string) { this.mail = this.mail.filter((mail) => mail.id !== id); }
  attachmentUrl(messageId: string, attachmentId: string) { if (attachmentId === "att-notes") return demoText;
    if (attachmentId === "att-2") return demoImage();
    return `#demo-attachment-${encodeURIComponent(messageId)}-${encodeURIComponent(attachmentId)}`; }
}

const demoText = import.meta.env.DEV ? URL.createObjectURL(new Blob(["评审要点\n\n1. 首页布局\n2. 移动端导航"], { type: "text/plain" })) : "";
let sampleImage = "";
function demoImage() {
  if (!sampleImage) {
    const canvas = document.createElement("canvas");
    canvas.width = 640; canvas.height = 320;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff1e6"; ctx.fillRect(0, 0, 640, 320);
    ctx.fillStyle = "#ad4619"; ctx.font = "bold 40px sans-serif";
    ctx.fillText("Weekly Notes · 本周精选", 70, 175);
    sampleImage = canvas.toDataURL();
  }
  return sampleImage;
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
  mailboxes(id?: string) { return request<Mailbox[]>(id ? `/mailboxes?mailbox=${encodeURIComponent(id)}` : "/mailboxes"); }
  createMailbox(localPart: string) { return request<Mailbox>("/mailboxes", { method: "POST", body: JSON.stringify({ localPart }) }); }
  setMailboxActive(id: string | undefined, active: boolean) {
    return request<void>(id ? `/mailboxes/${encodeURIComponent(id)}` : "/mailboxes", { method: "PATCH", body: JSON.stringify({ active }) });
  }
  markAllRead(scope: MailScope) { return request<void>("/messages/read-all", { method: "POST", body: JSON.stringify(scope) }); }
  messages(query: MailQuery) { return request<MailPage>("/messages", { method: "POST", body: JSON.stringify(query) }); }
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
