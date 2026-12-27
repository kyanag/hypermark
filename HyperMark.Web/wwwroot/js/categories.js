/**
 * 分类管理：树形展示、拖拽调整层级、右键菜单、弹窗新增/编辑、依赖确认删除
 */
import { api } from './api.js';
import { esc, toast, showModal, closeModal, confirmPopover } from './ui.js';
import { state, refreshSharedState, orderedCategories, collectDescendants } from './state.js';

let counts = new Map();
let keyword = '';
let dragCatName = null;
let ctxTarget = null;
let initialized = false;

export function init() {
  if (initialized) return;
  initialized = true;

  document.getElementById('catCreateForm').addEventListener('submit', onCreateSubmit);
  document.getElementById('catCreateName').addEventListener('input', () => setCreateStatus(''));
  document.getElementById('catCreateParent').addEventListener('change', () => setCreateStatus(''));
  document.getElementById('catSearch').addEventListener('input', (e) => {
    keyword = e.target.value;
    renderTree();
  });
  document.getElementById('catRefreshBtn').addEventListener('click', async () => {
    await refreshAll();
    toast('已刷新', 'info');
  });

  const tree = document.getElementById('categoryTree');
  tree.addEventListener('click', onTreeClick);
  tree.addEventListener('contextmenu', onTreeContextMenu);
  tree.addEventListener('dragstart', onDragStart);
  tree.addEventListener('dragover', onDragOver);
  tree.addEventListener('dragleave', onDragLeave);
  tree.addEventListener('drop', onDrop);
  tree.addEventListener('dragend', onDragEnd);

  const menu = document.getElementById('ctxMenu');
  menu.addEventListener('click', (e) => {
    const item = e.target.closest('.ctx-menu-item[data-ctx-action]');
    if (!item) return;
    const action = item.dataset.ctxAction;
    const anchorRect = item.getBoundingClientRect();
    hideCtxMenu();
    if (!ctxTarget) return;
    handleAction(action, ctxTarget, anchorRect);
  });
  document.addEventListener('click', hideCtxMenu);
  document.addEventListener('contextmenu', (e) => {
    if (!e.target.closest('#categoryTree')) hideCtxMenu();
  });
}

export async function enter() {
  await refreshAll();
}

async function refreshAll() {
  await refreshSharedState();
  await loadCounts();
  renderTree();
}

async function loadCounts() {
  try {
    const results = await Promise.all(
      state.categories.map((c) =>
        api('/api/links?category=' + encodeURIComponent(c.name) + '&limit=1', { silent: true })
          .catch(() => null),
      ),
    );
    const map = new Map();
    state.categories.forEach((c, i) => {
      const r = results[i];
      if (r && typeof r.total === 'number') map.set(c.name, r.total);
    });
    counts = map;
  } catch (e) {
    counts = new Map();
  }
}

// ==================== 左侧添加表单 ====================

function setCreateStatus(msg, tone = '') {
  const el = document.getElementById('catCreateStatus');
  if (!el) return;
  el.textContent = msg;
  el.className = 'json-status' + (tone ? ` ${tone}` : '');
}

function renderParentOptions() {
  const parentEl = document.getElementById('catCreateParent');
  if (!parentEl) return;
  const current = parentEl.value;
  let options = '<option value="">根级</option>';
  for (const { category: item, depth } of orderedCategories()) {
    const prefix = '— '.repeat(depth);
    options += `<option value="${esc(item.name)}">${prefix}${esc(item.name)}</option>`;
  }
  parentEl.innerHTML = options;
  parentEl.value = current && state.categories.some((c) => c.name === current) ? current : '';
}

function focusCreateForm(parentName = '') {
  const nameEl = document.getElementById('catCreateName');
  const parentEl = document.getElementById('catCreateParent');
  if (parentEl) {
    parentEl.value = parentName || '';
    if (parentEl.value !== (parentName || '')) parentEl.value = '';
  }
  setCreateStatus('');
  if (nameEl) {
    nameEl.focus();
    nameEl.scrollIntoView({ block: 'nearest' });
  }
}

async function onCreateSubmit(e) {
  e.preventDefault();
  const nameEl = document.getElementById('catCreateName');
  const parentEl = document.getElementById('catCreateParent');
  const submitBtn = document.getElementById('catCreateSubmit');
  const name = nameEl.value.trim();
  const parent = parentEl.value || null;
  if (!name) {
    setCreateStatus('分类名称不能为空', 'invalid');
    nameEl.focus();
    return;
  }
  if (parent === name) {
    setCreateStatus('父分类不能是自己', 'invalid');
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = '添加中...';
  try {
    await api('/api/categories', {
      method: 'POST',
      body: JSON.stringify({ name, parentName: parent }),
      silent: true,
    });
    setCreateStatus('');
    nameEl.value = '';
    parentEl.value = '';
    toast(`分类 "${name}" 已创建`);
    await refreshAll();
    nameEl.focus();
  } catch (err) {
    setCreateStatus(`创建失败：${err.message}`, 'invalid');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = '添加分类';
  }
}

// ==================== 树形渲染 ====================

function renderTree() {
  const container = document.getElementById('categoryTree');
  const kw = keyword.trim().toLowerCase();
  renderParentOptions();

  // 构建父子关系
  const names = new Set(state.categories.map((c) => c.name));
  const childrenMap = new Map();
  const roots = [];
  for (const cat of state.categories) {
    const parentId = cat.parentId && names.has(cat.parentId) ? cat.parentId : '';
    if (!parentId) {
      roots.push(cat);
    } else {
      if (!childrenMap.has(parentId)) childrenMap.set(parentId, []);
      childrenMap.get(parentId).push(cat);
    }
  }
  const sortCats = (list) => list.slice().sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));

  // 搜索：命中节点及其祖先保持可见
  let visible = null;
  if (kw) {
    visible = new Set();
    const byName = new Map(state.categories.map((c) => [c.name, c]));
    const matched = state.categories.filter((c) =>
      (c.name || '').toLowerCase().includes(kw) ||
      (c.parentId || '').toLowerCase().includes(kw),
    );
    for (const cat of matched) {
      let cur = cat;
      const guard = new Set();
      while (cur && !guard.has(cur.name)) {
        guard.add(cur.name);
        visible.add(cur.name);
        cur = cur.parentId ? byName.get(cur.parentId) : null;
      }
    }
    if (!matched.length) {
      container.innerHTML = '<div class="empty">无匹配分类</div>';
      return;
    }
  }

  const countHtml = (name) => {
    const n = counts.get(name);
    return n === undefined ? '' : String(n);
  };

  const renderNode = (cat, depth) => {
    if (visible && !visible.has(cat.name)) return '';
    const children = sortCats(childrenMap.get(cat.name) || []);
    let html = `<li>
      <div class="cat-item" data-cat-name="${esc(cat.name)}" draggable="true">
        <span style="margin-right:8px">📁</span>
        <span class="cat-name">${esc(cat.name)}</span>
        <span class="cat-count" title="链接数">${countHtml(cat.name)}</span>
        <span class="cat-actions">
          <button class="btn btn-sm btn-default" type="button" data-action="add-child" title="添加子分类">添加子分类</button>
          <button class="btn btn-sm btn-default" type="button" data-action="rename" title="编辑">编辑</button>
          <button class="btn btn-sm btn-danger" type="button" data-action="delete" title="删除">删除</button>
        </span>
      </div>`;
    if (children.length) {
      html += '<ul class="cat-tree">' + children.map((c) => renderNode(c, depth + 1)).join('') + '</ul>';
    }
    html += '</li>';
    return html;
  };

  let html = '<ul class="cat-tree">';
  html += `<li>
    <div class="cat-item root-node" data-cat-name="__root__" draggable="false">
      <span style="margin-right:8px">🏠</span>
      <span class="cat-name">根目录</span>
      <span class="cat-count">${state.categories.length} 个分类</span>
    </div>`;
  const visibleRoots = sortCats(roots).filter((c) => !visible || visible.has(c.name));
  if (visibleRoots.length) {
    html += '<ul class="cat-tree">' + visibleRoots.map((c) => renderNode(c, 0)).join('') + '</ul>';
  } else if (!kw) {
    html += '<div class="empty">暂无分类，请在左侧添加分类</div>';
  }
  html += '</li></ul>';
  container.innerHTML = html;
}

// ==================== 事件 ====================

function onTreeClick(e) {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  e.stopPropagation();
  const item = btn.closest('.cat-item');
  const name = item?.dataset.catName;
  if (!name) return;
  handleAction(btn.dataset.action, name, btn);
}

function handleAction(action, name, anchor) {
  if (action === 'add-root') {
    focusCreateForm('');
  } else if (action === 'add-child') {
    focusCreateForm(name);
  } else if (action === 'rename') {
    const category = state.categories.find((c) => c.name === name);
    if (category) openCategoryModal({ mode: 'edit', category });
  } else if (action === 'delete') {
    openDeleteConfirm(name, anchor);
  }
}

function onTreeContextMenu(e) {
  const item = e.target.closest('.cat-item');
  if (!item) return;
  e.preventDefault();
  e.stopPropagation();
  const name = item.dataset.catName;
  if (!name) return;
  if (name === '__root__') {
    showCtxMenu('__root__', [
      { label: '➕ 添加根分类', action: 'add-root' },
    ], e.clientX, e.clientY);
  } else {
    ctxTarget = name;
    showCtxMenu(name, [
      { label: '➕ 添加子分类', action: 'add-child' },
      { label: '✏️ 编辑分类', action: 'rename' },
      { divider: true },
      { label: '🗑️ 删除', action: 'delete', danger: true },
    ], e.clientX, e.clientY);
  }
}

function showCtxMenu(target, items, x, y) {
  const menu = document.getElementById('ctxMenu');
  ctxTarget = target;
  menu.innerHTML = items.map((it) => it.divider
    ? '<div class="ctx-divider"></div>'
    : `<div class="ctx-menu-item ${it.danger ? 'danger' : ''}" data-ctx-action="${esc(it.action)}">${it.label}</div>`).join('');
  menu.style.display = 'block';
  const rect = menu.getBoundingClientRect();
  menu.style.left = Math.min(x, window.innerWidth - rect.width - 6) + 'px';
  menu.style.top = Math.min(y, window.innerHeight - rect.height - 6) + 'px';
}

function hideCtxMenu() {
  const menu = document.getElementById('ctxMenu');
  if (menu) menu.style.display = 'none';
}

// ==================== 拖拽 ====================

function clearDragClasses() {
  document.querySelectorAll('#categoryTree .cat-item').forEach((el) => {
    el.classList.remove('dragging', 'drag-over');
  });
}

function onDragStart(e) {
  const item = e.target.closest('.cat-item[draggable="true"]');
  if (!item) return;
  dragCatName = item.dataset.catName;
  item.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', dragCatName);
}

function onDragOver(e) {
  const item = e.target.closest('.cat-item');
  if (!item || !dragCatName) return;
  const targetName = item.dataset.catName;
  if (targetName === dragCatName) return;
  e.preventDefault();
  document.querySelectorAll('#categoryTree .drag-over').forEach((el) => {
    if (el !== item) el.classList.remove('drag-over');
  });
  item.classList.add('drag-over');
}

function onDragLeave(e) {
  const item = e.target.closest('.cat-item');
  if (item) item.classList.remove('drag-over');
}

function onDragEnd() {
  clearDragClasses();
  dragCatName = null;
}

async function onDrop(e) {
  e.preventDefault();
  const item = e.target.closest('.cat-item');
  const dragName = dragCatName;
  clearDragClasses();
  dragCatName = null;
  if (!item || !dragName) return;
  const targetName = item.dataset.catName;
  if (targetName === dragName) return;
  const newParent = targetName === '__root__' ? null : targetName;
  await moveCategory(dragName, newParent);
}

async function moveCategory(name, newParent) {
  if (newParent === name) return;
  if (newParent && collectDescendants(name).has(newParent)) {
    toast('不能移动到子分类下', 'error');
    return;
  }
  try {
    await api('/api/categories/' + encodeURIComponent(name) + '/move', {
      method: 'PATCH',
      body: JSON.stringify({ newParentName: newParent }),
    });
    toast(newParent === null ? '已移为一级分类' : '移动成功');
    await refreshAll();
  } catch (e) { /* api 已提示 */ }
}

// ==================== 新增 / 编辑弹窗 ====================

function openCategoryModal({ mode, parentName = null, category = null }) {
  const isEdit = mode === 'edit';
  const oldName = category?.name ?? null;
  const title = isEdit
    ? `编辑分类：${oldName}`
    : parentName
      ? `添加子分类（${parentName}）`
      : '添加分类';

  const exclude = category ? collectDescendants(category.name) : new Set();
  if (category) exclude.add(category.name);

  let parentOptions = '<option value="">根级</option>';
  for (const { category: item, depth } of orderedCategories()) {
    if (exclude.has(item.name)) continue;
    const prefix = '— '.repeat(depth);
    parentOptions += `<option value="${esc(item.name)}">${prefix}${esc(item.name)}</option>`;
  }
  if (category?.parentId && !state.categories.some((c) => c.name === category.parentId)) {
    parentOptions += `<option value="${esc(category.parentId)}">${esc(category.parentId)}（父分类已不存在）</option>`;
  }
  const selectedParent = category?.parentId || parentName || '';

  const body = `
    <div class="form-group">
      <label for="catModalName">分类名称</label>
      <input id="catModalName" type="text" value="${esc(category?.name || '')}" autocomplete="off">
    </div>
    <div class="form-group">
      <label for="catModalParent">父分类</label>
      <select id="catModalParent">${parentOptions}</select>
      <div class="form-help">选择「根级」表示顶级分类</div>
    </div>
    <div class="json-status" id="catModalStatus"></div>`;

  const footer = `
    <button class="btn btn-default" type="button" id="catModalCancel">取消</button>
    <button class="btn btn-primary" type="button" id="catModalSave">保存</button>`;

  showModal(title, body, footer);

  const nameEl = document.getElementById('catModalName');
  const parentEl = document.getElementById('catModalParent');
  const statusEl = document.getElementById('catModalStatus');
  const saveBtn = document.getElementById('catModalSave');
  parentEl.value = selectedParent;

  const setStatus = (msg, tone = '') => {
    statusEl.textContent = msg;
    statusEl.className = 'json-status' + (tone ? ` ${tone}` : '');
  };

  const save = async () => {
    const name = nameEl.value.trim();
    const parent = parentEl.value || null;
    if (!name) {
      setStatus('分类名称不能为空', 'invalid');
      nameEl.focus();
      return;
    }
    if (parent === name) {
      setStatus('父分类不能是自己', 'invalid');
      return;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = '保存中...';
    try {
      if (!isEdit) {
        await api('/api/categories', {
          method: 'POST',
          body: JSON.stringify({ name, parentName: parent }),
          silent: true,
        });
        closeModal();
        toast(`分类 "${name}" 已创建`);
        await refreshAll();
        return;
      }

      let currentName = oldName;
      let changed = false;
      if (name !== oldName) {
        await api('/api/categories/' + encodeURIComponent(oldName), {
          method: 'PUT',
          body: JSON.stringify({ newName: name }),
          silent: true,
        });
        currentName = name;
        changed = true;
      }

      const original = state.categories.find((c) => c.name === oldName);
      const originalParent = original?.parentId || null;
      if (parent !== originalParent) {
        try {
          await api('/api/categories/' + encodeURIComponent(currentName) + '/move', {
            method: 'PATCH',
            body: JSON.stringify({ newParentName: parent }),
            silent: true,
          });
          changed = true;
        } catch (e) {
          await refreshAll();
          setStatus(`移动失败：${e.message}`, 'invalid');
          return;
        }
      }

      closeModal();
      toast(changed ? '分类已更新' : '未做修改');
      await refreshAll();
    } catch (e) {
      setStatus(`${isEdit ? '保存' : '创建'}失败：${e.message}`, 'invalid');
    } finally {
      if (document.body.contains(saveBtn)) {
        saveBtn.disabled = false;
        saveBtn.textContent = '保存';
      }
    }
  };

  document.getElementById('catModalCancel').addEventListener('click', closeModal);
  saveBtn.addEventListener('click', save);
  nameEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); save(); }
  });
  nameEl.focus();
  nameEl.select();
}

// ==================== 删除确认 ====================

async function openDeleteConfirm(name, anchor) {
  const childCount = state.categories.filter((c) => c.parentId === name).length;
  let linkCount = null;
  try {
    const result = await api('/api/links?category=' + encodeURIComponent(name) + '&limit=1', { silent: true });
    linkCount = result.total ?? 0;
  } catch (e) { /* 未知 */ }

  const hasDeps = (linkCount ?? 0) > 0 || childCount > 0;
  const linkText = linkCount === null ? '未知' : String(linkCount);

  const depsHtml = hasDeps ? `
    <div class="confirm-popover-warn">
      <div>该分类下有 <strong>${esc(linkText)}</strong> 条链接、<strong>${childCount}</strong> 个子分类。</div>
      <div style="margin-top:4px">强制删除后，链接会保留旧分类名，需要手动调整；子分类会移到根级。</div>
    </div>` : '';

  const ok = await confirmPopover({
    anchor,
    title: '确认删除分类',
    message: `确定要删除分类 "<strong>${esc(name)}</strong>" 吗？${depsHtml}`,
    confirmText: '确认删除',
    checkboxLabel: hasDeps ? '我确认强制删除' : '',
    danger: true,
  });
  if (!ok) return;

  try {
    await api('/admin/categories/' + encodeURIComponent(name) + '?force=' + (hasDeps ? 'true' : 'false'), {
      method: 'DELETE',
      silent: true,
    });
    toast('分类已删除');
    await refreshAll();
  } catch (e) {
    toast(`删除失败：${e.message}`, 'error');
  }
}
