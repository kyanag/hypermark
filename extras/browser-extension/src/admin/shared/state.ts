/**
 * 管理面板共享状态模块
 *
 * 集中管理 service 实例和公共数据（分类、站点、标签）
 * 各页面模块通过 import 共享这些状态
 */
import { Config, createService } from "../../core";
import type { Category, SiteBrief, Tag } from "../../core/types";

// 共享状态
export let service: ReturnType<typeof createService>["service"];
export let categories: Category[] = [];
export let sites: SiteBrief[] = [];
export let allTags: Tag[] = [];

/**
 * 初始化共享状态
 * 在 admin.ts 主入口调用一次，后续各页面直接使用
 */
export async function initSharedState() {
  const apiUrl = await Config.getApiUrl();
  const apiKey = await Config.getApiKey();
  const { service: svc } = createService(apiUrl, apiKey);
  service = svc;

  await loadSharedState();
}

/**
 * 重新加载分类 / 站点 / 标签，并返回最新数据。
 *
 * 分类或标签变更后调用，链接页的筛选器会通过 ES module 的 live binding 拿到新值。
 */
export async function loadSharedState(): Promise<{
  categories: Category[];
  sites: SiteBrief[];
  tags: Tag[];
}> {
  const [cats, sit, tags] = await Promise.all([
    loadCategories(),
    loadSites(),
    loadTags(),
  ]);
  categories = cats;
  sites = sit;
  allTags = tags;
  return { categories: cats, sites: sit, tags };
}

/** 只刷新共享状态，不关心返回值 */
export async function refreshSharedState(): Promise<void> {
  await loadSharedState();
}

async function loadCategories(): Promise<Category[]> {
  try {
    const result = await service.loadCategories();
    return result.success ? (result.data || []) : [];
  } catch {
    return [];
  }
}

async function loadSites(): Promise<SiteBrief[]> {
  try {
    const result = await service.getSites();
    if (result.success && result.data) {
      return result.data;
    }
    return [];
  } catch {
    return [];
  }
}

async function loadTags(): Promise<Tag[]> {
  try {
    const result = await service.getTags("", 1000);
    if (result.success && result.data) {
      return result.data;
    }
    return [];
  } catch {
    return [];
  }
}
