/**
 * 业务服务层
 *
 * 所有与后端 API 的交互都集中在本类中，外部模块不应直接使用 HttpClient。
 *
 * 方法分组：
 * - 页面收藏：checkMarked / quickAdd / remove
 * - 面板数据：loadPanelData / save / deleteFromPanel
 * - 分类管理：loadCategories / createCategory
 * - 标签管理：searchTags
 * - 链接管理：getLinks
 * - URL 解析：parseUrl / matchUrl
 * - 域名映射：addDomainCname
 * - 站点管理：getSites / getSite / createSite / updateSite / deleteSite
 */

import { HttpClient } from "./http";
import {
  ActionResult,
  Category,
  Link,
  MarkStatusResult,
  MatchResult,
  PanelLoadResult,
  PanelSaveData,
  ParseResult,
  Tag,
  calculateCategoryDepth,
} from "./types";

export class HyperMarkService {
  constructor(private http: HttpClient) {}

  // ========================
  // 页面收藏场景
  // ========================

  /**
   * 检查当前 URL 是否已收藏
   *
   * 根据返回的 status 判断收藏状态：
   * - 0 (MarkStatus.No): 未收藏
   * - 1 (MarkStatus.Half): HyperId 匹配（URL 不同）
   * - 3 (MarkStatus.Full): URL 完全匹配
   *
   * @param url 当前页面 URL
   * @returns 收藏状态和对应的 Link 数据（如有）
   */
  async checkMarked(url: string): Promise<ActionResult<MarkStatusResult>> {
    try {
      const data = await this.http.get<any>(
        `/api/is_marked?url=${encodeURIComponent(url)}`,
      );

      // 兼容旧版本：status 可能是 boolean
      let status: number;
      if (typeof data.status === 'boolean') {
        status = data.status ? 3 : 0;
      } else {
        status = data.status;
      }

      return {
        success: true,
        data: { status, link: data.link }
      };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  /**
   * 快速收藏当前页面（一键收藏）
   *
   * 仅传入 url 和 title，不设置分类和标签。
   * 用于工具栏按钮的左键点击操作。
   *
   * @param url 页面 URL
   * @param title 页面标题（可选）
   */
  async quickAdd(url: string, title?: string): Promise<ActionResult> {
    try {
      await this.http.post<void>("/api/mark", { url, title });
      return { success: true };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  /**
   * 取消收藏当前页面
   *
   * @param url 页面 URL
   * @param force 是否强制删除（用于 Half 状态下同时删除 hyperId 对应的链接）
   */
  async remove(url: string, force?: boolean): Promise<ActionResult> {
    try {
      await this.http.post<void>("/api/unmark", { url, force });
      return { success: true };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  // ========================
  // 面板数据场景
  // ========================

  /**
   * 加载面板数据（并行请求）
   *
   * 同时获取 URL 解析结果和分类列表，用于面板初始化。
   * 分类列表会自动计算 depth 属性。
   *
   * @param url 当前页面 URL
   * @returns 解析结果和分类列表
   */
  async loadPanelData(url: string): Promise<ActionResult<PanelLoadResult>> {
    try {
      // 并行请求：URL 解析 + 分类列表
      const [parseResult, categories] = await Promise.all([
        this.http.get<ParseResult>(
          `/api/parse?url=${encodeURIComponent(url)}`,
        ),
        this.http.get<Category[]>("/api/categories"),
      ]);
      return { success: true, data: { parseResult, categories: calculateCategoryDepth(categories) } };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  /**
   * 保存面板数据（完整保存流程）
   *
   * 自动处理以下步骤：
   * 1. 创建新分类（如果指定了 newCategory）
   * 2. 新建或更新链接
   * 3. 添加标签（失败不阻断主流程）
   * 4. 返回最新的 Link 数据
   *
   * @param saveData 面板保存数据
   * @returns 保存后的 Link 数据
   */
  async save(saveData: PanelSaveData): Promise<ActionResult<Link>> {
    const urlEncoded = encodeURIComponent(saveData.url);
    let category = saveData.category;

    // --- Step 1: 创建新分类（如有）---
    if (saveData.newCategory) {
      const catResult = await this.createCategory(saveData.newCategory);
      if (!catResult.success) {
        return { success: false, error: `创建分类失败: ${catResult.error}` };
      }
      category = saveData.newCategory;
    }

    // --- Step 2: 新建或更新链接 ---
    let linkResult: ActionResult<Link>;

    if (saveData.bookmarked) {
      // 更新：PUT /api/links/{urlEncoded}
      linkResult = await this.updateLinkInternal(urlEncoded, {
        title: saveData.title,
        category,
      });
    } else {
      // 新建：POST /api/links
      linkResult = await this.createLink({
        url: saveData.url,
        title: saveData.title,
        category,
      });
    }

    if (!linkResult.success) {
      return linkResult;
    }

    // --- Step 3: 添加标签（如有，失败不阻断）---
    if (saveData.tagsToAdd && saveData.tagsToAdd.length > 0) {
      await this.addTags(urlEncoded, saveData.tagsToAdd).catch(() => {
        // 标签添加失败不阻断主流程
      });
    }

    // 重新获取最新的 Link 数据
    try {
      const latestLink = await this.http.get<Link>(
        `/api/links/${urlEncoded}`,
      );
      return { success: true, data: latestLink };
    } catch {
      // 如果获取失败，返回之前保存的结果
      return linkResult;
    }
  }

  /**
   * 从面板删除收藏
   *
   * 内部调用 remove() 方法，语义上区分面板操作和按钮操作。
   *
   * @param url 页面 URL
   */
  async deleteFromPanel(url: string): Promise<ActionResult> {
    return this.remove(url);
  }

  // ========================
  // 分类管理
  // ========================

  /**
   * 获取分类列表（带 depth 计算）
   *
   * 返回的分类数组已自动计算 depth 属性，可直接用于渲染树形结构。
   *
   * @returns 分类列表（含 depth）
   */
  async loadCategories(): Promise<ActionResult<Category[]>> {
    try {
      const cats = await this.http.get<Category[]>("/api/categories");
      return { success: true, data: calculateCategoryDepth(cats) };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  /**
   * 创建新分类
   *
   * @param name 分类名称
   * @returns 创建的分类数据
   */
  async createCategory(
    name: string,
    parentName?: string,
  ): Promise<ActionResult<Category>> {
    try {
      const data = await this.http.post<Category>("/api/categories", {
        name,
        ...(parentName ? { parentName } : {}),
      });
      return { success: true, data };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  /**
   * 移动分类到新的父分类（null 表示移到根级）
   */
  async moveCategory(
    name: string,
    newParentName: string | null,
  ): Promise<ActionResult> {
    try {
      await this.http.patch(
        `/api/categories/${encodeURIComponent(name)}/move`,
        { newParentName },
      );
      return { success: true };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  /**
   * 重命名分类
   */
  async renameCategory(name: string, newName: string): Promise<ActionResult> {
    try {
      await this.http.put(`/api/categories/${encodeURIComponent(name)}`, {
        newName,
      });
      return { success: true };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  /**
   * 删除分类（管理端接口）
   *
   * force=true 时会连同子分类/链接检查一起跳过，但链接仍会保留旧分类名。
   */
  async deleteCategory(name: string, force = false): Promise<ActionResult> {
    try {
      const qs = force ? "?force=true" : "";
      await this.http.delete(
        `/admin/categories/${encodeURIComponent(name)}${qs}`,
      );
      return { success: true };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  // ========================
  // 标签管理
  // ========================

  /**
   * 标签自动补全搜索
   *
   * 根据输入关键词搜索匹配的标签，用于标签输入框的下拉建议。
   *
   * @param query 搜索关键词
   * @param limit 返回数量限制（默认 10）
   * @returns 匹配的标签列表
   */
  async searchTags(
    query: string,
    limit = 10,
  ): Promise<ActionResult<Tag[]>> {
    try {
      const tags = await this.http.get<Tag[]>(
        `/api/tags/autocomplete?q=${encodeURIComponent(query)}&limit=${limit}`,
      );
      return { success: true, data: tags };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  /**
   * 获取标签列表
   *
   * 与 autocomplete 不同，这里用于管理页的完整列表。
   */
  async getTags(query = "", limit = 1000): Promise<ActionResult<Tag[]>> {
    try {
      const qs = new URLSearchParams();
      if (query) qs.set("q", query);
      if (limit) qs.set("limit", String(limit));
      const suffix = qs.toString();
      const tags = await this.http.get<Tag[]>(
        suffix ? `/api/tags?${suffix}` : "/api/tags",
      );
      return { success: true, data: tags };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  /**
   * 创建标签
   */
  async createTag(name: string, title?: string): Promise<ActionResult<Tag>> {
    try {
      const tag = await this.http.post<Tag>("/api/tags", { name, title });
      return { success: true, data: tag };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  /**
   * 更新标签名称 / 标题
   */
  async updateTag(
    id: number,
    data: { name?: string; title?: string },
  ): Promise<ActionResult> {
    try {
      await this.http.put(`/api/tags/${id}`, data);
      return { success: true };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  /**
   * 删除标签（管理端接口），会从所有链接中移除该标签
   */
  async deleteTag(id: number): Promise<ActionResult> {
    try {
      await this.http.delete(`/admin/tags/${id}`);
      return { success: true };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  // ========================
  // 链接管理
  // ========================

  /**
   * 获取链接列表（分页）
   *
   * 支持按站点、分类、标签筛选，以及关键词搜索。
   *
   * @param params 查询参数
   * @param params.q 搜索关键词
   * @param params.site 站点筛选
   * @param params.domain 域名精确筛选（主域名 + 域名别名由后端解析）
   * @param params.category 分类筛选
   * @param params.tags 标签筛选（字符串或字符串数组）
   * @param params.limit 每页数量
   * @param params.offset 偏移量
   * @returns 链接列表和分页信息
   */
  async getLinks(params?: {
    q?: string;
    site?: string;
    domain?: string;
    category?: string;
    route?: string;
    tags?: string | string[];
    limit?: number;
    offset?: number;
  }): Promise<ActionResult<import("./types").LinkListResponse>> {
    try {
      const qs = new URLSearchParams();
      if (params?.q) qs.set("q", params.q);
      if (params?.site) qs.set("site", params.site);
      if (params?.domain) qs.set("domain", params.domain);
      if (params?.category) qs.set("category", params.category);
      if (params?.route) qs.set("route", params.route);
      if (params?.tags) {
        if (Array.isArray(params.tags)) {
          params.tags.forEach(t => qs.append("tags", t));
        } else {
          qs.set("tags", params.tags);
        }
      }
      if (params?.limit) qs.set("limit", String(params.limit));
      if (params?.offset) qs.set("offset", String(params.offset));
      const query = qs.toString();
      const url = query ? `/api/links?${query}` : "/api/links";
      const data = await this.http.get<import("./types").LinkListResponse>(url);
      return { success: true, data };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  /**
   * 分页拉取全部匹配链接（服务端单页上限 200）
   *
   * 用于树形视图和统计这类需要完整集合的场景。
   * max 用于防止数据量过大时无限翻页。
   */
  async getAllLinks(
    params?: {
      q?: string;
      site?: string;
      domain?: string;
      category?: string;
      route?: string;
      tags?: string | string[];
    },
    max = 2000,
  ): Promise<ActionResult<import("./types").Link[]>> {
    const pageSize = 200;
    const all: import("./types").Link[] = [];

    try {
      while (all.length < max) {
        const result = await this.getLinks({
          ...params,
          limit: pageSize,
          offset: all.length,
        });
        if (!result.success || !result.data) {
          return { success: false, error: result.error || "加载链接失败" };
        }

        const { data, total } = result.data;
        all.push(...data);

        if (data.length === 0 || all.length >= total) break;
      }

      return { success: true, data: all.slice(0, max) };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  /**
   * 更新链接（标题 / 分类 / 标签）
   *
   * category 传空字符串表示移出分类；tags 传数组表示整体替换。
   */
  async updateLink(
    url: string,
    data: { title?: string; category?: string; tags?: string[] },
  ): Promise<ActionResult<Link>> {
    try {
      const link = await this.http.put<Link>(
        `/api/links/${encodeURIComponent(url)}`,
        data,
      );
      return { success: true, data: link };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  // ========================
  // URL 解析
  // ========================

  /**
   * 解析 URL 获取页面信息
   *
   * 根据站点配置的路由规则解析 URL，提取页面元信息（hyperId、参数等）。
   *
   * @param url 要解析的 URL
   * @returns 解析结果（包含 page 和 link 信息）
   */
  async parseUrl(url: string): Promise<ActionResult<ParseResult>> {
    try {
      const result = await this.http.get<ParseResult>(
        `/api/parse?url=${encodeURIComponent(url)}`,
      );
      return { success: true, data: result };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  /**
   * 仅匹配站点和路由
   *
   * 轻量级解析接口，只返回是否匹配以及站点、路由名称，
   * 不返回完整页面信息。常用于快速验证站点路由规则。
   *
   * @param url 要匹配的 URL
   * @returns 匹配结果（matched / site / route）
   */
  async matchUrl(url: string): Promise<ActionResult<MatchResult>> {
    try {
      const result = await this.http.get<MatchResult>(
        `/api/parse/match?url=${encodeURIComponent(url)}`,
      );
      return { success: true, data: result };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  // ========================
  // 域名映射
  // ========================

  /**
   * 添加域名 CNAME 映射
   *
   * 将指定域名映射到站点，用于自动识别页面所属站点。
   *
   * @param domain 域名
   * @param cname 站点名称
   */
  async addDomainCname(domain: string, cname: string): Promise<ActionResult> {
    try {
      await this.http.post("/api/domain-cnames", { domain, cname });
      return { success: true };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  // ========================
  // 站点管理
  // ========================

  /**
   * 获取站点列表
   *
   * 返回所有站点的简要信息（name + title）。
   *
   * @returns 站点简要信息列表
   */
  async getSites(): Promise<ActionResult<import("./types").SiteBrief[]>> {
    try {
      const sites = await this.http.get<import("./types").SiteBrief[]>("/api/sites");
      return { success: true, data: sites };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  /**
   * 获取单个站点详情
   *
   * 返回站点的完整配置，包括路由规则、域名列表等。
   *
   * @param name 站点名称
   * @returns 站点完整数据
   */
  async getSite(name: string): Promise<ActionResult<import("./types").Site>> {
    try {
      const site = await this.http.get<import("./types").Site>(
        `/api/sites/${encodeURIComponent(name)}`,
      );
      return { success: true, data: site };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  /**
   * 创建站点
   *
   * @param site 站点配置数据
   * @returns 创建的站点数据
   */
  async createSite(site: import("./types").Site): Promise<ActionResult<import("./types").Site>> {
    try {
      const data = await this.http.post<import("./types").Site>("/api/sites", site);
      return { success: true, data };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  /**
   * 更新站点配置
   *
   * @param name 站点名称（用于 URL 路径）
   * @param site 新的站点配置数据
   * @returns 更新后的站点数据
   */
  async updateSite(name: string, site: import("./types").Site): Promise<ActionResult<import("./types").Site>> {
    try {
      const data = await this.http.put<import("./types").Site>(
        `/api/sites/${encodeURIComponent(name)}`,
        site,
      );
      return { success: true, data };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  /**
   * 删除站点
   *
   * @param name 站点名称
   */
  async deleteSite(name: string): Promise<ActionResult> {
    try {
      // 站点删除属于破坏性管理操作，后端只暴露在 /admin 下
      await this.http.delete(`/admin/sites/${encodeURIComponent(name)}`);
      return { success: true };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  // ========================
  // 内部辅助方法
  // ========================

  /**
   * 创建新链接（内部使用）
   * @internal
   */
  private async createLink(data: {
    url: string;
    title?: string;
    category?: string;
    tags?: string[];
  }): Promise<ActionResult<Link>> {
    try {
      const link = await this.http.post<Link>("/api/links", data);
      return { success: true, data: link };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  /**
   * 更新链接（内部使用）
   * @internal
   */
  private async updateLinkInternal(
    urlEncoded: string,
    data: { title?: string; category?: string },
  ): Promise<ActionResult<Link>> {
    try {
      const link = await this.http.put<Link>(`/api/links/${urlEncoded}`, data);
      return { success: true, data: link };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }

  /**
   * 为链接添加标签（内部使用）
   * @internal
   */
  private async addTags(
    urlEncoded: string,
    tags: string[],
  ): Promise<void> {
    await this.http.post<void>(`/api/links/${urlEncoded}/tags`, { tags });
  }
}
