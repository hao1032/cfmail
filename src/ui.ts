import { fileSize, repository, senderName } from "./repository";
import { previewType } from "./preview";
import type { Attachment, Mailbox, MailDetail, MailSummary } from "./types";

export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const paths = {
  inbox: "M3 13l3-9h12l3 9v7H3z M3 13h5l2 3h4l2-3h5",
  mail: "M3 5h18v14H3z M3 6l9 7 9-7",
  open: "M3 9l9-6 9 6v12H3z M3 9l9 6 9-6",
  refresh: "M20 10a8 8 0 0 0-14-3L3 10m0-6v6h6 M4 14a8 8 0 0 0 14 3l3-3m0 6v-6h-6",
  menu: "M3 6h18M3 12h18M3 18h18",
  add: "M12 4v16M4 12h16",
  close: "M5 5l14 14M5 19L19 5",
  search: "M18 10.5a7.5 7.5 0 1 0-15 0 7.5 7.5 0 1 0 15 0M16 16l5 5",
  check: "M2 13l4 4L16 6M10 15l2 2L22 6",
  trash: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7",
  clip: "M20 11l-9 9a5.5 5.5 0 0 1-8-8l9-9a4 4 0 0 1 6 6l-9 9a2.2 2.2 0 0 1-3-3l8-8",
  download: "M12 3v12M7 10l5 5 5-5M4 16v5h16v-5",
  back: "M20 12H4M11 5l-7 7 7 7",
  logout: "M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5",
};
export const icon = (name: keyof typeof paths) => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
export function button(action: string, symbol: keyof typeof paths, label: string, id = "") {
  return `<button class="tool" data-action="${action}" data-id="${escapeHtml(id)}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(symbol)}</button>`;
}

function dateLabel(value: string) {
  const date = new Date(value);
  const today = new Date();
  return date.toDateString() === today.toDateString()
    ? date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString("zh-CN", { year: date.getFullYear() === today.getFullYear() ? undefined : "numeric", month: "short", day: "numeric" });
}

export function mailboxRow(box: Mailbox, current: boolean) {
  return `<div class="box-row ${current ? "current" : ""}">
    <button class="nav" data-action="box" data-id="${escapeHtml(box.id)}" title="${escapeHtml(box.address)}${box.active ? "" : " · 已暂停"}">
      <span class="status ${box.active ? "" : "paused"}"></span><span class="truncate">${escapeHtml(box.localPart)}</span>
      <span class="count">${box.unreadCount || ""}</span>
    </button>${button("refresh-box", "refresh", "刷新 " + box.localPart, box.id)}
  </div>`;
}

export function messageRow(mail: MailSummary, selected: boolean) {
  const name = mail.to.split("@")[0];
  const tone = Array.from(name).reduce((n, c) => n * 31 + c.charCodeAt(0) | 0, 0);
  return `<button class="message-row" data-action="open" data-id="${escapeHtml(mail.id)}" aria-current="${selected}" data-unread="${mail.unread}">
    <span class="line"><span class="dot" aria-label="未读"></span>
      <span class="truncate">${escapeHtml(senderName(mail.from))}</span>
      <time>· &nbsp;${dateLabel(mail.receivedAt)}</time>
      <span class="tag tone-${Math.abs(tone) % 5}" title="${escapeHtml(mail.to)}">${escapeHtml(name)}</span>
    </span>
    <span class="subject">${escapeHtml(mail.subject || "（无主题）")}${mail.attachmentCount ? `<span title="${mail.attachmentCount} 个附件">${icon("clip")}</span>` : ""}</span>
    ${mail.preview ? `<span class="snippet truncate">${escapeHtml(mail.preview)}</span>` : ""}
  </button>`;
}

export const readButton = (unread: boolean) => `${icon(unread ? "open" : "mail")}${unread ? "标为已读" : "标为未读"}`;

export function download(mailId: string, file: Attachment) {
  const url = repository.attachmentUrl(mailId, file.id);
  return `<a class="tool" href="${escapeHtml(url)}" download="${escapeHtml(file.filename)}" title="下载" aria-label="下载 ${escapeHtml(file.filename)}" ${url.startsWith("#") ? 'data-action="demo"' : ""}>${icon("download")}</a>`;
}

function attachmentCard(mailId: string, file: Attachment) {
  const name = escapeHtml(file.filename);
  const label = `${icon("clip")}<span class="truncate">${name}</span><small>${fileSize(file.size)}</small>`;
  const info = previewType(file.contentType)
    ? `<button data-action="preview" data-id="${escapeHtml(file.id)}" title="预览 ${name}">${label}</button>`
    : `<span title="${name}">${label}</span>`;
  return `<div class="attachment">${info}${download(mailId, file)}</div>`;
}

export function detailMarkup(mail: MailDetail) {
  const body = mail.html
    ? `<iframe title="邮件 HTML 正文" sandbox="" referrerpolicy="no-referrer" srcdoc="${escapeHtml(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: cid:; style-src 'unsafe-inline'"><meta charset="utf-8"><style>body{margin:0;font:15px/1.75 system-ui;color:#30323a;overflow-wrap:anywhere}img{max-width:100%;height:auto}</style>${mail.html}`)}"></iframe>`
    : `<pre>${escapeHtml(mail.text || "（此邮件没有可显示的正文）")}</pre>`;
  const sender = senderName(mail.from);
  return `<header>${button("back", "back", "返回邮件列表")}
      <button class="tool" data-action="read">${readButton(mail.unread)}</button>
      <button class="tool danger" data-action="delete">${icon("trash")}删除</button>
    </header>
    <article>
      <h1>${escapeHtml(mail.subject || "（无主题）")}</h1>
      <div class="meta">
        <strong title="${escapeHtml(mail.from)}">${escapeHtml(sender)}</strong>
        <time>${new Intl.DateTimeFormat("zh-CN", { dateStyle: "long", timeStyle: "short" }).format(new Date(mail.receivedAt))}</time>
        ${sender !== mail.from ? `<span>${escapeHtml(mail.from)}</span>` : ""}
        <span>收件人　${escapeHtml(mail.to)}</span>
      </div>
      ${mail.attachments.length ? `<section class="files">${mail.attachments.map(file => attachmentCard(mail.id, file)).join("")}</section>` : ""}
      <div class="body">${body}</div>
    </article>`;
}

export const shell = `
  <div class="scrim" data-action="close-nav"></div>
  <aside id="sidebar"></aside>
  <main>
    <header>
      ${button("menu", "menu", "打开侧边栏")}
      <label class="search">${icon("search")}<input id="search" type="search" placeholder="搜索发件人、主题或地址" maxlength="200" autocomplete="off"></label>
      ${button("filter", "mail", "仅看未读")}
      ${button("read-all", "check", "全部标为已读")}
      ${button("refresh", "refresh", "刷新当前列表")}
    </header>
    <div id="list"></div>
  </main>
  <section id="reader"></section>
  <dialog id="create" aria-label="创建收件地址">
    <form class="pure-form" id="mailbox-form">
      <h2>创建收件地址</h2>
      <label class="address"><input id="local-part" aria-label="邮箱地址" placeholder="例如 hello" maxlength="64" required pattern="[a-zA-Z0-9][a-zA-Z0-9._+\\-]{0,63}" autocomplete="off" autofocus><span id="domain"></span></label>
      <p id="form-error" role="alert"></p>
      <footer><button class="pure-button" type="button" data-action="cancel">取消</button><button class="pure-button pure-button-primary" type="submit">创建地址</button></footer>
    </form>
  </dialog>
  <dialog id="preview" aria-label="附件预览"><header></header><div id="media"></div></dialog>
  <div id="toast" role="status"></div>`;
