import "purecss/build/pure-min.css";
import "./styles.css";
import { matches, repository } from "./repository";
import { previewType } from "./preview";
import { button, detailMarkup, download, icon, mailboxRow, messageRow, readButton, shell } from "./ui";
import type { Attachment, Mailbox, MailDetail, MailPage, MailQuery, MailSummary } from "./types";

const el = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const app = el("#app");
app.innerHTML = shell;
const sidebar = el("#sidebar"), list = el("#list"), reader = el("#reader");
const search = el<HTMLInputElement>("#search");
const create = el<HTMLDialogElement>("#create"), preview = el<HTMLDialogElement>("#preview");
const actionButton = (action: string) => el<HTMLButtonElement>(`[data-action="${action}"]`);
const emptyPage = (): MailPage => ({ items: [], hasMore: false });
const cache = new Map<string | undefined, MailPage>();
const details = new Map<string, MailDetail>();
const pending = new Set<string>();
let boxes: Mailbox[] = [];
let mailboxId: string | undefined;
let page = emptyPage();
let selected: MailDetail | undefined;
let unread = false, refreshing = false, bulk = false, loading = false;
let listVersion = 0, detailVersion = 0, toastTimer = 0, searchTimer = 0;
const activeBox = () => boxes.find(box => box.id === mailboxId);
const inScope = (id: string) => !mailboxId || mailboxId === id;
const count = () => boxes.reduce((n, box) => n + box.unreadCount, 0);
const scope = () => ({
  mailboxId,
  snapshot: Object.fromEntries(boxes.filter(box => inScope(box.id)).map(box => [box.id, box.latestAt])),
});
const errorText = (err: unknown) => err instanceof Error ? err.message : "操作失败，请重试";
function toast(message: string) {
  el("#toast").textContent = message;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { el("#toast").textContent = ""; }, 2600);
}

function renderSidebar() {
  const box = activeBox();
  const active = box?.active ?? boxes.some(item => item.active);
  const verb = active ? "暂停" : "恢复";
  const logout = location.hostname.startsWith("mail.")
    ? `<a class="nav logout" href="/cdn-cgi/access/logout?returnTo=${encodeURIComponent(location.origin + "/")}">${icon("logout")}退出登录</a>` : "";
  const scroll = sidebar.querySelector(".boxes")?.scrollTop || 0;
  sidebar.innerHTML = `<header class="brand">${icon("inbox")}收件台
      ${boxes.length ? `<button data-action="pause" title="${verb}${box ? "此" : "所有"}地址收件">${box ? "" : "全部"}${verb}</button>` : ""}
      ${button("refresh-all", "refresh", "刷新全部")}${button("close-nav", "close", "收起侧边栏")}
    </header>
    <nav>
      <button class="nav ${!box && !unread ? "current" : ""}" data-action="all">${icon("inbox")}所有邮件</button>
      <button class="nav ${!box && unread ? "current" : ""}" data-action="unread">${icon("mail")}未读邮件<span class="count">${count() || ""}</span></button>
    </nav>
    <div class="section-label">我的地址${button("new", "add", "新增地址")}</div>
    <div class="boxes">${boxes.map(item => mailboxRow(item, box === item)).join("") || "<p>还没有收件地址</p>"}</div>
    ${logout}`;
  el(".boxes").scrollTop = scroll;
  search.placeholder = box ? `搜索 ${box.localPart} 的邮件` : "搜索发件人、主题或地址";
  updateTools();
}

function updateTools() {
  const writing = bulk || pending.size > 0;
  for (const node of app.querySelectorAll<HTMLButtonElement>('button[data-action^="refresh"]')) node.disabled = refreshing || writing;
  actionButton("filter").setAttribute("aria-pressed", String(unread));
  const all = actionButton("read-all");
  all.disabled = !!search.value.trim() || writing || refreshing || loading || !(activeBox()?.unreadCount ?? count());
  all.title = search.value.trim() ? "清除搜索后可全部标为已读" : "全部标为已读";
  if (selected) {
    const read = actionButton("read");
    read.innerHTML = readButton(selected.unread);
    read.disabled = actionButton("delete").disabled = refreshing || bulk || pending.has(selected.id);
  }
}

function renderList() {
  list.innerHTML = page.items.map(mail => messageRow(mail, selected?.id === mail.id)).join("")
    + (page.hasMore ? '<button class="more" data-action="more">加载更多</button>' : "");
  if (!page.items.length && !page.hasMore) {
    list.innerHTML = `<div class="empty">${icon("inbox")}${search.value.trim() ? "没有匹配的邮件" : unread ? "暂无未读邮件" : boxes.length ? "暂无邮件，点击刷新查看新邮件" : "请先添加收件地址"}</div>`;
  }
}

async function loadList(more = false) {
  clearTimeout(searchTimer);
  const version = ++listVersion;
  const query: MailQuery = { ...scope(), search: search.value.trim(), unread };
  const base = cache.get(mailboxId) ?? cache.get(undefined);
  const last = page.items.at(-1);
  if (more && last) query.before = [last.receivedAt, last.id];
  loading = true;
  updateTools();
  try {
    let result: MailPage;
    if (!Object.values(query.snapshot).some(Boolean)) result = emptyPage();
    else if (base && !base.hasMore) result = { items: base.items.filter(item => matches(item, query)), hasMore: false };
    else if (!more && !query.search && !unread && cache.has(mailboxId)) result = cache.get(mailboxId)!;
    else result = await repository.messages(query);
    if (version !== listVersion) return;
    page = more ? { items: [...page.items, ...result.items], hasMore: result.hasMore } : result;
    if (!query.search && !unread) cache.set(mailboxId, page);
    renderList();
    if (!more) list.scrollTop = 0;
  } catch (err) {
    if (version === listVersion) {
      toast(errorText(err));
      if (!page.items.length) list.innerHTML = '<button class="more" data-action="retry">加载失败，点击重试</button>';
    }
  } finally {
    if (version === listVersion) { loading = false; updateTools(); }
  }
}

async function refresh(id?: string, source?: HTMLElement) {
  if (refreshing || pending.size || bulk) return;
  refreshing = true;
  source?.classList.add("spinning");
  updateTools();
  try {
    const fresh = await repository.mailboxes(id);
    if (id) {
      if (!fresh[0]) throw new Error("邮箱地址不存在");
      boxes = boxes.map(box => box.id === id ? fresh[0] : box);
      cache.delete(id);
      cache.delete(undefined);
    } else {
      boxes = fresh;
      cache.clear();
    }
    renderSidebar();
    if (!id || inScope(id)) await loadList();
    if (source && id && mailboxId && mailboxId !== id) toast(`${fresh[0].localPart} 已刷新`);
  } catch (err) {
    toast(errorText(err));
    if (!boxes.length) list.innerHTML = '<button class="more" data-action="refresh-all">加载失败，点击重试</button>';
  } finally {
    refreshing = false;
    source?.classList.remove("spinning");
    updateTools();
  }
}

function showDetail(mail?: MailDetail) {
  ++detailVersion;
  selected = mail;
  app.classList.toggle("reading", !!mail);
  list.querySelector('[aria-current="true"]')?.setAttribute("aria-current", "false");
  if (mail) list.querySelector(`[data-id="${CSS.escape(mail.id)}"]`)?.setAttribute("aria-current", "true");
  reader.innerHTML = mail ? detailMarkup(mail) : `<div class="empty">${icon("open")}选择一封邮件查看</div>`;
  updateTools();
}

function select(id?: string, onlyUnread = false) {
  app.classList.remove("drawer");
  mailboxId = id;
  unread = onlyUnread;
  showDetail();
  renderSidebar();
  page = emptyPage();
  list.innerHTML = "";
  return loadList();
}

function eachSummary(fn: (mail: MailSummary) => void) {
  for (const data of new Set([page, ...cache.values()])) data.items.forEach(fn);
  details.forEach(fn);
  if (selected) fn(selected);
}

function changeCount(mail: MailSummary, delta: number) {
  const box = boxes.find(item => item.id === mail.mailboxId);
  if (!box) return;
  box.unreadCount = Math.max(0, box.unreadCount + delta);
  el(`[data-action="box"][data-id="${CSS.escape(box.id)}"] .count`).textContent = String(box.unreadCount || "");
  el('[data-action="unread"] .count').textContent = String(count() || "");
}

// Keep the current row in place even in the unread view until the next filter/refresh.
function patchUnread(mail: MailDetail, value: boolean) {
  if (mail.unread === value) return;
  changeCount(mail, value ? 1 : -1);
  mail.unread = value;
  eachSummary(item => { if (item.id === mail.id) item.unread = value; });
  const row = list.querySelector<HTMLElement>(`[data-id="${CSS.escape(mail.id)}"]`);
  if (row) row.dataset.unread = String(value);
  updateTools();
}

async function toggleRead(mail: MailDetail) {
  if (pending.has(mail.id) || bulk) return;
  const wasUnread = mail.unread;
  pending.add(mail.id);
  patchUnread(mail, !wasUnread);
  try { await repository.setRead(mail.id, wasUnread); }
  catch (err) { patchUnread(mail, wasUnread); throw err; }
  finally { pending.delete(mail.id); updateTools(); }
}

async function openMessage(id: string) {
  if (selected?.id === id) { ++detailVersion; return; }
  const version = ++detailVersion;
  const mail = details.get(id) || await repository.message(id);
  if (version !== detailVersion) return;
  if (details.size >= 8) details.delete(details.keys().next().value!);
  const summary = page.items.find(item => item.id === id);
  if (summary) mail.unread = summary.unread;
  details.set(id, mail);
  showDetail(mail);
  if (mail.unread) await toggleRead(mail);
}

async function markAll() {
  const target = scope();
  bulk = true;
  updateTools();
  try {
    await repository.markAllRead(target);
    const included = (id: string) => Object.hasOwn(target.snapshot, id);
    for (const box of boxes) if (included(box.id)) box.unreadCount = 0;
    eachSummary(mail => { if (included(mail.mailboxId)) mail.unread = false; });
    for (const row of list.querySelectorAll<HTMLElement>('[data-unread="true"]')) {
      if (!page.items.find(item => item.id === row.dataset.id)?.unread) row.dataset.unread = "false";
    }
    if (unread && mailboxId === target.mailboxId) { page = emptyPage(); renderList(); }
    renderSidebar();
    toast("已全部标为已读");
  } finally { bulk = false; updateTools(); }
}

async function remove(mail: MailDetail) {
  if (!confirm("确定删除这封邮件及其附件吗？")) return;
  pending.add(mail.id);
  updateTools();
  try {
    await repository.deleteMessage(mail.id);
    if (mail.unread) changeCount(mail, -1);
    details.delete(mail.id);
    for (const data of new Set([page, ...cache.values()])) data.items = data.items.filter(item => item.id !== mail.id);
    if (selected === mail) showDetail();
    list.querySelector(`[data-id="${CSS.escape(mail.id)}"]`)?.remove();
    if (!page.items.length) renderList();
    toast("邮件已删除");
  } finally { pending.delete(mail.id); updateTools(); }
}

async function pause() {
  const box = activeBox();
  const active = !(box?.active ?? boxes.some(item => item.active));
  const target = box?.id;
  await repository.setMailboxActive(target, active);
  for (const item of boxes) if (!target || item.id === target) item.active = active;
  renderSidebar();
  toast(active ? "已恢复收件" : "已暂停收件");
}

let objectUrl = "";
let controller: AbortController | undefined;
preview.addEventListener("close", () => {
  controller?.abort();
  el("#media").replaceChildren();
  URL.revokeObjectURL(objectUrl);
});
async function previewFile(mail: MailDetail, file: Attachment) {
  const type = previewType(file.contentType);
  if (!type) return;
  const media = el("#media");
  const name = document.createElement("strong");
  name.textContent = file.filename;
  el("#preview header").innerHTML = "";
  el("#preview header").appendChild(name);
  el("#preview header").insertAdjacentHTML("beforeend", download(mail.id, file) + button("close-preview", "close", "关闭预览"));
  media.textContent = "正在加载…";
  preview.showModal();
  controller = new AbortController();
  const { signal } = controller;
  try {
    const url = repository.attachmentUrl(mail.id, file.id);
    const response = await fetch(url.startsWith("/") ? url + "?inline=1" : url, { signal });
    if (!response.ok || previewType(response.headers.get("content-type") || "") !== type) throw new Error();
    const data = await response.blob();
    if (signal.aborted) return;
    if (type.startsWith("text/")) {
      const pre = document.createElement("pre");
      const limit = 512 * 1024;
      pre.textContent = await data.slice(0, limit).text() + (data.size > limit ? "\n…仅预览前 512 KB，请下载查看完整内容。" : "");
      if (!signal.aborted) media.replaceChildren(pre);
    } else {
      const node = type.startsWith("image/") ? document.createElement("img") : document.createElement("video");
      if (node instanceof HTMLVideoElement) node.controls = true;
      node.onerror = () => { if (!signal.aborted) media.textContent = "浏览器无法预览，请下载查看"; };
      node.src = objectUrl = URL.createObjectURL(data);
      media.replaceChildren(node);
    }
  } catch {
    if (!signal.aborted) media.textContent = "预览失败，请下载查看";
  }
}

async function handleAction(node: HTMLButtonElement) {
  const id = node.dataset.id;
  switch (node.dataset.action) {
    case "menu": app.classList.add("drawer"); return;
    case "close-nav": app.classList.remove("drawer"); return;
    case "all": return select();
    case "unread": return select(undefined, true);
    case "box": return select(id);
    case "filter": return select(mailboxId, !unread);
    case "refresh-all": return refresh(undefined, node);
    case "refresh-box": return refresh(id, node);
    case "refresh": return refresh(mailboxId, node);
    case "more": if (!loading) return loadList(true); return;
    case "retry": return loadList();
    case "open": return openMessage(id!);
    case "back": return showDetail();
    case "read": if (selected) return toggleRead(selected); return;
    case "read-all": return markAll();
    case "delete": if (selected) return remove(selected); return;
    case "pause": return pause();
    case "new":
      el("#form-error").textContent = "";
      el<HTMLFormElement>("#mailbox-form").reset();
      create.showModal();
      return;
    case "cancel": return create.close();
    case "preview": if (selected) return previewFile(selected, selected.attachments.find(file => file.id === id)!); return;
    case "close-preview": return preview.close();
    case "demo": return toast("演示附件，暂无下载文件");
  }
}

app.addEventListener("click", async event => {
  const node = (event.target as Element).closest<HTMLButtonElement>("[data-action]");
  if (!node) return;
  event.preventDefault();
  if (node.dataset.action === "pause") node.disabled = true;
  try { await handleAction(node); }
  catch (err) { toast(errorText(err)); }
  finally { if (node.dataset.action === "pause") node.disabled = false; }
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !create.open && !preview.open) app.classList.remove("drawer");
});
search.addEventListener("input", () => {
  ++listVersion;
  clearTimeout(searchTimer);
  updateTools();
  searchTimer = window.setTimeout(() => { showDetail(); void loadList(); }, 300);
});
el("#mailbox-form").addEventListener("submit", async event => {
  event.preventDefault();
  const submit = el<HTMLButtonElement>('#create [type="submit"]');
  submit.disabled = true;
  try {
    const box = await repository.createMailbox(el<HTMLInputElement>("#local-part").value);
    boxes.unshift(box);
    create.close();
    renderSidebar();
    toast("收件地址已创建");
  } catch (err) { el("#form-error").textContent = errorText(err); }
  finally { submit.disabled = false; }
});

renderSidebar();
showDetail();
void repository.domain().then(domain => { el("#domain").textContent = "@" + domain; }).catch(err => toast(errorText(err)));
void refresh().then(() => {
  const id = new URLSearchParams(location.search).get("message");
  if (id) return openMessage(id);
}).catch(err => toast(errorText(err)));
