/**
 * 树形视图模块
 *
 * 实现功能：
 * - 树形数据结构管理
 * - 懒加载逻辑
 * - 拖拽处理
 * - 右键菜单
 */

import type { Link, Category } from "../../core/types";
import { service, categories, refreshSharedState } from "../shared/state";
import { escapeHtml, showToast } from "../shared/utils";
import { TreeView, TreeNode } from "../components/tree-view";

// ========================
// 状态
// ========================

let treeView: TreeView | null = null;
let rootNode: TreeNode | null = null;

// DOM 元素
let treeContainer: HTMLElement;
let contextMenu: HTMLElement;
let statsModal: HTMLElement;
let statsTitle: HTMLElement;
let statsContent: HTMLElement;
let statsCloseBtn: HTMLElement;

// ========================
// 初始化
// ========================

/**
 * 初始化树形视图
 */
export async function init() {
  // 获取 DOM 元素
  treeContainer = document.getElementById('tree-container')!;
  contextMenu = document.getElementById('tree-context-menu')!;
  statsModal = document.getElementById('stats-modal')!;
  statsTitle = document.getElementById('stats-title')!;
  statsContent = document.getElementById('stats-content')!;
  statsCloseBtn = document.getElementById('stats-close-btn')!;

  // 绑定统计模态框关闭按钮
  statsCloseBtn.addEventListener('click', () => {
    statsModal.classList.remove('show');
  });

  // 点击其他地方关闭右键菜单
  document.addEventListener('click', () => {
    contextMenu.style.display = 'none';
  });

  document.addEventListener('contextmenu', (e) => {
    // 如果不是在树形容器内，关闭菜单
    if (!treeContainer.contains(e.target as Node)) {
      contextMenu.style.display = 'none';
    }
  });
}

/**
 * 渲染树形视图
 */
export async function render() {
  if (!treeContainer) await init();

  // 创建 TreeView 实例
  treeView = new TreeView({
    container: treeContainer,
    onNodeClick: handleNodeClick,
    onNodeExpand: handleNodeExpand,
    onNodeCollapse: handleNodeCollapse,
    onContextMenu: handleContextMenu,
    onDragStart: handleDragStart,
    onDragOver: handleDragOver,
    onDrop: handleDrop,
  });

  treeView.showLoading();

  // 构建根节点并预加载子节点
  rootNode = await buildRootNode();

  // 渲染树
  treeView.renderTree(rootNode);
}

/**
 * 刷新树形视图
 */
export async function refresh() {
  if (treeView && rootNode) {
    // 重置所有节点的加载状态
    resetNodeLoadState(rootNode);
    // 重新加载根节点
    rootNode = await buildRootNode();
    treeView.renderTree(rootNode);
  }
}

/**
 * 重置节点加载状态
 */
function resetNodeLoadState(node: TreeNode) {
  if (node.children) {
    node.children.forEach(child => resetNodeLoadState(child));
  }
  node.isLoaded = false;
  node.children = undefined;
}

// ========================
// 树形数据构建
// ========================

/**
 * 构建根节点
 *
 * 加载顶级分类 + 未分类链接（直接列在根节点下）
 */
async function buildRootNode(): Promise<TreeNode> {
  // 获取链接总数
  const countResult = await service.getLinks({ limit: 1 });
  const totalCount = countResult.success ? countResult.data?.total || 0 : 0;

  // 加载顶级分类（从共享状态中获取）
  const topCategories = categories.filter(c => !c.parentId);
  const children: TreeNode[] = topCategories.map(cat => buildCategoryNode(cat));

  // 未分类单独作为一个可展开节点，避免根节点只加载前 100 条造成遗漏
  children.push(buildUncategorizedNode());

  return {
    id: '__root__',
    type: 'root',
    label: '全部',
    data: null,
    children,
    isLoaded: true,
    isExpanded: true,
    count: totalCount,
  };
}

/**
 * 构建“未分类”节点
 */
function buildUncategorizedNode(): TreeNode {
  return {
    id: '__uncategorized__',
    type: 'uncategorized',
    label: '未分类',
    data: null,
    children: undefined,
    isLoaded: false,
    isExpanded: false,
  };
}

/**
 * 构建分类节点
 */
function buildCategoryNode(category: Category | null): TreeNode {
  const id = category ? category.name : '__uncategorized__';
  const label = category ? category.name : '未分类';

  return {
    id,
    type: 'category',
    label,
    data: category,
    children: undefined,
    isLoaded: false,
    isExpanded: false,
  };
}

/**
 * 构建链接节点
 */
function buildLinkNode(link: Link): TreeNode {
  return {
    id: link.url,
    type: 'link',
    label: link.title,
    data: link,
    isLoaded: true,
    isExpanded: false,
  };
}

/**
 * 加载分类的子节点
 *
 * 加载：子分类 + 该分类下的链接
 */
async function loadCategoryChildren(categoryName: string): Promise<TreeNode[]> {
  const children: TreeNode[] = [];

  // 加载子分类
  const subCategories = categories.filter(c => c.parentId === categoryName);
  subCategories.forEach(cat => {
    children.push(buildCategoryNode(cat));
  });

  // 加载该分类下的全部链接（服务端分页，避免只取前 100 条）
  const linksResult = await service.getAllLinks({ category: categoryName });
  if (linksResult.success && linksResult.data) {
    linksResult.data.forEach(link => {
      children.push(buildLinkNode(link));
    });
  }

  return children;
}

/**
 * 加载“未分类”节点下的链接
 *
 * 后端没有“未分类”过滤参数，只能拉取全部链接后在前端筛选。
 */
async function loadUncategorizedChildren(node: TreeNode): Promise<TreeNode[]> {
  const result = await service.getAllLinks();
  if (!result.success || !result.data) return [];

  const links = result.data.filter(link => !link.category);
  node.count = links.length;
  return links.map(buildLinkNode);
}

// ========================
// 事件处理
// ========================

/**
 * 节点点击
 */
function handleNodeClick(node: TreeNode) {
  if (node.type === 'link' && node.data) {
    // 点击链接节点：在新标签页打开
    const link = node.data as Link;
    window.open(link.url, '_blank');
  }
}

/**
 * 节点展开（懒加载）
 *
 * 展开分类节点时加载：子分类 + 该分类下的链接
 */
async function handleNodeExpand(node: TreeNode) {
  if (node.isLoaded) return;

  if (node.type === 'root') {
    // 根节点已在 buildRootNode 中加载，不需要再加载
    return;
  } else if (node.type === 'category') {
    // 加载分类的子节点（子分类 + 链接）
    const categoryName = (node.data as Category).name;
    node.children = await loadCategoryChildren(categoryName);
  } else if (node.type === 'uncategorized') {
    node.children = await loadUncategorizedChildren(node);
  }

  node.isLoaded = true;
}

/**
 * 节点折叠
 */
function handleNodeCollapse(node: TreeNode) {
  // 可以选择是否释放子节点数据
  // 这里保留数据，下次展开时不需要重新加载
}

/**
 * 右键菜单
 */
function handleContextMenu(e: MouseEvent, node: TreeNode) {
  const menuItems = getContextMenuItems(node);

  contextMenu.innerHTML = menuItems.map(item => {
    if (item.divider) {
      return '<div class="context-menu-divider"></div>';
    }
    return `
      <div class="context-menu-item ${item.danger ? 'danger' : ''}"
           data-action="${item.action}">
        <span class="context-menu-icon">${item.icon || ''}</span>
        <span>${item.label}</span>
      </div>
    `;
  }).join('');

  // 定位菜单
  const x = Math.min(e.clientX, window.innerWidth - 200);
  const y = Math.min(e.clientY, window.innerHeight - 300);
  contextMenu.style.left = `${x}px`;
  contextMenu.style.top = `${y}px`;
  contextMenu.style.display = 'block';

  // 绑定点击事件
  contextMenu.querySelectorAll('.context-menu-item').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const action = (el as HTMLElement).dataset.action;
      if (action) {
        handleMenuAction(action, node);
      }
      contextMenu.style.display = 'none';
    });
  });
}

/**
 * 获取右键菜单项
 */
function getContextMenuItems(node: TreeNode): Array<{label?: string; icon?: string; action?: string; danger?: boolean; divider?: boolean}> {
  const items: Array<{label?: string; icon?: string; action?: string; danger?: boolean; divider?: boolean}> = [];

  if (node.type === 'root') {
    items.push(
      { label: '全部展开', icon: '📂', action: 'expandAll' },
      { label: '全部折叠', icon: '📁', action: 'collapseAll' },
      { divider: true },
      { label: '添加分类', icon: '➕', action: 'addCategory' },
      { label: '刷新', icon: '🔄', action: 'refresh' }
    );
  } else if (node.type === 'category') {
    items.push(
      { label: '展开/折叠', icon: node.isExpanded ? '📂' : '📁', action: 'toggle' },
      { label: '重命名', icon: '✏️', action: 'rename' },
      { label: '添加子分类', icon: '➕', action: 'addSub' },
      { divider: true },
      { label: '查看统计', icon: '📊', action: 'stats' },
      { divider: true },
      { label: '删除分类', icon: '🗑️', action: 'deleteCategory', danger: true }
    );
  } else if (node.type === 'uncategorized') {
    items.push(
      { label: '展开/折叠', icon: node.isExpanded ? '📂' : '📁', action: 'toggle' },
      { divider: true },
      { label: '刷新', icon: '🔄', action: 'refresh' }
    );
  } else if (node.type === 'link') {
    items.push(
      { label: '在新标签页打开', icon: '🔗', action: 'open' },
      { label: '复制链接', icon: '📋', action: 'copyUrl' },
      { label: '复制标题', icon: '📋', action: 'copyTitle' },
      { divider: true },
      { label: '移动到分类...', icon: '📁', action: 'move' },
      { label: '编辑标签...', icon: '🏷️', action: 'editTags' },
      { divider: true },
      { label: '查看统计', icon: '📊', action: 'stats' },
      { divider: true },
      { label: '删除', icon: '🗑️', action: 'delete', danger: true }
    );
  }

  return items;
}

/**
 * 处理菜单动作
 */
async function handleMenuAction(action: string, node: TreeNode) {
  switch (action) {
    case 'expandAll':
      if (treeView && rootNode) {
        await treeView.expandAll(rootNode);
      }
      break;

    case 'collapseAll':
      if (treeView && rootNode) {
        treeView.collapseAll(rootNode);
      }
      break;

    case 'addCategory':
      await addCategory();
      break;

    case 'refresh':
      await refresh();
      break;

    case 'toggle':
      if (treeView) {
        await treeView.toggleNode(node);
      }
      break;

    case 'rename':
      await renameCategory(node);
      break;

    case 'addSub':
      await addSubCategory(node);
      break;

    case 'stats':
      showStats(node);
      break;

    case 'deleteCategory':
      await deleteCategory(node);
      break;

    case 'open':
      if (node.data) {
        window.open((node.data as Link).url, '_blank');
      }
      break;

    case 'copyUrl':
      if (node.data) {
        await navigator.clipboard.writeText((node.data as Link).url);
        showToast('链接已复制');
      }
      break;

    case 'copyTitle':
      if (node.data) {
        await navigator.clipboard.writeText((node.data as Link).title);
        showToast('标题已复制');
      }
      break;

    case 'move':
      await showMoveDialog(node);
      break;

    case 'editTags':
      showToast('请在「链接管理」中点击编辑修改标签');
      break;

    case 'delete':
      await deleteLink(node);
      break;
  }
}

// ========================
// 拖拽处理
// ========================

/**
 * 拖拽开始
 */
function handleDragStart(e: DragEvent, node: TreeNode) {
  if (e.dataTransfer) {
    e.dataTransfer.setData('application/json', JSON.stringify({
      id: node.id,
      type: node.type,
      data: node.data
    }));
    e.dataTransfer.effectAllowed = 'move';
  }
}

/**
 * 拖拽悬停
 */
function handleDragOver(e: DragEvent, node: TreeNode) {
  // 已在 TreeView 中处理样式
}

/**
 * 拖拽放置
 */
async function handleDrop(e: DragEvent, targetNode: TreeNode) {
  if (!e.dataTransfer) return;

  try {
    const dragData = JSON.parse(e.dataTransfer.getData('application/json'));

    if (
      dragData.type === 'link' &&
      (targetNode.type === 'category' || targetNode.type === 'uncategorized')
    ) {
      // 链接拖拽到分类/未分类：变更链接的分类
      const link = dragData.data as Link;
      const categoryName =
        targetNode.type === 'category' && targetNode.data
          ? (targetNode.data as Category).name
          : null;
      await moveLinkToCategory(link, categoryName);
    } else if (
      dragData.type === 'category' &&
      (targetNode.type === 'category' || targetNode.type === 'uncategorized')
    ) {
      // 分类拖拽到分类/未分类：调整层级关系
      const category = dragData.data as Category;
      const newParentName =
        targetNode.type === 'category' && targetNode.data
          ? (targetNode.data as Category).name
          : null;
      await updateCategoryParent(category, newParentName);
    }
  } catch (err) {
    console.error('拖拽处理失败:', err);
  }
}

/**
 * 移动链接到分类
 */
async function moveLinkToCategory(link: Link, categoryName: string | null) {
  // 空字符串表示移出分类；传 undefined 会被后端忽略
  const result = await service.updateLink(link.url, {
    category: categoryName || "",
  });

  if (result.success) {
    showToast(`已将 "${link.title}" 移动到 ${categoryName || '未分类'}`);
    await refresh();
  } else {
    showToast(`移动失败：${result.error || '未知错误'}`);
  }
}

/**
 * 更新分类的父级
 */
async function updateCategoryParent(category: Category, newParentName: string | null) {
  const result = await service.moveCategory(category.name, newParentName);

  if (result.success) {
    showToast(`已将分类 "${category.name}" 移动到 ${newParentName || '根级'}`);
    await refreshSharedState();
    await refresh();
  } else {
    showToast(`移动失败：${result.error || '未知错误'}`);
  }
}

/** 分类变更后同时刷新共享筛选数据和当前树 */
async function reloadCategoryTree() {
  await refreshSharedState();
  await refresh();
}

// ========================
// 分类操作
// ========================

/**
 * 添加分类
 */
async function addCategory() {
  const name = prompt('请输入新分类名称:');
  if (!name) return;

  const result = await service.createCategory(name);
  if (result.success) {
    showToast(`分类 "${name}" 创建成功`);
    await reloadCategoryTree();
  } else {
    showToast(`创建分类失败：${result.error || '未知错误'}`);
  }
}

/**
 * 重命名分类
 */
async function renameCategory(node: TreeNode) {
  if (!node.data) return;

  const category = node.data as Category;
  const newName = prompt('请输入新的分类名称:', category.name);
  if (!newName || newName === category.name) return;

  const result = await service.renameCategory(category.name, newName);
  if (result.success) {
    showToast(`分类已重命名为 "${newName}"`);
    await reloadCategoryTree();
  } else {
    showToast(`重命名失败：${result.error || '未知错误'}`);
  }
}

/**
 * 添加子分类
 */
async function addSubCategory(node: TreeNode) {
  if (!node.data) return;

  const parentCategory = node.data as Category;
  const name = prompt(`请输入子分类名称 (父分类: ${parentCategory.name}):`);
  if (!name) return;

  const result = await service.createCategory(name, parentCategory.name);
  if (result.success) {
    showToast(`子分类 "${name}" 创建成功`);
    await reloadCategoryTree();
  } else {
    showToast(`创建子分类失败：${result.error || '未知错误'}`);
  }
}

/**
 * 删除分类
 */
async function deleteCategory(node: TreeNode) {
  if (!node.data) return;

  const category = node.data as Category;
  const confirmed = confirm(
    `确定要删除分类 "${category.name}" 吗？\n\n` +
      '如果该分类下还有链接或子分类，删除会失败；可以到「分类与标签」页面强制删除。',
  );
  if (!confirmed) return;

  const result = await service.deleteCategory(category.name);
  if (result.success) {
    showToast('分类已删除');
    await reloadCategoryTree();
  } else {
    showToast(`删除失败：${result.error || '未知错误'}`);
  }
}

// ========================
// 链接操作
// ========================

/**
 * 删除链接
 */
async function deleteLink(node: TreeNode) {
  if (!node.data) return;

  const link = node.data as Link;
  const confirmed = confirm(`确定要删除链接 "${link.title}" 吗？`);
  if (!confirmed) return;

  const result = await service.remove(link.url);
  if (result.success) {
    showToast('链接已删除');
    await refresh();
  } else {
    showToast('删除失败');
  }
}

/**
 * 显示移动对话框
 */
async function showMoveDialog(node: TreeNode) {
  if (!node.data) return;

  const link = node.data as Link;

  // 构建分类选择列表
  const categoryNames = categories.map(c => c.name);
  const categoryList = ['(无分类)', ...categoryNames];

  const selectedIndex = categoryList.indexOf(link.category || '(无分类)');
  const categoryStr = categoryList.map((c, i) => `${i + 1}. ${c}`).join('\n');

  const input = prompt(
    `请选择要移动到的分类 (输入序号):\n\n${categoryStr}`,
    String(selectedIndex + 1)
  );

  if (!input) return;

  const index = parseInt(input) - 1;
  if (index < 0 || index >= categoryList.length) {
    showToast('无效的选择');
    return;
  }

  const newCategory = categoryList[index] === '(无分类)' ? null : categoryList[index];
  await moveLinkToCategory(link, newCategory);
}

// ========================
// 统计信息
// ========================

/**
 * 显示统计信息
 */
async function showStats(node: TreeNode) {
  let title = '';
  let content = '';

  if (node.type === 'root') {
    title = '全局统计';
    content = await getRootStats();
  } else if (node.type === 'category') {
    const category = node.data as Category;
    title = `分类 "${category.name}" 统计`;
    content = await getCategoryStats(category.name);
  } else if (node.type === 'link') {
    const link = node.data as Link;
    title = `链接详情`;
    content = getLinkStats(link);
  }

  statsTitle.textContent = title;
  statsContent.innerHTML = content;
  statsModal.classList.add('show');
}

/**
 * 获取根节点统计
 */
async function getRootStats(): Promise<string> {
  const [totalResult, allResult] = await Promise.all([
    service.getLinks({ limit: 1 }),
    service.getAllLinks(),
  ]);

  const total = totalResult.success ? totalResult.data?.total || 0 : 0;
  const links = allResult.success ? allResult.data || [] : [];

  // 一次拉取后在前端聚合，避免为每个分类发一次请求
  const counts = new Map<string, number>();
  links.forEach(link => {
    const key = link.category || "";
    counts.set(key, (counts.get(key) || 0) + 1);
  });

  const categoryStats = categories.map(cat => ({
    name: cat.name,
    count: counts.get(cat.name) || 0,
  }));

  const uncategorizedCount = counts.get("") || 0;
  if (uncategorizedCount > 0) {
    categoryStats.push({ name: "未分类", count: uncategorizedCount });
  }

  categoryStats.sort((a, b) => b.count - a.count);

  return `
    <div class="stats-grid">
      <div class="stats-item">
        <div class="stats-value">${total}</div>
        <div class="stats-label">总链接数</div>
      </div>
      <div class="stats-item">
        <div class="stats-value">${categories.length}</div>
        <div class="stats-label">分类数</div>
      </div>
    </div>
    <h6 class="mt-3 mb-2">分类分布</h6>
    <div class="stats-category-list">
      ${categoryStats.map(cat => `
        <div class="stats-category-item">
          <span class="stats-category-name">${escapeHtml(cat.name)}</span>
          <span class="stats-category-count">${cat.count}</span>
        </div>
      `).join('')}
    </div>
  `;
}

/**
 * 获取分类统计
 */
async function getCategoryStats(categoryName: string): Promise<string> {
  const result = await service.getAllLinks({ category: categoryName });
  const links = result.success ? result.data || [] : [];
  const total = links.length;

  // 统计站点分布
  const siteMap = new Map<string, number>();
  links.forEach(link => {
    const site = link.page?.site || '未知';
    siteMap.set(site, (siteMap.get(site) || 0) + 1);
  });

  const siteStats = Array.from(siteMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);

  return `
    <div class="stats-grid">
      <div class="stats-item">
        <div class="stats-value">${total}</div>
        <div class="stats-label">链接数</div>
      </div>
    </div>
    <h6 class="mt-3 mb-2">站点分布 (Top 10)</h6>
    <div class="stats-category-list">
      ${siteStats.map(([site, count]) => `
        <div class="stats-category-item">
          <span class="stats-category-name">${escapeHtml(site)}</span>
          <span class="stats-category-count">${count}</span>
        </div>
      `).join('')}
    </div>
  `;
}

/**
 * 获取链接统计
 */
function getLinkStats(link: Link): string {
  return `
    <div class="stats-link-detail">
      <div class="stats-link-row">
        <span class="stats-link-label">标题:</span>
        <span class="stats-link-value">${escapeHtml(link.title)}</span>
      </div>
      <div class="stats-link-row">
        <span class="stats-link-label">URL:</span>
        <a href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer" class="stats-link-value stats-link-url">${escapeHtml(link.url)}</a>
      </div>
      <div class="stats-link-row">
        <span class="stats-link-label">分类:</span>
        <span class="stats-link-value">${escapeHtml(link.category || '未分类')}</span>
      </div>
      <div class="stats-link-row">
        <span class="stats-link-label">创建时间:</span>
        <span class="stats-link-value">${new Date(link.createdAt).toLocaleString()}</span>
      </div>
      ${link.page ? `
        <div class="stats-link-row">
          <span class="stats-link-label">站点:</span>
          <span class="stats-link-value">${escapeHtml(link.page.site)}</span>
        </div>
        <div class="stats-link-row">
          <span class="stats-link-label">路由:</span>
          <span class="stats-link-value">${escapeHtml(link.page.route)}</span>
        </div>
        <div class="stats-link-row">
          <span class="stats-link-label">HyperId:</span>
          <span class="stats-link-value">${escapeHtml(link.page.hyperId)}</span>
        </div>
      ` : ''}
      ${link.tags.length > 0 ? `
        <div class="stats-link-row">
          <span class="stats-link-label">标签:</span>
          <span class="stats-link-value">${escapeHtml(link.tags.join(', '))}</span>
        </div>
      ` : ''}
    </div>
  `;
}
