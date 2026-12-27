/**
 * HTTP 客户端
 *
 * 职责：
 * 1. 基础 URL 管理（可动态修改）
 * 2. 统一请求封装：自动添加 Content-Type，处理状态码
 * 3. 超时控制：5s 超时，超时视为服务不可用
 * 4. 错误解析：从响应 body 提取 error 字段
 */

const DEFAULT_TIMEOUT = 5000;

// 调试模式开关
let DEBUG_ENABLED = false;

/**
 * 启用/禁用调试日志
 */
export function setDebugMode(enabled: boolean): void {
  DEBUG_ENABLED = enabled;
}

function debugLog(...args: any[]): void {
  if (DEBUG_ENABLED) {
    console.log("[HyperMark HTTP]", ...args);
  }
}

export class HttpClient {
  private _baseUrl: string;
  private _apiKey: string;

  constructor(baseUrl: string = "http://localhost:5000", apiKey: string = "") {
    this._baseUrl = baseUrl.replace(/\/+$/, "");
    this._apiKey = apiKey;
  }

  get baseUrl(): string {
    return this._baseUrl;
  }

  setBaseUrl(url: string): void {
    this._baseUrl = url.replace(/\/+$/, "");
  }

  get apiKey(): string {
    return this._apiKey;
  }

  setApiKey(key: string): void {
    this._apiKey = key;
  }

  // ========================
  // 快捷方法
  // ========================

  async get<T>(path: string): Promise<T> {
    return this.request<T>("GET", path);
  }

  async post<T>(path: string, body?: object): Promise<T> {
    return this.request<T>("POST", path, body);
  }

  async put<T>(path: string, body?: object): Promise<T> {
    return this.request<T>("PUT", path, body);
  }

  async delete(path: string): Promise<void> {
    return this.request<void>("DELETE", path);
  }

  async patch<T>(path: string, body?: object): Promise<T> {
    return this.request<T>("PATCH", path, body);
  }

  // ========================
  // 内部请求
  // ========================

  private async request<T>(
    method: string,
    path: string,
    body?: object,
  ): Promise<T> {
    const url = `${this._baseUrl}${path}`;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };

    // 添加 API Key 鉴权头
    if (this._apiKey) {
      headers["X-Api-Key"] = this._apiKey;
    }

    // 调试日志：请求开始
    debugLog(`→ ${method} ${url}`, body ? { body } : "");

    const startTime = Date.now();
    const res = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT),
    });
    const elapsed = Date.now() - startTime;

    // 调试日志：响应状态
    debugLog(`← ${res.status} ${method} ${url} (${elapsed}ms)`);

    if (!res.ok) {
      const errorBody = await res.json().catch(() => ({}));
      // 调试日志：错误详情
      debugLog(`✗ Error:`, errorBody);
      throw new Error(
        errorBody.error || errorBody.message || `请求失败: ${res.status}`,
      );
    }

    // 204 No Content
    if (res.status === 204) {
      return undefined as T;
    }

    const data = await res.json();
    // 调试日志：响应数据（可选，数据量大时注释掉）
    debugLog(`✓ Response:`, data);
    return data;
  }
}
