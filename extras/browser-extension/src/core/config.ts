/// <reference types="chrome" />

/**
 * HyperMark 扩展配置管理
 *
 * 集中管理所有存储键名、默认值、存储操作与校验规则
 */

/** 存储键名 */
const KEYS = {
  api: "hypermark_api_url",
  apiKey: "hypermark_api_key",
  enable: "hypermark_enable_button",
  triggerKey: "hypermark_trigger_key",
  triggerPlacement: "hypermark_trigger_placement",
  placementOverrides: "hypermark_placement_overrides",
  favoritesTheme: "hypermark_favorites_theme",
  blocklist: "hypermark_blocklist",
  lastCategory: "hypermark_last_category",
} as const;

/** 默认值 */
const DEFAULTS = {
  api: "http://localhost:5000",
  enableButton: true,
  /** 触发抽屉的按键（组合键用 + 连接），默认按住 Ctrl */
  triggerKey: "Control",
  /** 触发条 / 抽屉位置 */
  triggerPlacement: "content-top" as TriggerPlacement,
} as const;

/** 触发条 / 抽屉位置预设 */
export type TriggerPlacement =
  | "content-top"
  | "viewport-top"
  | "content-middle"
  | "viewport-middle";

/** 左侧收藏夹主题 */
export type FavoritesTheme = "win95" | "modern";

/**
 * 通过浏览器账号跨设备同步的配置。
 * API 地址 / Key 保持本机：地址常是 localhost 或局域网，Key 属于敏感信息。
 */
const SYNC_KEYS = new Set<string>([
  KEYS.enable,
  KEYS.triggerKey,
  KEYS.triggerPlacement,
  KEYS.placementOverrides,
  KEYS.favoritesTheme,
  KEYS.blocklist,
]);

/**
 * 配置管理类
 *
 * 封装 chrome.storage.local / sync 的读写操作，提供类型安全的配置访问
 */
export class Config {
  /** 存储键名（供外部监听等场景使用） */
  static readonly KEYS = KEYS;

  /** 默认值 */
  static readonly DEFAULTS = DEFAULTS;

  /* ========== 通用读写 ========== */

  /** 该键是否走跨设备同步 */
  private static isSyncKey(key: string): boolean {
    return SYNC_KEYS.has(key);
  }

  /** 读取本机存储（用于同步键的懒迁移） */
  private static async readLocal<T>(key: string): Promise<T | undefined> {
    try {
      const r = await chrome.storage.local.get(key);
      return r[key] as T | undefined;
    } catch {
      return undefined;
    }
  }

  /** 写入 sync；失败时退回 local，保证功能可用 */
  private static async writeSync<T>(key: string, value: T): Promise<void> {
    try {
      await chrome.storage.sync.set({ [key]: value });
    } catch {
      await chrome.storage.local.set({ [key]: value });
    }
  }

  /**
   * 从 storage 读取配置
   *
   * 同步键优先读 chrome.storage.sync；旧版本的 local 值会自动迁移过去。
   *
   * @param key - 存储键名
   * @param fallback - 默认值
   * @returns 配置值
   */
  static async get<T>(key: string, fallback: T): Promise<T> {
    if (!this.isSyncKey(key)) {
      try {
        const r = await chrome.storage.local.get(key);
        return (r[key] as T) ?? fallback;
      } catch {
        return fallback;
      }
    }

    try {
      const r = await chrome.storage.sync.get(key);
      if (r[key] !== undefined) return r[key] as T;

      // 懒迁移：sync 里没有，但旧版本存在 local
      const localValue = await this.readLocal<T>(key);
      if (localValue !== undefined) {
        await this.writeSync(key, localValue);
        return localValue;
      }
      return fallback;
    } catch {
      // sync 不可用时退回本机旧值
      const localValue = await this.readLocal<T>(key);
      return localValue ?? fallback;
    }
  }

  /**
   * 写入配置到 storage
   *
   * 同步键写 chrome.storage.sync，失败时退回 local；其余写 local。
   *
   * @param key - 存储键名
   * @param value - 配置值
   */
  static async set<T>(key: string, value: T): Promise<void> {
    if (this.isSyncKey(key)) {
      try {
        await chrome.storage.sync.set({ [key]: value });
        return;
      } catch {
        // sync 不可用或超配额，退回 local
      }
    }
    await chrome.storage.local.set({ [key]: value });
  }

  /* ========== 业务配置 ========== */

  /** 获取后端 API 地址 */
  static async getApiUrl(): Promise<string> {
    return this.get(KEYS.api, DEFAULTS.api);
  }

  /** 获取 API Key */
  static async getApiKey(): Promise<string> {
    return this.get(KEYS.apiKey, "");
  }

  /** 获取按钮是否启用 */
  static async isButtonEnabled(): Promise<boolean> {
    return this.get(KEYS.enable, DEFAULTS.enableButton);
  }

  /* ========== 收藏入口（触发键 / 位置） ========== */

  /** 获取触发抽屉的按键（如 Control、Alt、Control+Shift） */
  static async getTriggerKey(): Promise<string> {
    return this.get(KEYS.triggerKey, DEFAULTS.triggerKey);
  }

  /** 保存触发抽屉的按键 */
  static async saveTriggerKey(chord: string): Promise<void> {
    await this.set(KEYS.triggerKey, chord);
  }

  /** 获取触发条位置 */
  static async getTriggerPlacement(): Promise<TriggerPlacement> {
    return this.get<TriggerPlacement>(KEYS.triggerPlacement, DEFAULTS.triggerPlacement);
  }

  /** 保存触发条位置 */
  static async saveTriggerPlacement(placement: TriggerPlacement): Promise<void> {
    await this.set(KEYS.triggerPlacement, placement);
  }

  /* ========== 域名级位置覆盖 ========== */

  static isTriggerPlacement(value: unknown): value is TriggerPlacement {
    return value === "content-top"
      || value === "viewport-top"
      || value === "content-middle"
      || value === "viewport-middle";
  }

  /** 获取域名 → 位置覆盖表（自动过滤非法值） */
  static async getPlacementOverrides(): Promise<Record<string, TriggerPlacement>> {
    const raw = await this.get<Record<string, unknown>>(KEYS.placementOverrides, {});
    const result: Record<string, TriggerPlacement> = {};

    if (!raw || typeof raw !== "object") return result;
    for (const [domain, placement] of Object.entries(raw)) {
      const key = domain.trim().toLowerCase();
      if (key && this.isTriggerPlacement(placement)) result[key] = placement;
    }
    return result;
  }

  /** 保存域名 → 位置覆盖表 */
  static async savePlacementOverrides(overrides: Record<string, TriggerPlacement>): Promise<void> {
    await this.set(KEYS.placementOverrides, overrides);
  }

  /**
   * 计算某个域名的最终位置：精确匹配 > 最长 *. 通配 > 全局默认
   */
  static resolvePlacement(
    hostname: string,
    fallback: TriggerPlacement,
    overrides: Record<string, TriggerPlacement>,
  ): TriggerPlacement {
    const host = hostname.toLowerCase();

    const exact = overrides[host];
    if (exact) return exact;

    let bestBase = "";
    let placement = fallback;

    for (const [pattern, value] of Object.entries(overrides)) {
      if (!pattern.startsWith("*.")) continue;
      const base = pattern.slice(2);
      if (base.length <= bestBase.length) continue;
      if (host === base || host.endsWith("." + base)) {
        bestBase = base;
        placement = value;
      }
    }

    return placement;
  }

  /** 校验域名覆盖规则：example.com / *.example.com / 192.168.1.1 / localhost */
  static isValidHostPattern(pattern: string): boolean {
    const value = pattern.trim().toLowerCase();
    if (!value) return false;

    const body = value.startsWith("*.") ? value.slice(2) : value;
    if (!body) return false;

    return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(body);
  }

  /* ========== 收藏夹主题 ========== */

  static isFavoritesTheme(value: unknown): value is FavoritesTheme {
    return value === "win95" || value === "modern";
  }

  /** 左侧收藏夹主题（默认 win95） */
  static async getFavoritesTheme(): Promise<FavoritesTheme> {
    const raw = await this.get<unknown>(KEYS.favoritesTheme, "win95");
    return this.isFavoritesTheme(raw) ? raw : "win95";
  }

  /** 保存左侧收藏夹主题 */
  static async saveFavoritesTheme(theme: FavoritesTheme): Promise<void> {
    await this.set(KEYS.favoritesTheme, theme);
  }

  /* ========== 上次选中的分类 ========== */

  /** 获取上次选中的分类名 */
  static async getLastCategory(): Promise<string> {
    return this.get(KEYS.lastCategory, "");
  }

  /** 保存上次选中的分类名 */
  static async saveLastCategory(category: string): Promise<void> {
    await this.set(KEYS.lastCategory, category);
  }

  /* ========== 屏蔽列表 ========== */

  /** 获取屏蔽列表 */
  static async getBlocklist(): Promise<string[]> {
    const list = await this.get<unknown>(KEYS.blocklist, []);
    if (!Array.isArray(list)) return [];
    return list.filter((item): item is string => typeof item === "string");
  }

  /** 保存屏蔽列表 */
  static async saveBlocklist(list: string[]): Promise<void> {
    await this.set(KEYS.blocklist, list);
  }

  /**
   * 验证屏蔽规则（设置页与 popup 共用）
   *
   * 支持：example.com / *.example.com / 192.168.* / 10.*.*.*
   */
  static isValidBlocklistRule(rule: string): boolean {
    const domainRegex = /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)*\.[a-zA-Z]{2,}$/;
    const wildcardDomainRegex = /^\*\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)*\.[a-zA-Z]{2,}$/;
    const ipWildcardRegex = /^(\d{1,3}|\*)(\.(\d{1,3}|\*)){1,3}$/;

    return domainRegex.test(rule) || wildcardDomainRegex.test(rule) || ipWildcardRegex.test(rule);
  }
}
