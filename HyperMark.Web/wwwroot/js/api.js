/**
 * HTTP 请求与批量任务工具
 */
export const API_KEY_STORAGE = 'hypermark_api_key';

export function redirectToAuth(expired = false) {
  const params = new URLSearchParams({
    next: location.pathname + location.search + location.hash,
  });
  if (expired) params.set('expired', '1');
  location.replace('/auth.html?' + params.toString());
}

export function changeApiKey() {
  localStorage.removeItem(API_KEY_STORAGE);
  redirectToAuth();
}

/**
 * 调用后端 API。
 * opts.silent = true 时不在内部弹出错误 toast，由调用方自行处理。
 */
export async function api(url, opts = {}) {
  const { silent = false, ...fetchOpts } = opts;

  const apiKey = localStorage.getItem(API_KEY_STORAGE);
  if (!apiKey) {
    redirectToAuth();
    throw new Error('未认证');
  }

  let res;
  try {
    res = await fetch(url, {
      ...fetchOpts,
      headers: {
        'Content-Type': 'application/json',
        ...(fetchOpts.headers || {}),
        'X-Api-Key': apiKey,
      },
    });
  } catch (e) {
    if (!silent) toastError(e.message);
    throw e;
  }

  if (res.status === 401) {
    localStorage.removeItem(API_KEY_STORAGE);
    redirectToAuth(true);
    throw new Error('认证失败');
  }

  let data = {};
  try {
    data = await res.json().catch(() => ({}));
  } catch (e) {
    data = {};
  }

  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    if (!silent) toastError(err.message);
    throw err;
  }

  return data;
}

// 避免 api.js 依赖 ui.js；浏览器环境下的延迟 toast，由 ui.js 注册
let toastError = (msg) => console.error(msg);
export function setErrorToastHandler(fn) {
  toastError = fn;
}

/**
 * 以固定并发数执行异步任务，保持结果顺序；失败项返回 { success:false, error }。
 */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;

  async function worker() {
    while (next < items.length) {
      const index = next++;
      try {
        results[index] = await fn(items[index], index);
      } catch (e) {
        results[index] = { success: false, error: e?.message || String(e) };
      }
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, worker);
  await Promise.all(workers);
  return results;
}

/**
 * 分页拉取全部匹配链接（服务端单页上限 200）。
 * params 为普通对象，仅支持字符串/数字参数。
 */
export async function loadAllLinks(params = {}, max = 5000) {
  const all = [];
  while (all.length < max) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    }
    qs.set('limit', '200');
    qs.set('offset', String(all.length));

    const result = await api('/api/links?' + qs.toString(), { silent: true });
    const data = result.data || [];
    all.push(...data);
    if (data.length === 0 || all.length >= (result.total || 0)) break;
  }
  return all.slice(0, max);
}
