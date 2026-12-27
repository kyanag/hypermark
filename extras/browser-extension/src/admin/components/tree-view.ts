/**
 * 树形视图组件
 *
 * 纯 UI 渲染组件，负责：
 * - 节点展开/折叠
 * - 节点选中
 * - 拖拽支持
 * - 右键菜单触发
 */

import type { Link, Category } from "../../core/types";

// ========================
// 类型定义
// ========================

export type TreeNodeType = 'root' | 'category' | 'uncategorized' | 'link';

export interface TreeNode {
  id: string;
  type: TreeNodeType;
  label: string;
  icon?: string;
  data: Category | Link | null;
  children?: TreeNode[];
  isLoaded: boolean;
  isExpanded: boolean;
  parent?: TreeNode;
  count?: number;
}

export interface TreeViewOptions {
  container: HTMLElement;
  onNodeClick?: (node: TreeNode) => void;
  onNodeExpand?: (node: TreeNode) => Promise<void>;
  onNodeCollapse?: (node: TreeNode) => void;
  onContextMenu?: (e: MouseEvent, node: TreeNode) => void;
  onDragStart?: (e: DragEvent, node: TreeNode) => void;
  onDragOver?: (e: DragEvent, node: TreeNode) => void;
  onDrop?: (e: DragEvent, node: TreeNode) => void;
}

// ========================
// 图标定义
// ========================

const ICONS = {
  root: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16">
    <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
    <polyline points="9 22 9 12 15 12 15 22"/>
  </svg>`,
  category: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16">
    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
  </svg>`,
  categoryOpen: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16">
    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
    <line x1="12" y1="11" x2="12" y2="17"/>
    <line x1="9" y1="14" x2="15" y2="14"/>
  </svg>`,
  link: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16">
    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
  </svg>`,
  chevronRight: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14" class="tree-chevron">
    <polyline points="9 18 15 12 9 6"/>
  </svg>`,
  chevronDown: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14" class="tree-chevron tree-chevron-down">
    <polyline points="6 9 12 15 18 9"/>
  </svg>`,
  loading: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16" class="tree-loading-icon">
    <path d="M21 12a9 9 0 1 1-6.219-8.56"/>
  </svg>`,
};

// ========================
// TreeView 类
// ========================

export class TreeView {
  private container: HTMLElement;
  private options: TreeViewOptions;
  private selectedNode: TreeNode | null = null;
  private draggedNode: TreeNode | null = null;

  constructor(options: TreeViewOptions) {
    this.container = options.container;
    this.options = options;
    this.setupEventListeners();
  }

  // ---- 事件监听 ----

  private setupEventListeners() {
    // 点击事件委托
    this.container.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const nodeEl = target.closest('.tree-node') as HTMLElement;
      if (!nodeEl) return;

      const nodeId = nodeEl.dataset.nodeId;
      const node = this.findNodeById(nodeId);
      if (!node) return;

      // 点击展开/折叠按钮
      if (target.closest('.tree-toggle')) {
        this.toggleNode(node);
        return;
      }

      // 点击节点
      this.selectNode(node);
      this.options.onNodeClick?.(node);
    });

    // 右键菜单
    this.container.addEventListener('contextmenu', (e) => {
      const target = e.target as HTMLElement;
      const nodeEl = target.closest('.tree-node') as HTMLElement;
      if (!nodeEl) return;

      e.preventDefault();
      const nodeId = nodeEl.dataset.nodeId;
      const node = this.findNodeById(nodeId);
      if (node) {
        this.options.onContextMenu?.(e, node);
      }
    });

    // 拖拽事件
    this.container.addEventListener('dragstart', (e) => {
      const target = e.target as HTMLElement;
      const nodeEl = target.closest('.tree-node[draggable]') as HTMLElement;
      if (!nodeEl) return;

      const nodeId = nodeEl.dataset.nodeId;
      const node = this.findNodeById(nodeId);
      if (node) {
        this.draggedNode = node;
        nodeEl.classList.add('tree-dragging');
        this.options.onDragStart?.(e, node);
      }
    });

    this.container.addEventListener('dragend', (e) => {
      const target = e.target as HTMLElement;
      target.classList.remove('tree-dragging');
      this.draggedNode = null;
      this.clearDropTargets();
    });

    this.container.addEventListener('dragover', (e) => {
      e.preventDefault();
      const target = e.target as HTMLElement;
      const nodeEl = target.closest('.tree-node') as HTMLElement;
      if (!nodeEl) return;

      const nodeId = nodeEl.dataset.nodeId;
      const node = this.findNodeById(nodeId);
      if (node && this.canDrop(this.draggedNode, node)) {
        e.dataTransfer!.dropEffect = 'move';
        nodeEl.classList.add('tree-drop-target');
        this.options.onDragOver?.(e, node);
      }
    });

    this.container.addEventListener('dragleave', (e) => {
      const target = e.target as HTMLElement;
      const nodeEl = target.closest('.tree-node') as HTMLElement;
      if (nodeEl) {
        nodeEl.classList.remove('tree-drop-target');
      }
    });

    this.container.addEventListener('drop', (e) => {
      e.preventDefault();
      const target = e.target as HTMLElement;
      const nodeEl = target.closest('.tree-node') as HTMLElement;
      if (!nodeEl) return;

      const nodeId = nodeEl.dataset.nodeId;
      const node = this.findNodeById(nodeId);
      if (node && this.draggedNode) {
        this.options.onDrop?.(e, node);
      }
      this.clearDropTargets();
    });
  }

  // ---- 渲染方法 ----

  /**
   * 渲染整个树
   */
  render(rootNode: TreeNode) {
    this.container.innerHTML = '';
    this.container.appendChild(this.renderNode(rootNode, 0));
  }

  /**
   * 渲染单个节点（递归）
   */
  private renderNode(node: TreeNode, depth: number): HTMLElement {
    const nodeEl = document.createElement('div');
    nodeEl.className = `tree-node ${node.type === 'link' ? 'tree-leaf' : 'tree-branch'}`;
    nodeEl.dataset.nodeId = node.id;
    nodeEl.dataset.nodeType = node.type;

    // 只有链接节点可拖拽
    if (node.type === 'link' || node.type === 'category') {
      nodeEl.draggable = true;
    }

    // 节点内容
    const contentEl = document.createElement('div');
    contentEl.className = 'tree-node-content';
    contentEl.style.paddingLeft = `${depth * 20 + 8}px`;

    // 展开/折叠按钮（根节点不显示）
    if (node.type === 'root') {
      // 根节点不需要展开/折叠按钮
      const spacer = document.createElement('span');
      spacer.className = 'tree-toggle-spacer';
      contentEl.appendChild(spacer);
    } else if (node.type !== 'link') {
      const toggleEl = document.createElement('span');
      toggleEl.className = 'tree-toggle';
      toggleEl.innerHTML = node.isExpanded ? ICONS.chevronDown : ICONS.chevronRight;
      if (!node.isLoaded) {
        toggleEl.innerHTML = ICONS.chevronRight;
      }
      contentEl.appendChild(toggleEl);
    } else {
      // 链接节点不需要展开按钮，用空位占位
      const spacer = document.createElement('span');
      spacer.className = 'tree-toggle-spacer';
      contentEl.appendChild(spacer);
    }

    // 图标
    const iconEl = document.createElement('span');
    iconEl.className = 'tree-icon';
    if (node.isLoaded === false && node.isExpanded) {
      iconEl.innerHTML = ICONS.loading;
    } else if (node.type === 'category' || node.type === 'uncategorized') {
      iconEl.innerHTML = node.isExpanded ? ICONS.categoryOpen : ICONS.category;
    } else if (node.type === 'link') {
      iconEl.innerHTML = ICONS.link;
    } else {
      iconEl.innerHTML = ICONS.root;
    }
    contentEl.appendChild(iconEl);

    // 标签
    const labelEl = document.createElement('span');
    labelEl.className = 'tree-label';
    labelEl.textContent = node.label;
    contentEl.appendChild(labelEl);

    // 计数
    if (node.count !== undefined && node.type !== 'link') {
      const countEl = document.createElement('span');
      countEl.className = 'tree-count';
      countEl.textContent = `(${node.count})`;
      contentEl.appendChild(countEl);
    }

    // 链接 URL（如果是链接节点）
    if (node.type === 'link' && node.data) {
      const urlEl = document.createElement('span');
      urlEl.className = 'tree-url text-muted';
      urlEl.textContent = (node.data as Link).url;
      urlEl.title = (node.data as Link).url;
      contentEl.appendChild(urlEl);
    }

    nodeEl.appendChild(contentEl);

    // 子节点容器
    if (node.type !== 'link') {
      const childrenEl = document.createElement('div');
      childrenEl.className = `tree-children ${node.isExpanded ? 'expanded' : 'collapsed'}`;

      if (node.isExpanded && node.children) {
        node.children.forEach(child => {
          childrenEl.appendChild(this.renderNode(child, depth + 1));
        });
      }

      nodeEl.appendChild(childrenEl);
    }

    return nodeEl;
  }

  // ---- 节点操作 ----

  /**
   * 选中节点
   */
  selectNode(node: TreeNode) {
    // 取消之前的选中
    if (this.selectedNode) {
      const prevEl = this.container.querySelector(`[data-node-id="${this.selectedNode.id}"]`);
      prevEl?.classList.remove('selected');
    }

    this.selectedNode = node;
    const nodeEl = this.container.querySelector(`[data-node-id="${node.id}"]`);
    nodeEl?.classList.add('selected');
  }

  /**
   * 展开/折叠节点
   */
  async toggleNode(node: TreeNode) {
    // 根节点不允许折叠
    if (node.type === 'root') return;
    // 链接节点不允许展开/折叠
    if (node.type === 'link') return;

    node.isExpanded = !node.isExpanded;

    if (node.isExpanded && !node.isLoaded) {
      // 需要懒加载
      await this.options.onNodeExpand?.(node);
    } else if (!node.isExpanded) {
      this.options.onNodeCollapse?.(node);
    }

    // 重新渲染
    this.refreshNode(node);
  }

  /**
   * 刷新单个节点的渲染
   */
  refreshNode(node: TreeNode) {
    const nodeEl = this.container.querySelector(`[data-node-id="${node.id}"]`) as HTMLElement;
    if (!nodeEl) return;

    const parent = nodeEl.parentElement;
    if (!parent) return;

    const depth = this.getNodeDepth(nodeEl);
    const newEl = this.renderNode(node, depth);
    parent.replaceChild(newEl, nodeEl);
  }

  /**
   * 获取节点深度
   */
  private getNodeDepth(nodeEl: HTMLElement): number {
    let depth = 0;
    let parent = nodeEl.parentElement;
    while (parent && parent !== this.container) {
      if (parent.classList.contains('tree-children')) {
        depth++;
      }
      parent = parent.parentElement;
    }
    return depth;
  }

  /**
   * 展开所有节点
   */
  async expandAll(node: TreeNode) {
    if (node.type === 'link') return;

    node.isExpanded = true;
    if (!node.isLoaded) {
      await this.options.onNodeExpand?.(node);
    }

    if (node.children) {
      for (const child of node.children) {
        await this.expandAll(child);
      }
    }

    this.render(node);
  }

  /**
   * 折叠所有节点
   */
  collapseAll(node: TreeNode) {
    if (node.type === 'link') return;

    node.isExpanded = false;
    if (node.children) {
      node.children.forEach(child => this.collapseAll(child));
    }

    this.render(node);
  }

  // ---- 辅助方法 ----

  /**
   * 查找节点
   */
  private findNodeById(id: string | undefined): TreeNode | null {
    if (!id) return null;
    const nodeEl = this.container.querySelector(`[data-node-id="${id}"]`);
    if (!nodeEl) return null;

    // 从根节点开始查找
    return this.findNodeInTree(this.getRootNode(), id);
  }

  private findNodeInTree(node: TreeNode | undefined, id: string): TreeNode | null {
    if (!node) return null;
    if (node.id === id) return node;

    if (node.children) {
      for (const child of node.children) {
        const found = this.findNodeInTree(child, id);
        if (found) return found;
      }
    }

    return null;
  }

  private getRootNode(): TreeNode | undefined {
    // 从容器的第一个节点推断根节点
    const rootEl = this.container.querySelector('.tree-node');
    if (!rootEl) return undefined;

    // 这里需要外部传入根节点，或者维护一个引用
    // 暂时返回 undefined，实际使用时需要在 render 时保存根节点引用
    return this._rootNode;
  }

  private _rootNode?: TreeNode;

  /**
   * 渲染整个树（保存根节点引用）
   */
  renderTree(rootNode: TreeNode) {
    this._rootNode = rootNode;
    this.render(rootNode);
  }

  /**
   * 判断是否可以放置
   */
  private canDrop(dragged: TreeNode | null, target: TreeNode): boolean {
    if (!dragged) return false;

    // 链接可以拖到分类或“未分类”
    if (
      dragged.type === 'link' &&
      (target.type === 'category' || target.type === 'uncategorized')
    ) {
      return true;
    }

    // 分类可以拖到分类（调整层级）或“未分类”（移到根级）
    if (
      dragged.type === 'category' &&
      (target.type === 'category' || target.type === 'uncategorized')
    ) {
      // 不能拖到自己
      return dragged.id !== target.id;
    }

    return false;
  }

  /**
   * 清除所有放置目标样式
   */
  private clearDropTargets() {
    this.container.querySelectorAll('.tree-drop-target').forEach(el => {
      el.classList.remove('tree-drop-target');
    });
  }

  /**
   * 显示加载状态
   */
  showLoading() {
    this.container.innerHTML = '<div class="tree-loading">加载中...</div>';
  }

  /**
   * 显示空状态
   */
  showEmpty() {
    this.container.innerHTML = '<div class="tree-empty">暂无数据</div>';
  }

  /**
   * 销毁
   */
  destroy() {
    this.container.innerHTML = '';
  }
}
