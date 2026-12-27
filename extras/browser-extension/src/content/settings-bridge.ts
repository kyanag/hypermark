/**
 * 扩展设置桥接（content script）
 *
 * 让 HyperMark Web 设置页（/extension.html）通过 window.postMessage 读写扩展配置。
 * 认证页（/auth.html）登录成功后也可以把 API Key 同步给扩展。
 *
 * 安全约束：
 * - 只响应与扩展已配置服务器地址（apiUrl）同源的页面
 * - 设置页仅允许 /extension.html；认证页仅允许同步 API Key
 * - 消息必须带固定 protocol 标记，字段逐项校验白名单
 */
import { Config } from "../core";
import type { FavoritesTheme, TriggerPlacement } from "../core";

export const BRIDGE_PAGE_SOURCE = "hypermark-page";
export const BRIDGE_EXT_SOURCE = "hypermark-extension";
export const BRIDGE_PROTOCOL = "hypermark-settings/v1";

/** 返回给 Web 设置页的配置快照 */
export interface SettingsSnapshot {
  apiUrl: string;
  apiKey: string;
  enabled: boolean;
  triggerKey: string;
  triggerPlacement: TriggerPlacement;
  placementOverrides: Record<string, TriggerPlacement>;
  blocklist: string[];
  favoritesTheme: FavoritesTheme;
}

type TrustedPageKind = "settings" | "auth";

const TRIGGER_TOKEN_RE = /^(control|ctrl|alt|option|shift|meta|cmd|command|win|os|[a-z0-9]{1,16})$/i;
const SAFE_MODIFIER_RE = /^(control|ctrl|alt|meta|cmd|command|win|os)$/i;

/** 根据扩展配置的 apiUrl 判断当前页面是否受信任，以及允许的页面类型 */
async function getTrustedPageKind(): Promise<TrustedPageKind | null> {
  let expected: URL;
  try {
    expected = new URL((await Config.getApiUrl()).trim());
  } catch {
    return null;
  }

  // 必须同源，防止任意网站通过 postMessage 读写扩展配置
  if (location.origin !== expected.origin) return null;

  // 支持服务部署在子路径下，例如 http://host/hm/extension.html
  const base = expected.pathname.replace(/\/+$/, "");
  if (base && location.pathname !== base && !location.pathname.startsWith(base + "/")) return null;
  const rest = base ? location.pathname.slice(base.length) : location.pathname;

  if (rest === "/extension.html") return "settings";
  if (rest === "/auth.html") return "auth";
  return null;
}

/** 规范化服务器地址：允许省略协议，自动补 http://，去掉末尾斜杠 */
function normalizeApiUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;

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

/** 规范化触发键：token 白名单 + 必须带 Ctrl / Alt / Win 之一 */
function normalizeTriggerKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;

  const parts = raw
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0 || parts.length > 4) return null;
  if (!parts.every((part) => TRIGGER_TOKEN_RE.test(part))) return null;
  if (!parts.some((part) => SAFE_MODIFIER_RE.test(part))) return null;

  return parts.join("+");
}

/** 过滤非法的域名位置覆盖 */
function normalizeOverrides(raw: unknown): Record<string, TriggerPlacement> {
  const result: Record<string, TriggerPlacement> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return result;

  for (const [domainRaw, placement] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(result).length >= 500) break;
    const domain = domainRaw.trim().toLowerCase();
    if (!Config.isValidHostPattern(domain)) continue;
    if (!Config.isTriggerPlacement(placement)) continue;
    result[domain] = placement;
  }
  return result;
}

/** 过滤非法的屏蔽规则并去重 */
function normalizeBlocklist(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];

  const rules = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const rule = item.trim().toLowerCase();
    if (!rule || !Config.isValidBlocklistRule(rule)) continue;
    rules.add(rule);
    if (rules.size >= 500) break;
  }
  return [...rules];
}

async function readSettingsSnapshot(): Promise<SettingsSnapshot> {
  const [
    apiUrl,
    apiKey,
    enabled,
    triggerKey,
    triggerPlacement,
    placementOverrides,
    blocklist,
    favoritesTheme,
  ] = await Promise.all([
    Config.getApiUrl(),
    Config.getApiKey(),
    Config.isButtonEnabled(),
    Config.getTriggerKey(),
    Config.getTriggerPlacement(),
    Config.getPlacementOverrides(),
    Config.getBlocklist(),
    Config.getFavoritesTheme(),
  ]);

  return {
    apiUrl,
    apiKey,
    enabled,
    triggerKey,
    triggerPlacement,
    placementOverrides,
    blocklist,
    favoritesTheme,
  };
}

async function applySettingsPatch(input: Record<string, unknown>): Promise<void> {
  if ("enabled" in input) {
    if (typeof input.enabled !== "boolean") throw new Error("启用开关格式无效");
    await Config.set(Config.KEYS.enable, input.enabled);
  }

  if ("apiUrl" in input) {
    const apiUrl = normalizeApiUrl(input.apiUrl);
    if (!apiUrl) throw new Error("服务器地址格式无效");
    await Config.set(Config.KEYS.api, apiUrl);
  }

  if ("apiKey" in input) {
    if (typeof input.apiKey !== "string") throw new Error("API Key 格式无效");
    await Config.set(Config.KEYS.apiKey, input.apiKey.trim());
  }

  if ("triggerKey" in input) {
    const triggerKey = normalizeTriggerKey(input.triggerKey);
    if (!triggerKey) throw new Error("触发键至少需要包含 Ctrl / Alt / Win 之一");
    await Config.saveTriggerKey(triggerKey);
  }

  if ("triggerPlacement" in input) {
    if (!Config.isTriggerPlacement(input.triggerPlacement)) throw new Error("默认位置无效");
    await Config.saveTriggerPlacement(input.triggerPlacement);
  }

  if ("placementOverrides" in input) {
    await Config.savePlacementOverrides(normalizeOverrides(input.placementOverrides));
  }

  if ("blocklist" in input) {
    await Config.saveBlocklist(normalizeBlocklist(input.blocklist));
  }
}

function respond(id: unknown, payload: { ok: boolean; data?: unknown; error?: string }): void {
  if (typeof id !== "string" && typeof id !== "number") return;
  window.postMessage(
    { source: BRIDGE_EXT_SOURCE, protocol: BRIDGE_PROTOCOL, id, ...payload },
    location.origin,
  );
}

async function handlePageMessage(data: Record<string, unknown>): Promise<void> {
  const kind = await getTrustedPageKind();
  if (!kind) return;

  const type = data.type;

  if (type === "settings:get") {
    if (kind !== "settings") return;
    const snapshot = await readSettingsSnapshot();
    respond(data.id, { ok: true, data: snapshot });
    return;
  }

  if (type === "settings:set") {
    if (kind !== "settings") return;
    const input = data.settings;
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      respond(data.id, { ok: false, error: "无效的设置数据" });
      return;
    }
    await applySettingsPatch(input as Record<string, unknown>);
    const snapshot = await readSettingsSnapshot();
    respond(data.id, { ok: true, data: snapshot });
    return;
  }

  if (type === "settings:sync-api-key") {
    // 认证页登录成功后同步 API Key；其他页面不处理
    if (kind !== "auth") return;
    const apiKey = typeof data.apiKey === "string" ? data.apiKey.trim() : "";
    if (apiKey && apiKey !== (await Config.getApiKey())) {
      await Config.set(Config.KEYS.apiKey, apiKey);
    }
    respond(data.id, { ok: true });
  }
}

let changedTimer: ReturnType<typeof setTimeout> | null = null;

async function broadcastChanged(): Promise<void> {
  if ((await getTrustedPageKind()) !== "settings") return;
  try {
    const snapshot = await readSettingsSnapshot();
    window.postMessage(
      {
        source: BRIDGE_EXT_SOURCE,
        protocol: BRIDGE_PROTOCOL,
        type: "settings:changed",
        data: snapshot,
      },
      location.origin,
    );
  } catch {
    /* 页面可能已卸载，忽略 */
  }
}

/**
 * 安装设置桥接。独立于页面收藏入口的启用状态运行，
 * 即使用户关闭了收藏入口，仍然可以回到设置页重新打开。
 */
export function installSettingsBridge(): void {
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    if (event.origin !== location.origin) return;

    const data = event.data as Record<string, unknown> | null;
    if (!data || typeof data !== "object") return;
    if (data.source !== BRIDGE_PAGE_SOURCE) return;
    if (data.protocol !== BRIDGE_PROTOCOL) return;
    if (typeof data.type !== "string") return;

    void handlePageMessage(data).catch((err) => {
      respond(data.id, {
        ok: false,
        error: err instanceof Error ? err.message : "处理失败",
      });
    });
  });

  const storageKeys = Object.values(Config.KEYS) as string[];
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" && area !== "sync") return;
    if (!Object.keys(changes).some((key) => storageKeys.includes(key))) return;

    if (changedTimer) clearTimeout(changedTimer);
    changedTimer = setTimeout(() => {
      changedTimer = null;
      void broadcastChanged();
    }, 50);
  });
}
