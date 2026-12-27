/**
 * 链接管理页面模块
 */
import type { Link } from "../../core/types";
import { service, categories, sites, allTags } from "../shared/state";
import { escapeHtml, formatDate, mapLimit, showToast } from "../shared/utils";
import * as treeView from "./tree";

// 页面状态
let currentPage = 1;
const pageSize = 20;
let totalLinks = 0;
let allLinks: Link[] = [];
let selectedUrls = new Set<string>();
let selectedTags: Set<string> = new Set();
let filterCategory = "";
let filterSite = "";
let filterRoute = "";
let routesCache: Map<string, string[]> = new Map();
// 路由 title 缓存：siteName -> Map<routeName, routeTitle>
let routeTitleCache: Map<string, Map<string, string>> = new Map();
let currentView: 'table' | 'tree' = 'table'; // 默认表格视图
let loadSeq = 0;
let editingLink: Link | null = null;

// DOM 元素（延迟初始化）
let el: ReturnType<typeof getElements>;

function getElements() {
  return {
    // 筛选面板
    filterPanel: document.getElementById("filter-panel")!,
    filterKeyword: document.getElementById("filter-keyword") as HTMLInputElement,
    filterCategoryTree: document.getElementById("filter-category-tree")!,
    filterSiteTags: document.getElementById("filter-site-tags")!,
    filterRouteSection: document.getElementById("filter-route-section")!,
    filterRouteTags: document.getElementById("filter-route-tags")!,
    filterTagsGroup: document.getElementById("filter-tags-group")!,
    // 表格
    selectAll: document.getElementById("select-all") as HTMLInputElement,
    linksTbody: document.getElementById("links-tbody")!,
    pagination: document.getElementById("pagination")!,
    // 批量操作
    batchBar: document.getElementById("batch-bar")!,
    selectedCount: document.getElementById("selected-count")!,
    selectedScope: document.getElementById("selected-scope")!,
    batchDeleteBtn: document.getElementById("batch-delete-btn")!,
    batchMoveBtn: document.getElementById("batch-move-btn")!,
    clearSelectionBtn: document.getElementById("clear-selection-btn")!,
    // 模态框
    moveModal: document.getElementById("move-modal")!,
    moveCategory: document.getElementById("move-category") as HTMLSelectElement,
    moveCancelBtn: document.getElementById("move-cancel-btn")!,
    moveConfirmBtn: document.getElementById("move-confirm-btn")!,
    deleteModal: document.getElementById("delete-modal")!,
    deleteCount: document.getElementById("delete-count")!,
    deleteCancelBtn: document.getElementById("delete-cancel-btn")!,
    deleteConfirmBtn: document.getElementById("delete-confirm-btn")!,
    // 链接编辑
    linkEditModal: document.getElementById("link-edit-modal")!,
    linkEditUrl: document.getElementById("link-edit-url")!,
    linkEditTitle: document.getElementById("link-edit-title") as HTMLInputElement,
    linkEditCategory: document.getElementById("link-edit-category") as HTMLSelectElement,
    linkEditTags: document.getElementById("link-edit-tags") as HTMLInputElement,
    linkEditMeta: document.getElementById("link-edit-meta")!,
    linkEditStatus: document.getElementById("link-edit-status")!,
    linkEditCancelBtn: document.getElementById("link-edit-cancel-btn")!,
    linkEditSaveBtn: document.getElementById("link-edit-save-btn") as HTMLButtonElement,
    // 视图切换
    viewTableBtn: document.getElementById("view-table-btn")!,
    viewTreeBtn: document.getElementById("view-tree-btn")!,
    tableView: document.getElementById("table-view")!,
    treeView: document.getElementById("tree-view")!,
    linksLayout: document.getElementById("links-layout")!,
  };
}

/** 初始化（首次加载） */
export async function init() {
  el = getElements();
  bindEvents();
  bindViewToggle();
  renderCategoryTree();
  renderSiteTags();
  renderTagButtons();
  updateCategorySelects();

  // 初始化树形视图
  await treeView.init();

  // 默认显示表格视图
  switchView("table");
}

/** 进入页面 */
export function enter() {
  // 分类 / 站点 / 标签可能在管理页被修改，重新渲染筛选器
  renderCategoryTree();
  renderSiteTags();
  renderTagButtons();
  updateCategorySelects();

  let filtersChanged = false;

  if (filterCategory && !categories.some(cat => cat.name === filterCategory)) {
    filterCategory = "";
    filtersChanged = true;
  }
  if (filterSite && !sites.some(site => site.name === filterSite)) {
    filterSite = "";
    filterRoute = "";
    el.filterRouteSection.style.display = "none";
    el.filterRouteTags.innerHTML = "";
    filtersChanged = true;
  }
  for (const tag of Array.from(selectedTags)) {
    if (!allTags.some(item => item.name === tag)) {
      selectedTags.delete(tag);
      filtersChanged = true;
    }
  }

  if (filtersChanged) {
    resetSelection();
    currentPage = 1;
    loadLinks();
  }
}

/** 离开页面 */
export function leave() {
  // 清理操作（如有）
}

// ---- 事件绑定 ----

function bindEvents() {
  // 关键字搜索
  let keywordTimer: number;
  el.filterKeyword.addEventListener("input", () => {
    clearTimeout(keywordTimer);
    keywordTimer = window.setTimeout(() => {
      resetSelection();
      currentPage = 1;
      loadLinks();
    }, 300);
  });

  // 全选
  el.selectAll.addEventListener("change", () => {
    const checked = el.selectAll.checked;
    allLinks.forEach(link => {
      if (checked) {
        selectedUrls.add(link.url);
      } else {
        selectedUrls.delete(link.url);
      }
    });
    updateSelectionUI();
    renderLinks();
  });

  // 批量操作按钮
  el.batchDeleteBtn.addEventListener("click", showDeleteModal);
  el.batchMoveBtn.addEventListener("click", showMoveModal);
  el.clearSelectionBtn.addEventListener("click", clearSelection);

  // 模态框按钮
  el.moveCancelBtn.addEventListener("click", () => hideModal("move-modal"));
  el.moveConfirmBtn.addEventListener("click", batchMove);
  el.deleteCancelBtn.addEventListener("click", () => hideModal("delete-modal"));
  el.deleteConfirmBtn.addEventListener("click", batchDelete);
  el.linkEditCancelBtn.addEventListener("click", closeLinkEditor);
  el.linkEditSaveBtn.addEventListener("click", () => void saveLinkEditor());
  el.linkEditModal.addEventListener("click", (e) => {
    if (e.target === el.linkEditModal) closeLinkEditor();
  });
  el.linkEditTitle.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void saveLinkEditor();
    }
  });
}

// ---- 视图切换 ----

function bindViewToggle() {
  el.viewTableBtn.addEventListener("click", () => switchView("table"));
  el.viewTreeBtn.addEventListener("click", () => switchView("tree"));
}

function switchView(view: "table" | "tree") {
  currentView = view;

  // 更新按钮状态
  el.viewTableBtn.classList.toggle("active", view === "table");
  el.viewTreeBtn.classList.toggle("active", view === "tree");

  // 显示/隐藏视图
  el.tableView.style.display = view === "table" ? "block" : "none";
  el.treeView.style.display = view === "tree" ? "block" : "none";

  // 树形视图模式下隐藏筛选面板和批量操作栏
  el.filterPanel.style.display = view === "table" ? "block" : "none";
  el.batchBar.style.display = view === "table" ? (selectedUrls.size > 0 ? "flex" : "none") : "none";

  // 切换到视图时加载数据
  if (view === "tree") {
    treeView.render();
  } else {
    loadLinks();
  }
}

// ---- 分类筛选（树形） ----

function renderCategoryTree() {
  // 构建树结构
  const childrenMap = new Map<string, typeof categories>();
  const roots: typeof categories = [];

  categories.forEach(cat => {
    const pid = cat.parentId || "";
    if (!pid) {
      roots.push(cat);
    } else {
      if (!childrenMap.has(pid)) childrenMap.set(pid, []);
      childrenMap.get(pid)!.push(cat);
    }
  });

  let html = `<div class="filter-cat-all ${!filterCategory ? 'active' : ''}" data-category="">全部分类</div>`;

  function renderNode(cat: typeof categories[0], depth: number): string {
    const children = childrenMap.get(cat.name) || [];
    const hasChildren = children.length > 0;
    const isActive = filterCategory === cat.name;
    const indent = depth * 16;

    let s = `<div class="tree-node ${hasChildren ? 'tree-branch' : 'tree-leaf'}">`;
    s += `<div class="tree-node-content ${isActive ? 'active' : ''}" data-category="${escapeHtml(cat.name)}" style="padding-left:${8 + indent}px">`;

    if (hasChildren) {
      s += `<span class="tree-toggle" data-toggle="${escapeHtml(cat.name)}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12">
          <polyline points="9 18 15 12 9 6"/>
        </svg>
      </span>`;
    } else {
      s += `<span class="tree-toggle-spacer" style="width:16px"></span>`;
    }

    s += `<span class="tree-icon">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14">
        <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
      </svg>
    </span>`;
    s += `<span class="tree-label">${escapeHtml(cat.name)}</span>`;
    s += `</div>`;

    if (hasChildren) {
      s += `<div class="tree-children collapsed" data-parent="${escapeHtml(cat.name)}">`;
      children.forEach(child => { s += renderNode(child, depth + 1); });
      s += `</div>`;
    }

    s += `</div>`;
    return s;
  }

  roots.forEach(cat => { html += renderNode(cat, 0); });

  el.filterCategoryTree.innerHTML = html;

  // 事件：点击 "全部分类"
  el.filterCategoryTree.querySelector(".filter-cat-all")?.addEventListener("click", () => {
    filterCategory = "";
    renderCategoryTree();
    resetSelection();
    currentPage = 1;
    loadLinks();
  });

  // 事件：点击分类节点
  el.filterCategoryTree.querySelectorAll(".tree-node-content").forEach(el => {
    el.addEventListener("click", (e) => {
      const target = e.currentTarget as HTMLElement;
      const cat = target.dataset.category!;
      filterCategory = filterCategory === cat ? "" : cat;
      renderCategoryTree();
      resetSelection();
      currentPage = 1;
      loadLinks();
    });
  });

  // 事件：展开/折叠
  el.filterCategoryTree.querySelectorAll(".tree-toggle").forEach(toggle => {
    toggle.addEventListener("click", (e) => {
      e.stopPropagation();
      const name = (toggle as HTMLElement).dataset.toggle!;
      const children = el.filterCategoryTree.querySelector(`.tree-children[data-parent="${name}"]`);
      if (children) {
        children.classList.toggle("collapsed");
        children.classList.toggle("expanded");
        const svg = toggle.querySelector("svg");
        if (svg) {
          svg.style.transform = children.classList.contains("expanded") ? "rotate(90deg)" : "";
        }
      }
    });
  });
}

// ---- 站点筛选（radio 标签） ----

function renderSiteTags() {
  let html = `<span class="filter-tag ${!filterSite ? 'active' : ''}" data-site="">全部</span>`;
  sites.forEach(site => {
    const isActive = filterSite === site.name;
    html += `<span class="filter-tag ${isActive ? 'active' : ''}" data-site="${escapeHtml(site.name)}">${escapeHtml(site.title || site.name)}</span>`;
  });
  el.filterSiteTags.innerHTML = html;

  el.filterSiteTags.querySelectorAll(".filter-tag").forEach(tag => {
    tag.addEventListener("click", async () => {
      const site = (tag as HTMLElement).dataset.site!;
      filterSite = filterSite === site ? "" : site;
      renderSiteTags();
      resetSelection();
      await loadRoutes(filterSite);
      currentPage = 1;
      loadLinks();
    });
  });
}

// ---- 路由筛选（radio 标签） ----

async function loadRoutes(site: string) {
  filterRoute = "";
  el.filterRouteTags.innerHTML = "";

  if (!site) {
    el.filterRouteSection.style.display = "none";
    return;
  }

  if (routesCache.has(site)) {
    renderRouteTags(routesCache.get(site)!);
    return;
  }

  try {
    // 路由列表直接取站点配置，避免用链接反推导致漏掉零链接路由
    const siteResult = await service.getSite(site);
    if (!siteResult.success || !siteResult.data) {
      el.filterRouteSection.style.display = "none";
      return;
    }

    const routeMap = new Map<string, string>();
    const routes: string[] = [];
    (siteResult.data.routes || []).forEach(route => {
      routes.push(route.name);
      routeMap.set(route.name, route.title || route.name);
    });

    routeTitleCache.set(site, routeMap);
    routesCache.set(site, routes);
    renderRouteTags(routes);
  } catch {
    el.filterRouteSection.style.display = "none";
  }
}

function renderRouteTags(routes: string[]) {
  if (routes.length === 0) {
    el.filterRouteSection.style.display = "none";
    return;
  }

  el.filterRouteSection.style.display = "";
  let html = `<span class="filter-tag ${!filterRoute ? 'active' : ''}" data-route="">全部</span>`;
  routes.forEach(route => {
    const isActive = filterRoute === route;
    // 获取路由的 title 显示
    const routeMap = routeTitleCache.get(filterSite);
    const routeTitle = routeMap?.get(route) || route;
    html += `<span class="filter-tag ${isActive ? 'active' : ''}" data-route="${escapeHtml(route)}">${escapeHtml(routeTitle)}</span>`;
  });
  el.filterRouteTags.innerHTML = html;

  el.filterRouteTags.querySelectorAll(".filter-tag").forEach(tag => {
    tag.addEventListener("click", () => {
      const route = (tag as HTMLElement).dataset.route!;
      filterRoute = filterRoute === route ? "" : route;
      renderRouteTags(routes);
      resetSelection();
      currentPage = 1;
      loadLinks();
    });
  });
}

// ---- 标签筛选（checkbox 标签） ----

function renderTagButtons() {
  el.filterTagsGroup.innerHTML = allTags.map(tag => {
    const isActive = selectedTags.has(tag.name);
    return `<span class="filter-tag ${isActive ? 'active' : ''}" data-tag="${escapeHtml(tag.name)}">${escapeHtml(tag.title || tag.name)}</span>`;
  }).join("");

  el.filterTagsGroup.querySelectorAll(".filter-tag").forEach(tag => {
    tag.addEventListener("click", () => {
      const name = (tag as HTMLElement).dataset.tag!;
      if (selectedTags.has(name)) {
        selectedTags.delete(name);
      } else {
        selectedTags.add(name);
      }
      renderTagButtons();
      resetSelection();
      currentPage = 1;
      loadLinks();
    });
  });
}

// ---- 分类选择（模态框用） ----

function updateCategorySelects() {
  const select = el.moveCategory;
  const currentValue = select.value;
  select.innerHTML = '<option value="">无分类</option>';
  categories.forEach(cat => {
    const option = document.createElement("option");
    option.value = cat.name;
    option.textContent = cat.name;
    select.appendChild(option);
  });
  select.value = currentValue;
}

// ---- 链接列表 ----

async function loadLinks() {
  const seq = ++loadSeq;
  const keyword = el.filterKeyword.value.trim();

  const params: any = {
    limit: pageSize,
    offset: (currentPage - 1) * pageSize,
  };
  if (keyword) params.q = keyword;
  if (filterCategory) params.category = filterCategory;
  if (filterSite) params.site = filterSite;
  if (filterRoute) params.route = filterRoute;
  if (selectedTags.size > 0) {
    params.tags = Array.from(selectedTags);
  }

  const result = await service.getLinks(params);

  // 快速切换筛选时，丢弃过期响应
  if (seq !== loadSeq) return;

  if (result.success && result.data) {
    allLinks = result.data.data;
    totalLinks = result.data.total;

    renderLinks();
    renderPagination();
  } else {
    allLinks = [];
    totalLinks = 0;
    el.linksTbody.innerHTML = `<tr><td colspan="6" class="text-center text-muted py-5">加载失败：${escapeHtml(result.error || "未知错误")}</td></tr>`;
    renderPagination();
  }
}

function renderLinks() {
  if (allLinks.length === 0) {
    el.linksTbody.innerHTML = '<tr><td colspan="6" class="text-center text-muted py-5">暂无链接</td></tr>';
    return;
  }

  // 预加载未缓存的站点路由信息
  const sitesToLoad = new Set<string>();
  allLinks.forEach(link => {
    if (link.page?.site && !routeTitleCache.has(link.page.site)) {
      sitesToLoad.add(link.page.site);
    }
  });

  // 异步加载缺失的站点信息（不阻塞渲染）
  sitesToLoad.forEach(async siteName => {
    try {
      const siteResult = await service.getSite(siteName);
      if (siteResult.success && siteResult.data) {
        const routeMap = new Map<string, string>();
        (siteResult.data.routes || []).forEach(route => {
          routeMap.set(route.name, route.title || route.name);
        });
        routeTitleCache.set(siteName, routeMap);
        // 重新渲染以更新显示
        renderLinks();
      }
    } catch {
      // 忽略错误
    }
  });

  // 辅助函数：获取站点显示文本
  function getSiteDisplay(siteName: string): string {
    const siteBrief = sites.find(s => s.name === siteName);
    return siteBrief?.title || siteBrief?.name || siteName;
  }

  // 辅助函数：获取路由显示文本
  function getRouteDisplay(siteName: string, routeName: string): string {
    const routeMap = routeTitleCache.get(siteName);
    if (routeMap) {
      return routeMap.get(routeName) || routeName;
    }
    return routeName;
  }

  // 辅助函数：格式化时间为两行
  function formatDateTime(dateStr: string): { date: string; time: string } {
    if (!dateStr) return { date: '-', time: '' };
    const date = new Date(dateStr);
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    return {
      date: `${year}-${month}-${day}`,
      time: `${hours}:${minutes}:${seconds}`
    };
  }

  el.linksTbody.innerHTML = allLinks.map(link => {
    const timeInfo = formatDateTime(link.createdAt);
    return `
    <tr>
      <td class="col-check">
        <input type="checkbox" class="form-check-input link-checkbox" data-url="${escapeHtml(link.url)}" ${selectedUrls.has(link.url) ? 'checked' : ''}>
      </td>
      <td class="col-title link-title-cell">
        <a href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(link.title)}&#10;${escapeHtml(link.url)}">${escapeHtml(link.title)}</a>
        ${link.page?.hyperId ? `<div class="hyperid text-muted small" title="${escapeHtml(link.page.hyperId)}">${escapeHtml(link.page.hyperId)}</div>` : ''}
      </td>
      <td class="col-category" title="${escapeHtml(link.category || '')}">${link.category ? escapeHtml(link.category) : '-'}</td>
      <td class="col-route">${link.page?.site ? escapeHtml(getSiteDisplay(link.page.site)) + (link.page?.route ? `-${escapeHtml(getRouteDisplay(link.page.site, link.page.route))}` : '') : '-'}</td>
      <td class="col-time">
        <div class="time-cell">
          <span class="time-date">${escapeHtml(timeInfo.date)}</span>
          ${timeInfo.time ? `<span class="time-time">${escapeHtml(timeInfo.time)}</span>` : ''}
        </div>
      </td>
      <td class="col-action">
        <div class="d-flex gap-1 justify-content-center">
          <button class="btn btn-outline-secondary btn-sm edit-btn" data-url="${escapeHtml(link.url)}">编辑</button>
          <button class="btn btn-outline-danger btn-sm delete-btn" data-url="${escapeHtml(link.url)}">删除</button>
        </div>
      </td>
    </tr>
  `;
  }).join("");

  // 绑定 checkbox 事件
  el.linksTbody.querySelectorAll(".link-checkbox").forEach(cb => {
    cb.addEventListener("change", (e) => {
      const url = (e.target as HTMLInputElement).dataset.url!;
      if ((e.target as HTMLInputElement).checked) {
        selectedUrls.add(url);
      } else {
        selectedUrls.delete(url);
      }
      updateSelectionUI();
    });
  });

  // 绑定编辑按钮
  el.linksTbody.querySelectorAll(".edit-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const url = (btn as HTMLButtonElement).dataset.url!;
      const link = allLinks.find(l => l.url === url);
      if (link) openLinkEditor(link);
    });
  });

  // 绑定删除按钮
  el.linksTbody.querySelectorAll(".delete-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      const url = (btn as HTMLButtonElement).dataset.url!;
      if (confirm("确定要删除这个链接吗？")) {
        await deleteLink(url);
      }
    });
  });
}

// ---- 分页 ----

function renderPagination() {
  const totalPages = Math.ceil(totalLinks / pageSize);
  if (totalPages <= 1) {
    el.pagination.innerHTML = "";
    return;
  }

  let html = '<ul class="pagination mb-0">';
  html += `<li class="page-item ${currentPage === 1 ? 'disabled' : ''}"><a class="page-link" href="#" data-page="${currentPage - 1}">上一页</a></li>`;

  for (let i = 1; i <= totalPages; i++) {
    if (i === 1 || i === totalPages || (i >= currentPage - 2 && i <= currentPage + 2)) {
      html += `<li class="page-item ${i === currentPage ? 'active' : ''}"><a class="page-link" href="#" data-page="${i}">${i}</a></li>`;
    } else if (i === currentPage - 3 || i === currentPage + 3) {
      html += '<li class="page-item disabled"><span class="page-link">...</span></li>';
    }
  }

  html += `<li class="page-item ${currentPage === totalPages ? 'disabled' : ''}"><a class="page-link" href="#" data-page="${currentPage + 1}">下一页</a></li>`;
  html += '</ul>';

  el.pagination.innerHTML = html;

  el.pagination.querySelectorAll(".page-link").forEach(link => {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      const page = parseInt((e.target as HTMLElement).dataset.page!);
      if (page && page !== currentPage) {
        currentPage = page;
        loadLinks();
      }
    });
  });
}

// ---- 选择与批量操作 ----

function updateSelectionUI() {
  const count = selectedUrls.size;
  el.batchBar.style.display = count > 0 ? "flex" : "none";
  el.selectedCount.textContent = String(count);

  const currentUrls = new Set(allLinks.map(link => link.url));
  const hiddenCount = Array.from(selectedUrls).filter(url => !currentUrls.has(url)).length;
  el.selectedScope.textContent = hiddenCount > 0 ? `（含其他页 ${hiddenCount} 项）` : "";

  const allChecked = allLinks.length > 0 && allLinks.every(link => selectedUrls.has(link.url));
  el.selectAll.checked = allChecked;
}

/** 清空选择但不重绘列表（筛选变化时用） */
function resetSelection() {
  selectedUrls.clear();
  el.selectAll.checked = false;
  updateSelectionUI();
}

function clearSelection() {
  resetSelection();
  renderLinks();
}

function showDeleteModal() {
  el.deleteCount.textContent = String(selectedUrls.size);
  showModal("delete-modal");
}

function showMoveModal() {
  showModal("move-modal");
}

function showModal(id: string) {
  document.getElementById(id)!.classList.add("show");
}

function hideModal(id: string) {
  document.getElementById(id)!.classList.remove("show");
}

async function batchDelete() {
  hideModal("delete-modal");

  const urls = Array.from(selectedUrls);
  const results = await mapLimit(urls, 4, url => service.remove(url));
  const successCount = results.filter(r => r.success).length;
  const failedCount = results.length - successCount;

  showToast(
    failedCount > 0
      ? `删除完成：成功 ${successCount} 个，失败 ${failedCount} 个`
      : `成功删除 ${successCount} 个链接`,
  );
  clearSelection();
  await loadLinks();
}

async function batchMove() {
  hideModal("move-modal");

  const category = el.moveCategory.value;
  const urls = Array.from(selectedUrls);

  // 空字符串表示移出分类；传 undefined 会被后端忽略
  const results = await mapLimit(urls, 4, url =>
    service.updateLink(url, { category: category || "" }),
  );
  const successCount = results.filter(r => r.success).length;
  const failedCount = results.length - successCount;

  showToast(
    failedCount > 0
      ? `移动完成：成功 ${successCount} 个，失败 ${failedCount} 个`
      : `成功移动 ${successCount} 个链接`,
  );
  clearSelection();
  await loadLinks();
}

// ---- 链接编辑 ----

function openLinkEditor(link: Link) {
  editingLink = link;

  el.linkEditUrl.textContent = link.url;
  el.linkEditUrl.title = link.url;
  el.linkEditTitle.value = link.title;

  el.linkEditCategory.replaceChildren();
  el.linkEditCategory.add(new Option("无分类", ""));
  categories.forEach(cat => {
    el.linkEditCategory.add(new Option(cat.name, cat.name));
  });
  if (link.category && !categories.some(cat => cat.name === link.category)) {
    el.linkEditCategory.add(new Option(`${link.category}（分类已不存在）`, link.category));
  }
  el.linkEditCategory.value = link.category || "";

  el.linkEditTags.value = (link.tags || []).join(", ");

  const meta: string[] = [];
  if (link.page?.site) {
    const site = sites.find(s => s.name === link.page!.site);
    meta.push(`站点：${site?.title || link.page.site}`);
  }
  if (link.page?.route) meta.push(`路由：${link.page.route}`);
  if (link.page?.hyperId) meta.push(`HyperId：${link.page.hyperId}`);
  el.linkEditMeta.textContent = meta.join(" · ");

  el.linkEditStatus.textContent = "";
  el.linkEditStatus.className = "json-editor-status";

  showModal("link-edit-modal");
  el.linkEditTitle.focus();
  el.linkEditTitle.select();
}

function closeLinkEditor() {
  editingLink = null;
  hideModal("link-edit-modal");
}

async function saveLinkEditor() {
  if (!editingLink) return;

  const title = el.linkEditTitle.value.trim();
  if (!title) {
    el.linkEditStatus.textContent = "标题不能为空";
    el.linkEditStatus.className = "json-editor-status invalid";
    el.linkEditTitle.focus();
    return;
  }

  const category = el.linkEditCategory.value;
  const tags = Array.from(
    new Set(
      el.linkEditTags.value
        .split(/[,，]/)
        .map(tag => tag.trim())
        .filter(Boolean),
    ),
  );

  el.linkEditSaveBtn.disabled = true;
  el.linkEditSaveBtn.textContent = "保存中...";

  try {
    const result = await service.updateLink(editingLink.url, {
      title,
      category: category || "",
      tags,
    });

    if (!result.success) {
      el.linkEditStatus.textContent = `保存失败：${result.error || "未知错误"}`;
      el.linkEditStatus.className = "json-editor-status invalid";
      return;
    }

    hideModal("link-edit-modal");
    editingLink = null;
    showToast("链接已更新");
    await loadLinks();
  } finally {
    el.linkEditSaveBtn.disabled = false;
    el.linkEditSaveBtn.textContent = "保存";
  }
}

async function deleteLink(url: string) {
  const result = await service.remove(url);
  if (result.success) {
    showToast("删除成功");
    selectedUrls.delete(url);
    updateSelectionUI();
    await loadLinks();
  } else {
    showToast("删除失败");
  }
}
