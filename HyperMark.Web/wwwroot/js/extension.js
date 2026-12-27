/**
 * 扩展设置页（extension.html）
 *
 * 通过 window.postMessage 与浏览器插件的 content script 桥接，
 * 读写保存在 chrome.storage 中的扩展配置。
 * 设置分四个独立分类（tab），每个分类各自保存、各自记录未保存的修改。
 */

const PAGE_SOURCE = 'hypermark-page';
const EXT_SOURCE = 'hypermark-extension';
const PROTOCOL = 'hypermark-settings/v1';
const STORAGE_API_KEY = 'hypermark_api_key';
const DEFAULT_TRIGGER_KEY = 'Control';
const MODIFIER_KEYS = ['Control', 'Alt', 'Shift', 'Meta'];
const TAB_IDS = ['basic', 'entry', 'overrides', 'blocklist'];

const PLACEMENT_LABELS = {
  'content-top': '右上 · 贴内容版心',
  'viewport-top': '右上 · 贴视口边缘',
  'content-middle': '右中 · 贴内容版心',
  'viewport-middle': '右中 · 贴视口边缘',
};

const PAGE_META = {
  settings: { title: '扩展设置', hint: '配置 HyperMark 浏览器插件的连接与页面收藏入口' },
  docs: { title: '使用文档', hint: 'HyperMark 浏览器插件的使用说明' },
};

const $ = (id) => document.getElementById(id);

const els = {
  banner: $('bridge-banner'),
  bridgeStatus: $('bridge-status'),
  bridgeStatusText: $('bridge-status-text'),
  apiKeyHint: $('api-key-hint'),
  enableToggle: $('enable-toggle'),
  apiUrl: $('api-url'),
  apiKey: $('api-key'),
  apiKeyToggle: $('api-key-toggle'),
  verifyBtn: $('verify-btn'),
  verifyStatus: $('verify-status'),
  triggerKey: $('trigger-key'),
  triggerKeyReset: $('trigger-key-reset'),
  placement: $('trigger-placement'),
  overrideDomain: $('override-domain'),
  overridePlacement: $('override-placement'),
  overrideAdd: $('override-add'),
  overrideList: $('override-list'),
  blocklist: $('blocklist'),
  toastRoot: $('toast-container'),
};

const tabButtons = Array.from(document.querySelectorAll('[data-tab]'));
const tabPanels = Array.from(document.querySelectorAll('[data-tab-panel]'));
const saveButtons = Array.from(document.querySelectorAll('[data-save]'));

// 表单控件（不含 tab 切换按钮：断连时仍可切换分类查看）
const controls = Array.from(
  document.querySelectorAll(
    '#page-settings input, #page-settings select, #page-settings textarea, #page-settings button:not(.ext-tab)',
  ),
);

let state = { placementOverrides: {} };
const tabDirty = { basic: false, entry: false, overrides: false, blocklist: false };

let triggerChord = DEFAULT_TRIGGER_KEY;
let recordingKey = false;
let invalidNotified = false;
let saving = false;
let connected = false;
let currentTab = 'basic';

function markDirty(tab) {
  tabDirty[tab] = true;
}

/* ========== 提示 ========== */

function showToast(message, tone = 'info') {
  const el = document.createElement('div');
  el.className = `toast toast-${tone}`;
  el.textContent = message;
  els.toastRoot.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function setVerifyStatus(text, tone = '') {
  els.verifyStatus.textContent = text;
  els.verifyStatus.classList.remove('is-ok', 'is-warn', 'is-error');
  if (tone === 'ok') els.verifyStatus.classList.add('is-ok');
  if (tone === 'warn') els.verifyStatus.classList.add('is-warn');
  if (tone === 'error') els.verifyStatus.classList.add('is-error');
}

/* ========== 与扩展桥接通信 ========== */

const pending = new Map();
let msgSeq = 0;

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  const data = event.data;
  if (!data || data.source !== EXT_SOURCE || data.protocol !== PROTOCOL) return;

  if (data.type === 'settings:changed') {
    // 其他标签页或弹窗修改了配置；只同步没有未保存修改的分类
    if (connected && !saving && data.data) {
      syncCleanTabs(data.data);
    }
    return;
  }

  const entry = pending.get(data.id);
  if (entry) {
    pending.delete(data.id);
    entry(data);
  }
});

function requestToExtension(payload, timeout = 1500) {
  return new Promise((resolve) => {
    const id = `hm-${++msgSeq}-${Date.now()}`;
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve(null);
    }, timeout);

    pending.set(id, (res) => {
      clearTimeout(timer);
      resolve(res);
    });

    window.postMessage({ source: PAGE_SOURCE, protocol: PROTOCOL, id, ...payload }, location.origin);
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** content script 可能晚于页面脚本就绪，短时间重试直到收到配置快照 */
async function connectExtension() {
  const deadline = Date.now() + 1800;
  while (Date.now() < deadline) {
    const res = await requestToExtension({ type: 'settings:get' }, 350);
    if (res?.ok && res.data) return res.data;
    await sleep(120);
  }
  return null;
}

/* ========== 校验工具（与扩展侧保持一致） ========== */

function normalizeApiUrl(raw) {
  let value = String(raw ?? '').trim().replace(/\/+$/, '');
  if (!value) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = 'http://' + value;

  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return value;
  } catch {
    return null;
  }
}

function isPlacement(value) {
  return Object.prototype.hasOwnProperty.call(PLACEMENT_LABELS, value);
}

function isValidHostPattern(pattern) {
  const value = String(pattern ?? '').trim().toLowerCase();
  if (!value) return false;
  const body = value.startsWith('*.') ? value.slice(2) : value;
  if (!body) return false;
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(body);
}

function isValidBlocklistRule(rule) {
  const domainRegex = /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)*\.[a-zA-Z]{2,}$/;
  const wildcardDomainRegex = /^\*\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)*\.[a-zA-Z]{2,}$/;
  const ipWildcardRegex = /^(\d{1,3}|\*)(\.(\d{1,3}|\*)){1,3}$/;
  return domainRegex.test(rule) || wildcardDomainRegex.test(rule) || ipWildcardRegex.test(rule);
}

function normToken(raw) {
  if (typeof raw !== 'string') return '';
  const key = raw.trim().toLowerCase();
  if (!key) return '';
  if (key === 'ctrl' || key === 'control') return 'control';
  if (key === 'alt' || key === 'option') return 'alt';
  if (key === 'shift') return 'shift';
  if (key === 'meta' || key === 'cmd' || key === 'command' || key === 'win' || key === 'os') return 'meta';
  return key;
}

/** "Control+Shift" → "Ctrl + Shift" */
function formatChord(chord) {
  const parts = chord
    .split('+')
    .map(normToken)
    .filter(Boolean)
    .map((token) => {
      if (token === 'control') return 'Ctrl';
      if (token === 'alt') return 'Alt';
      if (token === 'shift') return 'Shift';
      if (token === 'meta') return 'Win';
      if (token.length === 1) return token.toUpperCase();
      return token.charAt(0).toUpperCase() + token.slice(1);
    });

  return parts.length ? parts.join(' + ') : 'Ctrl';
}

function hasSafeModifier(chord) {
  return chord
    .split('+')
    .map(normToken)
    .some((token) => token === 'control' || token === 'alt' || token === 'meta');
}

/* ========== 渲染（按分类更新，保留其他分类未保存的草稿） ========== */

function setBasicFields(snapshot) {
  els.enableToggle.checked = !!snapshot.enabled;
  els.apiUrl.value = snapshot.apiUrl || '';
  els.apiKey.value = snapshot.apiKey || '';
  els.apiKeyHint.classList.toggle('d-none', !!snapshot.apiKey);
}

function setEntryFields(snapshot) {
  triggerChord = snapshot.triggerKey || DEFAULT_TRIGGER_KEY;
  els.triggerKey.value = formatChord(triggerChord);
  els.placement.value = isPlacement(snapshot.triggerPlacement) ? snapshot.triggerPlacement : 'content-top';
}

function setOverridesFields(snapshot) {
  state = { placementOverrides: { ...(snapshot.placementOverrides || {}) } };
  renderOverrides();
}

function setBlocklistFields(snapshot) {
  els.blocklist.value = (snapshot.blocklist || []).join('\n');
}

/** 全量应用（仅初始化/重新连接时使用，会清空草稿标记） */
function applySnapshot(snapshot) {
  tabDirty.basic = false;
  tabDirty.entry = false;
  tabDirty.overrides = false;
  tabDirty.blocklist = false;
  setBasicFields(snapshot);
  setEntryFields(snapshot);
  setOverridesFields(snapshot);
  setBlocklistFields(snapshot);
}

/** 只同步没有未保存修改的分类 */
function syncCleanTabs(snapshot) {
  if (!tabDirty.basic) setBasicFields(snapshot);
  if (!tabDirty.entry && !recordingKey) setEntryFields(snapshot);
  if (!tabDirty.overrides) setOverridesFields(snapshot);
  if (!tabDirty.blocklist) setBlocklistFields(snapshot);
}

function renderOverrides() {
  const entries = Object.entries(state.placementOverrides).sort(([a], [b]) => a.localeCompare(b));
  els.overrideList.replaceChildren();

  if (entries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'form-help';
    empty.textContent = '暂无域名覆盖，所有站点使用默认位置。';
    els.overrideList.appendChild(empty);
    return;
  }

  for (const [domain, placement] of entries) {
    const row = document.createElement('div');
    row.className = 'ext-override-row';

    const name = document.createElement('span');
    name.className = 'ext-override-domain';
    name.textContent = domain;
    name.title = domain;

    const badge = document.createElement('span');
    badge.className = 'tag tag-blue';
    badge.textContent = PLACEMENT_LABELS[placement] || placement;

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn btn-default btn-sm';
    del.textContent = '删除';
    del.disabled = !connected;
    del.addEventListener('click', () => removeOverride(domain));

    row.append(name, badge, del);
    els.overrideList.appendChild(row);
  }
}

function setBridgeStatus(stateName, text) {
  els.bridgeStatus.dataset.state = stateName;
  els.bridgeStatusText.textContent = text;
}

function hideBanner() {
  els.banner.classList.add('d-none');
  els.banner.classList.remove('is-info');
}

function showBanner(text) {
  els.banner.classList.remove('d-none', 'is-info');
  els.banner.textContent = text;
}

function setConnected(active) {
  connected = active;
  controls.forEach((el) => { el.disabled = !active; });

  if (active) {
    setBridgeStatus('connected', '插件已连接');
    hideBanner();
  } else {
    setBridgeStatus('disconnected', '插件未连接');
    showBanner(
      '未检测到 HyperMark 浏览器插件，或当前页面不是插件配置的服务器地址。请先安装并启用插件，然后刷新本页；' +
      '如果已安装，请确认本页地址与插件中的服务器接口地址一致。',
    );
  }
}

function showRedirectBanner(apiUrl) {
  connected = false;
  controls.forEach((el) => { el.disabled = true; });
  setBridgeStatus('disconnected', '插件未连接');
  els.banner.classList.remove('d-none');
  els.banner.classList.add('is-info');
  els.banner.replaceChildren();

  const text = document.createElement('span');
  text.textContent = `服务器地址已更新为 ${apiUrl}，当前页面不再与插件通信。`;
  const link = document.createElement('a');
  link.className = 'btn btn-primary btn-sm';
  link.href = apiUrl + '/extension.html#settings';
  link.textContent = '在新地址打开设置页';
  els.banner.append(text, link);
}

/* ========== 连接检查 ========== */

function setLocalApiKey(key) {
  try {
    if (key) localStorage.setItem(STORAGE_API_KEY, key);
    else localStorage.removeItem(STORAGE_API_KEY);
  } catch {
    /* localStorage 不可用时忽略 */
  }
}

async function verifyConnection() {
  const base = normalizeApiUrl(els.apiUrl.value);
  if (!base) {
    setVerifyStatus('服务器地址格式无效', 'error');
    els.apiUrl.focus();
    return;
  }

  const key = els.apiKey.value.trim();
  setVerifyStatus('正在验证…');
  els.verifyBtn.disabled = true;

  try {
    const health = await fetch(base + '/api/health', {
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if (!health.ok) throw new Error(`HTTP ${health.status}`);

    if (!key) {
      setVerifyStatus('服务已连接，但尚未填写 API Key', 'warn');
      return;
    }

    const auth = await fetch(base + '/api/auth/verify', {
      headers: { 'X-Api-Key': key },
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if (auth.status === 401) {
      setVerifyStatus('API Key 无效', 'error');
      return;
    }
    if (!auth.ok) throw new Error(`HTTP ${auth.status}`);

    setVerifyStatus('连接正常，API Key 有效', 'ok');
  } catch (err) {
    setVerifyStatus('无法连接服务器：' + (err?.message || err), 'error');
  } finally {
    els.verifyBtn.disabled = !connected;
  }
}

/* ========== 保存（每个分类独立保存） ========== */

async function saveBasic() {
  const apiUrl = normalizeApiUrl(els.apiUrl.value);
  if (!apiUrl) {
    showToast('服务器地址格式无效，例如 http://localhost:5000', 'error');
    els.apiUrl.focus();
    return;
  }

  const res = await requestToExtension({
    type: 'settings:set',
    settings: {
      enabled: els.enableToggle.checked,
      apiUrl,
      apiKey: els.apiKey.value.trim(),
    },
  }, 5000);

  if (!res) {
    showToast('保存失败：未检测到浏览器插件', 'error');
    return;
  }
  if (!res.ok || !res.data) {
    showToast(res.error || '保存失败', 'error');
    return;
  }

  tabDirty.basic = false;
  syncCleanTabs(res.data);
  setLocalApiKey(res.data.apiKey);
  showToast('连接与基础设置已保存', 'success');

  if (new URL(res.data.apiUrl).origin !== location.origin) {
    showRedirectBanner(res.data.apiUrl);
  }
}

async function saveEntry() {
  const safeChord = hasSafeModifier(triggerChord) ? triggerChord : DEFAULT_TRIGGER_KEY;
  triggerChord = safeChord;
  els.triggerKey.value = formatChord(safeChord);

  const res = await requestToExtension({
    type: 'settings:set',
    settings: {
      triggerKey: safeChord,
      triggerPlacement: els.placement.value,
    },
  }, 5000);

  if (!res) {
    showToast('保存失败：未检测到浏览器插件', 'error');
    return;
  }
  if (!res.ok || !res.data) {
    showToast(res.error || '保存失败', 'error');
    return;
  }

  tabDirty.entry = false;
  syncCleanTabs(res.data);
  showToast('收藏入口设置已保存', 'success');
}

async function saveOverrides() {
  const res = await requestToExtension({
    type: 'settings:set',
    settings: { placementOverrides: state.placementOverrides },
  }, 5000);

  if (!res) {
    showToast('保存失败：未检测到浏览器插件', 'error');
    return;
  }
  if (!res.ok || !res.data) {
    showToast(res.error || '保存失败', 'error');
    return;
  }

  tabDirty.overrides = false;
  syncCleanTabs(res.data);
  showToast('域名位置覆盖已保存', 'success');
}

async function saveBlocklist() {
  const rawRules = els.blocklist.value
    .split('\n')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const seen = new Set();
  const blocklist = [];
  for (const rule of rawRules) {
    if (!isValidBlocklistRule(rule) || seen.has(rule)) continue;
    seen.add(rule);
    blocklist.push(rule);
  }
  const ignored = rawRules.length - blocklist.length;

  const res = await requestToExtension({
    type: 'settings:set',
    settings: { blocklist },
  }, 5000);

  if (!res) {
    showToast('保存失败：未检测到浏览器插件', 'error');
    return;
  }
  if (!res.ok || !res.data) {
    showToast(res.error || '保存失败', 'error');
    return;
  }

  tabDirty.blocklist = false;
  syncCleanTabs(res.data);
  showToast(
    ignored > 0 ? `屏蔽列表已保存（已忽略 ${ignored} 条无效或重复的规则）` : '屏蔽列表已保存',
    'success',
  );
}

const SAVE_HANDLERS = {
  basic: saveBasic,
  entry: saveEntry,
  overrides: saveOverrides,
  blocklist: saveBlocklist,
};

async function saveTab(tab, btn) {
  if (saving || !connected) return;
  const handler = SAVE_HANDLERS[tab];
  if (!handler) return;

  saving = true;
  if (btn) {
    btn.disabled = true;
    btn.dataset.label = btn.textContent;
    btn.textContent = '保存中…';
  }

  try {
    await handler();
  } catch {
    showToast('保存失败，请稍后重试', 'error');
  } finally {
    saving = false;
    if (btn) {
      btn.disabled = !connected;
      btn.textContent = btn.dataset.label || '保存设置';
    }
  }
}

/* ========== 域名位置覆盖（草稿，保存时提交） ========== */

function addOverride() {
  if (!connected) return;

  const domain = els.overrideDomain.value.trim().toLowerCase();
  if (!domain) return;

  if (!isValidHostPattern(domain)) {
    showToast('域名格式无效，支持 example.com 或 *.example.com', 'error');
    els.overrideDomain.focus();
    return;
  }

  const placement = els.overridePlacement.value;
  if (!isPlacement(placement)) return;

  state = { placementOverrides: { ...state.placementOverrides, [domain]: placement } };
  markDirty('overrides');
  els.overrideDomain.value = '';
  renderOverrides();
}

function removeOverride(domain) {
  if (!connected) return;

  const next = { ...state.placementOverrides };
  delete next[domain];
  state = { placementOverrides: next };
  markDirty('overrides');
  renderOverrides();
}

/* ========== 触发键录制 ========== */

function bindTriggerKeyRecorder() {
  const input = els.triggerKey;

  input.addEventListener('focus', () => {
    recordingKey = true;
    invalidNotified = false;
    input.value = '请按下按键…';
    input.classList.add('is-recording');
  });

  input.addEventListener('blur', () => {
    recordingKey = false;
    invalidNotified = false;
    input.classList.remove('is-recording');
    input.value = formatChord(triggerChord);
  });

  input.addEventListener('keydown', (event) => {
    if (!recordingKey) return;

    event.preventDefault();
    event.stopPropagation();

    if (event.key === 'Escape') {
      input.blur();
      return;
    }

    const parts = [];
    if (event.ctrlKey) parts.push('Control');
    if (event.altKey) parts.push('Alt');
    if (event.shiftKey) parts.push('Shift');
    if (event.metaKey) parts.push('Meta');

    const isModifier = MODIFIER_KEYS.includes(event.key);
    if (isModifier) {
      if (parts.length === 0) parts.push(event.key);
    } else {
      parts.push(normToken(event.key));
    }

    if (!hasSafeModifier(parts.join('+'))) {
      if (!invalidNotified) {
        invalidNotified = true;
        showToast('触发键至少需要包含 Ctrl / Alt / Win 之一', 'error');
      }
      input.value = '请按下按键…';
      return;
    }

    triggerChord = parts.join('+');
    markDirty('entry');
    input.value = formatChord(triggerChord);
    if (!isModifier) input.blur();
  });

  els.triggerKeyReset.addEventListener('click', () => {
    if (!connected) return;
    triggerChord = DEFAULT_TRIGGER_KEY;
    markDirty('entry');
    els.triggerKey.value = formatChord(triggerChord);
    showToast('已恢复默认触发键，记得点击保存', 'info');
  });
}

/* ========== 分类 tab 与页面路由 ========== */

function parseRoute() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [pagePart, subPart] = raw.split('/');
  return {
    page: pagePart === 'docs' ? 'docs' : 'settings',
    tab: TAB_IDS.includes(subPart) ? subPart : null,
  };
}

function selectTab(tab, { updateHash = false } = {}) {
  if (!TAB_IDS.includes(tab)) tab = 'basic';
  currentTab = tab;

  tabButtons.forEach((btn) => {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    btn.tabIndex = active ? 0 : -1;
  });
  tabPanels.forEach((panel) => {
    panel.hidden = panel.dataset.tabPanel !== tab;
  });

  const activeBtn = tabButtons.find((btn) => btn.dataset.tab === tab);
  activeBtn?.scrollIntoView({ block: 'nearest', inline: 'nearest' });

  if (updateHash) {
    const next = '#settings/' + tab;
    if (location.hash !== next) history.replaceState(null, '', next);
  }
}

function applyRoute() {
  const route = parseRoute();

  document.querySelectorAll('[data-page]').forEach((el) => {
    el.hidden = el.dataset.page !== route.page;
  });
  document.querySelectorAll('[data-page-link]').forEach((link) => {
    link.classList.toggle('active', link.dataset.pageLink === route.page);
  });

  const meta = PAGE_META[route.page];
  const titleEl = $('pageTitle');
  const hintEl = $('pageHint');
  if (titleEl) titleEl.textContent = meta.title;
  if (hintEl) hintEl.textContent = meta.hint;
  document.title = 'HyperMark ' + meta.title;

  if (route.page === 'settings') {
    selectTab(route.tab || currentTab, { updateHash: false });
  }
}

function bindTabSwitching() {
  tabButtons.forEach((btn, index) => {
    btn.addEventListener('click', () => selectTab(btn.dataset.tab, { updateHash: true }));
    btn.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const dir = e.key === 'ArrowRight' ? 1 : -1;
      const next = tabButtons[(index + dir + tabButtons.length) % tabButtons.length];
      selectTab(next.dataset.tab, { updateHash: true });
      next.focus();
    });
  });

  // 鼠标滚轮在 tab 栏上滚动可切换分类（节流，避免触控板一次滚动切多个）
  const tabBar = document.querySelector('.ext-tabs');
  let lastWheel = 0;
  tabBar?.addEventListener('wheel', (e) => {
    const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (Math.abs(delta) < 4) return;
    e.preventDefault();

    const now = Date.now();
    if (now - lastWheel < 220) return;
    lastWheel = now;

    const index = TAB_IDS.indexOf(currentTab);
    const next = TAB_IDS[(index + (delta > 0 ? 1 : -1) + TAB_IDS.length) % TAB_IDS.length];
    selectTab(next, { updateHash: true });
  }, { passive: false });
}

/* ========== 初始化 ========== */

function bindEvents() {
  saveButtons.forEach((btn) => {
    btn.addEventListener('click', () => void saveTab(btn.dataset.save, btn));
  });
  els.verifyBtn.addEventListener('click', () => void verifyConnection());

  els.apiKeyToggle.addEventListener('click', () => {
    const show = els.apiKey.type === 'password';
    els.apiKey.type = show ? 'text' : 'password';
    els.apiKeyToggle.textContent = show ? '隐藏' : '显示';
  });

  els.overrideAdd.addEventListener('click', () => addOverride());
  els.overrideDomain.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addOverride();
  });

  bindTabSwitching();

  document.querySelectorAll('[data-page-link]').forEach((link) => {
    link.addEventListener('click', () => {
      const target = link.dataset.pageLink;
      location.hash = target === 'docs' ? 'docs' : 'settings/' + currentTab;
    });
  });

  const changeApiKeyBtn = $('changeApiKeyBtn');
  changeApiKeyBtn?.addEventListener('click', () => {
    try {
      localStorage.removeItem(STORAGE_API_KEY);
    } catch {
      /* localStorage 不可用时忽略 */
    }
    const next = location.pathname + location.search + location.hash;
    location.href = './auth.html?next=' + encodeURIComponent(next);
  });

  // 每个分类独立记录用户未保存的修改，避免其他页面广播的配置覆盖草稿
  els.enableToggle.addEventListener('change', () => markDirty('basic'));
  for (const el of [els.apiUrl, els.apiKey]) {
    el.addEventListener('input', () => markDirty('basic'));
  }
  els.placement.addEventListener('change', () => markDirty('entry'));
  els.blocklist.addEventListener('input', () => markDirty('blocklist'));

  window.addEventListener('hashchange', applyRoute);

  bindTriggerKeyRecorder();
}

async function start() {
  applyRoute();
  bindEvents();

  // 等待桥接就绪期间先禁用控件，避免用户操作到尚未加载的表单
  controls.forEach((el) => { el.disabled = true; });
  setBridgeStatus('connecting', '正在连接插件…');

  const snapshot = await connectExtension();
  if (!snapshot) {
    setConnected(false);
  } else {
    setConnected(true);
    applySnapshot(snapshot);
  }

  // 常驻状态检测：定时确认插件桥接仍然可用（扩展被禁用/重载后及时反映）
  setInterval(async () => {
    if (document.visibilityState !== 'visible') return;

    const res = await requestToExtension({ type: 'settings:get' }, 1500);
    if (res?.ok && res.data) {
      if (!connected) {
        setConnected(true);
        syncCleanTabs(res.data);
      }
    } else if (connected) {
      setConnected(false);
    }
  }, 10000);
}

void start();
