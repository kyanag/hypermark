/**
 * 共享数据状态（分类 / 标签 / 站点）与树形工具
 */
import { api } from './api.js';

export const state = {
  categories: [],
  tags: [],
  sites: [],
};

export async function loadSharedState() {
  const [cats, sites, tags] = await Promise.all([
    api('/api/categories', { silent: true }).catch(() => []),
    api('/api/sites', { silent: true }).catch(() => []),
    api('/api/tags', { silent: true }).catch(() => []),
  ]);
  state.categories = Array.isArray(cats) ? cats : [];
  state.sites = Array.isArray(sites) ? sites : [];
  state.tags = Array.isArray(tags) ? tags : [];
  return state;
}

export async function refreshSharedState() {
  return loadSharedState();
}

/** 标签显示文本：优先 title，未设置时回退到 name */
export function getTagDisplayName(name) {
  const tag = state.tags.find((t) => t.name === name);
  return (tag && tag.title) || name;
}

/**
 * 将分类按父子关系展开为有序扁平列表（父分类在前、子分类紧随其后）。
 * 返回 [{ category, depth }]
 */
export function orderedCategories(categories = state.categories) {
  const names = new Set(categories.map((c) => c.name));
  const childrenMap = new Map();
  const roots = [];

  for (const cat of categories) {
    const parentId = cat.parentId && names.has(cat.parentId) ? cat.parentId : '';
    if (!parentId) {
      roots.push(cat);
    } else {
      if (!childrenMap.has(parentId)) childrenMap.set(parentId, []);
      childrenMap.get(parentId).push(cat);
    }
  }

  const result = [];
  const visited = new Set();

  const walk = (list, depth) => {
    list
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
      .forEach((cat) => {
        if (visited.has(cat.name)) return;
        visited.add(cat.name);
        result.push({ category: cat, depth });
        walk(childrenMap.get(cat.name) || [], depth + 1);
      });
  };

  walk(roots, 0);

  // 父分类缺失或存在环时仍把所有分类显示出来
  categories.forEach((cat) => {
    if (!visited.has(cat.name)) {
      visited.add(cat.name);
      result.push({ category: cat, depth: 0 });
    }
  });

  return result;
}

/** 收集某分类的所有后代分类名（不含自身） */
export function collectDescendants(name, categories = state.categories) {
  const result = new Set();
  const visit = (parentName) => {
    categories
      .filter((c) => c.parentId === parentName)
      .forEach((c) => {
        if (result.has(c.name)) return;
        result.add(c.name);
        visit(c.name);
      });
  };
  visit(name);
  return result;
}
