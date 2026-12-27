import { createService, HyperMarkService, Category, Config, BlocklistMatcher, setDebugMode } from "../core";

const STORAGE_KEY = "hypermark_api_url";
const DEFAULT_API_URL = "http://localhost:5000";

/* MV3 的 Service Worker 会被回收，定时任务必须用 chrome.alarms */
const ALARM_HEALTH = "hypermark-health";
const ALARM_CATEGORIES = "hypermark-categories";
const ALARM_MENUS = "hypermark-menus";

let healthStatus: boolean = true;
let cachedSites: Array<{ name: string; title: string }> = [];
let cachedCategories: Category[] = [];
let cachedDomainCnames: Array<{ domain: string; cname: string }> = [];
let domainCnamesRefresh: Promise<void> | null = null;

/* ========== 工具栏图标（已收藏 = 蓝色实心星） ========== */

const ACTION_ICONS = {
  normal: {
    "16": "icons/icon16.png",
    "48": "icons/icon48.png",
    "128": "icons/icon128.png",
  },
  marked: {
    "16": "icons/icon16-marked.png",
    "48": "icons/icon48-marked.png",
    "128": "icons/icon128-marked.png",
  },
} as const;

/** 按标签页切换工具栏图标 */
function setActionIcon(tabId: number, marked: boolean): void {
  // 标签页可能在导航/关闭过程中已经消失，此时 Chrome 会报 "No tab with id"。
  // 用回调读取 lastError 吞掉这类异常，避免产生未捕获的 Promise rejection。
  const ignoreLastError = () => void chrome.runtime.lastError;
  chrome.action.setIcon(
    { tabId, path: marked ? ACTION_ICONS.marked : ACTION_ICONS.normal },
    ignoreLastError,
  );
  chrome.action.setTitle(
    { tabId, title: marked ? "HyperMark · 已收藏此页" : "HyperMark" },
    ignoreLastError,
  );
}

// 页面开始导航时先恢复默认图标，避免沿用上一个页面的收藏状态
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") setActionIcon(tabId, false);
});

/* ========== 屏蔽列表匹配器（单例） ========== */

let blocklistMatcher: BlocklistMatcher | null = null;

async function initBlocklistMatcher() {
  const blocklist = await Config.getBlocklist();
  blocklistMatcher = new BlocklistMatcher(blocklist);
}

// 监听 storage 变化，实时更新匹配器
chrome.storage.onChanged.addListener((changes, area) => {
  if ((area === "local" || area === "sync") && changes[Config.KEYS.blocklist]) {
    const newList = changes[Config.KEYS.blocklist].newValue as string[] || [];
    blocklistMatcher = new BlocklistMatcher(newList);

    // 广播屏蔽列表变化给所有 tab
    chrome.tabs.query({}, (tabs) => {
      for (const tab of tabs) {
        if (tab.id) {
          chrome.tabs.sendMessage(tab.id, {
            type: "BLOCKLIST_CHANGED",
            blocklist: newList
          }).catch(() => { /* 忽略没有 content script 的 tab */ });
        }
      }
    });
  }
});

// 初始化
initBlocklistMatcher();

async function getApiUrl(): Promise<string> {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  return (result[STORAGE_KEY] as string) || DEFAULT_API_URL;
}

async function getApiKey(): Promise<string> {
  return Config.getApiKey();
}

function createApi(): Promise<HyperMarkService> {
  return Promise.all([getApiUrl(), getApiKey()]).then(([url, apiKey]) => {
    if (!apiKey) {
      throw new Error("API Key 未配置，请在扩展设置中配置");
    }
    const { service } = createService(url, apiKey);
    return service;
  });
}

// 从 URL 中提取域名
function extractDomain(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

// 从选中文本中提取域名
function extractDomainFromText(text: string): string | null {
  const trimmed = text.trim();
  // 纯文本可能是域名格式
  if (/^[a-zA-Z0-9][\w.-]*\.[a-zA-Z]{2,}$/.test(trimmed)) return trimmed;
  // 尝试解析为 URL
  try {
    // 如果没有协议，加上 https 再解析
    const url = trimmed.includes("://") ? trimmed : `https://${trimmed}`;
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/** contextMenus.create 的错误通过回调里的 lastError 报告，读一下可避免 "Unchecked runtime.lastError" */
function createMenu(props: chrome.contextMenus.CreateProperties): void {
  chrome.contextMenus.create(props, () => void chrome.runtime.lastError);
}

/** removeAll 只有回调形式，包装成 Promise 才能保证清空完成后才创建 */
function removeAllMenus(): Promise<void> {
  return new Promise<void>((resolve) => chrome.contextMenus.removeAll(resolve));
}

/** 按当前缓存重建全部菜单项（须在 removeAll 完成之后调用） */
function buildMenus(): void {
  // 域名映射打开菜单（为每个有映射的域名创建）
  for (const item of cachedDomainCnames) {
    createMenu({
      id: `hypermark-open-mapped-${item.domain}`,
      title: `🔗 作为 ${item.cname} 打开`,
      contexts: ["link", "selection"],
    });
  }

  // 一级菜单
  createMenu({
    id: "hypermark-domain-map",
    title: "域名映射到...",
    contexts: ["selection", "link"],
  });

  const maxShow = 10;

  // 二级菜单：站点列表
  for (const site of cachedSites.slice(0, maxShow)) {
    const label = site.title
      ? `${site.title}（${site.name}）`
      : site.name;
    createMenu({
      id: `hypermark-site-${site.name}`,
      title: label,
      parentId: "hypermark-domain-map",
      contexts: ["selection", "link"],
    });
  }

  // 站点数超过限制时加分割线
  if (cachedSites.length > maxShow) {
    createMenu({
      id: "hypermark-site-separator",
      type: "separator",
      parentId: "hypermark-domain-map",
      contexts: ["selection", "link"],
    });
  }
}

/*
 * 菜单重建队列。
 * removeAll 是异步 API，而 create 是同步排队：若两次 registerMenus 并发执行
 * （Service Worker 启动 + onInstalled + 定时任务都会触发），removeAll 与 create
 * 会交错，后一次 create 撞上先一次刚创建的 id，报 "Cannot create item with duplicate id"。
 * 这里把重建串行化，并合并排队中的重复请求。
 */
let menuQueue: Promise<void> = Promise.resolve();
let menuRebuildQueued = false;

function queueMenuRebuild(): Promise<void> {
  if (menuRebuildQueued) return menuQueue;
  menuRebuildQueued = true;
  menuQueue = menuQueue
    .catch(() => { /* 忽略上一次重建的错误 */ })
    .then(async () => {
      menuRebuildQueued = false;
      await removeAllMenus();
      buildMenus();
    });
  return menuQueue;
}

// 注册右键菜单（含动态二级站点列表）
async function registerMenus(): Promise<void> {
  // 先拉取站点列表（异步），再一次性重建菜单，避免清空与创建之间夹着网络等待
  try {
    const api = await createApi();
    const result = await api.getSites();
    if (result.success && result.data) cachedSites = result.data;
  } catch {
    // 获取失败时沿用缓存的站点列表
  }
  await queueMenuRebuild();
}

// 注册初始化：必须先加载域名映射，否则菜单会用空的映射缓存构建
void (async () => {
  await refreshDomainCnames();
  await registerMenus();
})();

function normalizeDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/^www\./, "");
}

function findDomainMapping(domain: string) {
  const target = normalizeDomain(domain);
  return cachedDomainCnames.find(m => normalizeDomain(m.domain) === target);
}

/**
 * 把映射的 cname 解析为可访问的站点域名。
 * 约定 cname 为站点 name（如 "98tang"），需要查站点配置拿到真实域名；
 * 同时兼容历史上直接存成域名的数据。
 */
async function resolveMappedHost(cname: string): Promise<string | null> {
  const trimmed = cname.trim();
  if (!trimmed) return null;

  try {
    const api = await createApi();
    const result = await api.getSite(trimmed);
    if (result.success && result.data) {
      const { homepage, domains } = result.data;
      if (homepage) {
        try {
          const url = new URL(homepage);
          if (url.host) return url.host;
        } catch {
          // 忽略无效 homepage，继续尝试 domains
        }
      }
      const domain = domains?.find(d => d.trim());
      if (domain) return domain.trim();
    }
  } catch {
    // 查询失败时继续尝试按域名处理
  }

  if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(:\d+)?$/.test(trimmed) || /^localhost(:\d+)?$/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

// 右键菜单点击处理
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const menuItem = info.menuItemId;

  // 域名映射打开
  if (typeof menuItem === "string" && menuItem.startsWith("hypermark-open-mapped-")) {
    const originalDomain = menuItem.slice("hypermark-open-mapped-".length);

    // Service Worker 可能在点击时刚被唤醒，内存缓存为空，需要先拉取映射
    let mapping = findDomainMapping(originalDomain);
    if (!mapping) {
      await refreshDomainCnames();
      mapping = findDomainMapping(originalDomain);
    }
    if (!mapping) return;

    // 获取要打开的 URL（优先 linkUrl，否则从 selectionText 解析）
    let targetUrl: string | null = null;
    let urlDomain: string | null = null;

    if (info.linkUrl) {
      targetUrl = info.linkUrl;
      urlDomain = extractDomain(info.linkUrl);
    } else if (info.selectionText) {
      urlDomain = extractDomainFromText(info.selectionText);
      if (urlDomain) {
        const trimmed = info.selectionText.trim();
        targetUrl = trimmed.includes("://") ? trimmed : `https://${trimmed}`;
      }
    }

    // 验证域名匹配
    if (!targetUrl || !urlDomain || normalizeDomain(urlDomain) !== normalizeDomain(mapping.domain)) return;

    // 解析目标站点域名并替换
    const targetHost = await resolveMappedHost(mapping.cname);
    if (!targetHost) return;

    try {
      const url = new URL(targetUrl);
      url.host = targetHost;
      chrome.tabs.create({ url: url.toString() });
    } catch {
      // URL 解析失败
    }

    return;
  }

  // 提取域名
  let domain: string | null = null;
  if (info.linkUrl) {
    domain = extractDomain(info.linkUrl);
  } else if (info.selectionText) {
    domain = extractDomainFromText(info.selectionText);
  }
  if (!domain) return;

  if (typeof menuItem === "string" && menuItem.startsWith("hypermark-site-")) {
    // 直接执行 CNAME 映射
    const siteName = menuItem.replace("hypermark-site-", "");
    const api = await createApi();
    try {
      await api.addDomainCname(domain, siteName);

      // 映射成功后刷新缓存并重新注册菜单
      await refreshDomainCnames();
      await registerMenus();

      // 提示
      chrome.notifications?.create({
        type: "basic",
        iconUrl: "icons/icon48.png",
        title: "域名映射成功",
        message: `已将 ${domain} 映射到 ${siteName}`,
      });
    } catch (err) {
      chrome.notifications?.create({
        type: "basic",
        iconUrl: "icons/icon48.png",
        title: "域名映射失败",
        message: (err as Error).message,
      });
    }
  }
});

// 消息路由
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  // content script 同步当前页的收藏状态 → 切换工具栏图标
  if (message.type === "MARK_STATUS") {
    const tabId = _sender.tab?.id;
    if (typeof tabId === "number") {
      setActionIcon(tabId, !!message.marked);
    }
    sendResponse({ success: true });
    return true;
  }

  if (message.type === "CHECK_STATUS") {
    createApi().then(async (api) => {
      try {
        const result = await api.checkMarked(message.url);
        sendResponse({ success: result.success, data: result.data, error: result.error });
      } catch (err) {
        sendResponse({ success: false, error: (err as Error).message });
      }
    });
    return true;
  }

  if (message.type === "BOOKMARK") {
    createApi().then(async (api) => {
      try {
        const result = await api.quickAdd(message.url, message.title);
        sendResponse({ success: result.success, data: result.data, error: result.error });
      } catch (err) {
        sendResponse({ success: false, error: (err as Error).message });
      }
    });
    return true;
  }

  if (message.type === "UNBOOKMARK") {
    createApi().then(async (api) => {
      try {
        const result = await api.remove(message.url);
        sendResponse({ success: result.success, data: result.data, error: result.error });
      } catch (err) {
        sendResponse({ success: false, error: (err as Error).message });
      }
    });
    return true;
  }

  if (message.type === "GET_BOOKMARKS") {
    createApi().then(async (api) => {
      try {
        const result = await api.getLinks({
          domain: message.domain,
          limit: message.limit,
          offset: message.offset,
        });
        sendResponse({ success: result.success, data: result.data?.data, error: result.error });
      } catch (err) {
        sendResponse({ success: false, error: (err as Error).message });
      }
    });
    return true;
  }

  if (message.type === "GET_CATEGORIES") {
    // 优先返回缓存，如果没有缓存则从后端获取
    if (cachedCategories.length > 0) {
      sendResponse({ success: true, data: cachedCategories });
    } else {
      createApi().then(async (api) => {
        const result = await api.loadCategories();
        if (result.success) {
          cachedCategories = result.data || [];
        }
        sendResponse(result);
      });
    }
    return true;
  }

  if (message.type === "CREATE_CATEGORY") {
    createApi().then(async (api) => {
      try {
        const result = await api.createCategory(message.name);
        // 创建成功后立即刷新分类并广播
        if (result.success) {
          await refreshCategories();
        }
        sendResponse({ success: result.success, data: result.data, error: result.error });
      } catch (err) {
        sendResponse({ success: false, error: (err as Error).message });
      }
    });
    return true;
  }

  if (message.type === "SEARCH_TAGS") {
    createApi().then(async (api) => {
      try {
        const result = await api.searchTags(message.query, message.limit);
        sendResponse({ success: result.success, data: result.data, error: result.error });
      } catch (err) {
        sendResponse({ success: false, error: (err as Error).message });
      }
    });
    return true;
  }

  if (message.type === "PARSE_URL") {
    createApi().then(async (api) => {
      const result = await api.parseUrl(message.url);
      sendResponse(result);
    });
    return true;
  }

  if (message.type === "SAVE_PANEL") {
    createApi().then(async (api) => {
      try {
        const result = await api.save(message.saveData);
        // 保存成功后刷新分类（save 可能创建了新分类）
        if (result.success) {
          refreshCategories();
        }
        sendResponse({ success: result.success, data: result.data, error: result.error });
      } catch (err) {
        sendResponse({ success: false, error: (err as Error).message });
      }
    });
    return true;
  }

  if (message.type === "GET_HEALTH_STATUS") {
    sendResponse({ alive: healthStatus });
    return true;
  }

  if (message.type === "CHECK_HEALTH") {
    checkHealth().then((alive) => sendResponse({ alive }));
    return true;
  }

  if (message.type === "IS_BLOCKED") {
    const rule = blocklistMatcher ? blocklistMatcher.match(message.hostname) : null;
    sendResponse({ blocked: !!rule, rule });
    return true;
  }

  // 调试模式控制
  if (message.type === "SET_DEBUG") {
    setDebugMode(message.enabled);
    console.log(`[HyperMark] Debug mode ${message.enabled ? "enabled" : "disabled"}`);
    sendResponse({ success: true });
    return true;
  }

  // === 域名映射 ===
  if (message.type === "ADD_DOMAIN_CNAME") {
    createApi().then(async (api) => {
      const result = await api.addDomainCname(message.domain, message.cname);
      // 映射成功后刷新缓存并重新注册菜单
      if (result.success) {
        await refreshDomainCnames();
        await registerMenus();
      }
      sendResponse(result);
    });
    return true;
  }
});

// 定时健康检查
async function checkHealth(): Promise<boolean> {
  const apiUrl = await getApiUrl();
  try {
    const res = await fetch(`${apiUrl}/api/health`, { method: "GET", signal: AbortSignal.timeout(5000) });
    healthStatus = res.ok;
  } catch {
    healthStatus = false;
  }
  broadcastHealth();
  return healthStatus;
}

function broadcastHealth() {
  chrome.tabs.query({}, (tabs) => {
    for (const tab of tabs) {
      if (tab.id) {
        chrome.tabs.sendMessage(tab.id, {
          type: "HEALTH_STATUS",
          alive: healthStatus,
        }).catch(() => {});
      }
    }
  });
}

checkHealth();

// 定时刷新分类数据
async function refreshCategories() {
  try {
    const api = await createApi();
    const result = await api.loadCategories();
    if (result.success && result.data) {
      const changed = JSON.stringify(result.data) !== JSON.stringify(cachedCategories);
      if (changed) {
        cachedCategories = result.data;
        broadcastCategories();
      }
    }
  } catch {
    // 获取失败时不清除缓存，保持上次数据
  }
}

function broadcastCategories() {
  chrome.tabs.query({}, (tabs) => {
    for (const tab of tabs) {
      if (tab.id) {
        chrome.tabs.sendMessage(tab.id, {
          type: "CATEGORIES_UPDATED",
          categories: cachedCategories,
        }).catch(() => {});
      }
    }
  });
}

refreshCategories();

// 域名映射缓存刷新（合并并发调用，避免启动和点击同时发起多次请求）
function refreshDomainCnames(): Promise<void> {
  if (domainCnamesRefresh) return domainCnamesRefresh;
  domainCnamesRefresh = (async () => {
    try {
      const apiUrl = await getApiUrl();
      const apiKey = await getApiKey();
      if (!apiKey) return;

      const res = await fetch(`${apiUrl}/api/domain-cnames`, {
        headers: { "X-Api-Key": apiKey },
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) cachedDomainCnames = data;
      }
    } catch {
      // 获取失败时不清除缓存，保持上次数据
    }
  })().finally(() => {
    domainCnamesRefresh = null;
  });
  return domainCnamesRefresh;
}

/* ========== 定时任务（chrome.alarms，避免 Service Worker 休眠后定时器失效） ========== */

async function ensureAlarms(): Promise<void> {
  const [health, categories, menus] = await Promise.all([
    chrome.alarms.get(ALARM_HEALTH),
    chrome.alarms.get(ALARM_CATEGORIES),
    chrome.alarms.get(ALARM_MENUS),
  ]);

  if (!health) chrome.alarms.create(ALARM_HEALTH, { periodInMinutes: 1 });
  if (!categories) chrome.alarms.create(ALARM_CATEGORIES, { periodInMinutes: 1 });
  if (!menus) chrome.alarms.create(ALARM_MENUS, { periodInMinutes: 5 });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_HEALTH) {
    void checkHealth();
    return;
  }
  if (alarm.name === ALARM_CATEGORIES) {
    void refreshCategories();
    return;
  }
  if (alarm.name === ALARM_MENUS) {
    void (async () => {
      await refreshDomainCnames();
      await registerMenus();
    })();
  }
});

chrome.runtime.onInstalled.addListener(() => {
  void ensureAlarms();
  void initBlocklistMatcher();
  void (async () => {
    await refreshDomainCnames();
    await registerMenus();
  })();
});

chrome.runtime.onStartup.addListener(() => {
  void ensureAlarms();
  void checkHealth();
  void refreshCategories();
  void (async () => {
    await refreshDomainCnames();
    await registerMenus();
  })();
});

void ensureAlarms();
