/**
 * 站点管理页面
 *
 * 功能：
 * - 站点列表展示
 * - 站点编辑（JSON 编辑器）
 * - 站点删除
 */

import { Site } from "../../core/types";
import { refreshSharedState, service } from "../shared/state";
import { escapeHtml, showToast } from "../shared/utils";

// ========================
// 状态
// ========================

let allSites: Site[] = [];
let filteredSites: Site[] = [];
let editingSiteName: string | null = null; // null 表示新建

// ========================
// DOM 元素
// ========================

function getElements() {
  return {
    keywordInput: document.getElementById("site-filter-keyword") as HTMLInputElement,
    tbody: document.getElementById("sites-tbody") as HTMLTableSectionElement,
    addBtn: document.getElementById("add-site-btn") as HTMLButtonElement,
    // 编辑器模态框
    editorModal: document.getElementById("site-editor-modal") as HTMLDivElement,
    editorTitle: document.getElementById("site-editor-title") as HTMLHeadingElement,
    jsonEditor: document.getElementById("site-json-editor") as HTMLTextAreaElement,
    jsonStatus: document.getElementById("json-editor-status") as HTMLDivElement,
    formatBtn: document.getElementById("json-format-btn") as HTMLButtonElement,
    validateBtn: document.getElementById("json-validate-btn") as HTMLButtonElement,
    editorCancelBtn: document.getElementById("site-editor-cancel-btn") as HTMLButtonElement,
    editorSaveBtn: document.getElementById("site-editor-save-btn") as HTMLButtonElement,
    // 删除确认模态框
    deleteModal: document.getElementById("site-delete-modal") as HTMLDivElement,
    deleteName: document.getElementById("site-delete-name") as HTMLSpanElement,
    deleteCount: document.getElementById("site-delete-count") as HTMLElement,
    deleteCancelBtn: document.getElementById("site-delete-cancel-btn") as HTMLButtonElement,
    deleteConfirmBtn: document.getElementById("site-delete-confirm-btn") as HTMLButtonElement,
  };
}

// ========================
// 空站点模板
// ========================

const EMPTY_SITE: Site = {
  name: "",
  title: "",
  homepage: "",
  domains: [],
  routes: [],
  vars: {},
};

// ========================
// JSON 工具
// ========================

/**
 * 格式化 JSON 字符串
 */
function formatJson(json: string): string | null {
  try {
    const obj = JSON.parse(json);
    return JSON.stringify(obj, null, 2);
  } catch {
    return null;
  }
}

/**
 * 验证 JSON 字符串是否合法
 */
function validateJson(json: string): { valid: boolean; error?: string } {
  try {
    JSON.parse(json);
    return { valid: true };
  } catch (e) {
    return { valid: false, error: (e as Error).message };
  }
}

/**
 * 验证站点数据结构
 */
function validateSiteData(data: any): { valid: boolean; error?: string } {
  if (typeof data !== "object" || data === null) {
    return { valid: false, error: "数据必须是一个对象" };
  }
  if (!data.name || typeof data.name !== "string") {
    return { valid: false, error: "缺少必填字段: name (站点ID)" };
  }
  if (!data.title || typeof data.title !== "string") {
    return { valid: false, error: "缺少必填字段: title (站点标题)" };
  }
  if (
    data.domains &&
    (!Array.isArray(data.domains) ||
      data.domains.some((domain: unknown) => typeof domain !== "string"))
  ) {
    return { valid: false, error: "domains 必须是字符串数组" };
  }
  if (data.routes && !Array.isArray(data.routes)) {
    return { valid: false, error: "routes 必须是数组" };
  }
  if (data.vars && (typeof data.vars !== "object" || Array.isArray(data.vars))) {
    return { valid: false, error: "vars 必须是对象" };
  }

  const routeNames = new Set<string>();
  for (const [index, route] of (data.routes || []).entries()) {
    const label = `routes[${index}]`;
    if (typeof route !== "object" || route === null) {
      return { valid: false, error: `${label} 必须是对象` };
    }
    for (const field of ["title", "name", "pattern", "stdFormat"] as const) {
      if (typeof route[field] !== "string" || !route[field].trim()) {
        return { valid: false, error: `${label}.${field} 必须是非空字符串` };
      }
    }
    if (routeNames.has(route.name)) {
      return { valid: false, error: `路由名称重复: ${route.name}` };
    }
    routeNames.add(route.name);

    if (route.args && !Array.isArray(route.args)) {
      return { valid: false, error: `${label}.args 必须是数组` };
    }
    if (route.tags && !Array.isArray(route.tags)) {
      return { valid: false, error: `${label}.tags 必须是字符串数组` };
    }
    if (
      route.queryMode !== undefined &&
      route.queryMode !== null &&
      route.queryMode !== "Standard" &&
      route.queryMode !== "PathStyle"
    ) {
      return {
        valid: false,
        error: `${label}.queryMode 只能是 Standard、PathStyle 或 null`,
      };
    }
  }

  return { valid: true };
}

// ========================
// 加载数据
// ========================

async function loadSites() {
  const el = getElements();
  el.tbody.innerHTML = '<tr><td colspan="6" class="text-center text-muted py-5">加载中...</td></tr>';

  const result = await service.getSites();
  if (!result.success || !result.data) {
    el.tbody.innerHTML = `<tr><td colspan="6" class="text-center text-muted py-5">加载失败: ${escapeHtml(result.error || "未知错误")}</td></tr>`;
    return;
  }

  // 获取站点简要列表后，加载每个站点的完整数据
  const briefs = result.data;
  const sites: Site[] = [];

  // 并行加载所有站点详情
  const details = await Promise.all(
    briefs.map(b => service.getSite(b.name))
  );

  for (const detail of details) {
    if (detail.success && detail.data) {
      sites.push(detail.data);
    }
  }

  allSites = sites;
  applyFilter();
}

// ========================
// 筛选
// ========================

function applyFilter() {
  const el = getElements();
  const keyword = el.keywordInput.value.trim().toLowerCase();

  if (!keyword) {
    filteredSites = [...allSites];
  } else {
    filteredSites = allSites.filter(site =>
      site.name.toLowerCase().includes(keyword) ||
      site.title.toLowerCase().includes(keyword) ||
      (site.homepage || "").toLowerCase().includes(keyword) ||
      (site.domains || []).some(domain => domain.toLowerCase().includes(keyword))
    );
  }

  renderSites();
}

// ========================
// 渲染
// ========================

function renderSites() {
  const el = getElements();

  if (filteredSites.length === 0) {
    el.tbody.innerHTML = '<tr><td colspan="6" class="text-center text-muted py-5">暂无站点数据</td></tr>';
    return;
  }

  el.tbody.innerHTML = filteredSites.map(site => `
    <tr>
      <td><code>${escapeHtml(site.name)}</code></td>
      <td>${escapeHtml(site.title)}</td>
      <td>
        ${site.homepage
          ? `<a href="${escapeHtml(site.homepage)}" target="_blank" rel="noopener">${escapeHtml(site.homepage)}</a>`
          : '<span class="text-muted">-</span>'
        }
      </td>
      <td>${site.domains?.length ?? 0}</td>
      <td>${site.routes?.length ?? 0}</td>
      <td>
        <div class="d-flex gap-2">
          <button class="btn btn-primary btn-sm site-edit-btn" data-name="${escapeHtml(site.name)}">编辑</button>
          <button class="btn btn-danger btn-sm site-delete-btn" data-name="${escapeHtml(site.name)}">删除</button>
        </div>
      </td>
    </tr>
  `).join("");

  // 绑定事件
  el.tbody.querySelectorAll(".site-edit-btn").forEach(btn => {
    btn.addEventListener("click", () => openEditor((btn as HTMLElement).dataset.name!));
  });

  el.tbody.querySelectorAll(".site-delete-btn").forEach(btn => {
    btn.addEventListener("click", () => openDeleteConfirm((btn as HTMLElement).dataset.name!));
  });
}

// ========================
// 编辑器
// ========================

function openEditor(siteName?: string) {
  const el = getElements();
  editingSiteName = siteName || null;

  let site: Site;
  if (siteName) {
    const found = allSites.find(s => s.name === siteName);
    if (!found) {
      showToast("站点不存在");
      return;
    }
    site = found;
    el.editorTitle.textContent = `编辑站点: ${site.title}`;
  } else {
    site = { ...EMPTY_SITE };
    el.editorTitle.textContent = "添加站点";
  }

  // 格式化 JSON 并填入编辑器
  const formatted = JSON.stringify(site, null, 2);
  el.jsonEditor.value = formatted;
  el.jsonStatus.textContent = "";
  el.jsonStatus.className = "json-editor-status";

  el.editorModal.classList.add("show");
  el.jsonEditor.focus();
}

function closeEditor() {
  const el = getElements();
  el.editorModal.classList.remove("show");
  editingSiteName = null;
}

function handleFormat() {
  const el = getElements();
  const formatted = formatJson(el.jsonEditor.value);
  if (formatted !== null) {
    el.jsonEditor.value = formatted;
    el.jsonStatus.textContent = "✓ JSON 格式化成功";
    el.jsonStatus.className = "json-editor-status valid";
  } else {
    el.jsonStatus.textContent = "✗ JSON 格式错误，无法美化";
    el.jsonStatus.className = "json-editor-status invalid";
  }
}

function handleValidate() {
  const el = getElements();
  const jsonResult = validateJson(el.jsonEditor.value);

  if (!jsonResult.valid) {
    el.jsonStatus.textContent = `✗ JSON 语法错误: ${jsonResult.error}`;
    el.jsonStatus.className = "json-editor-status invalid";
    return;
  }

  const data = JSON.parse(el.jsonEditor.value);
  const siteResult = validateSiteData(data);

  if (!siteResult.valid) {
    el.jsonStatus.textContent = `✗ 数据验证失败: ${siteResult.error}`;
    el.jsonStatus.className = "json-editor-status invalid";
    return;
  }

  el.jsonStatus.textContent = "✓ JSON 格式正确，数据验证通过";
  el.jsonStatus.className = "json-editor-status valid";
}

async function handleSave() {
  const el = getElements();

  // 验证 JSON
  const jsonResult = validateJson(el.jsonEditor.value);
  if (!jsonResult.valid) {
    showToast("JSON 格式错误，请先修复");
    return;
  }

  const data = JSON.parse(el.jsonEditor.value);
  const siteResult = validateSiteData(data);
  if (!siteResult.valid) {
    showToast(siteResult.error!);
    return;
  }

  const site = data as Site;

  // 后端更新接口没有 name 字段，站点 ID 创建后不可修改
  if (editingSiteName && site.name !== editingSiteName) {
    showToast("站点 ID 创建后不可修改，请保持 name 不变");
    return;
  }

  el.editorSaveBtn.disabled = true;
  el.editorSaveBtn.textContent = "保存中...";

  try {
    let result;
    if (editingSiteName) {
      result = await service.updateSite(editingSiteName, site);
    } else {
      result = await service.createSite(site);
    }

    if (result.success) {
      showToast(editingSiteName ? "站点更新成功" : "站点创建成功");
      closeEditor();
      await loadSites();
      await refreshSharedState();
    } else {
      showToast(`保存失败: ${result.error}`);
    }
  } finally {
    el.editorSaveBtn.disabled = false;
    el.editorSaveBtn.textContent = "保存";
  }
}

// ========================
// 删除
// ========================

let deletingSiteName: string | null = null;

function openDeleteConfirm(siteName: string) {
  const el = getElements();
  deletingSiteName = siteName;
  el.deleteName.textContent = siteName;
  el.deleteCount.textContent = "…";
  el.deleteModal.classList.add("show");

  // 删除站点会级联删除该站点下的所有链接，先查出数量给用户明确提示
  void service.getLinks({ site: siteName, limit: 1 }).then(result => {
    if (deletingSiteName !== siteName) return;
    el.deleteCount.textContent = result.success
      ? String(result.data?.total ?? 0)
      : "未知";
  });
}

function closeDeleteConfirm() {
  const el = getElements();
  el.deleteModal.classList.remove("show");
  deletingSiteName = null;
}

async function handleDelete() {
  if (!deletingSiteName) return;

  const el = getElements();
  const name = deletingSiteName;
  el.deleteConfirmBtn.disabled = true;
  el.deleteConfirmBtn.textContent = "删除中...";

  try {
    const result = await service.deleteSite(name);
    if (result.success) {
      showToast("站点已删除");
      closeDeleteConfirm();
      await loadSites();
      await refreshSharedState();
    } else {
      showToast(`删除失败: ${result.error || "未知错误"}`);
    }
  } finally {
    el.deleteConfirmBtn.disabled = false;
    el.deleteConfirmBtn.textContent = "确认删除";
  }
}

// ========================
// 生命周期
// ========================

let initialized = false;
let keywordDebounceTimer: number | null = null;

export async function init() {
  if (initialized) return;
  initialized = true;

  const el = getElements();

  // 关键字搜索（防抖）
  el.keywordInput.addEventListener("input", () => {
    if (keywordDebounceTimer) clearTimeout(keywordDebounceTimer);
    keywordDebounceTimer = window.setTimeout(applyFilter, 300);
  });

  // 添加站点按钮
  el.addBtn.addEventListener("click", () => openEditor());

  // 编辑器按钮
  el.formatBtn.addEventListener("click", handleFormat);
  el.validateBtn.addEventListener("click", handleValidate);
  el.editorCancelBtn.addEventListener("click", closeEditor);
  el.editorSaveBtn.addEventListener("click", handleSave);

  // 编辑器快捷键：Ctrl+S 保存，Ctrl+Shift+F 格式化
  el.jsonEditor.addEventListener("keydown", (e) => {
    if (e.ctrlKey && e.key === "s") {
      e.preventDefault();
      handleSave();
    }
    if (e.ctrlKey && e.shiftKey && e.key === "F") {
      e.preventDefault();
      handleFormat();
    }
    // Tab 键插入缩进
    if (e.key === "Tab") {
      e.preventDefault();
      const start = el.jsonEditor.selectionStart;
      const end = el.jsonEditor.selectionEnd;
      el.jsonEditor.value = el.jsonEditor.value.substring(0, start) + "  " + el.jsonEditor.value.substring(end);
      el.jsonEditor.selectionStart = el.jsonEditor.selectionEnd = start + 2;
    }
  });

  // 点击模态框外部关闭
  el.editorModal.addEventListener("click", (e) => {
    if (e.target === el.editorModal) closeEditor();
  });
  el.deleteModal.addEventListener("click", (e) => {
    if (e.target === el.deleteModal) closeDeleteConfirm();
  });

  // 删除确认按钮
  el.deleteCancelBtn.addEventListener("click", closeDeleteConfirm);
  el.deleteConfirmBtn.addEventListener("click", handleDelete);
}

export function enter() {
  loadSites();
}

export function leave() {
  // 清理
}
