import "purecss/build/pure-min.css";
import "./styles.css";
import { fileSize, repository, senderName } from "./repository";
import type { Mailbox, MailDetail, MailSummary } from "./types";

const app = document.querySelector<HTMLDivElement>("#app")!;
const state: { boxes: Mailbox[]; domain: string; selectedBox: string | null; messages: MailSummary[]; selected: MailDetail | null; query: string; unreadOnly: boolean; loading: boolean; modal: boolean; error: string } = {
  boxes: [], domain: "your-domain.com", selectedBox: null, messages: [], selected: null, query: "", unreadOnly: false, loading: true, modal: false, error: "",
};
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const dateLabel = (value: string) => {
  const date = new Date(value);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" }).format(date);
  if (date.getFullYear() === today.getFullYear()) return new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric" }).format(date);
  return new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "short", day: "numeric" }).format(date);
};
const fullDate = (value: string) => new Intl.DateTimeFormat("zh-CN", { dateStyle: "long", timeStyle: "short" }).format(new Date(value));

let refreshSequence = 0;
async function refresh(quiet = false) {
  const sequence = ++refreshSequence;
  const preserveSearch = document.activeElement?.id === "search";
  const searchPosition: number | null = preserveSearch ? document.querySelector<HTMLInputElement>("#search")?.selectionStart ?? null : null;
  state.loading = true;
  state.error = "";
  if (!quiet) render();
  try {
    const [boxes, domain] = await Promise.all([repository.mailboxes(), repository.domain()]);
    if (sequence !== refreshSequence) return;
    state.boxes = boxes;
    state.domain = domain;
    const page = await repository.messages({ mailboxId: state.selectedBox || undefined, search: state.query, unread: state.unreadOnly ? true : undefined });
    if (sequence !== refreshSequence) return;
    state.messages = page.items;
    if (state.selected && !state.messages.some((item) => item.id === state.selected!.id)) state.selected = null;
  } catch (error) {
    if (sequence !== refreshSequence) return;
    state.error = error instanceof Error ? error.message : "加载失败";
  } finally {
    if (sequence === refreshSequence) {
      state.loading = false;
      render();
      if (preserveSearch) {
        const input = document.querySelector<HTMLInputElement>("#search");
        input?.focus();
        if (searchPosition !== null) input?.setSelectionRange(searchPosition, searchPosition);
      }
    }
  }
}

function mailboxMarkup(box: Mailbox) {
  const active = state.selectedBox === box.id;
  return `<button class="mailbox-row ${active ? "is-current" : ""}" data-box="${escapeHtml(box.id)}" title="${escapeHtml(box.address)}">
    <span class="mailbox-dot ${box.active ? "" : "is-muted"}"></span><span class="mailbox-copy"><span>${escapeHtml(box.localPart)}</span></span>
    ${box.unreadCount ? `<span class="count-pill">${box.unreadCount}</span>` : ""}
  </button>`;
}

function messageMarkup(mail: MailSummary) {
  const selected = state.selected?.id === mail.id;
  const mailboxName = state.boxes.find((box) => box.id === mail.mailboxId)?.localPart || "收件箱";
  return `<button class="message-row ${mail.unread ? "is-unread" : ""} ${selected ? "is-selected" : ""}" data-message="${escapeHtml(mail.id)}">
    <span class="sender-avatar">${escapeHtml(senderName(mail.from).slice(0, 1).toUpperCase())}</span>
    <span class="message-copy"><span class="message-line"><strong>${escapeHtml(senderName(mail.from))}</strong><span class="mailbox-tag">${escapeHtml(mailboxName)}</span><time>${dateLabel(mail.receivedAt)}</time></span>
      <span class="message-subject">${escapeHtml(mail.subject || "（无主题）")}</span><span class="message-preview">${escapeHtml(mail.preview)}</span>
      ${mail.attachmentCount ? `<span class="attachment-hint">▧ ${mail.attachmentCount} 个附件</span>` : ""}
    </span>
  </button>`;
}

function detailMarkup(mail: MailDetail) {
  const body = mail.html
    ? `<iframe class="mail-html" title="邮件 HTML 正文" sandbox="" referrerpolicy="no-referrer" srcdoc="${escapeHtml(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: cid:; style-src 'unsafe-inline'"><meta charset="utf-8">${mail.html}`)}"></iframe>`
    : `<pre class="mail-text">${escapeHtml(mail.text || "（此邮件没有可显示的正文）")}</pre>`;
  return `<article class="detail-card">
    <div class="detail-toolbar"><button class="icon-button back-button" data-action="back" aria-label="返回邮件列表">← <span>返回</span></button><div class="detail-actions"><button class="icon-button" data-action="toggle-read" title="标记${mail.unread ? "已读" : "未读"}">${mail.unread ? "✓" : "◉"}<span>${mail.unread ? "标为已读" : "标为未读"}</span></button><button class="icon-button danger-action" data-action="delete">⌫<span>删除</span></button></div></div>
    <div class="detail-content"><h2>${escapeHtml(mail.subject || "（无主题）")}</h2>
      <div class="sender-block"><span class="sender-avatar large">${escapeHtml(senderName(mail.from).slice(0, 1).toUpperCase())}</span><div class="sender-meta"><strong>${escapeHtml(senderName(mail.from))}</strong><span>${escapeHtml(mail.from)}</span></div><time>${fullDate(mail.receivedAt)}</time></div>
      <div class="mail-meta"><span>收件至</span><strong>${escapeHtml(mail.to)}</strong></div>
      <div class="mail-body">${body}</div>
      ${mail.attachments.length ? `<section class="attachment-section"><h3>附件 <small>${mail.attachments.length}</small></h3><div class="attachment-list">${mail.attachments.map((item) => `<a class="attachment-card" href="${repository.attachmentUrl(mail.id, item.id)}" ${repository.attachmentUrl(mail.id, item.id).startsWith("#") ? `data-demo-attachment="${escapeHtml(item.filename)}"` : "download"}><span class="file-icon">▤</span><span><strong>${escapeHtml(item.filename)}</strong><small>${fileSize(item.size)}</small></span><span class="download-icon">↓</span></a>`).join("")}</div></section>` : ""}
    </div>
  </article>`;
}

function render() {
  const activeBox = state.boxes.find((box) => box.id === state.selectedBox);
  const totalUnread = state.boxes.reduce((sum, box) => sum + box.unreadCount, 0);
  const anyMailboxActive = state.boxes.some((box) => box.active);
  const logoutUrl = new URL("/cdn-cgi/access/logout", location.origin);
  logoutUrl.searchParams.set("returnTo", `${location.origin}/`);
  const logoutLink = location.hostname.startsWith("mail.")
    ? `<a class="logout-button" href="${escapeHtml(logoutUrl.toString())}" title="退出 Cloudflare Access 会话"><span class="logout-icon" aria-hidden="true">⇥</span><span class="logout-label">退出登录</span></a>`
    : "";
  app.innerHTML = `<div class="app-shell">
    <aside class="sidebar">
      <div class="brand"><div class="brand-mark">c</div><span>收件台</span>${activeBox ? `<button class="brand-pause" data-toggle-mailbox="${escapeHtml(activeBox.id)}" data-active="${String(activeBox.active)}" title="${activeBox.active ? "暂停此地址收件" : "恢复此地址收件"}">${activeBox.active ? "暂停" : "恢复"}</button>` : state.boxes.length ? `<button class="brand-pause" data-toggle-all="true" data-active="${String(anyMailboxActive)}" title="${anyMailboxActive ? "暂停所有地址" : "恢复所有地址"}">${anyMailboxActive ? "全部暂停" : "全部恢复"}</button>` : ""}</div>
      <nav class="primary-nav" aria-label="收件导航">
        <button class="nav-row ${state.selectedBox === null && !state.unreadOnly ? "is-current" : ""}" data-action="all"><span class="nav-icon">▤</span>所有邮件</button>
        <button class="nav-row ${state.unreadOnly ? "is-current" : ""}" data-action="unread"><span class="nav-icon">✳</span>未读邮件${totalUnread ? `<span class="nav-count">${totalUnread}</span>` : ""}</button>
      </nav>
      <div class="section-label"><span>我的地址</span><button class="tiny-add" data-action="new-box" aria-label="新增地址"></button></div>
      <div class="mailbox-list">${state.boxes.map(mailboxMarkup).join("") || `<p class="side-empty">还没有收件地址</p>`}</div>
      ${logoutLink ? `<div class="sidebar-footer">${logoutLink}</div>` : ""}
    </aside>
    <main class="main-area">
      <header class="topbar"><div class="mobile-brand"><span class="brand-mark">c</span>收件台</div></header>
      <section class="workspace ${state.selected ? "has-detail" : ""}">
        <div class="inbox-panel"><div class="inbox-toolbar"><label class="search-box"><span>⌕</span><input id="search" type="search" placeholder="搜索发件人、主题或地址" value="${escapeHtml(state.query)}" autocomplete="off"></label><button class="filter-button ${state.unreadOnly ? "filter-active" : ""}" data-action="unread" title="筛选未读邮件">☷ <span>未读</span></button></div>
          ${state.error ? `<div class="error-panel"><strong>暂时无法加载邮件</strong><p>${escapeHtml(state.error)}</p><button class="pure-button" data-action="refresh">重试</button></div>` : state.loading ? `<div class="loading-panel"><span class="loader"></span><span>正在整理收件箱…</span></div>` : state.messages.length ? `<div class="message-list">${state.messages.map(messageMarkup).join("")}</div>` : `<div class="empty-state"><div class="empty-icon">✉</div><h3>${state.query ? "没有匹配的邮件" : "收件箱还很安静"}</h3><p>${state.query ? "试试其他关键词。" : "邮件到达后会自动出现在这里。"}</p></div>`}
        </div>
        <div class="detail-panel">${state.selected ? detailMarkup(state.selected) : `<div class="detail-placeholder">选择一封邮件查看</div>`}</div>
      </section>
    </main>
  </div>
  ${state.modal ? `<div class="modal-backdrop" data-action="close-modal"><section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title"><button class="modal-close" data-action="close-modal" aria-label="关闭">×</button><div class="modal-symbol">＋</div><div class="eyebrow">NEW ADDRESS</div><h2 id="modal-title">创建收件地址</h2><p>为不同用途创建独立地址，邮件会自动归入对应收件箱。</p><form id="mailbox-form"><label for="local-part">邮箱地址</label><div class="address-input"><input id="local-part" name="localPart" placeholder="例如 hello" maxlength="64" required pattern="[a-zA-Z0-9][a-zA-Z0-9._+-]{0,63}" autocomplete="off"><span>@${escapeHtml(state.domain)}</span></div><small class="form-help">允许字母、数字、点、下划线、加号和连字符。</small><div class="form-error" id="form-error"></div><div class="modal-actions"><button type="button" class="pure-button cancel-button" data-action="close-modal">取消</button><button type="submit" class="pure-button new-button">创建地址</button></div></form></section></div>` : ""}
  <div class="toast" id="toast" role="status"></div>`;
  bindEvents();
}

function toast(message: string) {
  const node = document.querySelector<HTMLDivElement>("#toast");
  if (!node) return;
  node.textContent = message;
  node.classList.add("is-visible");
  window.setTimeout(() => node.classList.remove("is-visible"), 2600);
}

function bindEvents() {
  app.querySelectorAll<HTMLElement>("[data-action]").forEach((node) => node.addEventListener("click", async (event) => {
    const action = node.dataset.action;
    if (action === "close-modal" && node.classList.contains("modal-backdrop") && event.target !== node) return;
    if (action === "new-box") { state.modal = true; render(); document.querySelector<HTMLInputElement>("#local-part")?.focus(); return; }
    if (action === "close-modal") { state.modal = false; render(); return; }
    if (action === "all") { state.selectedBox = null; state.unreadOnly = false; state.selected = null; await refresh(); return; }
    if (action === "unread") { state.unreadOnly = !state.unreadOnly; state.selected = null; await refresh(); return; }
    if (action === "refresh") { await refresh(); return; }
    if (action === "back") { state.selected = null; render(); return; }
    if (action === "toggle-read" && state.selected) {
      await repository.setRead(state.selected.id, state.selected.unread);
      state.selected.unread = !state.selected.unread;
      await refresh();
      state.selected = await repository.message(state.selected.id).catch(() => null);
      render();
      return;
    }
    if (action === "delete" && state.selected) {
      const id = state.selected.id;
      if (confirm("确定删除这封邮件及其附件吗？")) { await repository.deleteMessage(id); state.selected = null; await refresh(); toast("邮件已删除"); }
    }
  }));
  app.querySelectorAll<HTMLButtonElement>("[data-box]").forEach((node) => node.addEventListener("click", async () => { state.selectedBox = node.dataset.box!; state.unreadOnly = false; state.selected = null; await refresh(); }));
  app.querySelectorAll<HTMLButtonElement>("[data-toggle-mailbox]").forEach((node) => node.addEventListener("click", async () => {
    const active = node.dataset.active === "true";
    try {
      await repository.setMailboxActive(node.dataset.toggleMailbox!, !active);
      await refresh();
      toast(active ? "地址已暂停收件" : "地址已恢复收件");
    } catch (error) { toast(error instanceof Error ? error.message : "更新地址失败"); }
  }));
  app.querySelectorAll<HTMLButtonElement>("[data-toggle-all]").forEach((node) => node.addEventListener("click", async () => {
    const shouldActivate = node.dataset.active !== "true";
    try {
      await Promise.all(state.boxes.map((box) => repository.setMailboxActive(box.id, shouldActivate)));
      await refresh();
      toast(shouldActivate ? "所有地址已恢复收件" : "所有地址已暂停收件");
    } catch (error) { toast(error instanceof Error ? error.message : "更新地址失败"); }
  }));
  app.querySelectorAll<HTMLButtonElement>("[data-message]").forEach((node) => node.addEventListener("click", async () => {
    const id = node.dataset.message!;
    try {
      state.selected = await repository.message(id);
      if (state.selected.unread) { await repository.setRead(id, true); state.selected.unread = false; }
      await refresh();
      state.selected = await repository.message(id).catch(() => state.selected);
      render();
    } catch (error) { toast(error instanceof Error ? error.message : "无法打开邮件"); }
  }));
  app.querySelectorAll<HTMLElement>("[data-demo-attachment]").forEach((node) => node.addEventListener("click", (event) => { event.preventDefault(); toast(`原型演示：${node.dataset.demoAttachment}`); }));
  document.querySelector<HTMLInputElement>("#search")?.addEventListener("input", (event) => {
    const target = event.currentTarget as HTMLInputElement;
    state.query = target.value;
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => void refresh(true), 180);
  });
  document.querySelector<HTMLFormElement>("#mailbox-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const input = form.elements.namedItem("localPart") as HTMLInputElement;
    try {
      await repository.createMailbox(input.value);
      state.modal = false;
      state.selectedBox = null;
      await refresh();
      toast("收件地址已创建");
    } catch (error) {
      const errorNode = document.querySelector<HTMLDivElement>("#form-error");
      if (errorNode) errorNode.textContent = error instanceof Error ? error.message : "创建失败";
    }
  });
}
let searchTimer = 0;

async function openMessageIfRequested() {
  const id = new URLSearchParams(location.search).get("message");
  if (!id) return;
  try { state.selected = await repository.message(id); } catch { /* no-op */ }
}

void refresh().then(openMessageIfRequested).then(render);
