/**
 * 链接管理——树形视图
 * 懒加载分类/未分类/链接，支持拖拽调整链接分类和分类层级、右键菜单、统计
 */
import { api, loadAllLinks } from './api.js';
import { esc, toast, formatDate, showModal, closeModal, confirmPopover } from './ui.js';
import { state, refreshSharedState, orderedCategories, collectDescendants, getTagDisplayName } from './state.js';

export function createLinkTree(container, { onEditLink } = {}) {
  let root = null;
  const nodes = new Map();
  let selectedId = null;
  let draggedNode = null;
  let menuNode = null;
  const menu = document.getElementById('ctxMenu');

  // ==================== 数据构建 ====================

  const sortCats = (list) => list.slice().sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));

  function register(node) {
    nodes.set(node.id, node);
    return node;
  }

  function makeCategoryNode(cat) {
    return register({
      id: 'cat:' + cat.name,
      type: 'category',
      label: cat.name,
      data: cat,
      children: [],
      loaded: false,
      expanded: false,
    });
  }

  function makeLinkNode(link) {
    return register({
      id: 'link:' + link.url,
      type: 'link',
      label: link.title || link.url,
      data: link,
      children: [],
      loaded: true,
      expanded: false,
    });
  }

  function makeUncategorizedNode() {
    return register({
      id: '__uncategorized__',
      type: 'uncategorized',
      label: '未分类',
      data: null,
      children: [],
      loaded: false,
      expanded: false,
    });
  }

  async function buildRoot() {
    const totalRes = await api('/api/links?limit=1', { silent: true }).catch(() => ({ total: 0 }));
    nodes.clear();
    const names = new Set(state.categories.map((c) => c.name));
    const top = sortCats(state.categories.filter((c) => !c.parentId || !names.has(c.parentId)));
    const children = top.map(makeCategoryNode);
    children.push(makeUncategorizedNode());
    root = register({
      id: '__root__',
      type: 'root',
      label: '全部',
      data: null,
      children,
      loaded: true,
      expanded: true,
      count: totalRes.total ?? 0,
    });
  }

  async function loadChildren(node) {
    if (node.type === 'category') {
      const name = node.data.name;
      const subs = sortCats(state.categories.filter((c) => c.parentId === name));
      const subNodes = subs.map(makeCategoryNode);
      let links = [];
      try {
        links = await loadAllLinks({ category: name });
      } catch (e) {
        toast(`加载分类链接失败：${e.message}`, 'error');
      }
      node.children = [...subNodes, ...links.map(makeLinkNode)];
      node.count = links.length;
    } else if (node.type === 'uncategorized') {
      let links = [];
      try {
        links = (await loadAllLinks({})).filter((l) => !l.category);
      } catch (e) {
        toast(`加载未分类链接失败：${e.message}`, 'error');
      }
      node.children = links.map(makeLinkNode);
      node.count = links.length;
    }
    node.loaded = true;
  }

  // ==================== 渲染 ====================

  function renderNodeHtml(node, depth) {
    const isLink = node.type === 'link';
    const canDrag = node.type === 'link' || node.type === 'category';
    const toggle = isLink
      ? '<span class="tree-toggle"></span>'
      : `<span class="tree-toggle">${node.loading ? '…' : node.expanded ? '▾' : '▸'}</span>`;
    const icon = node.type === 'root' ? '🏠' : isLink ? '🔗' : '📁';

    let extra = '';
    if (isLink) {
      extra = `<span class="tree-url" title="${esc(node.data.url)}">${esc(node.data.url)}</span>`;
    } else if (node.count !== undefined) {
      extra = `<span class="tree-count">(${node.count})</span>`;
    }

    let html = `<div class="tree-node">
      <div class="tree-row${selectedId === node.id ? ' selected' : ''}" data-node-id="${esc(node.id)}" draggable="${canDrag ? 'true' : 'false'}" style="padding-left:${8 + depth * 18}px">
        ${toggle}
        <span class="tree-icon">${icon}</span>
        <span class="tree-label">${esc(node.label)}</span>
        ${extra}
      </div>`;

    if (!isLink && node.expanded) {
      if (node.loading) {
        html += `<div class="tree-loading" style="padding-left:${8 + (depth + 1) * 18}px">加载中...</div>`;
      } else if (node.loaded && node.children && node.children.length) {
        html += node.children.map((child) => renderNodeHtml(child, depth + 1)).join('');
      } else if (node.loaded) {
        html += `<div class="tree-loading" style="padding-left:${8 + (depth + 1) * 18}px">（空）</div>`;
      }
    }
    html += '</div>';
    return html;
  }

  function paint() {
    if (!root) {
      container.innerHTML = '<div class="empty">暂无数据</div>';
      return;
    }
    container.innerHTML = renderNodeHtml(root, 0);
  }

  async function render() {
    container.innerHTML = '<div class="tree-loading" style="padding:12px">加载中...</div>';
    try {
      await refreshSharedState();
      await buildRoot();
      paint();
    } catch (e) {
      container.innerHTML = `<div class="empty">加载失败：${esc(e.message)}</div>`;
    }
  }

  // ==================== 展开 / 折叠 ====================

  async function toggleNode(node) {
    if (node.type === 'link') return;
    if (node.type === 'root') {
      node.expanded = !node.expanded;
      paint();
      return;
    }
    if (node.expanded) {
      node.expanded = false;
      paint();
      return;
    }

    node.expanded = true;
    if (!node.loaded) {
      node.loading = true;
      paint();
      try {
        await loadChildren(node);
      } catch (e) {
        node.expanded = false;
      }
      node.loading = false;
    }
    paint();
  }

  async function expandAllNode(node) {
    if (node.type === 'link') return;
    if (node.type !== 'root') {
      node.expanded = true;
      if (!node.loaded) {
        node.loading = true;
        try {
          await loadChildren(node);
        } catch (e) {
          node.expanded = false;
        }
        node.loading = false;
      }
    }
    if (node.children) {
      for (const child of node.children) {
        await expandAllNode(child);
      }
    }
  }

  function collapseAllNode(node) {
    if (node.type === 'link') return;
    if (node.type !== 'root') node.expanded = false;
    if (node.children) node.children.forEach(collapseAllNode);
  }

  // ==================== 节点点击 / 右键 / 拖拽 ====================

  container.addEventListener('click', (e) => {
    const row = e.target.closest('.tree-row');
    if (!row) return;
    const node = nodes.get(row.dataset.nodeId);
    if (!node) return;

    if (e.target.closest('.tree-toggle')) {
      e.stopPropagation();
      toggleNode(node);
      return;
    }

    selectedId = node.id;
    if (node.type === 'link') {
      paint();
      window.open(node.data.url, '_blank', 'noopener');
    } else {
      toggleNode(node);
    }
  });

  container.addEventListener('contextmenu', (e) => {
    const row = e.target.closest('.tree-row');
    if (!row) return;
    const node = nodes.get(row.dataset.nodeId);
    if (!node) return;
    e.preventDefault();
    e.stopPropagation();
    showMenu(e.clientX, e.clientY, node);
  });

  function canDrop(drag, target) {
    if (!drag) return false;
    if (drag.type === 'link') {
      return target.type === 'category' || target.type === 'uncategorized';
    }
    if (drag.type === 'category') {
      if (target.type === 'uncategorized') return true;
      if (target.type !== 'category') return false;
      if (target.id === drag.id) return false;
      if (collectDescendants(drag.data.name).has(target.data.name)) return false;
      return true;
    }
    return false;
  }

  function clearDrag() {
    draggedNode = null;
    container.querySelectorAll('.tree-row').forEach((el) => el.classList.remove('dragging', 'drop-target'));
  }

  container.addEventListener('dragstart', (e) => {
    const row = e.target.closest('.tree-row[draggable="true"]');
    if (!row) return;
    const node = nodes.get(row.dataset.nodeId);
    if (!node || (node.type !== 'link' && node.type !== 'category')) {
      e.preventDefault();
      return;
    }
    draggedNode = node;
    row.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', node.id);
  });

  container.addEventListener('dragover', (e) => {
    const row = e.target.closest('.tree-row');
    if (!row || !draggedNode) return;
    const target = nodes.get(row.dataset.nodeId);
    if (!target || !canDrop(draggedNode, target)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    container.querySelectorAll('.tree-row.drop-target').forEach((el) => {
      if (el !== row) el.classList.remove('drop-target');
    });
    row.classList.add('drop-target');
  });

  container.addEventListener('dragleave', (e) => {
    const row = e.target.closest('.tree-row');
    if (row) row.classList.remove('drop-target');
  });

  container.addEventListener('dragend', clearDrag);

  container.addEventListener('drop', (e) => {
    const row = e.target.closest('.tree-row');
    const drag = draggedNode;
    clearDrag();
    if (!row || !drag) return;
    const target = nodes.get(row.dataset.nodeId);
    if (!target || !canDrop(drag, target)) return;
    e.preventDefault();
    handleDrop(drag, target);
  });

  async function handleDrop(drag, target) {
    if (drag.type === 'link') {
      const categoryName = target.type === 'category' ? target.data.name : '';
      try {
        await api('/api/links/' + encodeURIComponent(drag.data.url), {
          method: 'PUT',
          body: JSON.stringify({ category: categoryName }),
        });
        toast(`已将 "${drag.data.title || drag.data.url}" 移动到 ${categoryName || '未分类'}`);
        await render();
      } catch (e) { /* api 已提示 */ }
      return;
    }

    if (drag.type === 'category') {
      const newParent = target.type === 'category' ? target.data.name : null;
      try {
        await api('/api/categories/' + encodeURIComponent(drag.data.name) + '/move', {
          method: 'PATCH',
          body: JSON.stringify({ newParentName: newParent }),
        });
        toast(`已将分类 "${drag.data.name}" 移动到 ${newParent || '根级'}`);
        await render();
      } catch (e) { /* api 已提示 */ }
    }
  }

  // ==================== 右键菜单 ====================

  function getMenuItems(node) {
    if (node.type === 'root') {
      return [
        { label: '全部展开', icon: '📂', action: 'expandAll' },
        { label: '全部折叠', icon: '📁', action: 'collapseAll' },
        { divider: true },
        { label: '添加分类', icon: '➕', action: 'addCategory' },
        { label: '刷新', icon: '🔄', action: 'refresh' },
      ];
    }
    if (node.type === 'category') {
      return [
        { label: '展开/折叠', icon: node.expanded ? '📂' : '📁', action: 'toggle' },
        { label: '重命名', icon: '✏️', action: 'rename' },
        { label: '添加子分类', icon: '➕', action: 'addSub' },
        { divider: true },
        { label: '查看统计', icon: '📊', action: 'stats' },
        { divider: true },
        { label: '删除分类', icon: '🗑️', action: 'deleteCategory', danger: true },
      ];
    }
    if (node.type === 'uncategorized') {
      return [
        { label: '展开/折叠', icon: node.expanded ? '📂' : '📁', action: 'toggle' },
        { divider: true },
        { label: '刷新', icon: '🔄', action: 'refresh' },
      ];
    }
    return [
      { label: '在新标签页打开', icon: '🔗', action: 'open' },
      { label: '复制链接', icon: '📋', action: 'copyUrl' },
      { label: '复制标题', icon: '📋', action: 'copyTitle' },
      { divider: true },
      { label: '移动到分类...', icon: '📁', action: 'move' },
      { label: '编辑...', icon: '✏️', action: 'edit' },
      { divider: true },
      { label: '查看统计', icon: '📊', action: 'stats' },
      { divider: true },
      { label: '删除', icon: '🗑️', action: 'delete', danger: true },
    ];
  }

  function showMenu(x, y, node) {
    if (!menu) return;
    menuNode = node;
    const items = getMenuItems(node);
    menu.innerHTML = items.map((it) => it.divider
      ? '<div class="ctx-divider"></div>'
      : `<div class="ctx-menu-item ${it.danger ? 'danger' : ''}" data-tree-action="${esc(it.action)}"><span>${it.icon || ''}</span><span>${esc(it.label)}</span></div>`,
    ).join('');
    menu.style.display = 'block';
    const rect = menu.getBoundingClientRect();
    menu.style.left = Math.max(4, Math.min(x, window.innerWidth - rect.width - 6)) + 'px';
    menu.style.top = Math.max(4, Math.min(y, window.innerHeight - rect.height - 6)) + 'px';
  }

  function hideMenu() {
    if (menu) menu.style.display = 'none';
  }

  menu?.addEventListener('click', (e) => {
    const item = e.target.closest('.ctx-menu-item[data-tree-action]');
    if (!item) return;
    const action = item.dataset.treeAction;
    const node = menuNode;
    const anchorRect = item.getBoundingClientRect();
    hideMenu();
    if (node) handleMenuAction(action, node, anchorRect);
  });
  document.addEventListener('click', hideMenu);
  document.addEventListener('contextmenu', (e) => {
    if (!container.contains(e.target)) hideMenu();
  });

  async function handleMenuAction(action, node, anchor) {
    switch (action) {
      case 'expandAll':
        await expandAllNode(root);
        paint();
        break;
      case 'collapseAll':
        collapseAllNode(root);
        paint();
        break;
      case 'refresh':
        await render();
        break;
      case 'toggle':
        await toggleNode(node);
        break;
      case 'addCategory':
        openAddCategoryModal(null);
        break;
      case 'addSub':
        openAddCategoryModal(node.data.name);
        break;
      case 'rename':
        openRenameModal(node.data.name);
        break;
      case 'stats':
        await showStats(node);
        break;
      case 'deleteCategory':
        await deleteCategoryNode(node.data.name, anchor);
        break;
      case 'open':
        window.open(node.data.url, '_blank', 'noopener');
        break;
      case 'copyUrl':
        await copyText(node.data.url, '链接已复制');
        break;
      case 'copyTitle':
        await copyText(node.data.title || '', '标题已复制');
        break;
      case 'move':
        openMoveModal(node.data);
        break;
      case 'edit':
        if (typeof onEditLink === 'function') onEditLink(node.data);
        else toast('请在链接表格中编辑', 'info');
        break;
      case 'delete':
        await deleteLinkNode(node.data, anchor);
        break;
    }
  }

  async function copyText(text, okMsg) {
    try {
      await navigator.clipboard.writeText(text);
      toast(okMsg);
    } catch (e) {
      toast('复制失败，请检查剪贴板权限', 'error');
    }
  }

  // ==================== 分类操作 ====================

  function openAddCategoryModal(parentName) {
    const title = parentName ? `添加子分类（${parentName}）` : '添加分类';
    const body = `
      ${parentName ? `<div class="form-group"><label>父分类</label><div class="link-edit-url">${esc(parentName)}</div></div>` : ''}
      <div class="form-group">
        <label for="treeCatName">分类名称</label>
        <input id="treeCatName" type="text" autocomplete="off">
      </div>
      <div class="json-status" id="treeCatStatus"></div>`;
    const footer = `
      <button class="btn btn-default" type="button" id="treeCatCancel">取消</button>
      <button class="btn btn-primary" type="button" id="treeCatSave">保存</button>`;
    showModal(title, body, footer);

    const nameEl = document.getElementById('treeCatName');
    const statusEl = document.getElementById('treeCatStatus');
    const saveBtn = document.getElementById('treeCatSave');
    const save = async () => {
      const name = nameEl.value.trim();
      if (!name) {
        statusEl.textContent = '分类名称不能为空';
        statusEl.className = 'json-status invalid';
        nameEl.focus();
        return;
      }
      saveBtn.disabled = true;
      saveBtn.textContent = '保存中...';
      try {
        await api('/api/categories', {
          method: 'POST',
          body: JSON.stringify({ name, parentName: parentName || null }),
          silent: true,
        });
        closeModal();
        toast(`分类 "${name}" 已创建`);
        await render();
      } catch (e) {
        statusEl.textContent = `创建失败：${e.message}`;
        statusEl.className = 'json-status invalid';
        if (document.body.contains(saveBtn)) {
          saveBtn.disabled = false;
          saveBtn.textContent = '保存';
        }
      }
    };
    document.getElementById('treeCatCancel').addEventListener('click', closeModal);
    saveBtn.addEventListener('click', save);
    nameEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); save(); }
    });
    nameEl.focus();
  }

  function openRenameModal(oldName) {
    const body = `
      <div class="form-group">
        <label for="treeRenameInput">分类名称</label>
        <input id="treeRenameInput" type="text" value="${esc(oldName)}" autocomplete="off">
      </div>
      <div class="json-status" id="treeRenameStatus"></div>`;
    const footer = `
      <button class="btn btn-default" type="button" id="treeRenameCancel">取消</button>
      <button class="btn btn-primary" type="button" id="treeRenameSave">保存</button>`;
    showModal('重命名分类', body, footer);

    const nameEl = document.getElementById('treeRenameInput');
    const statusEl = document.getElementById('treeRenameStatus');
    const saveBtn = document.getElementById('treeRenameSave');
    const save = async () => {
      const newName = nameEl.value.trim();
      if (!newName) {
        statusEl.textContent = '分类名称不能为空';
        statusEl.className = 'json-status invalid';
        return;
      }
      if (newName === oldName) { closeModal(); return; }
      saveBtn.disabled = true;
      saveBtn.textContent = '保存中...';
      try {
        await api('/api/categories/' + encodeURIComponent(oldName), {
          method: 'PUT',
          body: JSON.stringify({ newName }),
          silent: true,
        });
        closeModal();
        toast(`分类已重命名为 "${newName}"`);
        await render();
      } catch (e) {
        statusEl.textContent = `重命名失败：${e.message}`;
        statusEl.className = 'json-status invalid';
        if (document.body.contains(saveBtn)) {
          saveBtn.disabled = false;
          saveBtn.textContent = '保存';
        }
      }
    };
    document.getElementById('treeRenameCancel').addEventListener('click', closeModal);
    saveBtn.addEventListener('click', save);
    nameEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); save(); }
    });
    nameEl.focus();
    nameEl.select();
  }

  async function deleteCategoryNode(name, anchor) {
    const childCount = state.categories.filter((c) => c.parentId === name).length;
    const ok = await confirmPopover({
      anchor,
      title: '删除分类',
      message: `确定要删除分类 "<strong>${esc(name)}</strong>" 吗？` +
        (childCount ? `<div class="confirm-popover-warn">该分类下还有 ${childCount} 个子分类，删除会失败；可到「分类」页强制删除。</div>` : ''),
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await api('/admin/categories/' + encodeURIComponent(name) + '?force=false', { method: 'DELETE', silent: true });
      toast('分类已删除');
      await render();
    } catch (e) {
      toast(`删除失败：${e.message}（可到「分类」页强制删除）`, 'error');
    }
  }

  // ==================== 链接操作 ====================

  function openMoveModal(link) {
    let options = '<option value="">无分类</option>';
    for (const { category, depth } of orderedCategories()) {
      const prefix = '— '.repeat(depth);
      options += `<option value="${esc(category.name)}"${category.name === link.category ? ' selected' : ''}>${prefix}${esc(category.name)}</option>`;
    }
    if (link.category && !state.categories.some((c) => c.name === link.category)) {
      options = `<option value="">无分类</option>` +
        `<option value="${esc(link.category)}" selected>${esc(link.category)}（分类已不存在）</option>` +
        options.replace('<option value="">无分类</option>', '');
    }

    const body = `
      <div class="form-group">
        <label>链接</label>
        <div class="link-edit-url">${esc(link.title || link.url)}<br>${esc(link.url)}</div>
      </div>
      <div class="form-group">
        <label for="treeMoveCategory">目标分类</label>
        <select id="treeMoveCategory">${options}</select>
      </div>
      <div class="json-status" id="treeMoveStatus"></div>`;
    const footer = `
      <button class="btn btn-default" type="button" id="treeMoveCancel">取消</button>
      <button class="btn btn-primary" type="button" id="treeMoveSave">确认移动</button>`;
    showModal('移动到分类', body, footer);

    const selectEl = document.getElementById('treeMoveCategory');
    const statusEl = document.getElementById('treeMoveStatus');
    const saveBtn = document.getElementById('treeMoveSave');
    document.getElementById('treeMoveCancel').addEventListener('click', closeModal);
    saveBtn.addEventListener('click', async () => {
      const category = selectEl.value;
      saveBtn.disabled = true;
      saveBtn.textContent = '移动中...';
      try {
        await api('/api/links/' + encodeURIComponent(link.url), {
          method: 'PUT',
          body: JSON.stringify({ category: category || '' }),
          silent: true,
        });
        closeModal();
        toast(`已移动到 ${category || '未分类'}`);
        await render();
      } catch (e) {
        statusEl.textContent = `移动失败：${e.message}`;
        statusEl.className = 'json-status invalid';
        if (document.body.contains(saveBtn)) {
          saveBtn.disabled = false;
          saveBtn.textContent = '确认移动';
        }
      }
    });
  }

  async function deleteLinkNode(link, anchor) {
    const ok = await confirmPopover({
      anchor,
      title: '删除链接',
      message: `确定要删除链接 "<strong>${esc(link.title || link.url)}</strong>" 吗？此操作不可恢复。`,
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await api('/api/links/' + encodeURIComponent(link.url), { method: 'DELETE', silent: true });
      toast('链接已删除');
      await render();
    } catch (e) {
      toast(`删除失败：${e.message}`, 'error');
    }
  }

  // ==================== 统计 ====================

  function statsRows(rows) {
    if (!rows.length) return '<div class="stats-empty">暂无数据</div>';
    return '<div class="stats-list">' + rows.map((r) =>
      `<div class="stats-row"><span class="stats-key" title="${esc(r.name)}">${esc(r.name)}</span><span class="stats-num">${r.count}</span></div>`,
    ).join('') + '</div>';
  }

  async function showStats(node) {
    let title = '统计信息';
    let content = '';

    if (node.type === 'root') {
      title = '全局统计';
      const [totalRes, links] = await Promise.all([
        api('/api/links?limit=1', { silent: true }).catch(() => ({ total: 0 })),
        loadAllLinks({}).catch(() => []),
      ]);
      const total = totalRes.total ?? links.length;
      const countMap = new Map();
      for (const l of links) {
        const key = l.category || '';
        countMap.set(key, (countMap.get(key) || 0) + 1);
      }
      const rows = state.categories.map((c) => ({ name: c.name, count: countMap.get(c.name) || 0 }));
      const un = countMap.get('') || 0;
      if (un > 0) rows.push({ name: '未分类', count: un });
      rows.sort((a, b) => b.count - a.count);
      content = `
        <div class="stats-grid">
          <div class="stats-item"><div class="stats-value">${total}</div><div class="stats-label">总链接数</div></div>
          <div class="stats-item"><div class="stats-value">${state.categories.length}</div><div class="stats-label">分类数</div></div>
        </div>
        <div class="stats-subtitle">分类分布</div>
        ${statsRows(rows)}`;
    } else if (node.type === 'category') {
      const name = node.data.name;
      title = `分类 "${name}" 统计`;
      const links = await loadAllLinks({ category: name }).catch(() => []);
      const siteMap = new Map();
      for (const l of links) {
        const site = l.page?.site || '未知';
        siteMap.set(site, (siteMap.get(site) || 0) + 1);
      }
      const rows = Array.from(siteMap.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([site, count]) => ({ name: site, count }));
      content = `
        <div class="stats-grid">
          <div class="stats-item"><div class="stats-value">${links.length}</div><div class="stats-label">链接数</div></div>
        </div>
        <div class="stats-subtitle">站点分布 (Top 10)</div>
        ${statsRows(rows)}`;
    } else if (node.type === 'link') {
      const link = node.data;
      title = '链接详情';
      const tags = (link.tags || []).length
        ? link.tags.map((t) => `<span class="tag tag-blue" title="${esc(t)}">${esc(getTagDisplayName(t))}</span>`).join('')
        : '<span class="muted-small">无</span>';
      const pageRows = link.page ? `
        <tr><th>站点</th><td><code class="parse-value">${esc(link.page.site || '-')}</code></td></tr>
        <tr><th>路由</th><td><code class="parse-value">${esc(link.page.route || '-')}</code></td></tr>
        <tr><th>HyperId</th><td><code class="parse-value">${esc(link.page.hyperId || '-')}</code></td></tr>` : '';
      content = `
        <table class="kv-table"><tbody>
          <tr><th>标题</th><td>${esc(link.title || '-')}</td></tr>
          <tr><th>URL</th><td><a href="${esc(link.url)}" target="_blank" rel="noopener noreferrer">${esc(link.url)}</a></td></tr>
          <tr><th>分类</th><td>${esc(link.category || '未分类')}</td></tr>
          <tr><th>创建时间</th><td>${esc(formatDate(link.createdAt))}</td></tr>
          <tr><th>标签</th><td>${tags}</td></tr>
          ${pageRows}
        </tbody></table>`;
    }

    showModal(title, content, '<button class="btn btn-default" type="button" id="treeStatsClose">关闭</button>');
    document.getElementById('treeStatsClose')?.addEventListener('click', closeModal);
  }

  return { render };
}
