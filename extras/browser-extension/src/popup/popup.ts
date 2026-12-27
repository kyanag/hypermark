import "../styles/popup.css";
import { BlocklistMatcher, Config, createService, MarkStatus } from "../core";

// DOM 元素
const settingsBtn = document.getElementById("settings-btn") as HTMLButtonElement;
const healthBtn = document.getElementById("health-btn") as HTMLButtonElement;
const healthDot = document.getElementById("health-dot")!;

// 首次使用向导
const setupView = document.getElementById("setup-view")!;
const mainView = document.getElementById("main-view")!;
const setupForm = document.getElementById("setup-form") as HTMLFormElement;
const setupApiUrlInput = document.getElementById("setup-api-url") as HTMLInputElement;
const setupError = document.getElementById("setup-error")!;
const setupConnectBtn = document.getElementById("setup-connect-btn") as HTMLButtonElement;

const currentDomainEl = document.getElementById("current-domain")!;
const currentBadge = document.getElementById("current-badge")!;
const currentHint = document.getElementById("current-hint")!;
const pageStatus = document.getElementById("page-status")!;
const pageStatusText = document.getElementById("page-status-text")!;
const restoreBtn = document.getElementById("restore-btn") as HTMLButtonElement;

const blocklistCount = document.getElementById("blocklist-count")!;
const blocklistInput = document.getElementById("blocklist-input") as HTMLInputElement;
const addBtn = document.getElementById("add-btn") as HTMLButtonElement;
const blocklistError = document.getElementById("blocklist-error")!;
const blocklistItems = document.getElementById("blocklist-items")!;

const popupStatus = document.getElementById("popup-status")!;
const popupStatusText = document.getElementById("popup-status-text")!;
const popupStatusAction = document.getElementById("popup-status-action") as HTMLButtonElement;

const adminBtn = document.getElementById("admin-btn") as HTMLButtonElement;

let currentHost = "";
let matchedRule: string | null = null;
let statusTimer: ReturnType<typeof setTimeout> | null = null;
let statusAction: (() => Promise<void>) | null = null;

/* ========== 通用 ========== */

/** 规范化服务器地址：允许省略协议，自动补 http://，去掉末尾斜杠 */
function normalizeApiUrl(raw: string): string | null {
  let value = raw.trim().replace(/\/+$/, "");
  if (!value) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = "http://" + value;

  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return value;
  } catch {
    return null;
  }
}

async function openSettings() {
  const base = normalizeApiUrl(await Config.getApiUrl()) ?? Config.DEFAULTS.api;
  chrome.tabs.create({ url: base + "/extension.html#settings" });
}

async function openAdmin() {
  const base = normalizeApiUrl(await Config.getApiUrl());
  if (!base) {
    void openSettings();
    return;
  }
  chrome.tabs.create({ url: base + "/" });
}

/* ========== 首次使用向导 ========== */

function showSetup(apiUrl: string) {
  mainView.classList.add("d-none");
  setupView.classList.remove("d-none");
  setupApiUrlInput.value = apiUrl || Config.DEFAULTS.api;
  setupApiUrlInput.focus();
  setupApiUrlInput.select();
}

function setSetupError(message: string | null) {
  setupError.textContent = message ?? "";
  setupError.classList.toggle("d-none", !message);
  setupApiUrlInput.classList.toggle("is-invalid", !!message);
}

async function checkServerHealth(baseUrl: string): Promise<boolean> {
  try {
    const res = await fetch(baseUrl + "/api/health", {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function connectSetup() {
  const baseUrl = normalizeApiUrl(setupApiUrlInput.value);
  if (!baseUrl) {
    setSetupError("服务器地址格式无效，例如 http://localhost:5000");
    setupApiUrlInput.focus();
    return;
  }

  setSetupError(null);
  setupConnectBtn.disabled = true;
  setupConnectBtn.textContent = "正在连接...";

  try {
    if (!(await checkServerHealth(baseUrl))) {
      setSetupError("无法连接服务器，请确认 HyperMark 服务已启动且地址正确");
      setupApiUrlInput.focus();
      return;
    }

    await Config.set(Config.KEYS.api, baseUrl);
    chrome.tabs.create({ url: baseUrl + "/extension.html#settings" });
    window.close();
  } catch {
    setSetupError("连接失败，请稍后重试");
  } finally {
    setupConnectBtn.disabled = false;
    setupConnectBtn.textContent = "连接并打开设置";
  }
}

/* ========== 后端健康 / 当前页收藏状态 ========== */

async function updateHealthStatus(): Promise<void> {
  healthBtn.disabled = true;
  healthDot.classList.remove("is-ok", "is-error");
  healthDot.classList.add("is-checking");
  healthBtn.title = "正在检查后端服务…";
  healthBtn.setAttribute("aria-label", "后端服务状态：检查中");

  const alive = await new Promise<boolean>((resolve) => {
    try {
      chrome.runtime.sendMessage({ type: "CHECK_HEALTH" }, (res) => {
        void chrome.runtime.lastError;
        resolve(res?.alive ?? false);
      });
    } catch {
      resolve(false);
    }
  });

  healthBtn.disabled = false;
  healthDot.classList.remove("is-checking");
  healthDot.classList.add(alive ? "is-ok" : "is-error");

  const label = alive ? "后端服务正常" : "后端服务不可用";
  healthBtn.title = `${label}（点击重新检查）`;
  healthBtn.setAttribute("aria-label", `后端服务状态：${label}，点击重新检查`);
}

type PageStatusState = "loading" | "marked" | "unmarked" | "error";

function setPageStatus(state: PageStatusState, text: string, title = "") {
  pageStatus.dataset.state = state;
  pageStatusText.textContent = text;
  pageStatus.title = title;
}

async function updatePageStatus(url?: string): Promise<void> {
  if (!url || !currentHost) {
    setPageStatus("unmarked", "当前页面不支持收藏");
    return;
  }

  const apiKey = await Config.getApiKey();
  if (!apiKey) {
    setPageStatus("unmarked", "未配置 API Key");
    return;
  }

  setPageStatus("loading", "检查收藏状态…");

  try {
    const service = createService(await Config.getApiUrl(), apiKey).service;
    const result = await service.checkMarked(url);

    if (!result.success || !result.data) {
      setPageStatus("error", "收藏状态检查失败", result.error ?? "");
      return;
    }

    const { status, link } = result.data;
    if (status === MarkStatus.No) {
      setPageStatus("unmarked", "未收藏");
      return;
    }

    const category = link?.category?.trim();
    const suffix = category ? ` · ${category}` : "";

    if (status === MarkStatus.Half) {
      setPageStatus("marked", `已收藏（标准 URL 匹配）${suffix}`, "HyperId 匹配，URL 不完全一致");
    } else {
      setPageStatus("marked", `已收藏${suffix}`);
    }
  } catch (err) {
    setPageStatus("error", "收藏状态检查失败", (err as Error).message);
  }
}

function setInputError(message: string | null) {
  blocklistError.textContent = message ?? "";
  blocklistError.classList.toggle("d-none", !message);
  blocklistInput.classList.toggle("is-invalid", !!message);
}

function updateAddState() {
  addBtn.disabled = blocklistInput.value.trim().length === 0;
}

function clearStatus() {
  if (statusTimer) {
    clearTimeout(statusTimer);
    statusTimer = null;
  }
  statusAction = null;
  popupStatus.classList.add("d-none");
  popupStatusAction.classList.add("d-none");
}

const STATUS_TONES = {
  success: "alert-success",
  error: "alert-danger",
  info: "alert-info",
} as const;

function showStatus(
  message: string,
  tone: "success" | "error" | "info",
  action?: { label: string; run: () => Promise<void> },
) {
  clearStatus();

  popupStatusText.textContent = message;
  popupStatus.classList.remove("alert-success", "alert-danger", "alert-info");
  popupStatus.classList.add(STATUS_TONES[tone]);
  popupStatus.classList.remove("d-none");

  if (action) {
    statusAction = action.run;
    popupStatusAction.textContent = action.label;
    popupStatusAction.classList.remove("d-none");
  }

  statusTimer = setTimeout(() => {
    statusTimer = null;
    clearStatus();
  }, 3200);
}

/* ========== 当前站点 ========== */

async function refresh() {
  const list = await Config.getBlocklist();

  if (!currentHost) {
    currentBadge.classList.add("d-none");
    currentHint.classList.add("d-none");
    restoreBtn.classList.add("d-none");
    matchedRule = null;
    renderBlocklist(list);
    return;
  }

  const exact = list.includes(currentHost);
  const rule = new BlocklistMatcher(list).match(currentHost);
  const blocked = !!rule;
  const wildcardOnly = blocked && !exact;

  currentBadge.classList.toggle("d-none", !blocked);
  currentBadge.textContent = blocked ? "已隐藏" : "";
  currentBadge.title = blocked ? "当前站点已在屏蔽列表" : "";

  matchedRule = wildcardOnly ? rule : null;
  currentHint.classList.toggle("d-none", !wildcardOnly);
  currentHint.textContent = wildcardOnly && rule ? `命中规则：${rule}` : "";

  restoreBtn.classList.toggle("d-none", !exact);
  restoreBtn.title = exact ? `从屏蔽列表移除 ${currentHost}` : "";

  renderBlocklist(list);
}

async function restoreCurrent() {
  if (!currentHost) return;

  clearStatus();
  const before = await Config.getBlocklist();
  const next = before.filter((d) => d !== currentHost);

  try {
    await Config.saveBlocklist(next);
    await refresh();
    showStatus(`已恢复显示 ${currentHost}`, "success", {
      label: "撤销",
      run: async () => {
        await Config.saveBlocklist(before);
        await refresh();
        showStatus("已撤销", "success");
      },
    });
  } catch {
    showStatus("恢复失败，请稍后重试", "error");
  }
}

/* ========== 屏蔽列表 ========== */

function renderBlocklist(list: string[]) {
  blocklistCount.textContent = String(list.length);
  blocklistItems.replaceChildren();

  if (list.length === 0) {
    const empty = document.createElement("div");
    empty.className = "text-center small text-secondary py-2";
    empty.textContent = "暂无屏蔽域名";
    blocklistItems.appendChild(empty);
    return;
  }

  // 当前域名置顶，其余按字母序
  const sorted = [...list].sort((a, b) => {
    const aCurrent = a === currentHost ? 0 : 1;
    const bCurrent = b === currentHost ? 0 : 1;
    if (aCurrent !== bCurrent) return aCurrent - bCurrent;
    return a.localeCompare(b);
  });

  for (const domain of sorted) {
    const item = document.createElement("div");
    item.className = "list-group-item d-flex align-items-center justify-content-between gap-2 px-2 py-1 small";
    if (domain === currentHost) item.classList.add("bg-primary-subtle");
    if (matchedRule && domain === matchedRule) item.classList.add("border-warning");

    const label = document.createElement("span");
    label.className = "text-truncate";
    label.textContent = domain;
    label.title = domain;

    if (domain === currentHost) {
      const tag = document.createElement("span");
      tag.className = "badge rounded-pill text-bg-primary ms-1";
      tag.textContent = "当前";
      label.appendChild(tag);
    }

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "btn-close flex-shrink-0";
    remove.dataset.domain = domain;
    remove.title = `移除 ${domain}`;
    remove.setAttribute("aria-label", `移除 ${domain}`);

    item.append(label, remove);
    blocklistItems.appendChild(item);
  }

  // 通配命中的规则滚到可见位置
  const matchedEl = blocklistItems.querySelector<HTMLElement>(".list-group-item.border-warning");
  matchedEl?.scrollIntoView({ block: "nearest" });

  blocklistItems.querySelectorAll<HTMLButtonElement>("button[data-domain]").forEach((btn) => {
    btn.addEventListener("click", () => {
      void removeRule(btn.dataset.domain!);
    });
  });
}

async function removeRule(domain: string) {
  clearStatus();

  const before = await Config.getBlocklist();
  const next = before.filter((d) => d !== domain);

  try {
    await Config.saveBlocklist(next);
    await refresh();

    const isWildcard = domain.startsWith("*.");
    showStatus(
      isWildcard ? `已移除 ${domain}（会影响其子域名）` : `已移除 ${domain}`,
      "success",
      {
        label: "撤销",
        run: async () => {
          await Config.saveBlocklist(before);
          await refresh();
          showStatus("已撤销", "success");
        },
      },
    );
  } catch {
    showStatus("保存失败，请稍后重试", "error");
  }
}

async function addRule() {
  const rule = blocklistInput.value.trim().toLowerCase();
  if (!rule) return;

  clearStatus();
  setInputError(null);

  if (!Config.isValidBlocklistRule(rule)) {
    setInputError("格式无效，支持 example.com、*.example.com、192.168.*");
    blocklistInput.focus();
    return;
  }

  const list = await Config.getBlocklist();
  if (list.includes(rule)) {
    setInputError("该规则已存在");
    blocklistInput.focus();
    return;
  }

  try {
    await Config.saveBlocklist([...list, rule]);
    blocklistInput.value = "";
    updateAddState();
    await refresh();
    showStatus(`已添加 ${rule}`, "success");
    blocklistInput.focus();
  } catch {
    setInputError("保存失败，请稍后重试");
  }
}

/* ========== 初始化 ========== */

async function init() {
  const [apiUrl, apiKey] = await Promise.all([Config.getApiUrl(), Config.getApiKey()]);
  if (!apiKey) {
    showSetup(apiUrl);
    return;
  }

  updateAddState();
  void updateHealthStatus();

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab.url) {
      currentDomainEl.textContent = "当前页面不可用";
      setPageStatus("unmarked", "当前页面不支持收藏");
      await refresh();
      return;
    }

    currentHost = new URL(tab.url).hostname;
    currentDomainEl.textContent = currentHost || "本地页面";
    currentDomainEl.title = currentHost;

    void updatePageStatus(tab.url);
    await refresh();
  } catch {
    currentDomainEl.textContent = "获取页面信息失败";
    setPageStatus("error", "无法读取当前页面");
    await refresh();
  }
}

/* ========== 事件 ========== */

settingsBtn.addEventListener("click", () => void openSettings());
adminBtn.addEventListener("click", () => void openAdmin());
setupForm.addEventListener("submit", (e) => {
  e.preventDefault();
  void connectSetup();
});
setupApiUrlInput.addEventListener("input", () => setSetupError(null));
restoreBtn.addEventListener("click", () => void restoreCurrent());
healthBtn.addEventListener("click", () => void updateHealthStatus());

addBtn.addEventListener("click", () => void addRule());
blocklistInput.addEventListener("input", () => {
  setInputError(null);
  updateAddState();
});
blocklistInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") addRule();
});

popupStatusAction.addEventListener("click", async () => {
  const action = statusAction;
  if (!action) return;

  clearStatus();
  try {
    await action();
  } catch {
    showStatus("撤销失败，请稍后重试", "error");
  }
});

// 启动
void init();
