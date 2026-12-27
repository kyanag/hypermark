/**
 * 设置页面模块
 */
import { Config, TriggerPlacement } from "../../core";
import { showToast } from "../shared/utils";

// DOM 元素
let el: ReturnType<typeof getElements>;

function getElements() {
  return {
    enableToggle: document.getElementById("enable-toggle") as HTMLInputElement,
    apiUrlInput: document.getElementById("api-url") as HTMLInputElement,
    apiKeyInput: document.getElementById("api-key") as HTMLInputElement,
    blocklistTextarea: document.getElementById("blocklist") as HTMLTextAreaElement,
    saveBtn: document.getElementById("save-btn") as HTMLButtonElement,
    triggerKeyInput: document.getElementById("trigger-key") as HTMLInputElement,
    triggerKeyReset: document.getElementById("trigger-key-reset") as HTMLButtonElement,
    placementSelect: document.getElementById("trigger-placement") as HTMLSelectElement,
    overrideDomain: document.getElementById("override-domain") as HTMLInputElement,
    overridePlacement: document.getElementById("override-placement") as HTMLSelectElement,
    overrideAdd: document.getElementById("override-add") as HTMLButtonElement,
    overrideList: document.getElementById("override-list") as HTMLDivElement,
  };
}

const PLACEMENT_LABELS: Record<TriggerPlacement, string> = {
  "content-top": "右上 · 贴版心",
  "viewport-top": "右上 · 贴视口",
  "content-middle": "右中 · 贴版心",
  "viewport-middle": "右中 · 贴视口",
};

const DEFAULT_TRIGGER_KEY = "Control";
const MODIFIER_KEYS = ["Control", "Alt", "Shift", "Meta"];

/** 当前配置里的触发键（canonical，如 "Control+Shift"） */
let triggerChord = DEFAULT_TRIGGER_KEY;
let recordingKey = false;
let invalidNotified = false;

/** 规范化单个按键 token（与 content 侧保持一致） */
function normToken(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "";
  const key = raw.trim().toLowerCase();
  if (!key) return "";
  if (key === "ctrl" || key === "control") return "control";
  if (key === "alt" || key === "option") return "alt";
  if (key === "shift") return "shift";
  if (key === "meta" || key === "cmd" || key === "command" || key === "win" || key === "os") return "meta";
  return key;
}

/** "Control+Shift" → "Ctrl + Shift" */
function formatChord(chord: string): string {
  const parts = chord
    .split("+")
    .map((part) => normToken(part))
    .filter(Boolean)
    .map((token) => {
      if (token === "control") return "Ctrl";
      if (token === "alt") return "Alt";
      if (token === "shift") return "Shift";
      if (token === "meta") return "Win";
      if (token.length === 1) return token.toUpperCase();
      return token.charAt(0).toUpperCase() + token.slice(1);
    });

  return parts.length ? parts.join(" + ") : "Ctrl";
}

/** "Control+Shift" → ["control", "shift"] 并判断是否带安全修饰键 */
function hasSafeModifier(chord: string): boolean {
  return chord
    .split("+")
    .map(normToken)
    .some((token) => token === "control" || token === "alt" || token === "meta");
}

/** 初始化（首次加载） */
export async function init() {
  el = getElements();
  el.saveBtn.addEventListener("click", saveSettings);
  el.overrideAdd.addEventListener("click", addOverride);
  el.overrideDomain.addEventListener("keydown", (e) => {
    if (e.key === "Enter") addOverride();
  });
  bindTriggerKeyRecorder();
  await loadSettings();
}

/** 进入页面 */
export function enter() {
  // 切换到设置页面时刷新数据
  loadSettings();
}

/** 离开页面 */
export function leave() {
  // 无需清理
}

// ---- 设置相关 ----

async function loadSettings() {
  el.enableToggle.checked = await Config.isButtonEnabled();
  el.apiUrlInput.value = await Config.getApiUrl();
  el.apiKeyInput.value = await Config.getApiKey();
  const blocklist = await Config.getBlocklist();
  el.blocklistTextarea.value = blocklist.join("\n");

  triggerChord = (await Config.getTriggerKey()) || DEFAULT_TRIGGER_KEY;
  el.triggerKeyInput.value = formatChord(triggerChord);
  el.placementSelect.value = await Config.getTriggerPlacement();

  await renderOverrides();
}

async function saveSettings() {
  await Config.set(Config.KEYS.enable, el.enableToggle.checked);
  await Config.set(Config.KEYS.api, el.apiUrlInput.value.trim() || Config.DEFAULTS.api);
  await Config.set(Config.KEYS.apiKey, el.apiKeyInput.value.trim());

  const list = el.blocklistTextarea.value
    .split("\n")
    .map(s => s.trim().toLowerCase())
    .filter(s => s && Config.isValidBlocklistRule(s));
  const blocklist = [...new Set(list)];
  await Config.saveBlocklist(blocklist);
  el.blocklistTextarea.value = blocklist.join("\n");

  // 旧配置可能是单个字母 / 纯 Shift，保存时兜底回默认，避免全站误触发
  const safeChord = hasSafeModifier(triggerChord) ? triggerChord : DEFAULT_TRIGGER_KEY;
  triggerChord = safeChord;
  el.triggerKeyInput.value = formatChord(safeChord);
  await Config.saveTriggerKey(safeChord);
  await Config.saveTriggerPlacement(el.placementSelect.value as TriggerPlacement);

  showToast("设置已保存");
}

/* ---------- 域名位置覆盖 ---------- */

async function renderOverrides() {
  const overrides = await Config.getPlacementOverrides();
  el.overrideList.replaceChildren();

  const entries = Object.entries(overrides).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) {
    const empty = document.createElement("div");
    empty.className = "text-muted small";
    empty.textContent = "暂无域名覆盖，所有站点使用默认位置。";
    el.overrideList.appendChild(empty);
    return;
  }

  for (const [domain, placement] of entries) {
    const row = document.createElement("div");
    row.className = "d-flex align-items-center gap-2 border rounded px-2 py-1";

    const name = document.createElement("span");
    name.className = "flex-grow-1 text-truncate";
    name.textContent = domain;
    name.title = domain;

    const badge = document.createElement("span");
    badge.className = "badge text-bg-light text-nowrap";
    badge.textContent = PLACEMENT_LABELS[placement] ?? placement;

    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn btn-sm btn-outline-danger";
    del.textContent = "删除";
    del.addEventListener("click", async () => {
      const current = await Config.getPlacementOverrides();
      delete current[domain];
      await Config.savePlacementOverrides(current);
      await renderOverrides();
      showToast(`已移除 ${domain} 的位置覆盖`);
    });

    row.append(name, badge, del);
    el.overrideList.appendChild(row);
  }
}

async function addOverride() {
  const domain = el.overrideDomain.value.trim().toLowerCase();
  if (!Config.isValidHostPattern(domain)) {
    showToast("域名格式无效，支持 example.com 或 *.example.com");
    return;
  }

  const placement = el.overridePlacement.value;
  if (!Config.isTriggerPlacement(placement)) return;

  const overrides = await Config.getPlacementOverrides();
  overrides[domain] = placement;
  await Config.savePlacementOverrides(overrides);

  el.overrideDomain.value = "";
  await renderOverrides();
  showToast(`已为 ${domain} 设置位置`);
}

/* ---------- 触发键录制 ---------- */

function bindTriggerKeyRecorder() {
  const input = el.triggerKeyInput;

  input.addEventListener("focus", () => {
    recordingKey = true;
    invalidNotified = false;
    input.value = "请按下按键…";
    input.classList.add("border-primary");
  });

  input.addEventListener("blur", () => {
    recordingKey = false;
    invalidNotified = false;
    input.classList.remove("border-primary");
    input.value = formatChord(triggerChord);
  });

  input.addEventListener("keydown", (event) => {
    if (!recordingKey) return;

    event.preventDefault();
    event.stopPropagation();

    if (event.key === "Escape") {
      input.blur();
      return;
    }

    const parts: string[] = [];
    if (event.ctrlKey) parts.push("Control");
    if (event.altKey) parts.push("Alt");
    if (event.shiftKey) parts.push("Shift");
    if (event.metaKey) parts.push("Meta");

    const isModifier = MODIFIER_KEYS.includes(event.key);
    if (isModifier) {
      // 只按修饰键：先显示，继续等组合的第二个键
      if (parts.length === 0) parts.push(event.key);
    } else {
      parts.push(normToken(event.key));
    }

    // 纯 Shift / 纯字母这类触发键会在全站误触发，必须至少带一个 Ctrl / Alt / Win
    if (!hasSafeModifier(parts.join("+"))) {
      if (!invalidNotified) {
        invalidNotified = true;
        showToast("触发键至少需要包含 Ctrl / Alt / Win 之一");
      }
      input.value = "请按下按键…";
      return;
    }

    triggerChord = parts.join("+");
    input.value = formatChord(triggerChord);

    if (!isModifier) input.blur();
  });

  el.triggerKeyReset.addEventListener("click", () => {
    triggerChord = DEFAULT_TRIGGER_KEY;
    el.triggerKeyInput.value = formatChord(triggerChord);
    showToast("已恢复默认触发键，记得点保存");
  });
}
