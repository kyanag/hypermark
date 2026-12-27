/**
 * HyperMark 本站收藏抽屉
 *
 * 在页面左侧提供一个独立的收藏夹入口：
 * - 仅当当前页属于已注册站点时显示左侧把手
 * - 点击把手展开全高面板，按路由分组、顶部 tab 切换
 * - 打开面板时才拉取收藏（懒加载），之后本地搜索 / 切换 tab 不再请求
 * - 支持固定面板（当前标签页内有效）、刷新、取消收藏、复制链接
 *
 * 样式全部在 Shadow DOM 内，配色跟随系统深浅色。
 */

import { normalizeDomain } from "../core";
import type { FavoritesTheme, Link, Site } from "../core";
import { HM_UI_TOKENS } from "./theme";

/** 缓存有效期 */
const CACHE_TTL = 60_000;
/** 首屏渲染条数 */
const INITIAL_RENDER = 50;
/** 每次「加载更多」增量 */
const RENDER_STEP = 50;
/** 搜索结果最多渲染条数 */
const SEARCH_RENDER_LIMIT = 100;
/** 操作提示停留时长 */
const STATUS_DURATION = 2600;
/** 取消收藏二次确认时长 */
const CONFIRM_DURATION = 3000;
/** 主题循环顺序与显示名 */
const THEME_ORDER: FavoritesTheme[] = ["win95", "modern"];
const THEME_LABELS: Record<FavoritesTheme, string> = {
  win95: "复古 Win95",
  modern: "现代玻璃",
};

const ICONS = {
  bookmark: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v18l-7-4-7 4V4a1 1 0 0 1 1-1z"/></svg>`,
  collapse: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>`,
  refresh: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>`,
  pin: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4h6l-1 6 3 3v1H7v-1l3-3-1-6z"/><path d="M12 14v6"/></svg>`,
  close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>`,
  search: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>`,
  copy: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13"/><path d="M10 11v6M14 11v6"/></svg>`,
  empty: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v18l-7-4-7 4V4a1 1 0 0 1 1-1z"/></svg>`,
  theme: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" stroke="none"/></svg>`,
};

/** 左侧面板一次拉取的收藏结果 */
export interface FavoritesFetchResult {
  links: Link[];
  total: number;
  truncated: boolean;
}

export interface FavoritesPanelOptions {
  /** 读取已注册站点配置（仅用于路由标题） */
  fetchSite: (site: string) => Promise<Site | null>;
  /** 按域名拉取收藏（主域名 + 别名由后端解析） */
  fetchLinks: (domain: string) => Promise<FavoritesFetchResult>;
  /** 取消收藏 */
  removeLink: (url: string) => Promise<{ success: boolean; error?: string }>;
  /** 当前页 URL（用于标记「当前页」） */
  getCurrentUrl?: () => string;
  /** 面板内取消收藏成功后的回调（同步右侧抽屉 / 缓存） */
  onLinkRemoved?: (url: string) => void;
  /** 初始主题（默认 win95） */
  initialTheme?: FavoritesTheme;
  /** 主题切换后的回调（持久化由调用方负责） */
  onThemeChange?: (theme: FavoritesTheme) => void;
}

interface FavoritesTab {
  key: string;
  label: string;
  /** null 表示「全部」，字符串表示具体路由 */
  route: string | null;
  links: Link[];
  count: number;
}

interface LoadedData {
  domain: string;
  site: string | null;
  siteTitle: string;
  siteMeta: Site | null;
  links: Link[];
  total: number;
  truncated: boolean;
  tabs: FavoritesTab[];
  routeTitles: Map<string, string>;
  fetchedAt: number;
}

/* ========== 工具函数 ========== */

function byCreatedDesc(a: Link, b: Link): number {
  const ta = Date.parse(a.createdAt);
  const tb = Date.parse(b.createdAt);
  return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
}

function formatDate(ts: number): string {
  const date = new Date(ts);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatRelativeTime(value: string): string {
  if (!value) return "";
  const ts = Date.parse(value);
  if (!Number.isFinite(ts)) return "";

  const diff = Date.now() - ts;
  if (diff < 0) return formatDate(ts);

  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (diff < minute) return "刚刚";
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 7 * day) return `${Math.floor(diff / day)} 天前`;
  if (diff < 30 * day) return `${Math.floor(diff / (7 * day))} 周前`;
  return formatDate(ts);
}

function safeHttpUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.href;
  } catch {
    return null;
  }
}

function fallbackCopy(text: string): boolean {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.cssText = "position:fixed;top:-9999px;left:-9999px;opacity:0;";
  document.body.appendChild(textarea);
  textarea.select();

  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  textarea.remove();
  return ok;
}

/* ========== 组件 ========== */

export class HyperMarkFavoritesPanel {
  private shadow: ShadowRoot;
  private opts: FavoritesPanelOptions;

  private handleEl: HTMLButtonElement | null = null;
  private panelEl: HTMLElement | null = null;
  private siteTitleEl: HTMLElement | null = null;
  private metaEl: HTMLElement | null = null;
  private searchEl: HTMLElement | null = null;
  private searchInput: HTMLInputElement | null = null;
  private searchClearBtn: HTMLButtonElement | null = null;
  private tabsEl: HTMLElement | null = null;
  private bodyEl: HTMLElement | null = null;
  private listEl: HTMLElement | null = null;
  private skeletonEl: HTMLElement | null = null;
  private emptyEl: HTMLElement | null = null;
  private emptyTitleEl: HTMLElement | null = null;
  private emptyTextEl: HTMLElement | null = null;
  private errorEl: HTMLElement | null = null;
  private errorTextEl: HTMLElement | null = null;
  private retryBtn: HTMLButtonElement | null = null;
  private statusEl: HTMLElement | null = null;
  private totalEl: HTMLElement | null = null;
  private pinBtn: HTMLButtonElement | null = null;
  private refreshBtn: HTMLButtonElement | null = null;
  private themeBtn: HTMLButtonElement | null = null;

  /** 当前页面的归一化域名，决定收藏筛选范围 */
  private domain: string | null = null;
  /** 当前页面所属已注册站点（未注册为 null，仅用于路由标题） */
  private site: string | null = null;
  private route: string | null = null;
  private isOpen = false;
  private pinned = false;
  private theme: FavoritesTheme = "win95";

  private data: LoadedData | null = null;
  private loading = false;
  private loadingDomain: string | null = null;
  private loadToken = 0;

  private activeTab = "all";
  private searchQuery = "";
  private renderLimit = INITIAL_RENDER;

  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private statusTimer: ReturnType<typeof setTimeout> | null = null;
  private confirmTimer: ReturnType<typeof setTimeout> | null = null;
  private confirmUrl: string | null = null;
  private removingUrl: string | null = null;

  private boundDocumentMousedown: ((e: MouseEvent) => void) | null = null;
  private boundKeydown: ((e: KeyboardEvent) => void) | null = null;
  private boundScroll: (() => void) | null = null;

  constructor(shadow: ShadowRoot, opts: FavoritesPanelOptions) {
    this.shadow = shadow;
    this.opts = opts;
  }

  /* ========== 生命周期 ========== */

  init(): void {
    this.injectStyles();
    this.createHandle();
    this.createPanel();
    this.applyTheme(this.opts.initialTheme ?? "win95");
    this.bindEvents();
    this.updateHandle();
  }

  destroy(): void {
    this.loadToken++;
    this.clearTimers();

    if (this.boundDocumentMousedown) {
      document.removeEventListener("mousedown", this.boundDocumentMousedown);
      this.boundDocumentMousedown = null;
    }
    if (this.boundKeydown) {
      document.removeEventListener("keydown", this.boundKeydown);
      this.boundKeydown = null;
    }
    if (this.boundScroll && this.bodyEl) {
      this.bodyEl.removeEventListener("scroll", this.boundScroll);
      this.boundScroll = null;
    }

    this.handleEl?.remove();
    this.panelEl?.remove();
    this.handleEl = null;
    this.panelEl = null;
    this.data = null;
  }

  /* ========== 对外状态 ========== */

  /**
   * 更新当前页的域名 / 已注册站点 / 路由。
   * 所有站点都显示入口；收藏一律按 domain 从后端筛选，site 仅用于路由标题。
   */
  setContext(domain: string, site: string | null, route: string | null): void {
    const nextDomain = normalizeDomain(domain);
    const nextSite = site?.trim() || null;
    const nextRoute = route?.trim() || null;
    const contextChanged = nextDomain !== this.domain || nextSite !== this.site;

    this.domain = nextDomain;
    this.site = nextSite;
    this.route = nextRoute;

    if (!nextDomain) {
      this.data = null;
      this.loadToken++;
      this.loading = false;
      this.loadingDomain = null;
      this.closePanel();
      this.updateHandle();
      return;
    }

    if (contextChanged) {
      this.data = null;
      this.loadToken++;
      this.loading = false;
      this.loadingDomain = null;
      this.activeTab = "all";
      this.searchQuery = "";
      this.renderLimit = INITIAL_RENDER;
      if (this.searchInput) this.searchInput.value = "";
      this.updateSearchUi();

      // 域名或站点换了：先清掉旧 tab，避免加载期间还显示上一个站点的路由
      this.updateHeader();
      this.renderTabs();

      if (this.isOpen) {
        void this.loadData(true);
      }
    } else if (this.isOpen && this.data) {
      // 同一域名内 SPA 路由切换：只更新「当前路由」标记和「当前页」标记
      this.updateHeader();
      this.renderTabs();
      this.renderList();
    }

    this.updateHandle();
  }

  /** 收藏数据变更后调用：放弃缓存，面板开着时静默重载 */
  refresh(): void {
    if (this.isOpen && this.domain) {
      // 即使正在加载也重新发起一次：旧请求的结果会被 token 丢弃
      void this.loadData(false);
      return;
    }
    this.data = null;
  }

  /** 关闭面板（供外部调用） */
  close(): void {
    this.closePanel();
  }

  /* ========== 样式 ========== */

  private injectStyles(): void {
    const style = document.createElement("style");
    style.textContent = this.getStyles();
    this.shadow.appendChild(style);
  }

  private getStyles(): string {
    return `${HM_UI_TOKENS}
[hidden] { display: none !important; }

/* ========== 组件变量：统一映射到设计令牌 ========== */
.hm-fav-handle,
.hm-fav-panel {
  --hm-fav-bg: var(--hm-color-glass);
  --hm-fav-border: var(--hm-color-line);
  --hm-fav-shadow: var(--hm-shadow-panel);
  --hm-fav-text: var(--hm-color-text);
  --hm-fav-title: var(--hm-color-title);
  --hm-fav-muted: var(--hm-color-muted);
  --hm-fav-dim: var(--hm-color-dim);
  --hm-fav-accent: var(--hm-color-accent);
  --hm-fav-accent-soft: var(--hm-color-accent-soft);
  --hm-fav-accent-glow: var(--hm-color-accent-glow);
  --hm-fav-success: var(--hm-color-success);
  --hm-fav-danger: var(--hm-color-danger);
  --hm-fav-divider: var(--hm-color-line-soft);
  --hm-fav-input: var(--hm-color-surface-sunken);
  --hm-fav-hover: var(--hm-color-hover);
  --hm-fav-sticky: var(--hm-color-surface);
  --hm-fav-scroll: var(--hm-color-scroll);
  --hm-fav-w: min(340px, calc(100vw - 24px));
  font-family: var(--hm-font-sans);
}

/* ========== 左侧把手 ========== */

.hm-fav-handle {
  position: fixed;
  left: 0;
  top: 50%;
  transform: translateY(-50%);
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 64px;
  padding: 0;
  box-sizing: border-box;
  border: 1px solid var(--hm-fav-border);
  border-left: none;
  border-radius: 0 var(--hm-radius-md) var(--hm-radius-md) 0;
  background: var(--hm-fav-bg);
  backdrop-filter: blur(20px) saturate(160%);
  -webkit-backdrop-filter: blur(20px) saturate(160%);
  box-shadow: var(--hm-shadow-float);
  color: var(--hm-fav-muted);
  cursor: pointer;
  z-index: 10000;
  opacity: 0.85;
  transition: left var(--hm-motion-slow) cubic-bezier(0.22, 0.8, 0.2, 1),
    width var(--hm-motion-fast) ease, color var(--hm-motion-fast) ease,
    opacity var(--hm-motion-fast) ease;
}

.hm-fav-handle:hover {
  width: 32px;
  opacity: 1;
  color: var(--hm-fav-accent);
}

.hm-fav-handle:focus-visible {
  outline: 2px solid var(--hm-fav-accent);
  outline-offset: 2px;
}

.hm-fav-handle.is-hidden {
  opacity: 0;
  pointer-events: none;
}

.hm-fav-handle.is-open {
  left: var(--hm-fav-w);
  width: 26px;
  opacity: 1;
  color: var(--hm-fav-accent);
}

.hm-fav-handle svg {
  width: 16px;
  height: 16px;
}

@media (max-width: 380px) {
  .hm-fav-handle.is-open { display: none; }
}

/* ========== 面板 ========== */

.hm-fav-panel {
  position: fixed;
  top: 0;
  bottom: 0;
  left: 0;
  display: flex;
  flex-direction: column;
  width: var(--hm-fav-w);
  max-width: calc(100vw - 24px);
  box-sizing: border-box;
  z-index: 9999;
  border: 1px solid var(--hm-fav-border);
  border-left: none;
  border-radius: 0 var(--hm-radius-lg) var(--hm-radius-lg) 0;
  background: var(--hm-fav-bg);
  backdrop-filter: blur(20px) saturate(160%);
  -webkit-backdrop-filter: blur(20px) saturate(160%);
  box-shadow: var(--hm-fav-shadow);
  color: var(--hm-fav-text);
  font-family: inherit;
  opacity: 0;
  transform: translateX(-100%);
  pointer-events: none;
  transition: transform var(--hm-motion-slow) cubic-bezier(0.22, 0.8, 0.2, 1),
    opacity var(--hm-motion-base) ease;
}

.hm-fav-panel:focus { outline: none; }

.hm-fav-panel.is-open {
  opacity: 1;
  transform: translateX(0);
  pointer-events: auto;
}

/* ---- 头部 ---- */

.hm-fav-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 16px 6px;
}

.hm-fav-heading {
  min-width: 0;
}

.hm-fav-eyebrow {
  color: var(--hm-fav-muted);
  font-size: var(--hm-fs-micro);
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.hm-fav-site-title {
  margin-top: 3px;
  overflow: hidden;
  color: var(--hm-fav-title);
  font-size: var(--hm-fs-title);
  font-weight: 600;
  line-height: 1.35;
  word-break: break-word;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.hm-fav-head-actions {
  display: flex;
  flex: 0 0 auto;
  gap: 2px;
}

.hm-fav-icon-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--hm-radius-sm);
  background: transparent;
  color: var(--hm-fav-muted);
  cursor: pointer;
  transition: background var(--hm-motion-fast) ease, color var(--hm-motion-fast) ease;
}

.hm-fav-icon-btn:hover {
  background: var(--hm-fav-hover);
  color: var(--hm-fav-accent);
}

.hm-fav-icon-btn:focus-visible {
  outline: 2px solid var(--hm-fav-accent);
  outline-offset: -2px;
}

.hm-fav-icon-btn.is-active {
  background: var(--hm-fav-accent-soft);
  color: var(--hm-fav-accent);
}

.hm-fav-icon-btn svg {
  width: 15px;
  height: 15px;
}

.hm-fav-refresh.is-spinning svg {
  animation: hm-fav-spin 900ms linear infinite;
}

@keyframes hm-fav-spin {
  to { transform: rotate(360deg); }
}

.hm-fav-meta {
  padding: 0 16px 10px;
  color: var(--hm-fav-dim);
  font-size: var(--hm-fs-caption);
}

/* ---- 搜索 ---- */

.hm-fav-search {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  margin: 0 16px 10px;
  padding: 0 8px;
  box-sizing: border-box;
  border: 1px solid var(--hm-fav-border);
  border-radius: var(--hm-radius-md);
  background: var(--hm-fav-input);
  transition: border-color var(--hm-motion-fast) ease,
    box-shadow var(--hm-motion-fast) ease;
}

.hm-fav-search:focus-within {
  border-color: var(--hm-fav-accent);
  box-shadow: 0 0 0 2px var(--hm-fav-accent-soft);
}

.hm-fav-search-icon {
  display: flex;
  flex: 0 0 auto;
  color: var(--hm-fav-dim);
}

.hm-fav-search-icon svg {
  width: 14px;
  height: 14px;
}

.hm-fav-search-input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--hm-fav-text);
  font: inherit;
  font-size: var(--hm-fs-small);
  outline: none;
}

.hm-fav-search-input::placeholder {
  color: var(--hm-fav-dim);
}

.hm-fav-search-input::-webkit-search-cancel-button {
  display: none;
}

.hm-fav-search-clear {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: var(--hm-radius-sm);
  background: transparent;
  color: var(--hm-fav-dim);
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--hm-motion-fast) ease;
}

.hm-fav-search-clear.is-visible {
  opacity: 1;
  pointer-events: auto;
}

.hm-fav-search-clear:hover {
  background: var(--hm-fav-hover);
  color: var(--hm-fav-accent);
}

.hm-fav-search-clear svg {
  width: 13px;
  height: 13px;
}

/* ---- 路由 tab：左侧竖排书签 ---- */

/* 主体：左竖栏 + 右列表 */
.hm-fav-main {
  display: flex;
  flex: 1;
  min-height: 0;
}

.hm-fav-tabs {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 2px;
  flex: 0 0 32px;
  width: 32px;
  padding: 2px 5px 8px;
  box-sizing: border-box;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: none;
}

.hm-fav-tabs::-webkit-scrollbar { display: none; }

/* 路由多到需要滚动时，上下边缘渐隐提示 */
.hm-fav-tabs.is-scrollable {
  -webkit-mask-image: linear-gradient(to bottom, transparent 0, #000 10px, #000 calc(100% - 10px), transparent 100%);
  mask-image: linear-gradient(to bottom, transparent 0, #000 10px, #000 calc(100% - 10px), transparent 100%);
}

.hm-fav-tabs.is-hidden {
  display: none;
}

.hm-fav-tab {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
  width: 100%;
  padding: 7px 0;
  border: 0;
  border-radius: var(--hm-radius-sm);
  background: transparent;
  color: var(--hm-fav-muted);
  font: inherit;
  font-size: var(--hm-fs-caption);
  cursor: pointer;
  transition: background var(--hm-motion-fast) ease, color var(--hm-motion-fast) ease;
}

.hm-fav-tab:hover {
  background: var(--hm-fav-hover);
  color: var(--hm-fav-text);
}

.hm-fav-tab:focus-visible {
  outline: 2px solid var(--hm-fav-accent);
  outline-offset: -2px;
}

.hm-fav-tab[aria-selected="true"] {
  background: var(--hm-fav-accent-soft);
  color: var(--hm-fav-accent);
  box-shadow: inset 2px 0 0 var(--hm-fav-accent);
}

/* 竖排文字：中文逐字直立，英文整体旋转 */
.hm-fav-tab-label {
  max-height: 96px;
  overflow: hidden;
  line-height: 1.1;
  letter-spacing: 0.04em;
  text-overflow: ellipsis;
  white-space: nowrap;
  writing-mode: vertical-rl;
  text-orientation: mixed;
}

.hm-fav-tab.is-current-route::after {
  content: "";
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--hm-fav-success);
  box-shadow: 0 0 5px var(--hm-fav-success);
}

/* ---- 列表 ---- */

.hm-fav-body {
  flex: 1;
  min-width: 0;
  min-height: 0;
  padding: 2px 8px 10px;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--hm-fav-scroll) transparent;
}

.hm-fav-body::-webkit-scrollbar { width: 6px; }
.hm-fav-body::-webkit-scrollbar-thumb {
  border-radius: 3px;
  background: var(--hm-fav-scroll);
}

.hm-fav-list {
  display: block;
}

.hm-fav-item {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 7px 8px;
  border-radius: var(--hm-radius-md);
  transition: background var(--hm-motion-fast) ease;
}

.hm-fav-item:hover,
.hm-fav-item:focus-within {
  background: var(--hm-fav-hover);
}

.hm-fav-item.is-current {
  background: var(--hm-color-success-bg);
}

.hm-fav-link {
  flex: 1;
  min-width: 0;
  color: inherit;
  text-decoration: none;
}

.hm-fav-link:focus-visible {
  outline: 2px solid var(--hm-fav-accent);
  outline-offset: 2px;
  border-radius: var(--hm-radius-sm);
}

.hm-fav-item-title {
  display: -webkit-box;
  overflow: hidden;
  color: var(--hm-fav-title);
  font-size: var(--hm-fs-small);
  line-height: 1.4;
  word-break: break-word;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.hm-fav-item-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  margin-top: 3px;
  overflow: hidden;
  color: var(--hm-fav-muted);
  font-size: var(--hm-fs-caption);
  white-space: nowrap;
}

.hm-fav-route {
  max-width: 150px;
  padding: 1px 6px;
  overflow: hidden;
  border-radius: var(--hm-radius-pill);
  background: var(--hm-fav-accent-soft);
  color: var(--hm-fav-accent);
  font-size: var(--hm-fs-micro);
  text-overflow: ellipsis;
}

.hm-fav-time {
  flex: 0 0 auto;
}

.hm-fav-current {
  margin-left: auto;
  color: var(--hm-fav-success);
  font-size: var(--hm-fs-micro);
}

.hm-fav-actions {
  display: flex;
  flex: 0 0 auto;
  gap: 2px;
  opacity: 0;
  transition: opacity var(--hm-motion-fast) ease;
}

.hm-fav-item:hover .hm-fav-actions,
.hm-fav-item:focus-within .hm-fav-actions {
  opacity: 1;
}

.hm-fav-action {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: var(--hm-radius-sm);
  background: transparent;
  color: var(--hm-fav-muted);
  cursor: pointer;
  transition: background var(--hm-motion-fast) ease, color var(--hm-motion-fast) ease;
}

.hm-fav-action:hover {
  background: var(--hm-fav-accent-soft);
  color: var(--hm-fav-accent);
}

.hm-fav-action:focus-visible {
  outline: 2px solid var(--hm-fav-accent);
  outline-offset: -2px;
}

.hm-fav-action svg {
  width: 14px;
  height: 14px;
}

.hm-fav-remove.is-confirming {
  background: var(--hm-fav-danger);
  color: var(--hm-color-on-accent);
}

.hm-fav-remove.is-busy {
  opacity: 0.5;
  pointer-events: none;
}

@media (hover: none) {
  .hm-fav-actions { opacity: 1; }
}

/* ---- 分组标题 ---- */

.hm-fav-group {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 8px 4px;
  background: var(--hm-fav-sticky);
  color: var(--hm-fav-muted);
  font-size: var(--hm-fs-micro);
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.hm-fav-group-count {
  color: var(--hm-fav-dim);
  font-weight: 400;
}

.hm-fav-search-more {
  padding: 10px 8px 14px;
  color: var(--hm-fav-dim);
  font-size: var(--hm-fs-caption);
  text-align: center;
}

/* ---- 加载更多 ---- */

.hm-fav-more {
  display: block;
  width: calc(100% - 16px);
  height: 30px;
  margin: 6px 8px;
  border: 1px dashed var(--hm-fav-border);
  border-radius: var(--hm-radius-sm);
  background: transparent;
  color: var(--hm-fav-muted);
  font: inherit;
  font-size: var(--hm-fs-caption);
  cursor: pointer;
  transition: border-color var(--hm-motion-fast) ease,
    color var(--hm-motion-fast) ease;
}

.hm-fav-more:hover {
  border-color: var(--hm-fav-accent);
  color: var(--hm-fav-accent);
}

/* ---- 空态 / 错误 / 骨架 ---- */

.hm-fav-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 40px 16px;
  text-align: center;
}

.hm-fav-state-icon {
  display: flex;
  color: var(--hm-fav-dim);
}

.hm-fav-state-icon svg {
  width: 30px;
  height: 30px;
}

.hm-fav-state-title {
  color: var(--hm-fav-title);
  font-size: var(--hm-fs-body);
  font-weight: 600;
}

.hm-fav-state-text {
  color: var(--hm-fav-muted);
  font-size: var(--hm-fs-caption);
  line-height: 1.5;
}

.hm-fav-retry {
  height: 28px;
  margin-top: 2px;
  padding: 0 12px;
  border: 1px solid var(--hm-fav-border);
  border-radius: var(--hm-radius-sm);
  background: transparent;
  color: var(--hm-fav-accent);
  font: inherit;
  font-size: var(--hm-fs-caption);
  cursor: pointer;
}

.hm-fav-retry:hover {
  background: var(--hm-fav-accent-soft);
}

.hm-fav-skeleton {
  padding: 2px 8px;
}

.hm-fav-skel-row {
  padding: 8px 0;
}

.hm-fav-skel-row span {
  display: block;
  height: 10px;
  border-radius: var(--hm-radius-sm);
  background: var(--hm-fav-divider);
  animation: hm-fav-pulse 1.2s ease-in-out infinite;
}

.hm-fav-skel-row span + span {
  width: 58%;
  height: 8px;
  margin-top: 7px;
}

@keyframes hm-fav-pulse {
  0%, 100% { opacity: 0.45; }
  50% { opacity: 0.9; }
}

/* ---- 底部 ---- */

.hm-fav-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 34px;
  padding: 6px 16px 10px;
  border-top: 1px solid var(--hm-fav-divider);
  color: var(--hm-fav-dim);
  font-size: var(--hm-fs-caption);
}

.hm-fav-status {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  opacity: 0;
  transition: opacity var(--hm-motion-fast) ease;
}

.hm-fav-status.is-visible { opacity: 1; }
.hm-fav-status[data-tone="success"] { color: var(--hm-fav-success); }
.hm-fav-status[data-tone="error"] { color: var(--hm-fav-danger); }
.hm-fav-status[data-tone="info"] { color: var(--hm-fav-accent); }

.hm-fav-total {
  flex: 0 0 auto;
  white-space: nowrap;
}

/* ========== 主题：Win95 ========== */

.hm-fav-handle[data-theme="win95"] {
  width: 24px;
  height: 56px;
  border: none;
  border-radius: 0;
  background: #c0c0c0;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  box-shadow: inset -1px -1px #0a0a0a, inset 1px 1px #fff, inset -2px -2px #808080, inset 2px 2px #dfdfdf;
  color: #000;
  opacity: 1;
}

.hm-fav-handle[data-theme="win95"]:hover {
  width: 24px;
  background: #d4d0c8;
  color: #000;
}

.hm-fav-handle[data-theme="win95"].is-open {
  left: var(--hm-fav-w);
  width: 24px;
  background: #c0c0c0;
  color: #000;
}

.hm-fav-panel[data-theme="win95"] {
  border: none;
  border-radius: 0;
  background: #c0c0c0;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  box-shadow: inset -1px -1px #0a0a0a, inset 1px 1px #fff, inset -2px -2px #808080, inset 2px 2px #dfdfdf;
  color: #000;
  font-family: Tahoma, "MS Sans Serif", "Microsoft Sans Serif", "Segoe UI", sans-serif;
}

/* 标题栏 */
.hm-fav-panel[data-theme="win95"] .hm-fav-head {
  align-items: center;
  margin: 3px 3px 0;
  padding: 3px 3px 3px 6px;
  background: linear-gradient(90deg, #000080, #1084d0);
  color: #fff;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-eyebrow {
  color: #cfe0ff;
  font-size: 9px;
  letter-spacing: 0.02em;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-site-title {
  margin-top: 1px;
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.3;
}

/* 标题栏按钮：凸起的小方块 */
.hm-fav-panel[data-theme="win95"] .hm-fav-icon-btn {
  width: 17px;
  height: 15px;
  border-radius: 0;
  background: #c0c0c0;
  color: #000;
  box-shadow: inset -1px -1px #0a0a0a, inset 1px 1px #fff, inset -2px -2px #808080, inset 2px 2px #dfdfdf;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-icon-btn:hover {
  background: #d4d0c8;
  color: #000;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-icon-btn:active,
.hm-fav-panel[data-theme="win95"] .hm-fav-icon-btn.is-active {
  background: #b8b4ac;
  box-shadow: inset 1px 1px #0a0a0a, inset -1px -1px #fff, inset 2px 2px #808080, inset -2px -2px #dfdfdf;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-icon-btn:focus-visible {
  outline: 1px dotted #000;
  outline-offset: -4px;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-icon-btn svg {
  width: 9px;
  height: 9px;
}

/* 计数行 */
.hm-fav-panel[data-theme="win95"] .hm-fav-meta {
  padding: 4px 8px 5px;
  color: #333;
  font-size: 11px;
}

/* 搜索框：凹陷的白色输入框 */
.hm-fav-panel[data-theme="win95"] .hm-fav-search {
  height: 21px;
  margin: 0 8px 6px;
  padding: 0 2px 0 4px;
  gap: 4px;
  border: none;
  border-radius: 0;
  background: #fff;
  box-shadow: inset 1px 1px #808080, inset -1px -1px #fff, inset 2px 2px #0a0a0a, inset -2px -2px #dfdfdf;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-search:focus-within {
  border: none;
  box-shadow: inset 1px 1px #808080, inset -1px -1px #fff, inset 2px 2px #0a0a0a, inset -2px -2px #dfdfdf;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-search-icon,
.hm-fav-panel[data-theme="win95"] .hm-fav-search-input,
.hm-fav-panel[data-theme="win95"] .hm-fav-search-clear {
  color: #000;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-search-input {
  font-family: inherit;
  font-size: 11px;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-search-input::placeholder {
  color: #808080;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-search-clear {
  border-radius: 0;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-search-clear:hover {
  background: #c0c0c0;
  color: #000;
}

/* 竖排书签：凸起按钮，激活时按下 */
.hm-fav-panel[data-theme="win95"] .hm-fav-tabs {
  flex: 0 0 28px;
  width: 28px;
  gap: 0;
  padding: 0 0 6px 3px;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-tab {
  margin-top: -1px;
  border-radius: 0;
  background: #c0c0c0;
  color: #000;
  box-shadow: inset -1px -1px #0a0a0a, inset 1px 1px #fff, inset -2px -2px #808080, inset 2px 2px #dfdfdf;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-tab:hover {
  background: #d4d0c8;
  color: #000;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-tab[aria-selected="true"] {
  background: #c0c0c0;
  color: #000;
  font-weight: 700;
  box-shadow: inset 1px 1px #0a0a0a, inset -1px -1px #fff, inset 2px 2px #808080, inset -2px -2px #dfdfdf;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-tab:focus-visible {
  outline: 1px dotted #000;
  outline-offset: -4px;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-tab-label {
  letter-spacing: 0;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-tab.is-current-route::after {
  width: 5px;
  height: 5px;
  border-radius: 0;
  background: #008000;
  box-shadow: none;
}

/* 列表：白色凹陷视窗 */
.hm-fav-panel[data-theme="win95"] .hm-fav-body {
  margin: 0 4px 4px 0;
  padding: 2px;
  background: #fff;
  color: #000;
  scrollbar-width: auto;
  scrollbar-color: #c0c0c0 #dfdfdf;
  box-shadow: inset 1px 1px #808080, inset -1px -1px #fff, inset 2px 2px #0a0a0a, inset -2px -2px #dfdfdf;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-body::-webkit-scrollbar {
  width: 16px;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-body::-webkit-scrollbar-track {
  background: #dfdfdf;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-body::-webkit-scrollbar-thumb {
  border-radius: 0;
  background: #c0c0c0;
  box-shadow: inset -1px -1px #0a0a0a, inset 1px 1px #fff, inset -2px -2px #808080, inset 2px 2px #dfdfdf;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-item {
  gap: 4px;
  padding: 3px 4px;
  border-radius: 0;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-item:hover,
.hm-fav-panel[data-theme="win95"] .hm-fav-item:focus-within {
  background: #d4d0c8;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-item.is-current {
  background: #d8e8d8;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-item-title {
  color: #000;
  font-size: 11.5px;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-item-meta {
  color: #444;
  font-size: 10px;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-route {
  max-width: 130px;
  border-radius: 0;
  background: #dfdfdf;
  color: #000080;
  box-shadow: inset -1px -1px #808080, inset 1px 1px #fff;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-current {
  color: #008000;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-action {
  border-radius: 0;
  color: #000;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-action:hover {
  background: #c0c0c0;
  color: #000;
  box-shadow: inset -1px -1px #0a0a0a, inset 1px 1px #fff, inset -2px -2px #808080, inset 2px 2px #dfdfdf;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-remove.is-confirming {
  background: #800000;
  color: #fff;
}

/* 搜索结果分组标题 */
.hm-fav-panel[data-theme="win95"] .hm-fav-group {
  padding: 3px 4px;
  background: #c0c0c0;
  color: #000080;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0;
  text-transform: none;
  box-shadow: inset 0 -1px 0 #808080;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-group-count {
  color: #000;
  font-weight: 400;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-search-more {
  color: #444;
  font-size: 10px;
}

/* 加载更多 */
.hm-fav-panel[data-theme="win95"] .hm-fav-more {
  width: calc(100% - 8px);
  height: 21px;
  margin: 4px;
  border: none;
  border-radius: 0;
  background: #c0c0c0;
  color: #000;
  font-size: 11px;
  box-shadow: inset -1px -1px #0a0a0a, inset 1px 1px #fff, inset -2px -2px #808080, inset 2px 2px #dfdfdf;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-more:hover {
  border: none;
  background: #d4d0c8;
  color: #000;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-more:active {
  box-shadow: inset 1px 1px #0a0a0a, inset -1px -1px #fff, inset 2px 2px #808080, inset -2px -2px #dfdfdf;
}

/* 空态 / 错误 / 骨架 */
.hm-fav-panel[data-theme="win95"] .hm-fav-state-title {
  color: #000;
  font-size: 11px;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-state-text {
  color: #444;
  font-size: 11px;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-state-icon {
  color: #808080;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-skel-row span {
  border-radius: 0;
  background: #d4d0c8;
  animation: none;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-retry {
  height: 22px;
  border: none;
  border-radius: 0;
  background: #c0c0c0;
  color: #000;
  font-size: 11px;
  box-shadow: inset -1px -1px #0a0a0a, inset 1px 1px #fff, inset -2px -2px #808080, inset 2px 2px #dfdfdf;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-retry:hover {
  background: #d4d0c8;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-retry:active {
  box-shadow: inset 1px 1px #0a0a0a, inset -1px -1px #fff, inset 2px 2px #808080, inset -2px -2px #dfdfdf;
}

/* 底部状态栏 */
.hm-fav-panel[data-theme="win95"] .hm-fav-foot {
  min-height: 20px;
  margin: 0 3px 3px;
  padding: 1px 4px;
  border-top: none;
  box-shadow: inset 1px 1px #808080, inset -1px -1px #fff;
  color: #000;
  font-size: 11px;
}

.hm-fav-panel[data-theme="win95"] .hm-fav-status[data-tone="success"] { color: #008000; }
.hm-fav-panel[data-theme="win95"] .hm-fav-status[data-tone="error"] { color: #800000; }
.hm-fav-panel[data-theme="win95"] .hm-fav-status[data-tone="info"] { color: #000080; }
.hm-fav-panel[data-theme="win95"] .hm-fav-total { color: #000; }

/* ---- 无障碍 / 减少动态 ---- */

@media (prefers-reduced-motion: reduce) {
  .hm-fav-handle,
  .hm-fav-panel,
  .hm-fav-item,
  .hm-fav-actions,
  .hm-fav-status,
  .hm-fav-tab,
  .hm-fav-action,
  .hm-fav-search,
  .hm-fav-search-clear {
    transition: none !important;
  }

  .hm-fav-skel-row span,
  .hm-fav-refresh.is-spinning svg {
    animation: none !important;
  }
}
`;
  }

  /* ========== 创建节点 ========== */

  private createHandle(): void {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "hm-fav-handle is-hidden";
    btn.tabIndex = -1;
    btn.setAttribute("aria-label", "打开本站收藏");
    btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("aria-controls", "hm-fav-panel");
    btn.innerHTML = ICONS.bookmark;

    btn.addEventListener("click", (e) => {
      if (!this.domain) return;
      if (this.isOpen) {
        this.closePanel();
      } else {
        // 键盘触发（Enter / Space）时 click 的 detail 为 0
        this.openPanel(e.detail === 0);
      }
    });
    // 左侧面板是独立组件，点击它不应该触发右侧抽屉的「点外关闭」
    btn.addEventListener("mousedown", (e) => e.stopPropagation());
    btn.addEventListener("mouseup", (e) => e.stopPropagation());

    this.shadow.appendChild(btn);
    this.handleEl = btn;
  }

  private createPanel(): void {
    const panel = document.createElement("aside");
    panel.id = "hm-fav-panel";
    panel.className = "hm-fav-panel";
    panel.tabIndex = -1;
    panel.setAttribute("role", "complementary");
    panel.setAttribute("aria-label", "本站收藏");
    panel.setAttribute("aria-hidden", "true");
    panel.inert = true;

    panel.innerHTML = `
<header class="hm-fav-head">
  <div class="hm-fav-heading">
    <div class="hm-fav-eyebrow">本站收藏</div>
    <div class="hm-fav-site-title"></div>
  </div>
  <div class="hm-fav-head-actions">
    <button type="button" class="hm-fav-icon-btn hm-fav-theme" title="切换主题" aria-label="切换主题">${ICONS.theme}</button>
    <button type="button" class="hm-fav-icon-btn hm-fav-refresh" title="刷新" aria-label="刷新收藏">${ICONS.refresh}</button>
    <button type="button" class="hm-fav-icon-btn hm-fav-pin" title="固定面板" aria-label="固定面板" aria-pressed="false">${ICONS.pin}</button>
    <button type="button" class="hm-fav-icon-btn hm-fav-close" title="关闭" aria-label="关闭本站收藏">${ICONS.close}</button>
  </div>
</header>
<div class="hm-fav-meta"></div>
<div class="hm-fav-search">
  <span class="hm-fav-search-icon">${ICONS.search}</span>
  <input class="hm-fav-search-input" type="search" placeholder="搜索本站收藏" aria-label="搜索本站收藏" autocomplete="off" spellcheck="false" />
  <button type="button" class="hm-fav-search-clear" title="清空搜索" aria-label="清空搜索" tabindex="-1" aria-hidden="true">${ICONS.close}</button>
</div>
<div class="hm-fav-main">
<div class="hm-fav-tabs" role="tablist" aria-label="按路由筛选" aria-orientation="vertical"></div>
<div class="hm-fav-body" id="hm-fav-tabpanel" role="tabpanel">
  <div class="hm-fav-list"></div>
  <div class="hm-fav-skeleton" hidden aria-hidden="true">
    <div class="hm-fav-skel-row"><span></span><span></span></div>
    <div class="hm-fav-skel-row"><span></span><span></span></div>
    <div class="hm-fav-skel-row"><span></span><span></span></div>
    <div class="hm-fav-skel-row"><span></span><span></span></div>
    <div class="hm-fav-skel-row"><span></span><span></span></div>
  </div>
  <div class="hm-fav-state hm-fav-empty" hidden>
    <div class="hm-fav-state-icon">${ICONS.empty}</div>
    <div class="hm-fav-state-title"></div>
    <div class="hm-fav-state-text"></div>
  </div>
  <div class="hm-fav-state hm-fav-error" hidden>
    <div class="hm-fav-state-title">加载失败</div>
    <div class="hm-fav-state-text"></div>
    <button type="button" class="hm-fav-retry">重试</button>
  </div>
</div>
</div>
<footer class="hm-fav-foot">
  <span class="hm-fav-status" role="status" aria-live="polite"></span>
  <span class="hm-fav-total"></span>
</footer>
`;

    this.shadow.appendChild(panel);
    this.panelEl = panel;

    // 左侧面板是独立组件，点击它不应该触发右侧抽屉的「点外关闭」
    panel.addEventListener("mousedown", (e) => e.stopPropagation());
    panel.addEventListener("mouseup", (e) => e.stopPropagation());

    this.siteTitleEl = panel.querySelector(".hm-fav-site-title");
    this.metaEl = panel.querySelector(".hm-fav-meta");
    this.searchEl = panel.querySelector(".hm-fav-search");
    this.searchInput = panel.querySelector(".hm-fav-search-input");
    this.searchClearBtn = panel.querySelector(".hm-fav-search-clear");
    this.tabsEl = panel.querySelector(".hm-fav-tabs");
    this.bodyEl = panel.querySelector(".hm-fav-body");
    this.listEl = panel.querySelector(".hm-fav-list");
    this.skeletonEl = panel.querySelector(".hm-fav-skeleton");
    this.emptyEl = panel.querySelector(".hm-fav-empty");
    this.emptyTitleEl = panel.querySelector(".hm-fav-empty .hm-fav-state-title");
    this.emptyTextEl = panel.querySelector(".hm-fav-empty .hm-fav-state-text");
    this.errorEl = panel.querySelector(".hm-fav-error");
    this.errorTextEl = panel.querySelector(".hm-fav-error .hm-fav-state-text");
    this.retryBtn = panel.querySelector(".hm-fav-retry");
    this.statusEl = panel.querySelector(".hm-fav-status");
    this.totalEl = panel.querySelector(".hm-fav-total");
    this.pinBtn = panel.querySelector(".hm-fav-pin");
    this.refreshBtn = panel.querySelector(".hm-fav-refresh");
    this.themeBtn = panel.querySelector(".hm-fav-theme");

    panel.querySelector(".hm-fav-close")?.addEventListener("click", () => this.closePanel());
    this.pinBtn?.addEventListener("click", () => this.togglePin());
    this.refreshBtn?.addEventListener("click", () => this.reload());
    this.themeBtn?.addEventListener("click", () => this.cycleTheme());
    this.retryBtn?.addEventListener("click", () => {
      this.data = null;
      void this.loadData(true);
    });

    this.searchInput?.addEventListener("input", () => this.onSearchInput());
    this.searchInput?.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.searchInput?.value) {
        e.preventDefault();
        e.stopPropagation();
        this.clearSearch(true);
      }
    });
    this.searchClearBtn?.addEventListener("click", () => this.clearSearch(true));

    this.tabsEl?.addEventListener("keydown", (e) => this.onTabsKeydown(e));
  }

  /* ========== 事件 ========== */

  private bindEvents(): void {
    this.boundDocumentMousedown = (e: MouseEvent) => {
      if (!this.isOpen || this.pinned) return;
      const path = e.composedPath();
      if (this.panelEl && path.includes(this.panelEl)) return;
      if (this.handleEl && path.includes(this.handleEl)) return;
      // 点外关闭不抢占页面焦点
      this.closePanel(false);
    };
    document.addEventListener("mousedown", this.boundDocumentMousedown);

    this.boundKeydown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && this.isOpen) {
        this.closePanel();
      }
    };
    document.addEventListener("keydown", this.boundKeydown);

    this.boundScroll = () => {
      if (!this.isOpen || this.searchQuery.trim()) return;
      const body = this.bodyEl;
      if (!body) return;
      if (body.scrollTop + body.clientHeight < body.scrollHeight - 120) return;

      const tab = this.currentTab();
      if (tab && this.renderLimit < tab.links.length) {
        this.renderLimit += RENDER_STEP;
        this.renderList();
      }
    };
    this.bodyEl?.addEventListener("scroll", this.boundScroll, { passive: true });
  }

  /* ========== 开关 ========== */

  private openPanel(fromKeyboard: boolean): void {
    if (!this.domain || this.isOpen) return;

    this.isOpen = true;
    const panel = this.panelEl;
    if (panel) {
      panel.inert = false;
      panel.setAttribute("aria-hidden", "false");
      panel.classList.add("is-open");
    }

    this.updateHandle();
    this.updateHeader();
    this.ensureData();

    if (fromKeyboard) {
      this.searchInput?.focus();
    } else {
      panel?.focus({ preventScroll: true });
    }
  }

  private closePanel(restoreFocus = true): void {
    if (!this.isOpen) return;

    this.isOpen = false;
    this.clearConfirm();

    const hadFocus = !!this.panelEl && this.panelEl.contains(this.shadow.activeElement);
    const panel = this.panelEl;
    if (panel) {
      panel.classList.remove("is-open");
      panel.setAttribute("aria-hidden", "true");
      panel.inert = true;
    }

    this.updateHandle();

    if (restoreFocus && hadFocus && this.domain) {
      this.handleEl?.focus({ preventScroll: true });
    }
  }

  private updateHandle(): void {
    const handle = this.handleEl;
    if (!handle) return;

    const visible = !!this.domain;
    handle.classList.toggle("is-hidden", !visible);
    handle.classList.toggle("is-open", this.isOpen);
    handle.tabIndex = visible ? 0 : -1;
    handle.setAttribute("aria-hidden", String(!visible));
    handle.setAttribute("aria-expanded", String(this.isOpen));

    const label = this.isOpen ? "收起本站收藏" : "打开本站收藏";
    const siteLabel = this.data?.siteTitle || this.site || this.domain || "";
    const title = siteLabel ? `${label} · ${siteLabel}` : label;

    handle.title = title;
    handle.setAttribute("aria-label", title);
    handle.innerHTML = this.isOpen ? ICONS.collapse : ICONS.bookmark;

    this.panelEl?.setAttribute("aria-label", siteLabel ? `本站收藏 · ${siteLabel}` : "本站收藏");
  }

  private togglePin(): void {
    this.pinned = !this.pinned;
    this.pinBtn?.classList.toggle("is-active", this.pinned);
    this.pinBtn?.setAttribute("aria-pressed", String(this.pinned));
    if (this.pinBtn) this.pinBtn.title = this.pinned ? "取消固定" : "固定面板";
    this.setStatus(
      this.pinned ? "已固定，点击面板外不会关闭" : "已取消固定",
      "info",
    );
  }

  /* ========== 主题 ========== */

  private applyTheme(theme: FavoritesTheme): void {
    const next: FavoritesTheme = THEME_ORDER.includes(theme) ? theme : "win95";
    this.theme = next;

    this.handleEl?.setAttribute("data-theme", next);
    this.panelEl?.setAttribute("data-theme", next);

    const label = THEME_LABELS[next];
    if (this.themeBtn) {
      this.themeBtn.title = `主题：${label}（点击切换）`;
      this.themeBtn.setAttribute("aria-label", `主题：${label}，点击切换`);
    }
  }

  /** 对外：切换主题（不触发持久化回调） */
  setTheme(theme: FavoritesTheme): void {
    this.applyTheme(theme);
  }

  /** 头部按钮：在主题之间循环 */
  private cycleTheme(): void {
    const index = THEME_ORDER.indexOf(this.theme);
    const next = THEME_ORDER[(index + 1) % THEME_ORDER.length];
    this.applyTheme(next);
    this.opts.onThemeChange?.(next);
    this.setStatus(`已切换到「${THEME_LABELS[next]}」`, "info");
  }

  private reload(): void {
    if (!this.domain || this.loading) return;
    // 有缓存时保留列表，刷新成功后原地替换；没有缓存才显示骨架
    void this.loadData(!this.data);
  }

  /* ========== 搜索 ========== */

  private onSearchInput(): void {
    this.updateSearchUi();
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null;
      this.setSearch(this.searchInput?.value ?? "");
    }, 150);
  }

  private clearSearch(focusInput: boolean): void {
    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
    if (this.searchInput) this.searchInput.value = "";
    this.updateSearchUi();
    this.setSearch("");
    if (focusInput) this.searchInput?.focus();
  }

  private setSearch(value: string): void {
    this.searchQuery = value.trim();
    this.renderLimit = INITIAL_RENDER;
    this.renderTabs();
    this.renderList();
    if (this.bodyEl) this.bodyEl.scrollTop = 0;
  }

  private updateSearchUi(): void {
    const hasValue = !!this.searchInput?.value;
    this.searchEl?.classList.toggle("has-value", hasValue);
    this.searchClearBtn?.classList.toggle("is-visible", hasValue);
    if (this.searchClearBtn) {
      this.searchClearBtn.tabIndex = hasValue ? 0 : -1;
      this.searchClearBtn.setAttribute("aria-hidden", String(!hasValue));
    }
  }

  /* ========== tab ========== */

  private currentTab(): FavoritesTab | null {
    if (!this.data) return null;
    return this.data.tabs.find((tab) => tab.key === this.activeTab) ?? this.data.tabs[0] ?? null;
  }

  private selectTab(key: string): void {
    if (!this.data || !this.data.tabs.some((tab) => tab.key === key)) return;

    this.activeTab = key;
    if (this.searchQuery) {
      this.searchQuery = "";
      if (this.searchInput) this.searchInput.value = "";
      this.updateSearchUi();
    }

    this.renderLimit = INITIAL_RENDER;
    this.renderTabs();
    this.renderList();
    if (this.bodyEl) this.bodyEl.scrollTop = 0;

    const active = Array.from(this.tabsEl?.querySelectorAll<HTMLButtonElement>(".hm-fav-tab") ?? [])
      .find((tab) => tab.dataset.key === key);
    active?.focus({ preventScroll: true });
  }

  private onTabsKeydown(e: KeyboardEvent): void {
    const keys = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"];
    if (!keys.includes(e.key)) return;
    const tabs = Array.from(this.tabsEl?.querySelectorAll<HTMLButtonElement>(".hm-fav-tab") ?? []);
    if (tabs.length === 0) return;

    const current = tabs.indexOf(this.shadow.activeElement as HTMLButtonElement);
    let next = current;

    const prev = e.key === "ArrowUp" || e.key === "ArrowLeft";
    const nextKey = e.key === "ArrowDown" || e.key === "ArrowRight";

    if (prev) next = current <= 0 ? tabs.length - 1 : current - 1;
    if (nextKey) next = current < 0 || current >= tabs.length - 1 ? 0 : current + 1;
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = tabs.length - 1;

    e.preventDefault();
    const key = tabs[next]?.dataset.key;
    if (key) this.selectTab(key);
  }

  private renderTabs(): void {
    const tabsEl = this.tabsEl;
    if (!tabsEl) return;

    const tabs = this.data?.tabs ?? [];
    tabsEl.replaceChildren();
    // 只有一个分组（全部）时不需要竖栏
    tabsEl.classList.toggle("is-hidden", !!this.searchQuery.trim() || tabs.length <= 1);

    if (this.data && !tabs.some((tab) => tab.key === this.activeTab)) {
      this.activeTab = tabs[0]?.key ?? "all";
    }

    tabs.forEach((tab, index) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "hm-fav-tab";
      btn.dataset.key = tab.key;
      btn.id = `hm-fav-tab-${index}`;
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", String(tab.key === this.activeTab));
      btn.setAttribute("aria-controls", "hm-fav-tabpanel");
      btn.tabIndex = tab.key === this.activeTab ? 0 : -1;

      const isCurrentRoute = !!this.route && tab.route === this.route && tab.key !== "other";
      if (isCurrentRoute) btn.classList.add("is-current-route");

      // 数量只在 hover 的 title 里显示
      const suffix = `${tab.label} · ${tab.count} 条`;
      btn.title = isCurrentRoute ? `${suffix}（当前路由）` : suffix;
      btn.setAttribute("aria-label", btn.title);

      const label = document.createElement("span");
      label.className = "hm-fav-tab-label";
      label.textContent = tab.label;
      label.setAttribute("aria-hidden", "true");

      btn.appendChild(label);
      btn.addEventListener("click", () => this.selectTab(tab.key));
      tabsEl.appendChild(btn);

      if (tab.key === this.activeTab) {
        this.scrollTabIntoView(btn);
      }
    });

    const active = tabs.find((tab) => tab.key === this.activeTab);
    const activeIndex = active ? tabs.indexOf(active) : -1;
    if (!this.searchQuery.trim() && activeIndex >= 0) {
      this.bodyEl?.setAttribute("aria-labelledby", `hm-fav-tab-${activeIndex}`);
    } else {
      this.bodyEl?.removeAttribute("aria-labelledby");
    }

    // 竖栏内容超出高度时用上下渐隐提示可滚动
    tabsEl.classList.toggle(
      "is-scrollable",
      !tabsEl.classList.contains("is-hidden") && tabsEl.scrollHeight > tabsEl.clientHeight + 1,
    );
  }

  private scrollTabIntoView(btn: HTMLElement): void {
    const tabsEl = this.tabsEl;
    if (!tabsEl) return;

    const btnRect = btn.getBoundingClientRect();
    const tabsRect = tabsEl.getBoundingClientRect();
    const top = btnRect.top - tabsRect.top + tabsEl.scrollTop;
    const bottom = top + btnRect.height;

    if (top < tabsEl.scrollTop) {
      tabsEl.scrollTop = Math.max(0, top - 4);
    } else if (bottom > tabsEl.scrollTop + tabsEl.clientHeight) {
      tabsEl.scrollTop = bottom - tabsEl.clientHeight + 4;
    }
  }

  /* ========== 数据 ========== */

  private ensureData(): void {
    if (!this.domain) return;

    if (this.loading && this.loadingDomain === this.domain) return;

    if (this.data && this.data.domain === this.domain && this.data.site === this.site) {
      this.updateHeader();
      this.renderTabs();
      this.renderList();

      if (Date.now() - this.data.fetchedAt >= CACHE_TTL) {
        void this.loadData(false);
      }
      return;
    }

    void this.loadData(true);
  }

  private async loadData(showSkeleton: boolean): Promise<void> {
    const domain = this.domain;
    const site = this.site;
    if (!domain) return;

    const token = ++this.loadToken;
    this.loading = true;
    this.loadingDomain = domain;
    this.refreshBtn?.classList.add("is-spinning");

    if (showSkeleton || !this.data) {
      this.updateHeader();
      this.showLoading();
    }

    try {
      const [siteMeta, result] = await Promise.all([
        site ? this.opts.fetchSite(site).catch(() => null) : Promise.resolve(null),
        this.opts.fetchLinks(domain),
      ]);

      if (token !== this.loadToken || this.domain !== domain || this.site !== site) return;

      const built = this.buildTabs(result.links, siteMeta);
      this.data = {
        domain,
        site,
        siteTitle: siteMeta?.title || site || domain,
        siteMeta,
        links: result.links,
        total: Math.max(result.total, result.links.length),
        truncated: result.truncated,
        tabs: built.tabs,
        routeTitles: built.routeTitles,
        fetchedAt: Date.now(),
      };

      if (!this.data.tabs.some((tab) => tab.key === this.activeTab)) {
        this.activeTab = this.data.tabs[0]?.key ?? "all";
      }

      this.hideLoading();
      this.updateHeader();
      this.renderTabs();
      this.renderList();
      this.updateHandle();
    } catch (err) {
      if (token !== this.loadToken) return;

      this.hideLoading();
      const message = (err as Error).message || "请检查后端服务后重试";

      if (this.data && this.data.domain === domain && this.data.site === site) {
        this.setStatus(`刷新失败：${message}`, "error");
        this.renderList();
      } else {
        this.showError(message);
      }
    } finally {
      if (token === this.loadToken) {
        this.loading = false;
        this.loadingDomain = null;
        this.refreshBtn?.classList.remove("is-spinning");
      }
    }
  }

  private buildTabs(
    links: Link[],
    siteMeta: Site | null,
  ): { tabs: FavoritesTab[]; routeTitles: Map<string, string> } {
    const routeTitles = new Map<string, string>();
    const routeOrder = new Map<string, number>();

    (siteMeta?.routes ?? []).forEach((route, index) => {
      routeTitles.set(route.name, route.title || route.name);
      routeOrder.set(route.name, index);
    });

    const groups = new Map<string, Link[]>();
    for (const link of links) {
      const route = (link.page?.route || "").trim();
      const key = route || "__other__";
      const existing = groups.get(key);
      if (existing) existing.push(link);
      else groups.set(key, [link]);
    }

    const allLinks = [...links].sort(byCreatedDesc);
    const tabs: FavoritesTab[] = [{
      key: "all",
      label: "全部",
      route: null,
      links: allLinks,
      count: allLinks.length,
    }];

    const routeKeys = Array.from(groups.keys()).filter((key) => key !== "__other__");
    routeKeys.sort((a, b) => {
      const oa = routeOrder.get(a);
      const ob = routeOrder.get(b);
      if (oa !== undefined && ob !== undefined) return oa - ob;
      if (oa !== undefined) return -1;
      if (ob !== undefined) return 1;
      return a.localeCompare(b);
    });

    for (const key of routeKeys) {
      const group = groups.get(key) ?? [];
      if (group.length === 0) continue;
      tabs.push({
        key: `route:${key}`,
        label: routeTitles.get(key) || key,
        route: key,
        links: [...group].sort(byCreatedDesc),
        count: group.length,
      });
    }

    const other = groups.get("__other__");
    if (other && other.length > 0) {
      tabs.push({
        key: "other",
        label: "其他",
        route: "",
        links: [...other].sort(byCreatedDesc),
        count: other.length,
      });
    }

    return { tabs, routeTitles };
  }

  private routeTitle(route: string): string {
    return this.data?.routeTitles.get(route) || route || "未识别路由";
  }

  /* ========== 渲染 ========== */

  private updateHeader(): void {
    if (this.siteTitleEl) {
      this.siteTitleEl.textContent = this.data?.siteTitle || this.site || this.domain || "";
    }

    if (!this.metaEl) return;

    if (!this.data) {
      this.metaEl.textContent = this.domain ? "正在加载…" : "";
      return;
    }

    this.metaEl.textContent = this.data.truncated
      ? `共 ${this.data.total} 条 · 已加载前 ${this.data.links.length} 条`
      : `共 ${this.data.total} 条`;
  }

  private renderList(): void {
    if (!this.data) return;

    this.clearConfirm();
    if (!this.listEl) return;

    this.listEl.replaceChildren();
    this.listEl.hidden = false;
    this.skeletonEl && (this.skeletonEl.hidden = true);
    this.emptyEl && (this.emptyEl.hidden = true);
    this.errorEl && (this.errorEl.hidden = true);

    if (this.searchQuery.trim()) {
      this.renderSearchResults();
      return;
    }

    const tab = this.currentTab();
    if (!tab) {
      this.showEmpty("该域名还没有收藏", "在此域名下收藏后会自动出现在这里。");
      return;
    }

    this.activeTab = tab.key;
    this.renderTabs();

    if (tab.links.length === 0) {
      const isAll = tab.key === "all";
      this.showEmpty(
        isAll ? "该域名还没有收藏" : `「${tab.label}」还没有收藏`,
        isAll ? "在此域名下收藏后会自动出现在这里。" : "切到「全部」看看其他路由。",
      );
      return;
    }

    const visible = tab.links.slice(0, this.renderLimit);
    const fragment = document.createDocumentFragment();

    for (const link of visible) {
      fragment.appendChild(this.createItem(link, tab.key === "all"));
    }
    this.listEl.appendChild(fragment);

    const remaining = tab.links.length - visible.length;
    if (remaining > 0) {
      const more = document.createElement("button");
      more.type = "button";
      more.className = "hm-fav-more";
      more.textContent = `加载更多（剩余 ${remaining} 条）`;
      more.addEventListener("click", () => {
        this.renderLimit += RENDER_STEP;
        this.renderList();
      });
      this.listEl.appendChild(more);
    }

    if (this.totalEl) this.totalEl.textContent = `${tab.links.length} 条`;
  }

  private renderSearchResults(): void {
    if (!this.listEl) return;

    const matches = this.searchLinks();
    if (matches.length === 0) {
      this.showEmpty("没有匹配的收藏", "换个关键词试试。");
      return;
    }

    const limited = matches.slice(0, SEARCH_RENDER_LIMIT);
    const groups = new Map<string, Link[]>();

    for (const link of limited) {
      const route = (link.page?.route || "").trim();
      const key = route || "__other__";
      const existing = groups.get(key);
      if (existing) existing.push(link);
      else groups.set(key, [link]);
    }

    const keys = this.orderRouteKeys(Array.from(groups.keys()));
    const fragment = document.createDocumentFragment();

    for (const key of keys) {
      const groupLinks = groups.get(key) ?? [];
      if (groupLinks.length === 0) continue;

      const header = document.createElement("div");
      header.className = "hm-fav-group";

      const name = document.createElement("span");
      name.textContent = key === "__other__" ? "其他" : this.routeTitle(key);

      const count = document.createElement("span");
      count.className = "hm-fav-group-count";
      count.textContent = String(groupLinks.length);

      header.append(name, count);
      fragment.appendChild(header);

      for (const link of groupLinks) {
        fragment.appendChild(this.createItem(link, false));
      }
    }

    this.listEl.appendChild(fragment);

    if (matches.length > limited.length) {
      const note = document.createElement("div");
      note.className = "hm-fav-search-more";
      note.textContent = `仅显示前 ${SEARCH_RENDER_LIMIT} 条，继续输入以缩小范围`;
      this.listEl.appendChild(note);
    }

    if (this.totalEl) this.totalEl.textContent = `${matches.length} 条`;
  }

  private searchLinks(): Link[] {
    const query = this.searchQuery.trim().toLowerCase();
    if (!query) return [];

    return (this.data?.links ?? [])
      .filter((link) => {
        const route = (link.page?.route || "").trim();
        const values = [
          link.title,
          link.url,
          link.page?.hyperId ?? "",
          route,
          this.data?.routeTitles.get(route) ?? "",
          link.category ?? "",
          ...(link.tags ?? []),
        ];
        return values.some((value) => String(value).toLowerCase().includes(query));
      })
      .sort(byCreatedDesc);
  }

  private orderRouteKeys(keys: string[]): string[] {
    const order = new Map<string, number>();
    this.data?.tabs.forEach((tab, index) => {
      if (tab.route) order.set(tab.route, index);
    });

    return [...keys].sort((a, b) => {
      const ra = a === "__other__" ? "" : a;
      const rb = b === "__other__" ? "" : b;
      const oa = order.get(ra) ?? 999;
      const ob = order.get(rb) ?? 999;
      return oa - ob || a.localeCompare(b);
    });
  }

  private createItem(link: Link, showRoute: boolean): HTMLElement {
    const item = document.createElement("div");
    item.className = "hm-fav-item";

    const currentUrl = (this.opts.getCurrentUrl?.() ?? location.href).split("#")[0];
    const isCurrent = link.url.split("#")[0] === currentUrl;
    if (isCurrent) item.classList.add("is-current");

    const href = safeHttpUrl(link.url);
    let linkEl: HTMLElement;
    if (href) {
      const anchor = document.createElement("a");
      anchor.href = href;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      linkEl = anchor;
    } else {
      linkEl = document.createElement("div");
    }
    linkEl.className = "hm-fav-link";

    const title = document.createElement("div");
    title.className = "hm-fav-item-title";
    title.textContent = link.title || link.url;
    title.title = link.title ? `${link.title}\n${link.url}` : link.url;

    const meta = document.createElement("div");
    meta.className = "hm-fav-item-meta";

    if (showRoute) {
      const route = (link.page?.route || "").trim();
      const badge = document.createElement("span");
      badge.className = "hm-fav-route";
      badge.textContent = this.routeTitle(route);
      badge.title = route || "未识别路由";
      meta.appendChild(badge);
    }

    const time = document.createElement("span");
    time.className = "hm-fav-time";
    time.textContent = formatRelativeTime(link.createdAt);
    if (time.textContent) meta.appendChild(time);

    if (isCurrent) {
      const badge = document.createElement("span");
      badge.className = "hm-fav-current";
      badge.textContent = "当前页";
      meta.appendChild(badge);
    }

    linkEl.append(title, meta);

    const actions = document.createElement("div");
    actions.className = "hm-fav-actions";

    const copy = this.createActionButton(ICONS.copy, "复制链接");
    copy.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      void this.copyLink(link.url);
    });

    const remove = this.createActionButton(ICONS.trash, "取消收藏");
    remove.classList.add("hm-fav-remove");
    remove.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      void this.handleRemove(link, remove);
    });

    actions.append(copy, remove);
    item.append(linkEl, actions);
    return item;
  }

  private createActionButton(icon: string, title: string): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "hm-fav-action";
    btn.innerHTML = icon;
    btn.title = title;
    btn.setAttribute("aria-label", title);
    return btn;
  }

  private showLoading(): void {
    this.listEl?.replaceChildren();
    if (this.listEl) this.listEl.hidden = true;
    if (this.emptyEl) this.emptyEl.hidden = true;
    if (this.errorEl) this.errorEl.hidden = true;
    if (this.skeletonEl) this.skeletonEl.hidden = false;
    if (this.totalEl) this.totalEl.textContent = "";

    // 没有数据时清掉可能残留的旧站点 tab
    if (!this.data) {
      this.tabsEl?.replaceChildren();
      this.tabsEl?.classList.add("is-hidden");
    }
  }

  private hideLoading(): void {
    if (this.skeletonEl) this.skeletonEl.hidden = true;
    if (this.listEl) this.listEl.hidden = false;
  }

  private showEmpty(title: string, text: string): void {
    if (this.listEl) {
      this.listEl.replaceChildren();
      this.listEl.hidden = true;
    }
    if (this.skeletonEl) this.skeletonEl.hidden = true;
    if (this.errorEl) this.errorEl.hidden = true;
    if (this.emptyEl) this.emptyEl.hidden = false;
    if (this.emptyTitleEl) this.emptyTitleEl.textContent = title;
    if (this.emptyTextEl) this.emptyTextEl.textContent = text;
    if (this.totalEl) this.totalEl.textContent = "0 条";
  }

  private showError(message: string): void {
    if (this.listEl) {
      this.listEl.replaceChildren();
      this.listEl.hidden = true;
    }
    if (this.skeletonEl) this.skeletonEl.hidden = true;
    if (this.emptyEl) this.emptyEl.hidden = true;
    if (this.errorEl) this.errorEl.hidden = false;
    if (this.errorTextEl) this.errorTextEl.textContent = message;
    if (this.metaEl) this.metaEl.textContent = "";
    if (this.totalEl) this.totalEl.textContent = "";
  }

  /* ========== 操作 ========== */

  private async handleRemove(link: Link, btn: HTMLButtonElement): Promise<void> {
    if (this.removingUrl) return;

    if (this.confirmUrl !== link.url) {
      this.setConfirm(link.url, btn);
      this.setStatus("再次点击确认取消收藏", "info");
      return;
    }

    this.clearConfirm();
    this.removingUrl = link.url;
    btn.classList.add("is-busy");
    this.setStatus("正在取消收藏…", "info");

    try {
      const result = await this.opts.removeLink(link.url);
      if (!result.success) {
        this.setStatus(`取消失败：${result.error || "请稍后重试"}`, "error");
        return;
      }

      if (this.data) {
        const before = this.data.links.length;
        this.data.links = this.data.links.filter((item) => item.url !== link.url);
        if (this.data.links.length !== before) {
          this.data.total = Math.max(0, this.data.total - 1);
        }
        this.rebuildTabsAndRender();
      }

      this.opts.onLinkRemoved?.(link.url);
      this.setStatus("已取消收藏", "success");
    } catch (err) {
      this.setStatus(`取消失败：${(err as Error).message || "请稍后重试"}`, "error");
    } finally {
      this.removingUrl = null;
      if (btn.isConnected) btn.classList.remove("is-busy");
    }
  }

  private rebuildTabsAndRender(): void {
    if (!this.data) return;

    const built = this.buildTabs(this.data.links, this.data.siteMeta);
    this.data.tabs = built.tabs;
    this.data.routeTitles = built.routeTitles;

    if (!this.data.tabs.some((tab) => tab.key === this.activeTab)) {
      this.activeTab = this.data.tabs[0]?.key ?? "all";
    }

    this.updateHeader();
    this.renderTabs();
    this.renderList();
  }

  private setConfirm(url: string, btn: HTMLButtonElement): void {
    this.clearConfirm();
    this.confirmUrl = url;
    btn.classList.add("is-confirming");
    btn.title = "再次点击确认取消收藏";
    btn.setAttribute("aria-label", "再次点击确认取消收藏");

    this.confirmTimer = setTimeout(() => {
      this.confirmTimer = null;
      this.confirmUrl = null;
      if (btn.isConnected) {
        btn.classList.remove("is-confirming");
        btn.title = "取消收藏";
        btn.setAttribute("aria-label", "取消收藏");
      }
    }, CONFIRM_DURATION);
  }

  private clearConfirm(): void {
    if (this.confirmTimer) {
      clearTimeout(this.confirmTimer);
      this.confirmTimer = null;
    }
    this.confirmUrl = null;

    this.panelEl?.querySelectorAll<HTMLButtonElement>(".hm-fav-remove.is-confirming").forEach((btn) => {
      btn.classList.remove("is-confirming");
      btn.title = "取消收藏";
      btn.setAttribute("aria-label", "取消收藏");
    });
  }

  private async copyLink(url: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(url);
      this.setStatus("已复制链接", "success");
      return;
    } catch {
      // HTTP 页面或剪贴板权限受限，走 execCommand 兜底
    }

    const ok = fallbackCopy(url);
    this.setStatus(ok ? "已复制链接" : "复制失败，请手动复制", ok ? "success" : "error");
  }

  private setStatus(message: string, tone: "success" | "error" | "info" = "success"): void {
    if (!this.statusEl) return;

    if (this.statusTimer) {
      clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }

    this.statusEl.textContent = message;
    this.statusEl.dataset.tone = tone;
    this.statusEl.classList.add("is-visible");

    this.statusTimer = setTimeout(() => {
      this.statusTimer = null;
      this.statusEl?.classList.remove("is-visible");
    }, STATUS_DURATION);
  }

  private clearTimers(): void {
    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
    if (this.statusTimer) {
      clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }
    if (this.confirmTimer) {
      clearTimeout(this.confirmTimer);
      this.confirmTimer = null;
    }
  }
}
