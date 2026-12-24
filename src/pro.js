"use strict";

let langPref = "auto";
let pageLang = "";
let zh = false;
const t = (en, cn) => zh ? cn : en;
const app = document.querySelector("#app");
const notice = document.querySelector("#notice");
const langSelect = document.querySelector("#xh-lang");

function applyLang() {
  const resolved = xhResolveLang(langPref, pageLang, chrome.i18n.getUILanguage());
  zh = resolved === "zh" || String(resolved).startsWith("zh");
  document.documentElement.lang = zh ? "zh-Hans" : "en";
  document.querySelector("#history").textContent = t("Local History ↗", "本地历史 ↗");
  if (langSelect) langSelect.value = langPref;
}

async function loadLang() {
  const data = await chrome.storage.local.get(["xhLang","xhPageLang"]);
  langPref = xhLangPref(data.xhLang);
  pageLang = data.xhPageLang || "";
  applyLang();
}

let state;
let selectedScope = null;
let busy = false;
let refreshing = false;
let revision = 0;
let email = "";
let sent = false;
let retryAt = 0;
let refreshUntil = 0;
let selectedPlan = "monthly";
let checkout = null;
const checkoutKey = "xh-pending-checkout";
// Only remember which account to refresh. Neither the checkout URL nor a
// client-side flag is evidence of payment. /me remains authoritative.
function trackCheckout(value) {
  checkout = value;
  refreshUntil = 0;
  try {
    if (value) localStorage.setItem(checkoutKey, JSON.stringify(value));
    else localStorage.removeItem(checkoutKey);
  } catch { /* Poll in memory when storage is unavailable. */ }
}

function restoreCheckout(next) {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(checkoutKey)); } catch { return; }
  if (!saved) return;
  if (!next.user || saved.owner !== next.user.id || next.pro ||
      !["monthly","yearly"].includes(saved.plan) || !(saved.expires > Date.now())) {
    trackCheckout(null);
    return;
  }
  selectedPlan = saved.plan;
  checkout = saved;
}

function waiting() {
  const yearly = checkout.plan === "yearly";
  const checking = Date.now() < refreshUntil;
  return `<section data-checkout class="summary" aria-live="polite">
    <div class="row">
      <h2>${checking ? t("Waiting for payment confirmation", "等待付款确认") : t("Payment not yet confirmed", "尚未确认付款")}</h2>
      <span class="tag">${yearly ? t("Yearly", "按年订阅") : t("Monthly", "按月订阅")}</span>
    </div>
    <p>${checking
      ? t("Finish checkout in Creem and return here. We’ll check automatically for two minutes.", "在 Creem 完成付款后回到这里。页面会在两分钟内自动查询开通状态。")
      : t("If you paid, check again in a moment. Please don’t pay twice.", "如果已付款，请稍后再次查询，避免重复支付。")}</p>
    <p data-feedback hidden></p>
    <div class="actions">
      ${button("refresh", t("Check now", "立即查询"), "primary")}
      ${button("back", t("Back to plans", "返回套餐"), "link")}
    </div>
  </section>`;
}
const esc = value => String(value ?? "").replace(/[&<>"']/g, char => "&#" + char.charCodeAt(0) + ";");
const date = ts => new Date(ts).toLocaleString(undefined, {dateStyle:"medium", timeStyle:"short"});
const button = (action, label, cls = "") =>
  `<button type="button" class="${cls}" data-action="${action}">${label}</button>`;
const submit = (action, label) =>
  `<button type="submit" class="primary" data-action="${action}">${label}</button>`;
const option = (name, value, label, detail = "") =>
  `<label class="option"><input type="radio" name="${name}" value="${value}" required>
    <span><strong>${label}</strong>${detail ? `<small>${detail}</small>` : ""}</span></label>`;
const cloud = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
  <path d="M7 19a5 5 0 0 1-.8-9.94A6.5 6.5 0 0 1 19 11a4 4 0 0 1-1 8Z"/>
</svg>`;

function login() {
  if (sent) return `
    <h1>${t("Check your inbox", "查看邮箱")}</h1>
    <p>${t("Enter the six-digit code sent to", "请输入发送到以下邮箱的六位验证码")} <strong>${esc(email)}</strong></p>
    <form data-form="verify">
      <label>${t("Verification code", "验证码")}
        <input name="code" required inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code">
      </label>
      <div class="actions">
        ${submit("verify", t("Sign in", "登录"))}
        ${button("resend", t("Resend code", "重新发送"))}
        ${button("change", t("Change email", "更换邮箱"), "link")}
      </div>
    </form>`;
  return `
    <h1>${t("Your history across devices", "换台电脑，接着看")}</h1>
    <p>${t("Back up posts you’ve seen on X and find them again on any computer with X History Pro.", "使用 X History Pro 备份看过的帖子，在另一台安装了插件的电脑上也能找回。")}</p>
    <div class="summary">
      <div class="row">${cloud}<strong>${t("Cloud sync", "云同步")}</strong></div>
      <p>${t("Pro syncs your X history to Cloudflare; you can pause or turn off any account anytime.", "Pro 会将你的 X 历史同步到 Cloudflare；你可以随时暂停或关闭任一账号的同步。")}</p>
      <p>${t(`This browser holds ${state.localCount} posts. Signing in is free.`, `此浏览器保存了 ${state.localCount} 条记录。登录免费。`)}</p>
    </div>
    <form data-form="request">
      <label>${t("Email address", "邮箱地址")}
        <input name="email" type="email" placeholder="you@example.com" maxlength="254" required autocomplete="email" value="${esc(email)}">
      </label>
      <div class="actions">${submit("request", t("Send login code", "发送登录验证码"))}</div>
      <p><small>${t("Verifying a new email creates an account.", "首次验证邮箱后将自动创建账号。")}</small></p>
    </form>`;
}

function plans() {
  const name = chrome.runtime.getManifest().name;
  const staging = name.includes("(staging)");
  const live = name === "X History";
  const plan = (value, label, price, interval) => `
    <label class="plan">
      <span class="plan-title">
        <input type="radio" name="plan" value="${value}" required ${selectedPlan === value ? "checked" : ""}>
        ${label}
        ${staging && value === "yearly" ? `<span class="tag">${t("Save 37%", "省 37%")}</span>` : ""}
      </span>
      ${staging || live ? `<span class="plan-price">US$${price}</span>` : ""}
      <small>${interval}</small>
    </label>`;
  return `<form data-form="checkout" class="plans">
    <div class="row">
      <h2>${t("Upgrade to Pro", "升级到 Pro")}</h2>
      ${staging ? `<span class="tag">${t("Test mode · No charge", "测试模式 · 不会扣款")}</span>` : ""}
    </div>
    <p>${t("Back up your X history and find posts on another computer. Pro syncs your X history to Cloudflare; you can pause or turn off any account anytime.", "云端备份 X 浏览历史，换台电脑也能找回看过的帖子。Pro 会将你的 X 历史同步到 Cloudflare；你可以随时暂停或关闭任一账号的同步。")}</p>
    <div class="plan-grid" role="radiogroup" aria-label="${t("Billing cycle", "计费周期")}">
      ${plan("monthly", t("Monthly", "月付"), "1.99", t("Billed every month", "每月扣款一次"))}
      ${plan("yearly", t("Yearly", "年付"), live ? "11.99" : "14.99", t("Billed once a year", "每年扣款一次"))}
    </div>
    <small>${t("Creem shows the total and taxes before payment. Your subscription renews automatically until canceled.", "价格和税费以 Creem 结账页为准。订阅自动续费，可随时取消。")}</small>
    ${live ? `<small>${t("Cancel renewal to keep access through the paid period. Use your X History Pro email at checkout.", "取消续费后，权益保留至已付周期结束。请用登录 Pro 的邮箱结账。")}</small>` : ""}
    ${submit("checkout", t("Continue to Creem ↗", "前往 Creem 结账 ↗"))}
  </form>`;
}

function scopeLabel(id) {
  if (id==="legacy") return t("Unassigned archive","旧版归档");
  const account = state.accounts.find(a=>a.id===id);
  return account?.handle ? "@"+account.handle+" · "+id : "X ID "+id;
}

function accountPicker() {
  const options = state.accounts.map(({id,mode})=>
    `<option value="${esc(id)}" ${selectedScope===id?"selected":""}>${esc(scopeLabel(id))}${mode!=="off" ? t(" · Sync enabled"," · 已开启同步"):""}</option>`);
  return `<section>
    <label for="xh-scope"><strong>${t("X account","X 账号")}</strong></label>
    <select id="xh-scope">
      <option value="">${t("Follow X","跟随 X 切换")}${state.activeScope ? " · "+esc(scopeLabel(state.activeScope)) : t(" · Not detected"," · 未识别")}</option>
      ${options.join("")}
    </select>
    <p>${t("One Pro subscription covers all your X accounts. Each account has its own history and sync settings.","一份 Pro 订阅可用于多个 X 账号。每个账号的历史记录和同步开关独立。")}</p>
    ${state.scope ? `<small>${t(`${state.localCount} local posts in this library`,`当前历史库有 ${state.localCount} 条本地记录`)}</small>` : ""}
  </section>`;
}

function syncPanel() {
  if (state.scope==="legacy") return `<p>${t("Older history has no verified X account. It stays separate and won’t be uploaded.","旧版记录无法确认所属 X 账号，已独立归档，不会上传。")}</p>`;
  if (state.needsMergeConfirm) return `<section>
    <h2>${t("Local history from another Pro account", "本地历史来自另一个 Pro 账号")}</h2>
    <p>${t("This browser still has local history from a previous Pro sign-in. Choose whether to merge it into the current Pro account.", "此浏览器仍保留上一次 Pro 登录留下的本地历史。请选择是否合并到当前 Pro 账号。")}</p>
    <div class="actions">
      ${button("enable", t("Merge local history", "合并本地历史"), "primary")}
      ${button("cloud-only", t("Use cloud history only", "仅使用云端历史"))}
    </div>
  </section>`;
  if (!state.scope || state.scope!==state.activeScope) return `<p>${t(
    "Sync paused. Open X and sign in to this account. Make sure active X tabs show the same account.",
    "同步已暂停。请打开 X 并登录对应账号，确保当前可用的 X 标签页显示同一账号。")}</p>
    ${state.mode!=="off"?button("disable",t("Turn off sync","关闭同步")):""}`;

  const enabled = state.mode !== "off";
  return `<div class="summary">
    <div class="sync-toggle">
      <div class="row">${cloud}<strong>${t("Cloud sync", "云同步")}: ${enabled ? t("On", "开") : t("Off", "关")}</strong></div>
      <label class="display-option"><input type="checkbox" data-sync-toggle ${enabled ? "checked" : ""} ${state.pro ? "" : "disabled"}>
        <span>${enabled ? t("On", "开") : t("Off", "关")}</span></label>
    </div>
    <small>${state.lastSync ? t("Last synced ", "上次同步 ") + date(state.lastSync) : t("Waiting for the first sync", "等待首次同步")} · ${t(`${state.pending} pending`, `${state.pending} 条待同步`)}</small>
    ${state.error ? `<p class="error">${esc(explain(state.error))}</p>` : ""}
    <div class="actions">
      ${enabled && state.pro ? button("sync", t("Sync now", "立即同步"), "primary") : ""}
    </div>
  </div>`;
}

function displaySettings() {
  return `<section>
    <h2>${t("Display", "显示设置")}</h2>
    <label class="display-option"><input type="checkbox" data-pref="xhHideNativeHistory">
      <span>${t("Hide X’s native History tab", "隐藏 X 原生「历史」入口")}</span></label>
    <label class="display-option"><input type="checkbox" data-pref="xhHideSidebar">
      <span>${t("Hide X History sidebar button", "隐藏 X History 侧栏入口")}</span></label>
    <p>${t("History keeps recording in the background. Use the toolbar icon to open Local History.", "历史仍会在后台继续记录。可用工具栏图标打开本地历史。")}</p>
  </section>`;
}

function account() {
  const through = state.periodEnd && state.pro
    ? `<p>${t("Pro access through ", "Pro 有效期至 ")}${date(state.periodEnd)}</p>` : "";
  const manage = state.canManage ? button("portal", t("Manage subscription ↗", "管理订阅 ↗")) : "";
  return `
    <div class="row">
      <h1>${t("Account", "我的账号")} <span class="tag">${state.pro ? "Pro" : t("Free", "免费版")}</span></h1>
      ${checkout ? "" : button("refresh", t("Refresh status", "刷新状态"), "link")}
    </div>
    <p>${esc(state.user.email)}</p>
    ${through}
    ${state.status === "scheduled_cancel" ? `<p>${t("Auto-renewal is off.", "自动续费已关闭。")}</p>` : ""}
    ${manage ? `<div class="actions">${manage}</div>` : ""}
    ${state.pro ? "" : checkout ? waiting() : plans()}
    ${accountPicker()}
    ${syncPanel()}
    ${state.scope ? `<section>
      <h2>${t("Cloud data", "云端数据")}</h2>
      <p>${t("Export a JSON copy or erase cloud history. Local records stay on each device.", "可导出 JSON 副本或删除云端历史。各设备上的本地历史会保留。")}</p>
      <div class="actions">
        ${button("export", t("Export", "导出"))}
        ${button("erase", t("Erase cloud history", "删除云端历史"), "danger")}
      </div>
    </section>` : ""}
    <section>
      <h2>${t("This device", "当前设备")}</h2>
      <p>${t("Local history remains after sign-out. Check it before syncing with another account.", "退出后本地记录仍会保留。切换账号前请核对本地历史，以免上传给其他账号。")}</p>
      <div class="actions">${button("logout", t("Sign out", "退出登录"))}</div>
    </section>`;
}

function message(text = "", error = false) {
  notice.textContent = text;
  notice.hidden = !text;
  notice.classList.toggle("error", error);
}

function render() {
  if (selectedScope && selectedScope!==state?.scope) selectedScope=null;
  app.innerHTML = (!state ? button("state", t("Retry", "重试")) : state.user ? account() : login()) + displaySettings();
  fillPrefs();
}

async function fillPrefs() {
  const data = await chrome.storage.local.get(["xhHideNativeHistory","xhHideSidebar"]);
  for (const input of app.querySelectorAll("[data-pref]")) {
    input.checked = !!data[input.dataset.pref];
  }
}

function feedback(text) {
  const line = app.querySelector("[data-feedback]");
  if (!line) return;
  line.hidden = !text;
  line.textContent = text;
}

function explain(error) {
  const messages = {
    "Enter a valid email address.": t(error, "请输入有效的邮箱地址。"),
    "Please wait before requesting another code.": t(error, "请稍后再获取验证码。"),
    "Invalid or expired verification code.": t(error, "验证码无效或已过期，请检查或重新获取。"),
    "Could not send the code. Please try again later.": t(error, "验证码发送失败，请稍后重试。"),
    "Sign-in is not configured.": t(error, "登录服务尚未配置。"),
    "Failed to fetch": t("Connection failed. Check your network and try again.", "连接失败，请检查网络后重试。"),
    x_account_changed: t("X account changed. Check your selection and try again.", "X 账号已变化，请核对后重试。"),
    x_account_unknown: t("Open X to identify your account.", "请打开 X 确认当前账号。"),
    account_changed: t("Your account changed. Review this page before continuing.", "登录账号已变更，请核对后再继续。"),
    pro_required: t("Sync is off. Check your subscription.", "同步已关闭，请检查订阅状态。"),
    cloud_erased: t("Cloud history was erased. This device stopped syncing.", "云端历史已删除，本设备已停止同步。"),
    retry_sync: t("Another device just synced. Try again.", "另一台设备刚完成同步，请重试。"),
    "Please sign in.": t(error, "登录已过期，请重新登录。"),
    unauthorized: t("Sign in again to continue.", "请重新登录。"),
    billing_mode_mismatch: t("Billing configuration mismatch. Checkout is disabled.", "支付环境配置不匹配，已停用结账。"),
    billing_unconfigured: t("Billing is not set up yet.", "支付服务尚未配置。"),
    already_subscribed: t("You already have Pro. Refresh your status.", "你已开通 Pro，请刷新状态。"),
    billing_email_mismatch: t("Your billing email differs from your login email.", "账单邮箱和登录邮箱不同。"),
    billing_unavailable: t("Creem is unavailable. Try again later.", "Creem 暂时无法访问，请稍后重试。"),
  };
  return Object.hasOwn(messages, error) ? messages[error] : error;
}

async function request(action, params = {}) {
  const response = await chrome.runtime.sendMessage({ type: "xh:pro", action, scope:["state","refresh"].includes(action) ? selectedScope : state?.scope, ...params, accountId: state?.user?.id || null });
  if (!response?.ok) throw new Error(response?.error || t("Please try again.", "请稍后重试。"));
  return response.value;
}

function download(data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type:"application/json"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = "x-history-cloud.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function countdown() {
  const resend = app.querySelector('[data-action="resend"]');
  if (!resend) return;
  const seconds = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
  resend.disabled = busy || seconds > 0;
  resend.textContent = t("Resend code", "重新发送") + (seconds ? ` (${seconds}s)` : "");
}

async function act(action, params = {}, silent = false) {
  if (busy) return;
  if (action === "back") {
    revision++;
    trackCheckout(null);
    message();
    render();
    return;
  }
  if (action === "checkout" && checkout) return;
  if (action === "change") {
    sent = false;
    message();
    render();
    app.querySelector("[name=email]").focus();
    return;
  }
  if (action === "logout" && state.accounts.some(a=>a.pending) &&
      !confirm(t("Signing out discards pending sync changes for all X accounts on this device. Continue?", "退出将丢弃此设备上所有 X 账号的待同步更改。是否继续？"))) return;
  if (action === "disable" && state.pending &&
      !confirm(t("Unsynced changes for this X account will be removed from the sync queue. Continue?", "此 X 账号还有未同步的更改，继续操作会丢弃待同步队列。是否继续？"))) {
    render();
    return;
  }
  if (action === "erase" && !confirm(scopeLabel(state.scope)+"\n"+t("Permanently delete cloud history and stop sync on all devices? This cannot be undone. Local history stays on each device.", "永久删除云端历史并停止所有设备的同步？此操作无法撤销，各设备上的本地历史会保留。"))) return;
  if (action === "disable" && !confirm(t("Stop syncing on this device? Existing cloud history stays in your account.", "停止当前设备的同步？已有云端记录将继续保留。"))) {
    render();
    return;
  }
  if (action === "cloud-only" && !confirm(t(
    "Clear local history for this X account and replace it with cloud history?",
    "清空此 X 账号的本地历史，并用云端历史替换？"))) return;
  if (action === "resend") {
    action = "request";
    params = {email};
  }
  // A background poll must never swallow a click or override a newer action.
  if (silent && refreshing) return;
  const current = ++revision;
  if (silent) refreshing = true;
  else {
    busy = true;
    message();
    app.querySelectorAll("button, input, select").forEach(el => el.disabled = true);
    app.setAttribute("aria-busy", "true");
  }
  try {
    let result;
    try {
      result = await request(action, params);
    } catch (error) {
      if (action !== "checkout" || error.message !== "already_subscribed") throw error;
      action = "refresh";
      result = await request("refresh");
    }
    if (action === "request") {
      email = params.email;
      retryAt = Date.now() + 60000;
      sent = true;
    } else if (action === "verify" || action === "logout") {
      sent = false;
      email = "";
      trackCheckout(null);
      selectedPlan = "monthly";
    } else if (action === "export") {
      download(result);
    } else if (action === "checkout") {
      trackCheckout({owner:state.user.id, plan:params.plan, expires:Date.now()+30*60000});
      refreshUntil = Date.now()+120000;
      render();
      return;
    } else if (action === "portal") {
      refreshUntil = Date.now() + 120000;
      message(t("Return here after completing your changes in Creem.", "请在 Creem 完成操作后返回此页。"));
    }
    const next = ["refresh", "state"].includes(action) ? result : await request("state");
    if (current !== revision) return;
    if (!silent || JSON.stringify(state) !== JSON.stringify(next)) {
      if (!state) restoreCheckout(next);
      else if (next.user?.id !== state.user?.id) {
        trackCheckout(null);
        selectedPlan = "monthly";
        if (silent) message(explain("account_changed"), true);
      } else if (state.user && next.pro && !state.pro) {
        trackCheckout(null);
        message(t("Pro is active. Cloud sync is on for this X account unless you turn it off.", "Pro 已开通。除非你关闭，否则此 X 账号的云同步已开启。"));
      }
      state = next;
      render();
      if (sent) app.querySelector("[name=code]")?.focus();
    }
    if (checkout && action === "refresh") {
      feedback(silent ? "" : t("Still waiting for confirmation. Please don’t pay twice.", "暂未收到付款确认，请勿重复支付。"));
    }
  } catch (error) {
    // A session can expire or be replaced by another settings tab.
    if (silent || ["account_changed", "unauthorized", "Please sign in.", "cloud_erased", "pro_required"].includes(error.message) || action === "enable") {
      const local = await request("state").catch(() => null);
      if (current !== revision) return;
      if (local && (local.user?.id !== state?.user?.id || local.mode !== state?.mode || local.pro !== state?.pro)) {
        const changed = local.user?.id !== state?.user?.id;
        state = local;
        sent = false;
        if (changed || local.pro) trackCheckout(null);
        if (changed) selectedPlan = "monthly";
        render();
        if (changed) message(explain("account_changed"), true);
      }
    }
    if (checkout && action === "refresh") {
      feedback(t("Couldn’t check payment. Check your connection and try again.", "暂时无法查询付款状态，请检查网络后重试。"));
    } else if (!silent) {
      message(explain(error.message), true);
      if (!state) render();
    }
  } finally {
    if (silent) refreshing = false;
    else {
      busy = false;
      app.removeAttribute("aria-busy");
      app.querySelectorAll("button, input, select").forEach(el => el.disabled = false);
      countdown();
    }
  }
}

app.addEventListener("change", event => {
  if (event.target.id === "xh-scope") {
    selectedScope = event.target.value || null;
    act("state");
  }
  if (event.target.name === "plan") selectedPlan = event.target.value;
  if (event.target.matches("[data-pref]")) {
    chrome.storage.local.set({[event.target.dataset.pref]: event.target.checked});
  }
  if (event.target.matches("[data-sync-toggle]")) {
    act(event.target.checked ? "enable" : "disable", event.target.checked ? {mode:"all"} : {});
  }
});
langSelect?.addEventListener("change", async () => {
  langPref = xhLangPref(langSelect.value);
  await chrome.storage.local.set({xhLang: langPref});
  applyLang();
  render();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.xhLang || changes.xhPageLang) {
    if (changes.xhLang) langPref = xhLangPref(changes.xhLang.newValue);
    if (changes.xhPageLang) pageLang = changes.xhPageLang.newValue || "";
    applyLang();
    if (state) render();
  }
});
app.addEventListener("submit", event => {
  event.preventDefault();
  const form = event.target;
  const data = Object.fromEntries(new FormData(form));
  if (form.dataset.form === "verify") data.email = email;
  act(form.dataset.form, data);
});
app.addEventListener("click", event => {
  const action = event.target.closest("button[type=button]")?.dataset.action;
  if (action) act(action);
});

setInterval(countdown, 1000);
function refresh() {
  if (state?.user && !document.hidden) act("refresh", {}, true);
}
function resume() {
  if (!state?.user || document.hidden || busy) return;
  if (checkout && Date.now() >= checkout.expires) {
    trackCheckout(null);
    render();
  } else if (checkout) {
    const expired = Date.now() >= refreshUntil;
    refreshUntil = Math.min(checkout.expires, Date.now()+120000);
    if (expired) render();
  }
  refresh();
}
window.addEventListener("focus", resume);
window.addEventListener("online", resume);
document.addEventListener("visibilitychange", resume);
// Chromium can activate an extension tab without firing window focus.
chrome.tabs?.getCurrent().then(tab => {
  if (tab) chrome.tabs.onActivated.addListener(({tabId}) => {
    if (tabId === tab.id) resume();
  });
});
setInterval(() => {
  if (!state?.user || document.hidden || busy) return;
  if (Date.now() < refreshUntil) refresh();
  else if (checkout && refreshUntil && !refreshing) {
    refreshUntil = 0;
    render();
  }
  else if (!checkout) act("state", {}, true);
}, 5000);
loadLang().then(()=>act("state")).then(resume);
