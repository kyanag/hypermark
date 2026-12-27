/**
 * HyperMark 右侧三级抽屉
 * 1. 右侧细窄触发条（hover 打开抽屉）
 * 2. 抽屉本身就是竖向按钮组（上图下字，点击执行操作，hover 打开信息面板）
 * 3. 信息面板（贴在抽屉左侧，展示当前按钮对应的详细信息）
 *
 * 抽屉宽度 64px，按钮 63x64，配色跟随系统深浅色。
 */

import { MarkStatus, TriggerPlacement } from "../core";
import { HM_UI_TOKENS } from "./theme";

// 信息面板数据
export interface MenuItemDetails {
  status?: MarkStatus;
  rows?: Array<{ label: string; value: string }>;
}

// 菜单项数据结构
export interface MenuItem {
  id: string;
  label: string;
  icon?: "star" | "copy" | "eye-off";
  /** 收藏等状态按钮的激活态 */
  active?: boolean;
  /** 是否在信息面板顶部显示收藏状态（复制/隐藏等按钮不需要） */
  showStatus?: boolean;
  action?: () => void | Promise<void>;
  /** 返回信息面板内容；不提供则不显示信息面板 */
  getDetails?: () => Promise<MenuItemDetails>;
}

// 抽屉配置
export interface BookmarkDrawerConfig {
  /** 每次展开时读取当前页面信息 */
  getPageInfo?: () => { title: string; url: string };
  /** 触发抽屉的按键（组合键用 + 连接），默认 Control */
  triggerKey?: string;
  /** 触发条 / 抽屉位置 */
  placement?: TriggerPlacement;
}

const ICONS = {
  star: `<svg class="hm-star" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.94 5.96 6.58.96-4.76 4.64 1.12 6.55L12 17.52l-5.88 3.09 1.12-6.55L2.48 9.42l6.58-.96L12 2.5z" /></svg>`,
  copy: `<svg class="hm-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h9" /></svg>`,
  "eye-off": `<svg class="hm-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18" /><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" /><path d="M9.9 5.2A10.6 10.6 0 0 1 12 5c5 0 9 4.5 9 7 0 .8-.5 1.8-1.4 2.8M6.1 6.1C4.2 7.4 3 9.1 3 12c0 2.5 4 7 9 7 1.2 0 2.3-.2 3.3-.6" /></svg>`,
};

/** 触发条尺寸 */
const TRIGGER_WIDTH = 64;
const TRIGGER_HEIGHT = 18;
/** 抽屉宽度（与 CSS 变量 --hm-drawer-w 保持一致，用于计算信息面板位置） */
const DRAWER_WIDTH = 64;
/** 按住触发键多久才展开：过滤 Ctrl+C / Ctrl+A 这类“顺手按一下”的组合键 */
const CHORD_HOLD_DELAY = 240;
/** 指针重新进入页面后，等待多久再判断是否收起（给移动/定位留一点缓冲） */
const REENTER_CLOSE_DELAY = 120;
/** 操作反馈提示停留时长 */
const TOAST_DURATION = 2600;

export class HyperMarkBookmarkDrawer {
  private trigger: HTMLElement | null = null;
  private drawerEl: HTMLElement | null = null;
  private footEl: HTMLElement | null = null;
  private statusTextEl: HTMLElement | null = null;

  private panelEl: HTMLElement | null = null;
  private panelTitleEl: HTMLElement | null = null;
  private panelUrlEl: HTMLElement | null = null;
  private panelRowsEl: HTMLElement | null = null;
  private panelLoadingEl: HTMLElement | null = null;
  private panelStatusEl: HTMLElement | null = null;
  private panelStatusTextEl: HTMLElement | null = null;
  private toastEl: HTMLElement | null = null;
  private srStatusEl: HTMLElement | null = null;

  private shadow: ShadowRoot;
  private menuItems: MenuItem[];
  private config: BookmarkDrawerConfig;

  private isDrawerOpen = false;
  private isPanelOpen = false;
  private busy = false;
  private activeItemId: string | null = null;
  private markStatus: MarkStatus = MarkStatus.No;

  /** 最后指针位置：抽屉滑到静止指针下时浏览器不一定补发 mouseenter，用它兜底 */
  private pointerX = -1;
  private pointerY = -1;
  /** 指针是否按下（拖拽/划选期间不响应触发键） */
  private pointerDown = false;

  /** 版心宽度探测结果缓存（URL / 视口宽变化时失效；null 表示页面没有居中版心） */
  private layoutCache: { url: string; viewport: number; contentWidth: number | null; time: number } | null = null;

  private panelOpenTimer: ReturnType<typeof setTimeout> | null = null;
  private panelCloseTimer: ReturnType<typeof setTimeout> | null = null;
  private drawerCloseTimer: ReturnType<typeof setTimeout> | null = null;
  private reenterCloseTimer: ReturnType<typeof setTimeout> | null = null;
  private chordOpenTimer: ReturnType<typeof setTimeout> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  private detailsToken = 0;
  private boundKeydown: ((e: KeyboardEvent) => void) | null = null;
  private boundChordKeydown: ((e: KeyboardEvent) => void) | null = null;
  private boundChordKeyup: ((e: KeyboardEvent) => void) | null = null;
  private boundWindowBlur: (() => void) | null = null;
  private boundDocumentMousedown: ((e: MouseEvent) => void) | null = null;
  private boundResize: (() => void) | null = null;
  private boundMousemove: ((e: MouseEvent) => void) | null = null;
  private boundDocumentMouseEnter: ((e: MouseEvent) => void) | null = null;
  private boundPointerUp: (() => void) | null = null;
  private boundWheel: (() => void) | null = null;

  /** 触发键（规范化后的 token 列表，如 ["control"] / ["control","shift"]） */
  private chord: string[] = ["control"];
  /** 当前按下的键（规范化 token） */
  private pressedKeys = new Set<string>();
  /** 是否是按住触发键打开的（松开时收起） */
  private chordHeld = false;
  /** 触发条 / 抽屉位置 */
  private placement: TriggerPlacement = "content-top";

  constructor(
    shadow: ShadowRoot,
    menuItems: MenuItem[],
    config?: BookmarkDrawerConfig,
  ) {
    this.shadow = shadow;
    this.menuItems = menuItems;
    this.config = config ?? {};
  }

  /* ========== 初始化 ========== */

  init(): void {
    this.injectStyles();
    this.createPanel();
    this.createDrawer();
    this.createTrigger();
    this.createToast();
    this.createSrStatus();
    this.applyTriggerKey(this.config.triggerKey ?? "Control");
    this.applyPlacement(this.config.placement ?? "content-top");
    this.bindEvents();
    this.updateMenuItems(this.menuItems);
    this.setMarkStatus(this.markStatus);
    this.refreshPageInfo();
    this.updateOffset();
  }

  /* ========== 触发键 ========== */

  /** 规范化一个按键 token：修饰键统一成 control / alt / shift / meta，其余转小写 */
  private static normToken(raw: string | null | undefined): string {
    // 页面可能派发普通 Event("keydown")，此时 e.key 是 undefined
    if (typeof raw !== "string") return "";
    const key = raw.trim().toLowerCase();
    if (!key) return "";
    if (key === "ctrl" || key === "control") return "control";
    if (key === "alt" || key === "option") return "alt";
    if (key === "shift") return "shift";
    if (key === "meta" || key === "cmd" || key === "command" || key === "win" || key === "os") return "meta";
    return key;
  }

  private static isModifierToken(token: string): boolean {
    return token === "control" || token === "alt" || token === "shift" || token === "meta";
  }

  /** 触发键必须带 Ctrl / Alt / Win 之一，纯 Shift 或字母会在全站误触发 */
  private static hasSafeModifier(tokens: string[]): boolean {
    return tokens.some((token) => token === "control" || token === "alt" || token === "meta");
  }

  /** "Control+Shift" → ["control", "shift"] */
  private parseChord(spec: string): string[] {
    const tokens = spec
      .split("+")
      .map((part) => HyperMarkBookmarkDrawer.normToken(part))
      .filter(Boolean);
    return tokens.length ? tokens : ["control"];
  }

  private applyTriggerKey(spec: string): void {
    const tokens = this.parseChord(spec);
    // 旧配置里可能是单个字母 / 纯 Shift，回退到默认 Ctrl，避免全站误触发
    this.chord = HyperMarkBookmarkDrawer.hasSafeModifier(tokens) ? tokens : ["control"];
    this.pressedKeys.clear();
    this.chordHeld = false;
    this.cancelChordOpen();
  }

  /** 对外：运行时更新触发键（设置页改动后调用） */
  setTriggerKey(spec: string): void {
    const wasHeld = this.chordHeld;
    this.applyTriggerKey(spec);
    if (wasHeld) this.closeAll();
  }

  /**
   * 根据事件同步「当前按下的键」，顺带纠正丢失 keyup 造成的脏状态
   *
   * @param isDown - keydown 时为 true：把 e.key 也算作按下；keyup 时 false：只保留事件上的修饰键 flag
   */
  private syncPressed(e: KeyboardEvent, isDown: boolean): void {
    const next = new Set<string>();
    if (e.ctrlKey) next.add("control");
    if (e.altKey) next.add("alt");
    if (e.shiftKey) next.add("shift");
    if (e.metaKey) next.add("meta");

    // keyup 时 e.key 是刚松开的键，不能再算作按下
    if (isDown) {
      const token = HyperMarkBookmarkDrawer.normToken(e.key);
      if (token) next.add(token);
    }

    this.pressedKeys = next;
  }

  private chordActive(): boolean {
    return this.chord.every((token) => this.pressedKeys.has(token));
  }

  /** 只检查修饰键是否还按着（用于 keyup 丢失时的兜底） */
  private chordModifiersActive(e: MouseEvent | KeyboardEvent): boolean {
    return this.chord.every((token) => {
      switch (token) {
        case "control": return e.ctrlKey;
        case "alt": return e.altKey;
        case "shift": return e.shiftKey;
        case "meta": return e.metaKey;
        default: return true;
      }
    });
  }

  /** 当前按下的键是否全都属于触发键（多按了 C / V 之类就取消展开） */
  private chordOnlyPressed(): boolean {
    if (this.pressedKeys.size === 0) return false;
    for (const token of this.pressedKeys) {
      if (!this.chord.includes(token)) return false;
    }
    return true;
  }

  /** 页面有文本选区时（Ctrl+C / Ctrl+X 的典型场景）不展开 */
  private hasTextSelection(): boolean {
    const selection = window.getSelection();
    return !!selection && selection.toString().trim().length > 0;
  }

  /* ========== 位置 ========== */

  private applyPlacement(placement: TriggerPlacement): void {
    this.placement = placement;

    const pos = placement.endsWith("middle") ? "middle" : "top";
    const edge = placement.startsWith("viewport") ? "viewport" : "content";

    this.trigger?.setAttribute("data-pos", pos);
    this.trigger?.setAttribute("data-edge", edge);
    this.drawerEl?.setAttribute("data-pos", pos);
    this.drawerEl?.setAttribute("data-edge", edge);

    this.updateOffset(true);

    if (this.isPanelOpen && this.activeItemId) {
      const btn = this.findItemButton(this.activeItemId);
      if (btn) this.positionPanel(btn);
    }
  }

  /** 对外：运行时更新位置 */
  setPlacement(placement: TriggerPlacement): void {
    this.applyPlacement(placement);
  }

  /**
   * 抽屉的右偏移 = (窗口宽度 - 版心宽度) / 2 - 抽屉宽度
   * 版心宽度优先探测页面里最宽的居中容器；页面没有居中版心时贴视口右边缘
   */
  private updateOffset(force = false): void {
    const viewport = document.documentElement.clientWidth || window.innerWidth;
    const url = location.href;
    const now = Date.now();

    const cache = this.layoutCache;
    const usable =
      !force &&
      cache &&
      cache.url === url &&
      cache.viewport === viewport &&
      now - cache.time < 30_000;

    if (usable) {
      this.applyOffset(viewport, cache!.contentWidth);
      return;
    }

    const contentWidth = this.detectContentWidth(viewport);
    this.layoutCache = { url, viewport, contentWidth, time: now };
    this.applyOffset(viewport, contentWidth);
  }

  private applyOffset(viewport: number, contentWidth: number | null): void {
    const offset =
      this.placement.startsWith("viewport") || contentWidth === null
        ? 0
        : Math.max(0, Math.round((viewport - contentWidth) / 2 - DRAWER_WIDTH));
    const host = this.shadow.host as HTMLElement | null;
    host?.style.setProperty("--hm-offset", `${offset}px`);
  }

  private getOffset(): number {
    if (this.placement.startsWith("viewport")) return 0;
    const contentWidth = this.layoutCache?.contentWidth ?? null;
    if (contentWidth === null) return 0;
    const viewport = document.documentElement.clientWidth || window.innerWidth;
    return Math.max(0, Math.round((viewport - contentWidth) / 2 - DRAWER_WIDTH));
  }

  /** 抽屉静止时的顶边 Y：贴顶是 0，垂直居中是 (视口高 - 抽屉高) / 2 */
  private getDrawerRestTop(): number {
    if (!this.placement.endsWith("middle")) return 0;
    if (!this.drawerEl) return 0;
    return Math.round((window.innerHeight - this.drawerEl.offsetHeight) / 2);
  }

  /**
   * 探测页面版心宽度：在所有候选容器里挑「最宽的、水平居中的、有实际内容的」那个。
   * 找不到（例如满宽布局）返回 null，调用方会把抽屉贴到视口右边缘。
   */
  private detectContentWidth(viewport: number): number | null {
    const body = document.body;
    if (!body) return null;

    const candidates = new Set<HTMLElement>();
    const add = (el: Element | null) => {
      if (el instanceof HTMLElement && el.id !== "hm-widget-host") candidates.add(el);
    };

    add(document.querySelector("main"));
    add(document.querySelector("[role='main']"));
    add(document.querySelector("article"));
    Array.from(body.children).forEach(add);

    body
      .querySelectorAll<HTMLElement>(
        "[class*='container'],[class*='wrapper'],[class*='wrap'],[class*='layout'],[class*='content'],[class*='main'],[class*='page']",
      )
      .forEach((el, index) => {
        if (index < 80) add(el);
      });

    let best = 0;

    candidates.forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.width < 600) return;
      if (rect.width > viewport - 24) return;
      if (rect.height < 200) return;

      const leftGap = rect.left;
      const rightGap = viewport - rect.right;
      if (Math.abs(leftGap - rightGap) > 24) return;

      const style = getComputedStyle(el);
      if (style.position === "fixed" || style.visibility === "hidden" || style.display === "none") return;
      if (style.opacity === "0") return;

      if ((el.textContent ?? "").trim().length < 200) return;

      if (rect.width > best) best = rect.width;
    });

    return best || null;
  }

  /**
   * 页面结构变化后重新计算版心与偏移（SPA 路由切换时调用）
   */
  refreshLayout(): void {
    this.layoutCache = null;
    this.updateOffset(true);

    if (this.isPanelOpen && this.activeItemId) {
      const btn = this.findItemButton(this.activeItemId);
      if (btn) this.positionPanel(btn);
    }
  }

  private injectStyles(): void {
    const styleEl = document.createElement("style");
    styleEl.textContent = this.getStyles();
    this.shadow.appendChild(styleEl);
  }

  /* ========== 样式 ========== */

  private getStyles(): string {
    return `${HM_UI_TOKENS}
/* ============ 组件变量：统一映射到设计令牌 ============ */
.hm-trigger,
.hm-drawer,
.hm-info-panel,
.hm-toast {
  --hm-panel-bg: var(--hm-color-glass);
  --hm-border: var(--hm-color-line);
  --hm-drawer-shadow: var(--hm-shadow-edge);
  --hm-info-shadow: var(--hm-shadow-panel);
  --hm-text: var(--hm-color-text);
  --hm-title: var(--hm-color-title);
  --hm-muted: var(--hm-color-muted);
  --hm-dim: var(--hm-color-dim);
  --hm-item-text: var(--hm-color-text);
  --hm-item-hover-bg: var(--hm-color-hover);
  --hm-item-hover-text: var(--hm-color-title);
  --hm-accent: var(--hm-color-accent);
  --hm-accent-glow: var(--hm-color-accent-glow);
  --hm-row-value: var(--hm-color-text);
  --hm-dot: var(--hm-color-dim);
  --hm-status-text: var(--hm-color-success);
  --hm-status-dot: var(--hm-color-success);
  --hm-status-glow: var(--hm-color-success-soft);
  --hm-divider: var(--hm-color-line-soft);
  --hm-scroll: var(--hm-color-scroll);
  --hm-drawer-w: ${DRAWER_WIDTH}px;
}

/* ========== 第 1 级：贴顶边的横向 hover 触发条 ========== */
.hm-trigger {
  position: fixed;
  top: 0;
  right: var(--hm-offset, 0px);
  width: ${TRIGGER_WIDTH}px;
  height: ${TRIGGER_HEIGHT}px;
  z-index: 9998;
  cursor: pointer;
}

.hm-trigger-line {
  position: absolute;
  top: 0;
  right: 0;
  width: 100%;
  height: 3px;
  border-radius: 0 0 3px 3px;
  background: var(--hm-accent);
  opacity: 0.42;
  box-shadow: 0 0 0 transparent;
  transition: height var(--hm-motion-fast) ease, opacity var(--hm-motion-fast) ease,
    box-shadow var(--hm-motion-fast) ease, background var(--hm-motion-fast) ease;
}

.hm-trigger:hover .hm-trigger-line,
.hm-trigger:focus-visible .hm-trigger-line {
  height: 6px;
  opacity: 1;
  box-shadow: 0 5px 18px var(--hm-accent-glow);
}

.hm-trigger:focus-visible { outline: none; }

.hm-trigger.is-marked .hm-trigger-line {
  background: var(--hm-status-text);
  opacity: 0.75;
}

.hm-trigger.is-marked:hover .hm-trigger-line {
  opacity: 1;
  box-shadow: 0 5px 18px var(--hm-status-glow);
}

/* ========== 第 2 级：抽屉本身就是竖向按钮组 ========== */
.hm-drawer {
  position: fixed;
  top: 0;
  right: var(--hm-offset, 0px);
  width: var(--hm-drawer-w);
  padding: 0;
  overflow: hidden;
  box-sizing: border-box;
  z-index: 9999;
  border: 1px solid var(--hm-border);
  border-top: none;
  border-radius: 0 0 var(--hm-radius-lg) var(--hm-radius-lg);
  background: var(--hm-panel-bg);
  backdrop-filter: blur(20px) saturate(160%);
  -webkit-backdrop-filter: blur(20px) saturate(160%);
  box-shadow: var(--hm-drawer-shadow);
  color: var(--hm-text);
  font-family: var(--hm-font-sans);
  opacity: 0;
  transform: translateY(-110%);
  pointer-events: none;
  transition: transform var(--hm-motion-slow) cubic-bezier(0.22, 0.8, 0.2, 1),
    opacity var(--hm-motion-base) ease;
}

.hm-drawer.is-open {
  opacity: 1;
  transform: translateY(0);
  pointer-events: auto;
}

/* ---- 位置：垂直居中（贴顶时用上面的默认值） ---- */
.hm-trigger[data-pos="middle"] {
  top: 50%;
  margin-top: -${Math.round(TRIGGER_HEIGHT / 2)}px;
}

.hm-drawer[data-pos="middle"] {
  top: 50%;
  border-top: 1px solid var(--hm-border);
  border-radius: var(--hm-radius-lg);
  transform: translateY(calc(-50% - 110%));
}

.hm-drawer[data-pos="middle"].is-open {
  transform: translateY(-50%);
}

/* ---- 贴视口右边缘：右侧不留边、右边角不圆 ---- */
.hm-drawer[data-edge="viewport"] {
  border-right: none;
}

.hm-drawer[data-edge="viewport"][data-pos="top"] {
  border-radius: 0 0 0 var(--hm-radius-lg);
}

.hm-drawer[data-edge="viewport"][data-pos="middle"] {
  border-radius: var(--hm-radius-lg) 0 0 var(--hm-radius-lg);
}

/* 抽屉内的行：按钮 / foot 全部通栏，靠分隔线切开 */
.hm-drawer-foot {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 8px 4px;
  color: var(--hm-muted);
  font-size: var(--hm-fs-micro);
  font-weight: 500;
  line-height: 1.4;
  white-space: nowrap;
  box-shadow: inset 0 1px 0 var(--hm-border);
}

.hm-drawer.is-marked .hm-drawer-foot {
  color: var(--hm-status-text);
}

.hm-drawer.is-marked .hm-drawer-foot .hm-status-dot {
  background: var(--hm-status-dot);
  box-shadow: 0 0 7px var(--hm-status-glow);
}

.hm-star {
  width: 13px;
  height: 13px;
  color: var(--hm-accent);
}

.hm-star path {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linejoin: round;
}

.hm-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--hm-dot);
  transition: background var(--hm-motion-fast) ease, box-shadow var(--hm-motion-fast) ease;
}

/* 按钮：上图下字，接近正方形 */
.hm-item {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  width: 100%;
  height: 64px;
  padding: 6px 2px;
  box-sizing: border-box;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--hm-item-text);
  font-family: inherit;
  font-size: var(--hm-fs-micro);
  text-align: center;
  cursor: pointer;
  transition: background var(--hm-motion-fast) ease, color var(--hm-motion-fast) ease;
}

.hm-item + .hm-item {
  box-shadow: inset 0 1px 0 var(--hm-border);
}

.hm-item:hover,
.hm-item.is-active {
  background: var(--hm-item-hover-bg);
  color: var(--hm-item-hover-text);
}

.hm-item:focus-visible {
  outline: 2px solid var(--hm-accent);
  outline-offset: -2px;
}

.hm-item-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  color: var(--hm-muted);
  transition: color var(--hm-motion-fast) ease, filter var(--hm-motion-fast) ease;
}

.hm-item-icon .hm-star {
  width: 18px;
  height: 18px;
}

.hm-item-icon .hm-icon {
  width: 18px;
  height: 18px;
}

.hm-item:hover .hm-item-icon,
.hm-item.is-active .hm-item-icon {
  color: var(--hm-accent);
}

.hm-item.is-marked .hm-item-icon {
  color: var(--hm-accent);
  filter: drop-shadow(0 0 4px var(--hm-accent-glow));
}

/* 已收藏：星形由描边变实心 */
.hm-item.is-marked .hm-item-icon .hm-star path {
  fill: currentColor;
}

.hm-item-label {
  max-width: 100%;
  overflow: hidden;
  line-height: 1.3;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.hm-item.is-busy {
  opacity: 0.6;
  pointer-events: none;
}

/* ========== 第 3 级：信息面板（贴在抽屉左侧） ========== */
.hm-info-panel {
  position: fixed;
  top: 50%;
  right: calc(var(--hm-offset, 0px) + var(--hm-drawer-w));
  width: 304px;
  max-width: calc(100vw - var(--hm-offset, 0px) - var(--hm-drawer-w) - 16px);
  max-height: calc(100vh - 32px);
  padding: 16px;
  box-sizing: border-box;
  overflow-y: auto;
  z-index: 9997;
  border: 1px solid var(--hm-border);
  border-radius: var(--hm-radius-lg);
  background: var(--hm-panel-bg);
  backdrop-filter: blur(20px) saturate(160%);
  -webkit-backdrop-filter: blur(20px) saturate(160%);
  box-shadow: var(--hm-info-shadow);
  color: var(--hm-text);
  font-family: var(--hm-font-sans);
  opacity: 0;
  transform: translate(26px, -50%) scale(0.98);
  transform-origin: right center;
  pointer-events: none;
  transition: transform var(--hm-motion-base) cubic-bezier(0.2, 0.8, 0.2, 1),
    opacity var(--hm-motion-base) ease;
}

.hm-info-panel.is-open {
  opacity: 1;
  transform: translate(0, -50%) scale(1);
  pointer-events: auto;
}

.hm-info-panel::-webkit-scrollbar { width: 6px; }

.hm-info-panel::-webkit-scrollbar-thumb {
  border-radius: 3px;
  background: var(--hm-scroll);
}

.hm-info-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
}

.hm-info-eyebrow {
  color: var(--hm-muted);
  font-size: var(--hm-fs-micro);
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.hm-info-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--hm-muted);
  font-size: var(--hm-fs-caption);
  white-space: nowrap;
  transition: color var(--hm-motion-fast) ease;
}

.hm-info-panel.is-marked .hm-info-status { color: var(--hm-status-text); }

.hm-info-panel.is-marked .hm-info-status .hm-status-dot {
  background: var(--hm-status-dot);
  box-shadow: 0 0 7px var(--hm-status-glow);
}

.hm-info-title {
  display: -webkit-box;
  margin: 0;
  overflow: hidden;
  color: var(--hm-title);
  font-size: var(--hm-fs-title);
  font-weight: 600;
  line-height: 1.45;
  word-break: break-word;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.hm-info-url {
  margin-top: 7px;
  overflow: hidden;
  color: var(--hm-muted);
  font-size: var(--hm-fs-caption);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.hm-info-rows {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--hm-divider);
}

.hm-info-rows:empty {
  display: none;
}

.hm-info-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  font-size: var(--hm-fs-small);
  line-height: 1.45;
}

.hm-info-row-label {
  flex: 0 0 40px;
  color: var(--hm-muted);
}

.hm-info-row-value {
  flex: 1;
  overflow: hidden;
  color: var(--hm-row-value);
  word-break: break-all;
}

.hm-info-loading {
  margin-top: 12px;
  color: var(--hm-dim);
  font-size: var(--hm-fs-caption);
  transition: opacity var(--hm-motion-fast) ease;
}

.hm-info-loading.is-hidden {
  opacity: 0;
}

/* ========== 操作反馈提示 ========== */
.hm-toast {
  position: fixed;
  top: 0;
  right: var(--hm-offset, 0px);
  max-width: min(280px, calc(100vw - var(--hm-offset, 0px) - 16px));
  padding: 8px 12px;
  box-sizing: border-box;
  border: 1px solid var(--hm-border);
  border-radius: var(--hm-radius-md);
  background: var(--hm-panel-bg);
  box-shadow: var(--hm-info-shadow);
  color: var(--hm-text);
  font-family: var(--hm-font-sans);
  font-size: var(--hm-fs-small);
  line-height: 1.45;
  z-index: 10000;
  opacity: 0;
  transform: translateY(-6px);
  pointer-events: none;
  transition: opacity var(--hm-motion-fast) ease, transform var(--hm-motion-fast) ease;
}

.hm-toast.is-visible {
  opacity: 1;
  transform: translateY(0);
}

.hm-toast[data-tone="success"] {
  color: var(--hm-status-text);
}

.hm-toast[data-tone="info"] {
  color: var(--hm-accent);
}

.hm-toast[data-tone="error"] {
  border-color: var(--hm-color-danger);
  color: var(--hm-color-danger);
}

/* ========== 无障碍 ========== */
.hm-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}

@media (prefers-reduced-motion: reduce) {
  .hm-trigger-line,
  .hm-drawer,
  .hm-info-panel,
  .hm-toast {
    transition: none !important;
  }
}
`;
  }

  /* ========== 创建节点 ========== */

  private createTrigger(): void {
    this.trigger = document.createElement("div");
    this.trigger.className = "hm-trigger";
    this.trigger.tabIndex = 0;
    this.trigger.setAttribute("role", "button");
    this.trigger.setAttribute("aria-label", "HyperMark 收藏");
    this.trigger.setAttribute("aria-controls", "hm-drawer");
    this.trigger.setAttribute("aria-expanded", "false");
    this.trigger.innerHTML = `<span class="hm-trigger-line"></span>`;
    this.shadow.appendChild(this.trigger);
  }

  private createToast(): void {
    this.toastEl = document.createElement("div");
    this.toastEl.className = "hm-toast";
    this.toastEl.setAttribute("role", "status");
    this.toastEl.setAttribute("aria-live", "polite");
    this.shadow.appendChild(this.toastEl);
  }

  /** 屏幕阅读器播报的收藏状态（抽屉关闭时也能听到） */
  private createSrStatus(): void {
    this.srStatusEl = document.createElement("div");
    this.srStatusEl.className = "hm-sr-only";
    this.srStatusEl.setAttribute("role", "status");
    this.srStatusEl.setAttribute("aria-live", "polite");
    this.shadow.appendChild(this.srStatusEl);
  }

  private createDrawer(): void {
    this.drawerEl = document.createElement("aside");
    this.drawerEl.id = "hm-drawer";
    this.drawerEl.className = "hm-drawer";
    this.drawerEl.setAttribute("role", "group");
    this.drawerEl.setAttribute("aria-label", "HyperMark 操作");
    this.drawerEl.setAttribute("aria-hidden", "true");
    this.drawerEl.inert = true;
    this.drawerEl.innerHTML = `
<div class="hm-drawer-foot">
  <span class="hm-status-dot"></span>
  <span class="hm-drawer-status-text"></span>
</div>
`;
    this.shadow.appendChild(this.drawerEl);

    this.footEl = this.drawerEl.querySelector(".hm-drawer-foot");
    this.statusTextEl = this.drawerEl.querySelector(".hm-drawer-status-text");
  }

  private createPanel(): void {
    this.panelEl = document.createElement("div");
    this.panelEl.className = "hm-info-panel";
    this.panelEl.setAttribute("role", "complementary");
    this.panelEl.setAttribute("aria-label", "收藏信息");
    this.panelEl.setAttribute("aria-hidden", "true");
    this.panelEl.inert = true;
    this.panelEl.innerHTML = `
<div class="hm-info-top">
  <span class="hm-info-eyebrow">收藏详情</span>
  <span class="hm-info-status" aria-live="polite">
    <span class="hm-status-dot"></span>
    <span class="hm-info-status-text"></span>
  </span>
</div>
<div class="hm-info-title"></div>
<div class="hm-info-url"></div>
<div class="hm-info-rows"></div>
<div class="hm-info-loading">正在识别站点信息…</div>
`;
    this.shadow.appendChild(this.panelEl);

    this.panelTitleEl = this.panelEl.querySelector(".hm-info-title");
    this.panelUrlEl = this.panelEl.querySelector(".hm-info-url");
    this.panelRowsEl = this.panelEl.querySelector(".hm-info-rows");
    this.panelLoadingEl = this.panelEl.querySelector(".hm-info-loading");
    this.panelStatusEl = this.panelEl.querySelector(".hm-info-status");
    this.panelStatusTextEl = this.panelEl.querySelector(".hm-info-status-text");
  }

  /* ========== 事件 ========== */

  private bindEvents(): void {
    if (!this.trigger || !this.drawerEl || !this.panelEl) return;

      // 记录指针位置（用于兜底判断指针是否还在组件上）
    this.boundMousemove = (e: MouseEvent) => {
      this.pointerX = e.clientX;
      this.pointerY = e.clientY;

      // 在窗口外松开鼠标收不到 mouseup，用后续移动纠正
      if (this.pointerDown && e.buttons === 0) this.pointerDown = false;

      // 触发键松开事件丢失时，用「指针移动但修饰键已松开」兜底收起
      if (this.chordOpenTimer && !this.chordModifiersActive(e)) {
        this.cancelChordOpen();
      }
      if (this.chordHeld && !this.chordModifiersActive(e)) {
        this.chordHeld = false;
        this.closeAll();
      }

      // 指针已经移回控件上，取消「重新进入页面就收起」的等待
      if (this.reenterCloseTimer && this.isPointerOverWidget()) {
        this.cancelReenterClose();
      }
    };
    document.addEventListener("mousemove", this.boundMousemove, { passive: true });

    // 指针移出窗口时抽屉保持展开；重新回到页面时，只要不在控件上就自动收起
    this.boundDocumentMouseEnter = (e: MouseEvent) => {
      if (!this.isDrawerOpen) return;

      this.pointerX = e.clientX;
      this.pointerY = e.clientY;

      this.cancelReenterClose();
      this.reenterCloseTimer = setTimeout(() => {
        this.reenterCloseTimer = null;
        if (!this.isDrawerOpen) return;
        if (this.isPointerOverWidget() || this.pointerOverRestingDrawer()) return;
        this.closeAll();
      }, REENTER_CLOSE_DELAY);
    };
    document.addEventListener("mouseenter", this.boundDocumentMouseEnter);

    // --- 第 1 级：触发条 ---
    this.trigger.addEventListener("mouseenter", () => this.openDrawer());
    this.trigger.addEventListener("mouseleave", () => this.scheduleDrawerClose(320));
    this.trigger.addEventListener("focus", () => this.openDrawer());
    this.trigger.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        this.openDrawer();
        const first = this.getFirstItemButton();
        first?.focus();
      }
    });

    // --- 第 2 级：抽屉 ---
    this.drawerEl.addEventListener("mouseenter", () => {
      this.cancelDrawerClose();
    });
    this.drawerEl.addEventListener("mouseleave", () => this.scheduleDrawerClose(320));

    // --- 第 3 级：信息面板 ---
    this.panelEl.addEventListener("mouseenter", () => {
      this.cancelDrawerClose();
      this.cancelPanelClose();
    });
    this.panelEl.addEventListener("mouseleave", () => this.scheduleDrawerClose(320));
    this.panelEl.addEventListener("focusin", () => {
      this.cancelDrawerClose();
      this.cancelPanelClose();
    });

    // Esc 关闭
    this.boundKeydown = (e: KeyboardEvent) => {
      if (e.key === "Escape") this.closeAll();
    };
    document.addEventListener("keydown", this.boundKeydown);

    // 按住配置的触发键：等一小会儿再展开（过滤 Ctrl+C / Ctrl+A 这类组合键）；松开收起
    this.boundChordKeydown = (e: KeyboardEvent) => {
      this.syncPressed(e, true);

      // 还没展开时多按了别的键，说明是组合快捷键，不是想开抽屉
      if (this.chordOpenTimer && !this.chordOnlyPressed()) {
        this.cancelChordOpen();
        return;
      }
      if (this.chordHeld) return;
      if (this.isEditableTarget(e.target) || this.isEditableTarget(document.activeElement)) return;
      if (!this.chordActive() || !this.chordOnlyPressed()) return;
      if (this.hasTextSelection() || this.pointerDown) return;

      this.cancelChordOpen();
      this.chordOpenTimer = setTimeout(() => {
        this.chordOpenTimer = null;
        if (this.chordHeld) return;
        if (!this.chordActive() || !this.chordOnlyPressed()) return;
        if (this.hasTextSelection() || this.pointerDown) return;

        this.chordHeld = true;
        this.openFromChord();
      }, CHORD_HOLD_DELAY);
    };
    document.addEventListener("keydown", this.boundChordKeydown);

    this.boundChordKeyup = (e: KeyboardEvent) => {
      this.syncPressed(e, false);
      if (!this.chordActive()) this.cancelChordOpen();
      if (!this.chordHeld) return;
      if (this.chordActive()) return;

      this.chordHeld = false;
      this.closeAll();
    };
    document.addEventListener("keyup", this.boundChordKeyup);

    // 切走标签页/窗口时收不到 keyup，这里兜底
    this.boundWindowBlur = () => {
      this.pressedKeys.clear();
      this.pointerDown = false;
      this.cancelChordOpen();
      if (!this.chordHeld) return;
      this.chordHeld = false;
      this.closeAll();
    };
    window.addEventListener("blur", this.boundWindowBlur);

    // 指针按下（拖拽/划选）期间不响应触发键
    this.boundPointerUp = () => {
      this.pointerDown = false;
    };
    document.addEventListener("mouseup", this.boundPointerUp);

    // Ctrl + 滚轮缩放时不要顺手把抽屉带出来
    this.boundWheel = () => this.cancelChordOpen();
    document.addEventListener("wheel", this.boundWheel, { passive: true });

    // 点击页面其他位置关闭
    this.boundDocumentMousedown = (e: MouseEvent) => {
      this.pointerDown = true;
      if (!this.isDrawerOpen) return;
      const path = e.composedPath();
      if (
        path.includes(this.trigger!) ||
        path.includes(this.drawerEl!) ||
        path.includes(this.panelEl!)
      ) {
        return;
      }
      this.closeAll();
    };
    document.addEventListener("mousedown", this.boundDocumentMousedown);

    // 窗口尺寸变化：更新偏移并重新定位面板
    this.boundResize = () => {
      this.updateOffset();
      if (this.isPanelOpen && this.activeItemId) {
        const btn = this.findItemButton(this.activeItemId);
        if (btn) this.positionPanel(btn);
      }
    };
    window.addEventListener("resize", this.boundResize);
  }

  /* ========== 指针 ========== */

  /** 焦点在输入框 / 可编辑区域时不响应 Ctrl（避免 Ctrl+C / Ctrl+V 时弹抽屉） */
  private isEditableTarget(target: EventTarget | Element | null): boolean {
    const el = target as HTMLElement | null;
    if (!el || typeof (el as HTMLElement).tagName !== "string") return false;

    const tag = el.tagName.toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return true;

    return (el as HTMLElement).isContentEditable === true;
  }

  private pointerInside(el: HTMLElement | null): boolean {
    if (!el || this.pointerX < 0 || this.pointerY < 0) return false;
    const rect = el.getBoundingClientRect();
    return (
      this.pointerX >= rect.left &&
      this.pointerX <= rect.right &&
      this.pointerY >= rect.top &&
      this.pointerY <= rect.bottom
    );
  }

  private isPointerOverWidget(): boolean {
    return (
      this.pointerInside(this.trigger) ||
      this.pointerInside(this.drawerEl) ||
      this.pointerInside(this.panelEl)
    );
  }

  /** 抽屉完全展开后占据的区域：滑入动画进行中也能正确判定 */
  private pointerOverRestingDrawer(): boolean {
    if (!this.drawerEl || this.pointerX < 0 || this.pointerY < 0) return false;

    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const right = viewportWidth - this.getOffset();
    const left = right - DRAWER_WIDTH;
    const top = this.getDrawerRestTop();

    return (
      this.pointerX >= left &&
      this.pointerX <= right &&
      this.pointerY >= top &&
      this.pointerY <= top + this.drawerEl.offsetHeight
    );
  }

  /**
   * 抽屉贴右上角、从视口顶部滑下：还没展开时 getBoundingClientRect 的 Y 还在屏幕外，
   * 但它展开后一定从 top:0 开始，所以用 offsetTop/offsetHeight 算展开后的位置。
   */
  private pointerOverRestingItem(btn: HTMLElement): boolean {
    if (this.pointerX < 0 || this.pointerY < 0) return false;

    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const right = viewportWidth - this.getOffset();
    const left = right - DRAWER_WIDTH;
    const top = this.getDrawerRestTop() + btn.offsetTop;

    return (
      this.pointerX >= left &&
      this.pointerX <= right &&
      this.pointerY >= top &&
      this.pointerY <= top + btn.offsetHeight
    );
  }

  /** 收起时把焦点从隐藏区域移走，避免焦点停在不可见按钮上 */
  private blurInside(el: HTMLElement | null): void {
    if (!el) return;
    const active = this.shadow.activeElement;
    if (active && active !== el && el.contains(active)) {
      (active as HTMLElement).blur();
    }
  }

  /* ========== 开关 ========== */

  private openDrawer(): void {
    this.cancelDrawerClose();
    if (this.isDrawerOpen) return;

    this.updateOffset();
    this.refreshPageInfo();
    this.isDrawerOpen = true;
    if (this.drawerEl) {
      this.drawerEl.inert = false;
      this.drawerEl.setAttribute("aria-hidden", "false");
      this.drawerEl.classList.add("is-open");
    }
    this.trigger?.setAttribute("aria-expanded", "true");

    // 指针本来就在按钮位置上，直接补开信息面板，不依赖 mouseenter
    const first = this.getFirstItemButton();
    if (first && !this.isPanelOpen && this.pointerOverRestingItem(first)) {
      this.clearPanelOpenTimer();
      this.panelOpenTimer = setTimeout(() => {
        if (this.isPanelOpen) return;
        const item = this.menuItems.find((i) => i.id === first.dataset.id);
        if (item) this.openItemPanel(item, first);
      }, 160);
    }
  }

  private closeDrawer(): void {
    if (!this.isDrawerOpen) return;
    this.isDrawerOpen = false;
    this.blurInside(this.drawerEl);
    if (this.drawerEl) {
      this.drawerEl.classList.remove("is-open");
      this.drawerEl.inert = true;
      this.drawerEl.setAttribute("aria-hidden", "true");
    }
    this.trigger?.setAttribute("aria-expanded", "false");
  }

  private closeAll(): void {
    this.cancelAllTimers();
    this.closePanel();
    this.closeDrawer();
  }

  /** 按住触发键时只展开抽屉；信息面板交给指针悬停，避免每次按键都请求接口 */
  private openFromChord(): void {
    this.openDrawer();
  }

  private openItemPanel(item: MenuItem, btn: HTMLElement): void {
    this.cancelDrawerClose();
    this.cancelPanelClose();
    this.openDrawer();

    this.activeItemId = item.id;
    this.setActiveItemButton(item.id);

    this.refreshPageInfo();
    if (item.showStatus === false) {
      this.showPanelStatus(false);
    } else {
      this.showPanelStatus(true, item.active ? MarkStatus.Full : MarkStatus.No);
    }

    this.positionPanel(btn);
    this.isPanelOpen = true;
    if (this.panelEl) {
      this.panelEl.inert = false;
      this.panelEl.setAttribute("aria-hidden", "false");
      this.panelEl.classList.add("is-open");
    }

    this.panelLoadingEl?.classList.toggle("is-hidden", !item.getDetails);
    if (this.panelRowsEl) this.panelRowsEl.innerHTML = "";

    if (item.getDetails) {
      this.loadDetails(item, btn);
    }
  }

  private closePanel(): void {
    this.detailsToken++;
    this.isPanelOpen = false;
    this.activeItemId = null;
    this.blurInside(this.panelEl);
    if (this.panelEl) {
      this.panelEl.classList.remove("is-open");
      this.panelEl.inert = true;
      this.panelEl.setAttribute("aria-hidden", "true");
    }
    this.drawerEl?.querySelectorAll(".hm-item.is-active").forEach((el) => {
      el.classList.remove("is-active");
    });
  }

  /* ========== 面板内容 ========== */

  private async loadDetails(item: MenuItem, btn: HTMLElement): Promise<void> {
    const token = ++this.detailsToken;

    if (item.getDetails) {
      this.panelLoadingEl?.classList.remove("is-hidden");
    }

    try {
      const details = item.getDetails ? await item.getDetails() : null;
      if (token !== this.detailsToken) return;

      if (details?.status !== undefined) {
        this.showPanelStatus(true, details.status);
      }
      this.renderRows(details?.rows ?? []);
    } catch {
      if (token !== this.detailsToken) return;
      this.renderRows([{ label: "信息", value: "加载失败" }]);
    } finally {
      if (token === this.detailsToken) {
        this.panelLoadingEl?.classList.add("is-hidden");
        if (btn.isConnected) this.positionPanel(btn);
      }
    }
  }

  private renderRows(rows: Array<{ label: string; value: string }>): void {
    if (!this.panelRowsEl) return;
    this.panelRowsEl.innerHTML = "";

    rows.forEach((row) => {
      const rowEl = document.createElement("div");
      rowEl.className = "hm-info-row";

      const labelEl = document.createElement("span");
      labelEl.className = "hm-info-row-label";
      labelEl.textContent = row.label;

      const valueEl = document.createElement("span");
      valueEl.className = "hm-info-row-value";
      valueEl.textContent = row.value;
      valueEl.title = row.value;

      rowEl.appendChild(labelEl);
      rowEl.appendChild(valueEl);
      this.panelRowsEl!.appendChild(rowEl);
    });
  }

  private showPanelStatus(visible: boolean, status: MarkStatus = MarkStatus.No): void {
    if (!this.panelStatusEl) return;

    if (!visible) {
      this.panelStatusEl.style.display = "none";
      this.panelEl?.classList.remove("is-marked");
      return;
    }

    this.panelStatusEl.style.display = "";
    this.panelEl?.classList.toggle("is-marked", status !== MarkStatus.No);

    if (this.panelStatusTextEl) {
      this.panelStatusTextEl.textContent =
        status === MarkStatus.Full
          ? "已收藏"
          : status === MarkStatus.Half
            ? "已收藏 · 标准 URL"
            : "未收藏";
    }
  }

  /** 将信息面板垂直对齐到按钮位置（用 offsetTop：抽屉展开动画中也能算准） */
  private positionPanel(btn: HTMLElement): void {
    if (!this.panelEl) return;

    const height = this.panelEl.offsetHeight || 200;
    const half = height / 2;
    const min = half + 12;
    const max = window.innerHeight - half - 12;

    let top = this.getDrawerRestTop() + btn.offsetTop + btn.offsetHeight / 2;
    if (max >= min) {
      top = Math.min(Math.max(top, min), max);
    } else {
      top = window.innerHeight / 2;
    }

    this.panelEl.style.top = `${Math.round(top)}px`;
  }

  /* ========== 按钮查找 ========== */

  private getFirstItemButton(): HTMLElement | null {
    return this.drawerEl?.querySelector<HTMLElement>(".hm-item") ?? null;
  }

  private setActiveItemButton(itemId: string): void {
    if (!this.drawerEl) return;
    this.drawerEl.querySelectorAll(".hm-item").forEach((el) => {
      el.classList.toggle("is-active", (el as HTMLElement).dataset.id === itemId);
    });
  }

  private findItemButton(itemId: string): HTMLElement | null {
    if (!this.drawerEl) return null;
    const buttons = Array.from(this.drawerEl.querySelectorAll<HTMLElement>(".hm-item"));
    return buttons.find((btn) => btn.dataset.id === itemId) ?? null;
  }

  /* ========== 定时器 ========== */

  private onItemEnter(item: MenuItem, btn: HTMLElement): void {
    this.cancelDrawerClose();
    this.cancelPanelClose();
    this.clearPanelOpenTimer();
    this.panelOpenTimer = setTimeout(() => {
      this.openItemPanel(item, btn);
    }, 140);
  }

  private onItemLeave(): void {
    this.clearPanelOpenTimer();
    this.schedulePanelClose(220);
  }

  private scheduleDrawerClose(delay: number): void {
    this.cancelDrawerClose();
    this.drawerCloseTimer = setTimeout(() => {
      this.drawerCloseTimer = null;
      // 指针还在抽屉/面板上就不关（抽屉可能刚滑到静止指针下）
      if (this.isPointerOverWidget()) return;
      this.closeAll();
    }, delay);
  }

  private schedulePanelClose(delay: number): void {
    this.cancelPanelClose();
    this.panelCloseTimer = setTimeout(() => {
      this.panelCloseTimer = null;
      this.closePanel();
    }, delay);
  }

  private clearPanelOpenTimer(): void {
    if (this.panelOpenTimer) {
      clearTimeout(this.panelOpenTimer);
      this.panelOpenTimer = null;
    }
  }

  private cancelPanelClose(): void {
    if (this.panelCloseTimer) {
      clearTimeout(this.panelCloseTimer);
      this.panelCloseTimer = null;
    }
  }

  private cancelDrawerClose(): void {
    if (this.drawerCloseTimer) {
      clearTimeout(this.drawerCloseTimer);
      this.drawerCloseTimer = null;
    }
  }

  private cancelReenterClose(): void {
    if (this.reenterCloseTimer) {
      clearTimeout(this.reenterCloseTimer);
      this.reenterCloseTimer = null;
    }
  }

  private cancelChordOpen(): void {
    if (this.chordOpenTimer) {
      clearTimeout(this.chordOpenTimer);
      this.chordOpenTimer = null;
    }
  }

  private cancelAllTimers(): void {
    this.clearPanelOpenTimer();
    this.cancelPanelClose();
    this.cancelDrawerClose();
    this.cancelReenterClose();
    this.cancelChordOpen();
  }

  /* ========== 公开方法 ========== */

  /** 更新菜单项：尽量原地更新，避免重建按钮导致键盘焦点丢失 */
  updateMenuItems(items: MenuItem[]): void {
    this.menuItems = items;
    if (!this.drawerEl) return;

    const existing = new Map<string, HTMLButtonElement>();
    this.drawerEl.querySelectorAll<HTMLButtonElement>(".hm-item").forEach((el) => {
      const id = el.dataset.id;
      if (id) existing.set(id, el);
    });

    const kept = new Set<HTMLButtonElement>();
    // 从后往前插到 foot 之前，保证最终顺序与 items 一致
    let cursor: Element | null = this.footEl;
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];
      let btn = existing.get(item.id);

      if (btn) {
        this.updateItemButton(btn, item);
      } else {
        btn = this.createItemButton(item);
      }

      if (btn.nextElementSibling !== cursor) {
        this.drawerEl.insertBefore(btn, cursor);
      }
      kept.add(btn);
      cursor = btn;
    }

    existing.forEach((btn) => {
      if (!kept.has(btn)) btn.remove();
    });
  }

  private createItemButton(item: MenuItem): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "hm-item";
    btn.dataset.id = item.id;

    const iconEl = document.createElement("span");
    iconEl.className = "hm-item-icon";

    const labelEl = document.createElement("span");
    labelEl.className = "hm-item-label";

    btn.appendChild(iconEl);
    btn.appendChild(labelEl);

    // 用 id 查找最新菜单项，避免闭包持有旧对象
    const current = () => this.menuItems.find((i) => i.id === item.id);

    btn.addEventListener("mouseenter", () => {
      const it = current();
      if (it) this.onItemEnter(it, btn);
    });
    btn.addEventListener("mouseleave", () => this.onItemLeave());
    btn.addEventListener("focus", () => {
      const it = current();
      if (it) this.onItemEnter(it, btn);
    });
    btn.addEventListener("blur", () => this.onItemLeave());

    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const it = current();
      if (!it) return;

      this.cancelDrawerClose();
      this.cancelPanelClose();
      this.openItemPanel(it, btn);

      if (this.busy) return;
      this.busy = true;
      btn.classList.add("is-busy");
      try {
        await it.action?.();
      } finally {
        this.busy = false;
        btn.classList.remove("is-busy");
      }
    });

    this.updateItemButton(btn, item);
    return btn;
  }

  private updateItemButton(btn: HTMLButtonElement, item: MenuItem): void {
    btn.classList.toggle("is-marked", !!item.active);
    btn.classList.toggle("is-active", item.id === this.activeItemId);

    const labelEl = btn.querySelector(".hm-item-label");
    if (labelEl && labelEl.textContent !== item.label) {
      labelEl.textContent = item.label;
    }

    const iconEl = btn.querySelector(".hm-item-icon") as HTMLElement | null;
    const iconName = item.icon ?? "star";
    if (iconEl && iconEl.dataset.icon !== iconName) {
      iconEl.dataset.icon = iconName;
      iconEl.innerHTML = ICONS[iconName] ?? ICONS.star;
    }
  }

  /** 刷新当前页面信息 */
  refreshPageInfo(): void {
    if (!this.config.getPageInfo) return;
    const info = this.config.getPageInfo();

    if (this.panelTitleEl) {
      this.panelTitleEl.textContent = info.title || "未命名页面";
    }
    if (this.panelUrlEl) {
      this.panelUrlEl.textContent = info.url;
      this.panelUrlEl.title = info.url;
    }
  }

  /** 刷新当前打开的信息面板（数据变更后调用） */
  refreshActivePanel(): void {
    if (!this.isPanelOpen || !this.activeItemId) return;

    const item = this.menuItems.find((i) => i.id === this.activeItemId);
    const btn = this.findItemButton(this.activeItemId);
    if (!item || !btn) {
      this.closePanel();
      return;
    }

    this.refreshPageInfo();
    this.loadDetails(item, btn);
  }

  /** 更新收藏状态（触发条 + 抽屉 head） */
  setMarkStatus(status: MarkStatus): void {
    this.markStatus = status;

    const marked = status !== MarkStatus.No;
    this.trigger?.classList.toggle("is-marked", marked);
    this.drawerEl?.classList.toggle("is-marked", marked);

    if (this.statusTextEl) {
      this.statusTextEl.textContent = marked ? "已收藏" : "未收藏";
    }

    this.trigger?.setAttribute(
      "aria-label",
      marked ? "HyperMark 收藏 · 已收藏此页" : "HyperMark 收藏",
    );
    if (this.srStatusEl) {
      this.srStatusEl.textContent = marked ? "HyperMark：已收藏此页" : "HyperMark：未收藏此页";
    }
  }

  /** 显示一条操作反馈（成功/失败），几秒后自动消失 */
  notify(message: string, tone: "success" | "error" | "info" = "success"): void {
    if (!this.toastEl) return;
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }

    const top = Math.max(
      12,
      Math.min(
        window.innerHeight - 56,
        this.getDrawerRestTop() + (this.drawerEl?.offsetHeight ?? 0) + 10,
      ),
    );

    this.toastEl.textContent = message;
    this.toastEl.dataset.tone = tone;
    this.toastEl.style.top = `${Math.round(top)}px`;
    this.toastEl.classList.add("is-visible");

    this.toastTimer = setTimeout(() => {
      this.toastTimer = null;
      this.toastEl?.classList.remove("is-visible");
    }, TOAST_DURATION);
  }

  /** 销毁 */
  destroy(): void {
    this.cancelAllTimers();
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    if (this.boundKeydown) {
      document.removeEventListener("keydown", this.boundKeydown);
    }
    if (this.boundChordKeydown) {
      document.removeEventListener("keydown", this.boundChordKeydown);
    }
    if (this.boundChordKeyup) {
      document.removeEventListener("keyup", this.boundChordKeyup);
    }
    if (this.boundWindowBlur) {
      window.removeEventListener("blur", this.boundWindowBlur);
    }
    if (this.boundDocumentMousedown) {
      document.removeEventListener("mousedown", this.boundDocumentMousedown);
    }
    if (this.boundPointerUp) {
      document.removeEventListener("mouseup", this.boundPointerUp);
    }
    if (this.boundWheel) {
      document.removeEventListener("wheel", this.boundWheel);
    }
    if (this.boundMousemove) {
      document.removeEventListener("mousemove", this.boundMousemove);
    }
    if (this.boundDocumentMouseEnter) {
      document.removeEventListener("mouseenter", this.boundDocumentMouseEnter);
    }
    if (this.boundResize) {
      window.removeEventListener("resize", this.boundResize);
    }
    this.trigger?.remove();
    this.drawerEl?.remove();
    this.panelEl?.remove();
    this.toastEl?.remove();
    this.srStatusEl?.remove();
  }
}
