import "../styles/content.css";
import { createService, HyperMarkService, Config, MarkStatus, BlocklistMatcher, normalizeDomain } from "../core";
import type { FavoritesTheme, Link, Site } from "../core";
import { HyperMarkBookmarkDrawer, MenuItem, MenuItemDetails } from "./bookmark-drawer";
import { HyperMarkFavoritesPanel } from "./favorites-panel";
import type { FavoritesFetchResult } from "./favorites-panel";
import { installSettingsBridge } from "./settings-bridge";

(function () {
  if (document.getElementById("hm-widget-host")) return;

  // 注入插件检测标记（用于引导页检测插件是否安装）
  function injectExtensionMarker() {
    // 方式1: 注入隐藏元素
    if (!document.getElementById("hypermark-extension-installed")) {
      const marker = document.createElement("div");
      marker.id = "hypermark-extension-installed";
      marker.style.display = "none";
      document.body.appendChild(marker);
    }

    // 方式2: 注入 data 属性
    document.documentElement.dataset.hypermarkExtension = "1";

    // 方式3: 注入全局变量
    (window as any).__HYPERMARK_EXTENSION__ = true;
  }

  // 尽早注入标记
  if (document.body) {
    injectExtensionMarker();
  } else {
    document.addEventListener("DOMContentLoaded", injectExtensionMarker);
  }

  // 服务端设置页（/extension.html）通过桥接读写扩展配置；独立于收藏入口的启用状态
  installSettingsBridge();

  const { KEYS } = Config;

  /* ========== API 调用（使用 core/services） ========== */

  async function getService(): Promise<HyperMarkService> {
    const url = await Config.getApiUrl();
    const apiKey = await Config.getApiKey();
    return createService(url, apiKey).service;
  }

  async function checkBookmarked(url: string): Promise<MarkStatus> {
    const service = await getService();
    const result = await service.checkMarked(url);
    if (result.success && result.data) {
      return result.data.status;
    }
    return MarkStatus.No;
  }

  async function doBookmark(url: string, title: string) {
    const service = await getService();
    return service.quickAdd(url, title);
  }

  async function doUnbookmark(url: string, force?: boolean) {
    const service = await getService();
    return service.remove(url, force);
  }

  /* ========== URL 收藏状态缓存 ========== */

  interface LinkStatusCache {
    status: MarkStatus;
    category: string;
    site: string;
    route: string;
    timestamp: number;
  }

  const urlCache = new Map<string, LinkStatusCache>();
  const CACHE_TTL = 5 * 60 * 1000; // 5分钟缓存过期时间

  // 站点路由 title 缓存：siteName -> Map<routeName, routeTitle>
  const siteRouteCache = new Map<string, Map<string, string>>();

  function getCachedStatus(url: string): LinkStatusCache | null {
    const cached = urlCache.get(url);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
      return cached;
    }
    // 过期则删除
    if (cached) {
      urlCache.delete(url);
    }
    return null;
  }

  function setCachedStatus(url: string, status: MarkStatus, category: string, site?: string, route?: string) {
    urlCache.set(url, { status, category, site: site || '', route: route || '', timestamp: Date.now() });
  }

  /** 获取路由 title（带缓存） */
  async function getRouteTitle(site: string, route: string): Promise<string> {
    let routeMap = siteRouteCache.get(site);
    if (!routeMap) {
      routeMap = new Map<string, string>();
      try {
        const service = await getService();
        const result = await service.getSite(site);
        if (result.success && result.data) {
          result.data.routes.forEach(r => {
            routeMap!.set(r.name, r.title || r.name);
          });
        }
      } catch { /* ignore */ }
      siteRouteCache.set(site, routeMap!);
    }
    return routeMap.get(route) || route;
  }

  async function getLinkStatus(url: string): Promise<{ status: MarkStatus; category?: string; site?: string; route?: string }> {
    const service = await getService();
    const result = await service.checkMarked(url);
    if (result.success && result.data) {
      return {
        status: result.data.status,
        category: result.data.link?.category ?? undefined,
        site: result.data.link?.page?.site,
        route: result.data.link?.page?.route,
      };
    }
    return { status: MarkStatus.No };
  }

  /** 对未收藏的链接调用 parseUrl 获取路由匹配信息 */
  async function getRouteInfo(url: string): Promise<{ site?: string; route?: string }> {
    try {
      const service = await getService();
      const result = await service.parseUrl(url);
      if (result.success && result.data?.page) {
        return {
          site: result.data.page.site,
          route: result.data.page.route,
        };
      }
    } catch { /* ignore */ }
    return {};
  }

  /* ========== 当前页面详情缓存（信息面板） ========== */

  let pageDetailsCache: { url: string; details: MenuItemDetails; timestamp: number } | null = null;
  const PAGE_DETAILS_TTL = 60 * 1000;

  function invalidatePageDetailsCache(): void {
    pageDetailsCache = null;
  }

  async function getPageDetails(): Promise<MenuItemDetails> {
    const url = location.href;
    if (
      pageDetailsCache &&
      pageDetailsCache.url === url &&
      Date.now() - pageDetailsCache.timestamp < PAGE_DETAILS_TTL
    ) {
      return pageDetailsCache.details;
    }

    let status = MarkStatus.No;
    let category: string | undefined;
    let site: string | undefined;
    let route: string | undefined;

    try {
      const linkStatus = await getLinkStatus(url);
      status = linkStatus.status;
      category = linkStatus.category;
      site = linkStatus.site;
      route = linkStatus.route;

      if (!site || !route) {
        const routeInfo = await getRouteInfo(url);
        site = site || routeInfo.site;
        route = route || routeInfo.route;
      }

      let routeTitle = "";
      if (site && route) {
        routeTitle = await getRouteTitle(site, route);
      }

      const details: MenuItemDetails = {
        status,
        rows: [
          { label: "分类", value: category || "—" },
          { label: "站点", value: site || "—" },
          { label: "路由", value: routeTitle || route || "—" },
        ],
      };

      pageDetailsCache = { url, details, timestamp: Date.now() };
      return details;
    } catch {
      return { status, rows: [] };
    }
  }

  /* ========== 主 Widget ========== */

  // 向 background 查询是否被屏蔽
  async function isBlocked(hostname: string): Promise<boolean> {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: "IS_BLOCKED", hostname }, (res) => {
          void chrome.runtime.lastError;
          resolve(res?.blocked ?? false);
        });
      } catch {
        // 扩展被重载/卸载后上下文失效
        resolve(false);
      }
    });
  }

  /** 当前页面是否属于 HyperMark Web 自身（管理后台、扩展设置、认证、引导页） */
  async function isOwnWebPage(): Promise<boolean> {
    try {
      const url = new URL((await Config.getApiUrl()).trim());
      if (url.origin !== location.origin) return false;

      const base = url.pathname.replace(/\/+$/, "");
      const path = location.pathname;
      if (base && path !== base && !path.startsWith(base + "/")) return false;
      const rest = base ? path.slice(base.length) : path;

      return rest === "" || rest === "/"
        || /^\/(?:index\.html|extension\.html|auth\.html|guide\.html)$/.test(rest);
    } catch {
      return false;
    }
  }

  async function shouldEnable(): Promise<boolean> {
    // 本地文件页面不注入收藏组件
    if (location.protocol === "file:") return false;

    // HyperMark Web 自身的页面不注入收藏组件
    if (await isOwnWebPage()) return false;

    const enabled = await Config.get(KEYS.enable, true);
    if (!enabled) return false;

    // 向 background 查询屏蔽状态
    if (await isBlocked(location.hostname)) return false;

    return true;
  }

  (async () => {
    if (!await shouldEnable()) return;
    createWidget();
  })();

  function createWidget() {
    /* ========== Shadow DOM 宿主 ========== */

    const host = document.createElement("div");
    host.id = "hm-widget-host";
    Object.assign(host.style, {
      position: "fixed",
      top: "0",
      left: "0",
      height: "100%",
      zIndex: "2147483647",
    });
    document.body.appendChild(host);

    const shadow = host.attachShadow({ mode: "open" });

    /* ---- 注入 CSS ---- */

    const styleEl = document.createElement("style");
    styleEl.textContent = `
:host {
  all: initial;
  display: inline-flex;
  overflow: visible;
}

.hm-link-status {
  position: fixed;
  right: 0;
  bottom: 0;
  max-width: 320px;
  padding: 3px 10px;
  border: 1px solid rgba(148, 163, 184, 0.32);
  border-right: 0;
  border-bottom: 0;
  border-top-left-radius: 8px;
  background: rgba(249, 250, 251, 0.96);
  color: #374151;
  font: 12px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  z-index: 9996;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.15s ease;
}

.hm-link-status.is-visible {
  opacity: 1;
}

@media (prefers-color-scheme: dark) {
  .hm-link-status {
    background: rgba(15, 23, 42, 0.94);
    color: #cbd5e1;
    border-color: rgba(148, 163, 184, 0.28);
  }
}

@media (prefers-reduced-motion: reduce) {
  .hm-link-status { transition: none; }
}
`;
    shadow.appendChild(styleEl);

    /* ========== 状态 ========== */

    let markStatus: MarkStatus = MarkStatus.No;
    let loading = false;
    /** 组件是否还挂在页面上（被屏蔽后置 false，避免后台继续跑逻辑） */
    let widgetActive = true;
    /** 右侧三级抽屉 */
    let drawer: HyperMarkBookmarkDrawer | null = null;
    /** SPA 路由切换的请求序号，防止旧响应覆盖新页面状态 */
    let routeSeq = 0;
    /** 「本站隐藏」二次确认状态 */
    let hideConfirm = false;
    let hideConfirmTimer: ReturnType<typeof setTimeout> | null = null;
    /** 左侧「本站收藏」面板 */
    let favoritesPanel: HyperMarkFavoritesPanel | null = null;
    /** 当前页所属站点 / 路由（matchUrl 结果缓存） */
    type SiteContextState =
      | { url: string; kind: "matched"; site: string; route: string }
      | { url: string; kind: "unmatched" };
    let siteContext: SiteContextState | null = null;
    let siteContextSeq = 0;
    /** 已经应用到左侧面板的上下文，避免 hash 变化等重复渲染 */
    let appliedContextKey: string | null = null;

    /** 把当前页的收藏状态同步给 background，用于切换工具栏图标（蓝星 = 已收藏） */
    function syncActionIcon(): void {
      try {
        chrome.runtime.sendMessage(
          { type: "MARK_STATUS", marked: markStatus !== MarkStatus.No },
          () => void chrome.runtime.lastError,
        );
      } catch {
        /* 扩展上下文失效时忽略 */
      }
    }

    /* ========== 操作 ========== */

    interface ToggleResult {
      ok: boolean;
      /** 请求期间页面已经跳走，这次结果不该再写回 UI */
      stale?: boolean;
      error?: string;
    }

    async function toggleBookmark(): Promise<ToggleResult> {
      if (loading) return { ok: false, stale: true };
      loading = true;

      const url = location.href;
      const title = document.title || "";

      try {
        if (markStatus === MarkStatus.No) {
          const result = await doBookmark(url, title);
          if (location.href !== url) return { ok: false, stale: true };
          if (!result.success) return { ok: false, error: result.error || "收藏失败" };
          markStatus = MarkStatus.Full;
        } else {
          // Half（标准 URL 匹配）需要 force 才能真正删掉
          const result = await doUnbookmark(url, markStatus === MarkStatus.Half);
          if (location.href !== url) return { ok: false, stale: true };
          if (!result.success) return { ok: false, error: result.error || "取消收藏失败" };
          markStatus = MarkStatus.No;
        }

        syncActionIcon();
        return { ok: true };
      } catch (err) {
        return { ok: false, error: (err as Error).message || "操作失败" };
      } finally {
        loading = false;
      }
    }

    /* ========== 页面级动作：复制链接 / 隐藏本站 ========== */

    function fallbackCopy(text: string): boolean {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;top:-9999px;left:-9999px;opacity:0;";
      document.body.appendChild(ta);
      ta.select();

      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      }
      ta.remove();
      return ok;
    }

    async function copyCurrentUrl(): Promise<void> {
      const text = location.href;

      try {
        await navigator.clipboard.writeText(text);
        drawer?.notify("已复制链接");
        return;
      } catch {
        // HTTP 页面或剪贴板权限受限，走 execCommand 兜底
      }

      const ok = fallbackCopy(text);
      drawer?.notify(ok ? "已复制链接" : "复制失败，请手动复制", ok ? "success" : "error");
    }

    async function hideCurrentSite(): Promise<void> {
      const host = location.hostname;
      if (!host) {
        drawer?.notify("无法识别当前域名", "error");
        return;
      }

      const list = await Config.getBlocklist();
      if (new BlocklistMatcher(list).match(host)) {
        drawer?.notify("当前站点已在屏蔽列表");
        return;
      }

      try {
        await Config.saveBlocklist([...list, host]);
        // 兜底：即使 background 广播没到，也立即移除当前页面的入口
        removeWidget();
      } catch {
        drawer?.notify("隐藏失败，请稍后重试", "error");
      }
    }

    /** 从当前页面彻底移除收藏入口 */
    function removeWidget(): void {
      if (!widgetActive) return;
      widgetActive = false;
      routeSeq++;
      siteContextSeq++;
      drawer?.destroy();
      drawer = null;
      favoritesPanel?.destroy();
      favoritesPanel = null;
      siteContext = null;
      appliedContextKey = null;
      linkStatusBar.remove();
      host.remove();
    }

    function resetHideConfirm(): void {
      hideConfirm = false;
      if (hideConfirmTimer) {
        clearTimeout(hideConfirmTimer);
        hideConfirmTimer = null;
      }
    }

    // SPA URL 变化检测
    let lastUrl = location.href;

    // hyperId 缓存（收藏按钮 hover 显示用，URL 变化时清除）
    let hyperIdCache: string | null = null;
    let hyperIdFetching = false;

    async function handleUrlChange() {
      if (location.href === lastUrl || !widgetActive) return;
      lastUrl = location.href;
      const seq = ++routeSeq;
      resetHideConfirm();

      // URL 变化时清除缓存
      hyperIdCache = null;
      invalidatePageDetailsCache();

      // 重新检查收藏状态并刷新抽屉
      const status = await checkBookmarked(location.href);
      // 快速连续跳转时，只认最后一次请求（避免旧响应覆盖新页面）
      if (seq !== routeSeq || !widgetActive) return;
      markStatus = status;

      syncActionIcon();
      drawer?.setMarkStatus(markStatus);
      drawer?.updateMenuItems(buildMenuItems());
      drawer?.refreshPageInfo();
      drawer?.refreshLayout();
      drawer?.refreshActivePanel();

      // 站点 / 路由可能随 SPA 路由变化
      void syncFavoritesContext();
    }

    function setupUrlChangeDetection() {
      // 监听 popstate（浏览器前进/后退）
      window.addEventListener('popstate', handleUrlChange);

      // 监听 pushState/replaceState（SPA 路由切换）
      const originalPushState = history.pushState;
      const originalReplaceState = history.replaceState;

      history.pushState = function (...args) {
        originalPushState.apply(this, args);
        handleUrlChange();
      };

      history.replaceState = function (...args) {
        originalReplaceState.apply(this, args);
        handleUrlChange();
      };
    }

    /* ========== 收藏按钮 Hover 显示 HyperId ========== */

    async function fetchHyperId(): Promise<string | null> {
      if (hyperIdCache !== null) return hyperIdCache;
      if (hyperIdFetching) return null;
      hyperIdFetching = true;
      try {
        const service = await getService();
        const result = await service.parseUrl(location.href);
        if (result.success && result.data) {
          hyperIdCache = result.data.page?.hyperId ?? null;
        }
        return hyperIdCache;
      } catch {
        return null;
      } finally {
        hyperIdFetching = false;
      }
    }

    /* ========== 链接 Hover 状态显示 ========== */

    const linkStatusBar = document.createElement('div');
    linkStatusBar.id = 'hm-link-status';
    linkStatusBar.className = 'hm-link-status';
    shadow.appendChild(linkStatusBar);

    let hoverTimer: ReturnType<typeof setTimeout> | null = null;
    let currentHoverUrl: string | null = null;

    function showLinkStatus(status: string, category: string, routeTitle?: string) {
      let text = category ? `${status} : ${category}` : status;
      if (routeTitle) {
        text += ` | ${routeTitle}`;
      }
      linkStatusBar.textContent = text;
      linkStatusBar.classList.add('is-visible');
    }

    function hideLinkStatus() {
      linkStatusBar.classList.remove('is-visible');
    }

    function setupLinkHoverDetection() {
      // 使用事件委托，监听整个文档
      document.addEventListener('mouseover', (e) => {
        if (!widgetActive) return;
        const link = (e.target as HTMLElement).closest('a[href]') as HTMLAnchorElement | null;
        if (!link || !link.href) return;

        // 忽略锚点链接和 javascript: 链接
        if (link.href.startsWith('#') || link.href.startsWith('javascript:')) return;

        // 清除之前的定时器
        if (hoverTimer) {
          clearTimeout(hoverTimer);
        }

        currentHoverUrl = link.href;

        // 300ms 防抖
        hoverTimer = setTimeout(async () => {
          // 确认鼠标仍在同一链接上
          if (currentHoverUrl !== link.href) return;

          const url = link.href;

          // 检查缓存
          const cached = getCachedStatus(url);
          if (cached) {
            const statusText = cached.status === MarkStatus.Full ? '✓ 已收藏'
              : cached.status === MarkStatus.Half ? '✓ 已收藏(标准URL匹配)'
              : '○ 未收藏';
            // 从缓存获取路由 title
            let routeTitle = '';
            if (cached.site && cached.route) {
              routeTitle = await getRouteTitle(cached.site, cached.route);
            }
            showLinkStatus(statusText, cached.category, routeTitle || undefined);
            return;
          }

          // 显示加载状态
          showLinkStatus('⏳ 检查中...', '');

          try {
            const { status, category, site, route } = await getLinkStatus(url);

            // 再次确认鼠标仍在同一链接上
            if (currentHoverUrl !== url) return;

            const statusText = status === MarkStatus.Full ? '✓ 已收藏'
              : status === MarkStatus.Half ? '✓ 已收藏(标准URL匹配)'
              : '○ 未收藏';
            const categoryText = category || '';

            // 获取路由信息（未收藏时需要调用 parseUrl）
            let routeSite = site;
            let routeName = route;
            if (status === MarkStatus.No && !site) {
              const routeInfo = await getRouteInfo(url);
              routeSite = routeInfo.site;
              routeName = routeInfo.route;
            }

            // 获取路由 title
            let routeTitle = '';
            if (routeSite && routeName) {
              routeTitle = await getRouteTitle(routeSite, routeName);
            }

            // 更新缓存
            setCachedStatus(url, status, categoryText, routeSite, routeName);

            // 显示状态
            showLinkStatus(statusText, categoryText, routeTitle || undefined);
          } catch {
            if (currentHoverUrl === url) {
              showLinkStatus('⚠ 检查失败', '');
            }
          }
        }, 300);
      });

      document.addEventListener('mouseout', (e) => {
        if (!widgetActive) return;
        const link = (e.target as HTMLElement).closest('a[href]');
        if (link) {
          // 清除定时器
          if (hoverTimer) {
            clearTimeout(hoverTimer);
            hoverTimer = null;
          }
          currentHoverUrl = null;

          // 隐藏状态栏
          hideLinkStatus();
        }
      });
    }

    // 页面卸载时清理资源
    window.addEventListener('beforeunload', () => {
      if (hoverTimer) {
        clearTimeout(hoverTimer);
      }
      urlCache.clear();
      linkStatusBar.remove();
    });

    /* ========== 健康状态监听 ========== */

    let serverAlive = true;

    chrome.runtime.onMessage.addListener((msg) => {
      if (msg.type === "HEALTH_STATUS") {
        serverAlive = msg.alive;
        // 首次解析失败（后端不可用）时，恢复后重试识别站点
        if (msg.alive && !siteContext) {
          appliedContextKey = null;
          void syncFavoritesContext();
        }
      }
      // 监听屏蔽列表变化，如果当前域名被屏蔽则彻底移除 widget
      if (msg.type === "BLOCKLIST_CHANGED") {
        const blocklist = (msg.blocklist as string[]) || [];
        // 用与 background 相同的匹配器，IP 通配规则也能即时生效
        if (new BlocklistMatcher(blocklist).match(location.hostname)) {
          removeWidget();
        }
      }
    });

    /* ========== 初始化 ========== */

    async function init() {
      const apiKey = await Config.getApiKey();
      if (!apiKey) return;

      markStatus = await checkBookmarked(location.href);
      syncActionIcon();

      // 初始化链接 hover 检测
      setupLinkHoverDetection();

      // 初始化 URL 变化检测（SPA 支持）
      setupUrlChangeDetection();

      // 初始化右侧三级抽屉
      await initBookmarkDrawer();
      setupDrawerConfigListener();

      // 初始化左侧「本站收藏」面板（所有站点显示入口，收藏按域名筛选）
      await initFavoritesPanel();
    }

    /* ========== 右侧三级抽屉初始化 ========== */

    function buildMenuItems(): MenuItem[] {
      return [
        {
          id: "bookmark",
          label: markStatus !== MarkStatus.No ? "取消收藏" : "收藏此页",
          icon: "star",
          active: markStatus !== MarkStatus.No,
          action: async () => {
            const result = await toggleBookmark();
            // 请求期间已经跳到别的页面，交给 handleUrlChange 刷新
            if (result.stale) return;

            invalidatePageDetailsCache();
            drawer?.updateMenuItems(buildMenuItems());
            drawer?.setMarkStatus(markStatus);
            drawer?.refreshActivePanel();

            if (result.ok) {
              // 收藏状态变了，左侧收藏夹缓存需要失效
              favoritesPanel?.refresh();
              drawer?.notify(markStatus !== MarkStatus.No ? "已收藏" : "已取消收藏");
            } else {
              drawer?.notify(`操作失败：${result.error ?? "请稍后重试"}`, "error");
            }
          },
          getDetails: getPageDetails,
        },
        {
          id: "copy-url",
          label: "复制链接",
          icon: "copy",
          showStatus: false,
          action: copyCurrentUrl,
          getDetails: async () => ({
            rows: [{ label: "说明", value: "复制当前页面地址到剪贴板" }],
          }),
        },
        {
          id: "hide-site",
          label: hideConfirm ? "确认隐藏" : "本站隐藏",
          icon: "eye-off",
          showStatus: false,
          action: async () => {
            if (!hideConfirm) {
              hideConfirm = true;
              drawer?.updateMenuItems(buildMenuItems());
              drawer?.notify("再次点击「确认隐藏」", "info");

              if (hideConfirmTimer) clearTimeout(hideConfirmTimer);
              hideConfirmTimer = setTimeout(() => {
                hideConfirmTimer = null;
                hideConfirm = false;
                drawer?.updateMenuItems(buildMenuItems());
              }, 3000);
              return;
            }

            resetHideConfirm();
            await hideCurrentSite();
          },
          getDetails: async () => ({
            rows: [{ label: "说明", value: "隐藏当前站点的 HyperMark 入口，可在扩展弹窗恢复" }],
          }),
        },
      ];
    }

    async function initBookmarkDrawer() {
      const [triggerKey, globalPlacement, overrides] = await Promise.all([
        Config.getTriggerKey(),
        Config.getTriggerPlacement(),
        Config.getPlacementOverrides(),
      ]);
      const placement = Config.resolvePlacement(location.hostname, globalPlacement, overrides);

      drawer = new HyperMarkBookmarkDrawer(shadow, buildMenuItems(), {
        getPageInfo: () => ({
          title: document.title || location.href,
          url: location.href,
        }),
        triggerKey,
        placement,
      });
      drawer.init();
      drawer.setMarkStatus(markStatus);
    }

    /** 全局位置或域名覆盖变化后，重新计算当前页的最终位置 */
    async function applyPlacementFromConfig(): Promise<void> {
      const [globalPlacement, overrides] = await Promise.all([
        Config.getTriggerPlacement(),
        Config.getPlacementOverrides(),
      ]);
      drawer?.setPlacement(Config.resolvePlacement(location.hostname, globalPlacement, overrides));
    }

    /** 设置页改动后实时同步到页面（无需刷新） */
    function setupDrawerConfigListener() {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local" && area !== "sync") return;

        const keyChange = changes[Config.KEYS.triggerKey];
        if (keyChange?.newValue) {
          drawer?.setTriggerKey(String(keyChange.newValue));
        }

        if (changes[Config.KEYS.triggerPlacement] || changes[Config.KEYS.placementOverrides]) {
          void applyPlacementFromConfig();
        }

        // 收藏夹主题（其他标签页 / 设置页修改后同步）
        const themeChange = changes[Config.KEYS.favoritesTheme];
        if (themeChange?.newValue !== undefined && Config.isFavoritesTheme(themeChange.newValue)) {
          favoritesPanel?.setTheme(themeChange.newValue as FavoritesTheme);
        }
      });
    }

    /* ========== 左侧「本站收藏」初始化 ========== */

    type SiteContextResult =
      | { kind: "matched"; site: string; route: string }
      | { kind: "unmatched" }
      | { kind: "error" };

    /** 轻量解析当前 URL 所属站点 / 路由（未注册站点返回 unmatched） */
    async function resolveSiteContext(url: string): Promise<SiteContextResult> {
      try {
        const service = await getService();
        const result = await service.matchUrl(url);
        if (!result.success || !result.data) return { kind: "error" };

        const site = (result.data.site || "").trim();
        // 以站点是否解析出来为准：部分后端在路由未命中时仍会返回 site
        if (!site) return { kind: "unmatched" };

        return { kind: "matched", site, route: (result.data.route || "").trim() };
      } catch {
        return { kind: "error" };
      }
    }

    /** 同步左侧收藏夹的域名与站点上下文；所有站点都显示入口 */
    async function syncFavoritesContext(): Promise<void> {
      if (!widgetActive) return;

      // hash 只影响页面内锚点，不该触发站点重新识别
      const url = location.href.split("#")[0];
      const domain = normalizeDomain(location.hostname);
      const seq = ++siteContextSeq;

      let state: SiteContextState | null = siteContext?.url === url ? siteContext : null;

      if (!state) {
        const result = await resolveSiteContext(url);
        if (seq !== siteContextSeq || !widgetActive) return;

        // 后端暂时不可用：清掉旧 URL 的解析缓存，但收藏夹仍按当前域名工作
        if (result.kind === "error") {
          if (siteContext && siteContext.url !== url) siteContext = null;
        } else {
          state = result.kind === "matched"
            ? { url, kind: "matched", site: result.site, route: result.route }
            : { url, kind: "unmatched" };
          siteContext = state;
        }
      }

      if (!favoritesPanel) return;

      const site = state?.kind === "matched" ? state.site : null;
      const route = state?.kind === "matched" ? state.route || null : null;
      const contextKey = `${domain}|${site ?? ""}|${route ?? ""}`;

      if (contextKey === appliedContextKey) return;
      appliedContextKey = contextKey;

      favoritesPanel.setContext(domain, site, route);
    }

    /** 按域名拉取收藏：首屏拿 total，按页补到上限（面板打开时才调用） */
    async function fetchFavoritesLinks(domain: string): Promise<FavoritesFetchResult> {
      const service = await getService();
      const MAX_LINKS = 500;
      const PAGE_SIZE = 200;
      const byUrl = new Map<string, Link>();

      let total = 0;
      let offset = 0;
      let complete = false;

      while (offset < MAX_LINKS) {
        const limit = Math.min(PAGE_SIZE, MAX_LINKS - offset);
        const result = await service.getLinks({ domain, limit, offset });

        if (!result.success || !result.data) {
          if (byUrl.size === 0) throw new Error(result.error || "加载收藏失败");
          break;
        }

        const pageLinks = result.data.data ?? [];
        total = Number(result.data.total) || 0;
        for (const link of pageLinks) byUrl.set(link.url, link);
        offset += pageLinks.length;

        if (pageLinks.length === 0 || offset >= total || byUrl.size >= MAX_LINKS) {
          complete = true;
          break;
        }
      }

      const links = Array.from(byUrl.values()).slice(0, MAX_LINKS);
      return {
        links,
        total: Math.max(total, links.length),
        truncated: !complete || total > links.length,
      };
    }

    async function fetchFavoritesSite(site: string): Promise<Site | null> {
      try {
        const service = await getService();
        const result = await service.getSite(site);
        return result.success ? result.data ?? null : null;
      } catch {
        return null;
      }
    }

    async function removeFavoritesLink(url: string): Promise<{ success: boolean; error?: string }> {
      const service = await getService();
      return service.remove(url);
    }

    /** 面板内取消收藏后，重新核对当前页的收藏状态 */
    async function refreshMarkStatusFromServer(): Promise<void> {
      const url = location.href;
      const service = await getService();
      const result = await service.checkMarked(url);

      // 请求失败时不要把当前页误判成「未收藏」
      if (!result.success || !result.data) return;
      if (!widgetActive || location.href !== url) return;

      markStatus = result.data.status;
      syncActionIcon();
      drawer?.setMarkStatus(markStatus);
      drawer?.updateMenuItems(buildMenuItems());
      drawer?.refreshActivePanel();
    }

    async function initFavoritesPanel(): Promise<void> {
      if (favoritesPanel) return;

      const theme = await Config.getFavoritesTheme();

      const panel = new HyperMarkFavoritesPanel(shadow, {
        fetchSite: fetchFavoritesSite,
        fetchLinks: fetchFavoritesLinks,
        removeLink: removeFavoritesLink,
        getCurrentUrl: () => location.href,
        onLinkRemoved: (url) => {
          invalidatePageDetailsCache();
          urlCache.delete(url);
          // 当前页的 hover 状态也可能受影响（Half 匹配）
          urlCache.delete(location.href);
          void refreshMarkStatusFromServer();
        },
        initialTheme: theme,
        onThemeChange: (next) => {
          void Config.saveFavoritesTheme(next);
        },
      });

      panel.init();
      favoritesPanel = panel;
      await syncFavoritesContext();
    }

    init();
  } // end createWidget
})();
