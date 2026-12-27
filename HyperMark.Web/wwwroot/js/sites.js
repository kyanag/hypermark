/**
 * 站点管理：搜索、JSON 编辑器新增/编辑、删除确认
 */
import { api } from './api.js';
import { esc, toast, showModal, closeModal, confirmPopover } from './ui.js';
import { refreshSharedState } from './state.js';

let allSites = [];
let filteredSites = [];
let keyword = '';
let initialized = false;

const EMPTY_SITE = {
  name: '',
  title: '',
  homepage: '',
  domains: [],
  routes: [],
  vars: {},
};

export function init() {
  if (initialized) return;
  initialized = true;

  document.getElementById('addSiteBtn').addEventListener('click', () => openEditor());
  document.getElementById('siteSearch').addEventListener('input', (e) => {
    keyword = e.target.value;
    applyFilter();
  });
  document.getElementById('siteList').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const name = btn.dataset.name;
    if (btn.dataset.action === 'edit') openEditor(name);
    else if (btn.dataset.action === 'delete') handleDelete(name, btn);
  });
}

export async function enter() {
  await loadSites();
}

async function loadSites() {
  const list = document.getElementById('siteList');
  list.innerHTML = '<div class="empty">加载中...</div>';
  try {
    const briefs = await api('/api/sites', { silent: true });
    const details = await Promise.all(
      briefs.map((b) =>
        api('/api/sites/' + encodeURIComponent(b.name), { silent: true }).catch(() => null),
      ),
    );
    allSites = details.filter(Boolean);
    applyFilter();
  } catch (e) {
    list.innerHTML = `<div class="empty">加载失败：${esc(e.message)}</div>`;
  }
}

function applyFilter() {
  const kw = keyword.trim().toLowerCase();
  if (!kw) {
    filteredSites = [...allSites];
  } else {
    filteredSites = allSites.filter((site) =>
      (site.name || '').toLowerCase().includes(kw) ||
      (site.title || '').toLowerCase().includes(kw) ||
      (site.homepage || '').toLowerCase().includes(kw) ||
      (site.domains || []).some((d) => String(d).toLowerCase().includes(kw)),
    );
  }
  renderSites();
}

function renderSites() {
  const list = document.getElementById('siteList');
  if (filteredSites.length === 0) {
    list.innerHTML = `<div class="empty">${allSites.length ? '无匹配站点' : '暂无站点'}</div>`;
    return;
  }

  let html = '<div class="table-wrap"><table><thead><tr>' +
    '<th>站点ID</th><th>站点标题</th><th>主页</th><th>域名数</th><th>路由数</th><th>操作</th>' +
    '</tr></thead><tbody>';

  for (const site of filteredSites) {
    const homepage = site.homepage
      ? `<a href="${esc(site.homepage)}" target="_blank" rel="noopener noreferrer">${esc(site.homepage)}</a>`
      : '<span class="muted-small">-</span>';
    html += `<tr>
      <td><code>${esc(site.name)}</code></td>
      <td>${esc(site.title || '-')}</td>
      <td>${homepage}</td>
      <td>${(site.domains || []).length}</td>
      <td>${(site.routes || []).length}</td>
      <td class="actions">
        <button class="btn btn-sm btn-default" type="button" data-action="edit" data-name="${esc(site.name)}">编辑</button>
        <button class="btn btn-sm btn-danger" type="button" data-action="delete" data-name="${esc(site.name)}">删除</button>
      </td></tr>`;
  }
  html += '</tbody></table></div>';
  list.innerHTML = html;
}

// ==================== JSON 工具与校验 ====================

function validateJson(json) {
  try {
    JSON.parse(json);
    return { valid: true };
  } catch (e) {
    return { valid: false, error: e.message };
  }
}

function validateSiteData(data) {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return { valid: false, error: '数据必须是一个对象' };
  }
  if (!data.name || typeof data.name !== 'string') {
    return { valid: false, error: '缺少必填字段: name (站点ID)' };
  }
  if (!data.title || typeof data.title !== 'string') {
    return { valid: false, error: '缺少必填字段: title (站点标题)' };
  }
  if (data.domains !== undefined && data.domains !== null &&
      (!Array.isArray(data.domains) || data.domains.some((d) => typeof d !== 'string'))) {
    return { valid: false, error: 'domains 必须是字符串数组' };
  }
  if (data.routes !== undefined && data.routes !== null && !Array.isArray(data.routes)) {
    return { valid: false, error: 'routes 必须是数组' };
  }
  if (data.vars !== undefined && data.vars !== null &&
      (typeof data.vars !== 'object' || Array.isArray(data.vars))) {
    return { valid: false, error: 'vars 必须是对象' };
  }

  const routeNames = new Set();
  for (const [index, route] of (data.routes || []).entries()) {
    const label = `routes[${index}]`;
    if (typeof route !== 'object' || route === null) {
      return { valid: false, error: `${label} 必须是对象` };
    }
    for (const field of ['title', 'name', 'pattern', 'stdFormat']) {
      if (typeof route[field] !== 'string' || !route[field].trim()) {
        return { valid: false, error: `${label}.${field} 必须是非空字符串` };
      }
    }
    if (routeNames.has(route.name)) {
      return { valid: false, error: `路由名称重复: ${route.name}` };
    }
    routeNames.add(route.name);

    if (route.args !== undefined && route.args !== null && !Array.isArray(route.args)) {
      return { valid: false, error: `${label}.args 必须是数组` };
    }
    if (route.tags !== undefined && route.tags !== null && !Array.isArray(route.tags)) {
      return { valid: false, error: `${label}.tags 必须是字符串数组` };
    }
    if (route.queryMode !== undefined && route.queryMode !== null &&
        route.queryMode !== 'Standard' && route.queryMode !== 'PathStyle') {
      return { valid: false, error: `${label}.queryMode 只能是 Standard、PathStyle 或 null` };
    }
  }

  return { valid: true };
}

// ==================== 编辑器 ====================

async function openEditor(siteName) {
  let site;
  const editingName = siteName || null;

  if (editingName) {
    site = allSites.find((s) => s.name === editingName);
    if (!site) {
      try {
        site = await api('/api/sites/' + encodeURIComponent(editingName), { silent: true });
      } catch (e) {
        toast('站点不存在或加载失败', 'error');
        return;
      }
    }
  } else {
    site = JSON.parse(JSON.stringify(EMPTY_SITE));
  }

  const title = editingName ? `编辑站点：${site.title || site.name}` : '添加站点';
  const formatted = JSON.stringify(site, null, 2);

  const body = `
    <div class="json-toolbar">
      <button class="btn btn-default btn-sm" type="button" id="siteFormatBtn">美化</button>
      <button class="btn btn-default btn-sm" type="button" id="siteValidateBtn">验证</button>
      <span class="muted-small">Ctrl+S 保存 · Ctrl+Shift+F 格式化 · Tab 缩进</span>
    </div>
    <textarea class="json-editor" id="siteJsonEditor" spellcheck="false"></textarea>
    <div class="json-status" id="siteJsonStatus"></div>
    <div class="form-help">编辑站点的完整 JSON 配置，包含路由规则、域名等信息；站点 ID 创建后不可修改。</div>`;

  const footer = `
    <button class="btn btn-default" type="button" id="siteEditorCancel">取消</button>
    <button class="btn btn-primary" type="button" id="siteEditorSave">保存</button>`;

  showModal(title, body, footer, { wide: true });

  const editor = document.getElementById('siteJsonEditor');
  const statusEl = document.getElementById('siteJsonStatus');
  const saveBtn = document.getElementById('siteEditorSave');
  editor.value = formatted;

  const setStatus = (text, tone = '') => {
    statusEl.textContent = text;
    statusEl.className = 'json-status' + (tone ? ` ${tone}` : '');
  };

  const handleFormat = () => {
    try {
      const obj = JSON.parse(editor.value);
      editor.value = JSON.stringify(obj, null, 2);
      setStatus('✓ JSON 格式化成功', 'valid');
    } catch (e) {
      setStatus(`✗ JSON 格式错误，无法美化: ${e.message}`, 'invalid');
    }
  };

  const handleValidate = () => {
    const jsonResult = validateJson(editor.value);
    if (!jsonResult.valid) {
      setStatus(`✗ JSON 语法错误: ${jsonResult.error}`, 'invalid');
      return;
    }
    let data;
    try { data = JSON.parse(editor.value); } catch (e) { setStatus(`✗ JSON 语法错误: ${e.message}`, 'invalid'); return; }
    const siteResult = validateSiteData(data);
    if (!siteResult.valid) {
      setStatus(`✗ 数据验证失败: ${siteResult.error}`, 'invalid');
      return;
    }
    setStatus('✓ JSON 格式正确，数据验证通过', 'valid');
  };

  const handleSave = async () => {
    const jsonResult = validateJson(editor.value);
    if (!jsonResult.valid) {
      setStatus(`✗ JSON 语法错误: ${jsonResult.error}`, 'invalid');
      return;
    }
    let data;
    try { data = JSON.parse(editor.value); } catch (e) { setStatus(`✗ JSON 语法错误: ${e.message}`, 'invalid'); return; }
    const siteResult = validateSiteData(data);
    if (!siteResult.valid) {
      setStatus(`✗ 数据验证失败: ${siteResult.error}`, 'invalid');
      return;
    }
    if (editingName && data.name !== editingName) {
      setStatus('✗ 站点 ID 创建后不可修改，请保持 name 不变', 'invalid');
      return;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = '保存中...';
    try {
      if (editingName) {
        await api('/api/sites/' + encodeURIComponent(editingName), {
          method: 'PUT',
          body: JSON.stringify({
            title: data.title,
            homepage: data.homepage ?? '',
            domains: data.domains ?? [],
            routes: data.routes ?? [],
            vars: data.vars ?? {},
          }),
          silent: true,
        });
      } else {
        await api('/api/sites', {
          method: 'POST',
          body: JSON.stringify(data),
          silent: true,
        });
      }
      closeModal();
      toast(editingName ? '站点更新成功' : '站点创建成功');
      await refreshSharedState();
      await loadSites();
    } catch (e) {
      setStatus(`✗ 保存失败：${e.message}`, 'invalid');
    } finally {
      if (document.body.contains(saveBtn)) {
        saveBtn.disabled = false;
        saveBtn.textContent = '保存';
      }
    }
  };

  document.getElementById('siteFormatBtn').addEventListener('click', handleFormat);
  document.getElementById('siteValidateBtn').addEventListener('click', handleValidate);
  document.getElementById('siteEditorCancel').addEventListener('click', closeModal);
  saveBtn.addEventListener('click', handleSave);

  editor.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      handleSave();
    } else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      handleFormat();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const start = editor.selectionStart;
      const end = editor.selectionEnd;
      editor.value = editor.value.substring(0, start) + '  ' + editor.value.substring(end);
      editor.selectionStart = editor.selectionEnd = start + 2;
    }
  });

  editor.focus();
}

// ==================== 删除 ====================

async function handleDelete(name, anchor) {
  let countText = '未知';
  try {
    const result = await api('/api/links?site=' + encodeURIComponent(name) + '&limit=1', { silent: true });
    countText = String(result.total ?? 0);
  } catch (e) { /* 保留未知 */ }

  const ok = await confirmPopover({
    anchor,
    title: '确认删除站点',
    message: `确定要删除站点 "<strong>${esc(name)}</strong>" 吗？` +
      `<div class="confirm-popover-warn">该站点下的 <strong>${esc(countText)}</strong> 条链接也会被一并删除，此操作不可恢复。</div>`,
    confirmText: '确认删除',
    danger: true,
  });
  if (!ok) return;

  try {
    await api('/admin/sites/' + encodeURIComponent(name), { method: 'DELETE' });
    toast('站点已删除');
    await refreshSharedState();
    await loadSites();
  } catch (e) { /* api 已提示 */ }
}
