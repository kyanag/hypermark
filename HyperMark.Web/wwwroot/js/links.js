/**
 * 链接管理：左侧筛选、服务端分页、统一编辑弹窗、扩展数据、批量操作、树形视图切换
 */
import { api, mapLimit } from './api.js';
import { esc, toast, getTagColorClass, formatDateTime, showModal, closeModal, confirmPopover } from './ui.js';
import { state, refreshSharedState, orderedCategories, getTagDisplayName } from './state.js';
import { createLinkTree } from './link-tree.js';

const PAGE_SIZE = 20;

let currentPage = 1;
let totalLinks = 0;
let currentLinks = [];
const selectedUrls = new Set();
const filter = { q: '', category: '', site: '', route: '', tags: new Set() };
const routesCache = new Map();      // site -> [{ name, title }]
const routeTitleCache = new Map();  // site -> Map<routeName, routeTitle>
let currentView = 'table';
let loadSeq = 0;
let initialized = false;
let searchTimer = null;
let tree = null;

const els = {};

export function init() {
  if (initialized) return;
  initialized = true;

  [
    'linksTbody', 'selectAllLinks', 'pagination', 'batchBar', 'selectedCount', 'selectedScope',
    'filterPanel', 'tableView', 'treeView', 'treeContainer',
    'filterKeyword', 'filterCategoryTree', 'filterSiteTags', 'filterRouteSection', 'filterRouteTags', 'filterTagsGroup',
  ].forEach((id) => { els[id] = document.getElementById(id); });
  els.tbody = els.linksTbody;

  // 关键字（防抖）
  els.filterKeyword.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      filter.q = els.filterKeyword.value.trim();
      resetAndReload();
    }, 300);
  });

  // 分类筛选
  els.filterCategoryTree.addEventListener('click', (e) => {
    const item = e.target.closest('.filter-cat-item');
    if (!item) return;
    const value = item.dataset.cat || '';
    filter.category = value && filter.category === value ? '' : value;
    renderCategoryFilter();
    resetAndReload();
  });

  // 站点筛选
  els.filterSiteTags.addEventListener('click', async (e) => {
    const tag = e.target.closest('.filter-tag');
    if (!tag) return;
    const site = tag.dataset.site || '';
    filter.site = site && filter.site === site ? '' : site;
    filter.route = '';
    renderSiteFilter();
    await loadRoutes();
    renderRouteFilter();
    resetAndReload();
  });

  // 路由筛选
  els.filterRouteTags.addEventListener('click', (e) => {
    const tag = e.target.closest('.filter-tag');
    if (!tag) return;
    const route = tag.dataset.route || '';
    filter.route = route && filter.route === route ? '' : route;
    renderRouteFilter();
    resetAndReload();
  });

  // 标签筛选（多选）
  els.filterTagsGroup.addEventListener('click', (e) => {
    const tag = e.target.closest('.filter-tag');
    if (!tag) return;
    const name = tag.dataset.tag || '';
    if (!name) return;
    if (filter.tags.has(name)) filter.tags.delete(name);
    else filter.tags.add(name);
    renderTagFilter();
    resetAndReload();
  });

  // 表格：勾选
  els.tbody.addEventListener('change', (e) => {
    const cb = e.target.closest('.link-checkbox');
    if (!cb) return;
    const url = cb.dataset.url || '';
    if (cb.checked) selectedUrls.add(url);
    else selectedUrls.delete(url);
    updateSelectionUI();
  });

  // 表格：行操作
  els.tbody.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const url = btn.dataset.url;
    const action = btn.dataset.action;
    const link = currentLinks.find((l) => l.url === url) || { url, title: '', tags: [] };
    if (action === 'edit') openEditLinkModal(link);
    else if (action === 'values') openValuesModal(link);
    else if (action === 'parse') parseSingleLink(url);
    else if (action === 'delete') deleteLink(url, btn);
  });

  // 全选当前页
  els.selectAllLinks.addEventListener('change', () => {
    if (els.selectAllLinks.checked) currentLinks.forEach((l) => selectedUrls.add(l.url));
    else currentLinks.forEach((l) => selectedUrls.delete(l.url));
    updateSelectionUI();
    renderTable();
  });

  // 批量操作
  document.getElementById('batchDeleteBtn').addEventListener('click', (e) => batchDelete(e.currentTarget));
  document.getElementById('batchMoveBtn').addEventListener('click', () => {
    if (!selectedUrls.size) return;
    openMoveModal([...selectedUrls], { batch: true });
  });
  document.getElementById('batchParseBtn').addEventListener('click', batchParseSelected);
  document.getElementById('clearSelectionBtn').addEventListener('click', () => {
    selectedUrls.clear();
    updateSelectionUI();
    renderTable();
  });
  document.getElementById('parseLinksBtn').addEventListener('click', batchParseLinks);

  // 分页
  els.pagination.addEventListener('click', (e) => {
    const btn = e.target.closest('.page-btn[data-page]');
    if (!btn || btn.disabled) return;
    const page = Number(btn.dataset.page);
    if (!page || page === currentPage) return;
    currentPage = page;
    loadLinks();
  });

  // 视图切换
  document.getElementById('viewTableBtn').addEventListener('click', () => switchView('table'));
  document.getElementById('viewTreeBtn').addEventListener('click', () => switchView('tree'));
  document.getElementById('treeRefreshBtn').addEventListener('click', () => tree?.render());

  // 树形视图
  tree = createLinkTree(els.treeContainer, {
    onEditLink: (link) => openEditLinkModal(link),
  });

  document.addEventListener('hypermark:links-changed', () => {
    if (currentView === 'table') loadLinks();
  });
}

export async function enter() {
  routesCache.clear();
  routeTitleCache.clear();
  await refreshSharedState();
  validateFilterState();
  await renderAllFilters();
  if (currentView === 'tree') {
    await tree.render();
  } else {
    await loadLinks();
  }
}

function validateFilterState() {
  if (filter.category && !state.categories.some((c) => c.name === filter.category)) {
    filter.category = '';
  }
  if (filter.site && !state.sites.some((s) => s.name === filter.site)) {
    filter.site = '';
    filter.route = '';
  }
  for (const t of [...filter.tags]) {
    if (!state.tags.some((tag) => tag.name === t)) filter.tags.delete(t);
  }
}

// ==================== 筛选面板 ====================

async function renderAllFilters() {
  renderCategoryFilter();
  renderSiteFilter();
  renderTagFilter();
  await loadRoutes();
  renderRouteFilter();
  els.filterKeyword.value = filter.q;
}

function renderCategoryFilter() {
  let html = `<div class="filter-cat-item ${!filter.category ? 'active' : ''}" data-cat="">全部分类</div>`;
  for (const { category, depth } of orderedCategories()) {
    const active = filter.category === category.name ? ' active' : '';
    html += `<div class="filter-cat-item${active}" data-cat="${esc(category.name)}" style="padding-left:${8 + depth * 14}px" title="${esc(category.name)}">${esc(category.name)}</div>`;
  }
  els.filterCategoryTree.innerHTML = html;
}

function renderSiteFilter() {
  let html = `<span class="filter-tag ${!filter.site ? 'active' : ''}" data-site="">全部</span>`;
  for (const site of state.sites) {
    const active = filter.site === site.name ? ' active' : '';
    html += `<span class="filter-tag${active}" data-site="${esc(site.name)}" title="${esc(site.title || site.name)}">${esc(site.title || site.name)}</span>`;
  }
  els.filterSiteTags.innerHTML = html;
}

function renderTagFilter() {
  if (!state.tags.length) {
    els.filterTagsGroup.innerHTML = '<span class="muted-small">暂无标签</span>';
    return;
  }
  els.filterTagsGroup.innerHTML = state.tags.map((tag) => {
    const active = filter.tags.has(tag.name) ? ' active' : '';
    return `<span class="filter-tag${active}" data-tag="${esc(tag.name)}" title="${esc(tag.title || tag.name)}">${esc(tag.title || tag.name)}</span>`;
  }).join('');
}

async function loadRoutes() {
  const site = filter.site;
  if (!site) {
    filter.route = '';
    els.filterRouteSection.style.display = 'none';
    els.filterRouteTags.innerHTML = '';
    return;
  }
  if (!routesCache.has(site)) {
    try {
      const siteData = await api('/api/sites/' + encodeURIComponent(site), { silent: true });
      const routes = (siteData.routes || []).map((r) => ({ name: r.name, title: r.title || r.name }));
      routesCache.set(site, routes);
      routeTitleCache.set(site, new Map(routes.map((r) => [r.name, r.title])));
    } catch (e) {
      routesCache.set(site, []);
      routeTitleCache.set(site, new Map());
    }
  }
  const routes = routesCache.get(site) || [];
  if (filter.route && !routes.some((r) => r.name === filter.route)) filter.route = '';
}

function renderRouteFilter() {
  const routes = filter.site ? (routesCache.get(filter.site) || []) : [];
  if (!filter.site || !routes.length) {
    els.filterRouteSection.style.display = 'none';
    els.filterRouteTags.innerHTML = '';
    return;
  }
  els.filterRouteSection.style.display = '';
  let html = `<span class="filter-tag ${!filter.route ? 'active' : ''}" data-route="">全部</span>`;
  for (const route of routes) {
    const active = filter.route === route.name ? ' active' : '';
    html += `<span class="filter-tag${active}" data-route="${esc(route.name)}" title="${esc(route.title)}">${esc(route.title)}</span>`;
  }
  els.filterRouteTags.innerHTML = html;
}

function resetAndReload() {
  currentPage = 1;
  selectedUrls.clear();
  updateSelectionUI();
  if (currentView === 'table') loadLinks();
}

// ==================== 表格 ====================

async function ensureSiteRoutes(links) {
  const names = new Set();
  for (const l of links) {
    const s = l.page?.site;
    // 'other' 是后端未匹配站点时的占位值，不存在对应的站点定义
    if (s && s !== 'other' && !routesCache.has(s)) names.add(s);
  }
  if (!names.size) return;
  await Promise.all([...names].map(async (s) => {
    try {
      const siteData = await api('/api/sites/' + encodeURIComponent(s), { silent: true });
      const routes = (siteData.routes || []).map((r) => ({ name: r.name, title: r.title || r.name }));
      routesCache.set(s, routes);
      routeTitleCache.set(s, new Map(routes.map((r) => [r.name, r.title])));
    } catch (e) {
      routesCache.set(s, []);
      routeTitleCache.set(s, new Map());
    }
  }));
}

function getSiteLabel(siteName) {
  const site = state.sites.find((s) => s.name === siteName);
  return site ? (site.title || site.name) : siteName;
}

function getRouteLabel(siteName, routeName) {
  const map = routeTitleCache.get(siteName);
  return (map && map.get(routeName)) || routeName;
}

function hasActiveFilter() {
  return !!(filter.q || filter.category || filter.site || filter.route || filter.tags.size);
}

async function loadLinks() {
  const seq = ++loadSeq;
  const qs = new URLSearchParams({
    limit: String(PAGE_SIZE),
    offset: String((currentPage - 1) * PAGE_SIZE),
  });
  if (filter.q) qs.set('q', filter.q);
  if (filter.category) qs.set('category', filter.category);
  if (filter.site) qs.set('site', filter.site);
  if (filter.route) qs.set('route', filter.route);
  filter.tags.forEach((t) => qs.append('tags', t));

  els.tbody.innerHTML = '<tr><td colspan="6"><div class="empty">加载中...</div></td></tr>';
  try {
    const result = await api('/api/links?' + qs.toString(), { silent: true });
    if (seq !== loadSeq) return;

    currentLinks = result.data || [];
    totalLinks = result.total || 0;
    const totalPages = Math.max(1, Math.ceil(totalLinks / PAGE_SIZE));
    if (currentPage > totalPages) {
      currentPage = totalPages;
      return loadLinks();
    }

    await ensureSiteRoutes(currentLinks);
    if (seq !== loadSeq) return;

    renderTable();
    renderPagination();
    updateSelectionUI();
  } catch (e) {
    if (seq !== loadSeq) return;
    currentLinks = [];
    totalLinks = 0;
    els.tbody.innerHTML = `<tr><td colspan="6"><div class="empty">加载失败：${esc(e.message)}</div></td></tr>`;
    renderPagination();
    updateSelectionUI();
  }
}

function renderTable() {
  if (!currentLinks.length) {
    els.tbody.innerHTML = `<tr><td colspan="6"><div class="empty">${hasActiveFilter() ? '没有符合条件的链接' : '暂无链接'}</div></td></tr>`;
    return;
  }

  els.tbody.innerHTML = currentLinks.map((link) => {
    const time = formatDateTime(link.createdAt);
    const tagsHtml = (link.tags || []).length
      ? link.tags.map((t) => `<span class="tag ${getTagColorClass(t)}" title="${esc(t)}">${esc(getTagDisplayName(t))}</span>`).join('')
      : '<span class="muted-small">-</span>';
    const page = link.page || {};
    let siteRoute = '<span class="muted-small">-</span>';
    if (page.site && page.site !== 'other') {
      const siteLabel = getSiteLabel(page.site);
      const routeLabel = page.route ? '-' + getRouteLabel(page.site, page.route) : '';
      siteRoute = `${esc(siteLabel)}${esc(routeLabel)}`;
    }
    const title = link.title || link.url || '-';
    const titleCell = `
      <a class="link-title" href="${esc(link.url)}" target="_blank" rel="noopener noreferrer" title="${esc(title)}">${esc(title)}</a>
      <div class="link-url" title="${esc(link.url)}">${esc(link.url)}</div>
      ${page.hyperId ? `<div class="hyperid" title="HyperId: ${esc(page.hyperId)}">HyperId: ${esc(page.hyperId)}</div>` : ''}`;
    const checked = selectedUrls.has(link.url) ? ' checked' : '';
    const timeText = `${time.date}${time.time ? ' ' + time.time : ''}`;

    return `<tr>
      <td class="col-check"><input type="checkbox" class="link-checkbox" data-url="${esc(link.url)}"${checked}></td>
      <td class="col-title-cell">${titleCell}</td>
      <td>${esc(link.category || '-')}</td>
      <td class="site-time-cell">
        <div class="site-route">${siteRoute}</div>
        <div class="time-inline">${esc(timeText)}</div>
      </td>
      <td class="tag-cell">${tagsHtml}</td>
      <td class="actions">
        <button class="btn btn-sm btn-default" type="button" data-action="edit" data-url="${esc(link.url)}" title="编辑标题、分类、标签">编辑</button>
        <button class="btn btn-sm btn-default" type="button" data-action="values" data-url="${esc(link.url)}" title="编辑扩展数据">数据</button>
        <button class="btn btn-sm btn-default" type="button" data-action="parse" data-url="${esc(link.url)}" title="重新解析">解析</button>
        <button class="btn btn-sm btn-danger" type="button" data-action="delete" data-url="${esc(link.url)}" title="删除链接">删除</button>
      </td>
    </tr>`;
  }).join('');
}

function renderPagination() {
  const totalPages = Math.ceil(totalLinks / PAGE_SIZE);
  if (totalPages <= 1) {
    els.pagination.innerHTML = totalLinks > 0
      ? `<div class="pagination"><span class="muted-small">共 ${totalLinks} 条</span></div>`
      : '';
    return;
  }

  let html = '<div class="pagination">';
  html += `<button class="page-btn" type="button" data-page="${currentPage - 1}" ${currentPage === 1 ? 'disabled' : ''}>上一页</button>`;
  for (let i = 1; i <= totalPages; i++) {
    if (i === 1 || i === totalPages || (i >= currentPage - 2 && i <= currentPage + 2)) {
      html += `<button class="page-btn${i === currentPage ? ' active' : ''}" type="button" data-page="${i}">${i}</button>`;
    } else if (i === currentPage - 3 || i === currentPage + 3) {
      html += '<span class="page-ellipsis">…</span>';
    }
  }
  html += `<button class="page-btn" type="button" data-page="${currentPage + 1}" ${currentPage === totalPages ? 'disabled' : ''}>下一页</button>`;
  html += `<span class="muted-small" style="margin-left:8px">共 ${totalLinks} 条</span>`;
  html += '</div>';
  els.pagination.innerHTML = html;
}

// ==================== 选择与批量操作 ====================

function updateSelectionUI() {
  const count = selectedUrls.size;
  els.batchBar.style.display = currentView === 'table' && count > 0 ? 'flex' : 'none';
  els.selectedCount.textContent = String(count);

  const currentSet = new Set(currentLinks.map((l) => l.url));
  const hidden = [...selectedUrls].filter((u) => !currentSet.has(u)).length;
  els.selectedScope.textContent = hidden > 0 ? `（含其他页 ${hidden} 项）` : '';

  const allChecked = currentLinks.length > 0 && currentLinks.every((l) => selectedUrls.has(l.url));
  const someChecked = currentLinks.some((l) => selectedUrls.has(l.url));
  els.selectAllLinks.checked = allChecked;
  els.selectAllLinks.indeterminate = !allChecked && someChecked;
}

function clearSelection() {
  selectedUrls.clear();
  updateSelectionUI();
}

async function batchDelete(anchor) {
  const urls = [...selectedUrls];
  if (!urls.length) return;
  const ok = await confirmPopover({
    anchor,
    title: '确认删除',
    message: `确定要删除选中的 <strong>${urls.length}</strong> 个链接吗？此操作不可恢复。`,
    confirmText: '确认删除',
    danger: true,
  });
  if (!ok) return;

  const results = await mapLimit(urls, 4, (url) =>
    api('/api/links/' + encodeURIComponent(url), { method: 'DELETE', silent: true }),
  );
  const successCount = results.filter((r) => r && r.success !== false).length;
  const failedCount = results.length - successCount;
  toast(
    failedCount > 0
      ? `删除完成：成功 ${successCount} 个，失败 ${failedCount} 个`
      : `成功删除 ${successCount} 个链接`,
    failedCount > 0 ? 'error' : 'success',
  );
  clearSelection();
  await loadLinks();
}

async function batchParseSelected() {
  const urls = [...selectedUrls];
  if (!urls.length) return;
  try {
    const result = await api('/api/parse/batch', {
      method: 'POST',
      body: JSON.stringify({ urls }),
    });
    toast(`解析完成：成功 ${result.success}，失败 ${result.fail}`);
    await loadLinks();
  } catch (e) { /* api 已提示 */ }
}

async function batchParseLinks(e) {
  const selected = [...selectedUrls];
  let body = { urls: selected };
  if (selected.length === 0) {
    const ok = await confirmPopover({
      anchor: e?.currentTarget,
      title: '批量解析',
      message: '未选中任何链接，将批量解析全部链接，是否继续？',
      confirmText: '继续',
      danger: false,
    });
    if (!ok) return;
    body = {};
  }
  try {
    const result = await api('/api/parse/batch', { method: 'POST', body: JSON.stringify(body) });
    toast(`解析完成：成功 ${result.success}，失败 ${result.fail}`);
    if (currentView === 'tree') await tree.render();
    else await loadLinks();
  } catch (e) { /* api 已提示 */ }
}

// ==================== 删除 / 解析 ====================

async function deleteLink(url, anchor) {
  const ok = await confirmPopover({
    anchor,
    title: '删除链接',
    message: '确定删除该链接吗？此操作不可恢复。',
    confirmText: '确认删除',
    danger: true,
  });
  if (!ok) return;
  try {
    await api('/api/links/' + encodeURIComponent(url), { method: 'DELETE' });
    toast('删除成功');
    selectedUrls.delete(url);
    updateSelectionUI();
    await loadLinks();
  } catch (e) { /* api 已提示 */ }
}

async function parseSingleLink(url) {
  try {
    const result = await api('/api/parse/batch', {
      method: 'POST',
      body: JSON.stringify({ urls: [url] }),
    });
    if (result.success > 0) toast('解析成功');
    else toast('未匹配到站点路由规则', 'info');
    await loadLinks();
  } catch (e) {
    toast('解析请求失败，请检查服务是否运行', 'error');
  }
}

// ==================== 编辑链接 ====================

function describePage(link) {
  const page = link.page || {};
  const meta = [];
  if (page.site) {
    const site = state.sites.find((s) => s.name === page.site);
    meta.push(`站点：${site ? (site.title || site.name) : page.site}`);
  }
  if (page.route) meta.push(`路由：${getRouteLabel(page.site, page.route)}`);
  if (page.hyperId) meta.push(`HyperId：${page.hyperId}`);
  return meta.join(' · ');
}

function openEditLinkModal(link) {
  let catOpts = '<option value="">无分类</option>';
  for (const { category, depth } of orderedCategories()) {
    const selected = category.name === link.category ? ' selected' : '';
    catOpts += `<option value="${esc(category.name)}"${selected}>${'— '.repeat(depth)}${esc(category.name)}</option>`;
  }
  if (link.category && !state.categories.some((c) => c.name === link.category)) {
    catOpts += `<option value="${esc(link.category)}" selected>${esc(link.category)}（分类已不存在）</option>`;
  }

  const tagList = state.tags.map((t) => `<option value="${esc(t.name)}">${esc(t.title || t.name)}</option>`).join('');

  const body = `
    <div class="form-group">
      <label>URL</label>
      <div class="link-edit-url">${esc(link.url)}</div>
    </div>
    <div class="form-group">
      <label for="linkEditTitle">标题</label>
      <input id="linkEditTitle" type="text" value="${esc(link.title || '')}" autocomplete="off">
    </div>
    <div class="form-group">
      <label for="linkEditCategory">分类</label>
      <select id="linkEditCategory">${catOpts}</select>
    </div>
    <div class="form-group">
      <label for="linkEditTags">标签</label>
      <input id="linkEditTags" type="text" list="linkTagSuggestions" value="${esc((link.tags || []).join(', '))}" placeholder="用逗号分隔，例如：前端, 工具" autocomplete="off">
      <datalist id="linkTagSuggestions">${tagList}</datalist>
      <div class="form-help">用逗号分隔，留空表示清空标签；不存在的标签会自动创建</div>
    </div>
    <div class="meta-line" id="linkEditMeta">${esc(describePage(link))}</div>
    <div class="json-status" id="linkEditStatus"></div>`;

  const footer = `
    <button class="btn btn-default" type="button" id="linkEditCancel">取消</button>
    <button class="btn btn-primary" type="button" id="linkEditSave">保存</button>`;

  showModal('编辑链接', body, footer);

  const url = link.url;
  const titleEl = document.getElementById('linkEditTitle');
  const categoryEl = document.getElementById('linkEditCategory');
  const tagsEl = document.getElementById('linkEditTags');
  const statusEl = document.getElementById('linkEditStatus');
  const saveBtn = document.getElementById('linkEditSave');
  categoryEl.value = link.category || '';

  const setStatus = (msg, tone = '') => {
    statusEl.textContent = msg;
    statusEl.className = 'json-status' + (tone ? ` ${tone}` : '');
  };

  const save = async () => {
    const title = titleEl.value.trim();
    if (!title) {
      setStatus('标题不能为空', 'invalid');
      titleEl.focus();
      return;
    }
    const category = categoryEl.value;
    const tags = [...new Set(
      tagsEl.value.split(/[,，]/).map((t) => t.trim()).filter(Boolean),
    )];

    saveBtn.disabled = true;
    saveBtn.textContent = '保存中...';
    try {
      await api('/api/links/' + encodeURIComponent(url), {
        method: 'PUT',
        body: JSON.stringify({ title, category, tags }),
        silent: true,
      });
      closeModal();
      toast('链接已更新');
      await refreshSharedState();
      await refreshFilterControls();
      if (currentView === 'tree') await tree.render();
      else await loadLinks();
    } catch (e) {
      setStatus(`保存失败：${e.message}`, 'invalid');
      if (document.body.contains(saveBtn)) {
        saveBtn.disabled = false;
        saveBtn.textContent = '保存';
      }
    }
  };

  document.getElementById('linkEditCancel').addEventListener('click', closeModal);
  saveBtn.addEventListener('click', save);
  titleEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); save(); }
  });
  titleEl.focus();
  titleEl.select();
}

async function refreshFilterControls() {
  renderCategoryFilter();
  renderSiteFilter();
  renderTagFilter();
  await loadRoutes();
  renderRouteFilter();
}

// ==================== 扩展数据 ====================

function openValuesModal(link) {
  const values = link.values || null;
  const jsonStr = values ? JSON.stringify(values, null, 2) : '';

  const body = `
    <div class="form-group">
      <label>URL</label>
      <div class="link-edit-url">${esc(link.url)}</div>
    </div>
    <div class="form-group">
      <label for="editValuesJson">扩展数据（JSON 对象）</label>
      <textarea id="editValuesJson" class="json-editor" style="min-height:200px" spellcheck="false" placeholder='{"key": "value", ...}'>${esc(jsonStr)}</textarea>
      <div class="form-help">留空保存会清空扩展数据</div>
    </div>
    <div class="json-status" id="editValuesStatus"></div>`;

  const footer = `
    <button class="btn btn-default" type="button" id="editValuesCancel">取消</button>
    <button class="btn btn-danger" type="button" id="editValuesClear">清空</button>
    <button class="btn btn-primary" type="button" id="editValuesSave">保存</button>`;

  showModal('编辑扩展数据', body, footer);

  const textarea = document.getElementById('editValuesJson');
  const statusEl = document.getElementById('editValuesStatus');
  const setStatus = (msg, tone = '') => {
    statusEl.textContent = msg;
    statusEl.className = 'json-status' + (tone ? ` ${tone}` : '');
  };

  const saveValues = async (values, successMsg) => {
    try {
      await api('/api/links/' + encodeURIComponent(link.url), {
        method: 'PUT',
        body: JSON.stringify({ values }),
        silent: true,
      });
      closeModal();
      toast(successMsg);
      await loadLinks();
    } catch (e) {
      setStatus(`保存失败：${e.message}`, 'invalid');
    }
  };

  document.getElementById('editValuesCancel').addEventListener('click', closeModal);
  document.getElementById('editValuesSave').addEventListener('click', async () => {
    const raw = textarea.value.trim();
    let values = {};
    if (raw) {
      try {
        values = JSON.parse(raw);
      } catch (e) {
        setStatus(`JSON 格式错误：${e.message}`, 'invalid');
        return;
      }
      if (typeof values !== 'object' || values === null || Array.isArray(values)) {
        setStatus('请输入 JSON 对象（如 {"key": "value"}）', 'invalid');
        return;
      }
    }
    await saveValues(values, raw ? '扩展数据保存成功' : '扩展数据已清空');
  });
  document.getElementById('editValuesClear').addEventListener('click', async (e) => {
    const ok = await confirmPopover({
      anchor: e.currentTarget,
      title: '清空扩展数据',
      message: '确定清空该链接的扩展数据吗？',
      confirmText: '清空',
      danger: true,
    });
    if (!ok) return;
    await saveValues({}, '扩展数据已清空');
  });
}

// ==================== 移动链接（单条 / 批量） ====================

function openMoveModal(urls, { batch = false } = {}) {
  let preselect = '';
  if (urls.length === 1) {
    const link = currentLinks.find((l) => l.url === urls[0]);
    preselect = link?.category || '';
  }

  let options = '<option value="">无分类</option>';
  for (const { category, depth } of orderedCategories()) {
    const selected = batch && urls.length === 1 && category.name === preselect ? ' selected' : '';
    options += `<option value="${esc(category.name)}"${selected}>${'— '.repeat(depth)}${esc(category.name)}</option>`;
  }
  if (!batch && preselect && !state.categories.some((c) => c.name === preselect)) {
    options += `<option value="${esc(preselect)}" selected>${esc(preselect)}（分类已不存在）</option>`;
  }

  const title = batch ? '批量移动到分类' : '移动链接';
  const intro = batch
    ? `<p class="confirm-msg" style="margin-bottom:12px">将选中的 <strong>${urls.length}</strong> 个链接移动到指定分类</p>`
    : `<div class="form-group"><label>链接</label><div class="link-edit-url">${esc(urls[0])}</div></div>`;

  const body = `
    ${intro}
    <div class="form-group">
      <label for="moveCategorySelect">目标分类</label>
      <select id="moveCategorySelect">${options}</select>
    </div>
    <div class="json-status" id="moveStatus"></div>`;

  const footer = `
    <button class="btn btn-default" type="button" id="moveCancel">取消</button>
    <button class="btn btn-primary" type="button" id="moveConfirm">确认移动</button>`;

  showModal(title, body, footer);

  const selectEl = document.getElementById('moveCategorySelect');
  const statusEl = document.getElementById('moveStatus');
  const confirmBtn = document.getElementById('moveConfirm');
  if (!batch) selectEl.value = preselect;

  document.getElementById('moveCancel').addEventListener('click', closeModal);
  confirmBtn.addEventListener('click', async () => {
    const category = selectEl.value;
    confirmBtn.disabled = true;
    confirmBtn.textContent = '移动中...';
    const results = await mapLimit(urls, 4, (url) =>
      api('/api/links/' + encodeURIComponent(url), {
        method: 'PUT',
        body: JSON.stringify({ category: category || '' }),
        silent: true,
      }),
    );
    const successCount = results.filter((r) => r && r.success !== false).length;
    const failedCount = results.length - successCount;

    if (failedCount > 0) {
      if (document.body.contains(confirmBtn)) {
        confirmBtn.disabled = false;
        confirmBtn.textContent = '确认移动';
      }
      statusEl.textContent = `移动完成：成功 ${successCount} 个，失败 ${failedCount} 个`;
      statusEl.className = 'json-status invalid';
      toast(`移动完成：成功 ${successCount} 个，失败 ${failedCount} 个`, 'error');
      return;
    }

    closeModal();
    toast(batch ? `成功移动 ${successCount} 个链接` : `已移动到 ${category || '未分类'}`);
    if (batch) clearSelection();
    if (currentView === 'tree') await tree.render();
    else await loadLinks();
  });
}

// ==================== 视图切换 ====================

function switchView(view) {
  currentView = view;
  document.getElementById('viewTableBtn').classList.toggle('active', view === 'table');
  document.getElementById('viewTreeBtn').classList.toggle('active', view === 'tree');
  els.filterPanel.style.display = view === 'table' ? 'block' : 'none';
  els.tableView.style.display = view === 'table' ? 'block' : 'none';
  els.treeView.style.display = view === 'tree' ? 'block' : 'none';
  updateSelectionUI();
  if (view === 'tree') tree.render();
  else loadLinks();
}
