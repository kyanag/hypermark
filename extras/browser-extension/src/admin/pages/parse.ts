/**
 * 解析测试页面
 *
 * 功能：
 * - 输入 URL，调用 GET /api/parse 与 GET /api/parse/match 查看解析情况
 * - 展示匹配结果（站点/路由）、页面解析信息（hyperId/参数等）、收藏状态（link）
 * - 仅测试用途，不会写入任何数据
 */

import type {
  ActionResult,
  Link,
  MatchResult,
  Page,
  ParseResult,
} from "../../core/types";
import { service } from "../shared/state";
import { escapeHtml, formatDate, showToast } from "../shared/utils";

// ========================
// DOM 元素
// ========================

function getElements() {
  return {
    form: document.getElementById("parse-form") as HTMLFormElement,
    urlInput: document.getElementById("parse-url") as HTMLInputElement,
    parseBtn: document.getElementById("parse-btn") as HTMLButtonElement,
    clearBtn: document.getElementById("parse-clear-btn") as HTMLButtonElement,
    emptyState: document.getElementById("parse-empty") as HTMLDivElement,
    resultArea: document.getElementById("parse-result") as HTMLDivElement,
  };
}

// ========================
// 页面生命周期
// ========================

/** 初始化（首次加载） */
export async function init() {
  const el = getElements();
  el.form.addEventListener("submit", (e) => {
    e.preventDefault();
    runParse();
  });
  el.clearBtn.addEventListener("click", () => {
    el.urlInput.value = "";
    el.resultArea.style.display = "none";
    el.resultArea.innerHTML = "";
    el.emptyState.style.display = "block";
    el.urlInput.focus();
  });
}

/** 进入页面 */
export function enter() {
  getElements().urlInput.focus();
}

/** 离开页面 */
export function leave() {
  // 无需清理
}

// ========================
// 解析流程
// ========================

async function runParse() {
  const el = getElements();
  const url = el.urlInput.value.trim();

  if (!url) {
    showToast("请输入要解析的 URL");
    el.urlInput.focus();
    return;
  }

  try {
    new URL(url);
  } catch {
    showToast("URL 格式不正确");
    el.urlInput.focus();
    return;
  }

  // 加载状态
  el.parseBtn.disabled = true;
  el.parseBtn.textContent = "解析中...";
  el.emptyState.style.display = "none";
  el.resultArea.style.display = "block";
  el.resultArea.innerHTML =
    '<div class="card"><div class="card-body text-center text-muted py-5">解析中...</div></div>';

  // 并行请求：完整解析 + 站点匹配
  const [parseRes, matchRes] = await Promise.all([
    service.parseUrl(url),
    service.matchUrl(url),
  ]);

  el.parseBtn.disabled = false;
  el.parseBtn.textContent = "解析";

  renderResult(url, parseRes, matchRes);
}

// ========================
// 结果渲染
// ========================

function renderResult(
  url: string,
  parseRes: ActionResult<ParseResult>,
  matchRes: ActionResult<MatchResult>,
) {
  const el = getElements();
  const parts: string[] = [];

  // --- 匹配结果横幅 ---
  parts.push(renderMatchBanner(matchRes));

  // --- 页面解析 + 收藏信息 ---
  if (parseRes.success && parseRes.data) {
    const { page, link } = parseRes.data;
    parts.push(`
      <div class="row g-3 mb-3">
        <div class="col-lg-7">
          ${renderPageCard(page)}
        </div>
        <div class="col-lg-5">
          ${renderLinkCard(link)}
        </div>
      </div>
    `);
  } else {
    parts.push(`
      <div class="alert alert-danger py-2 mb-3">
        <strong>解析失败：</strong>${escapeHtml(parseRes.error || "未知错误")}
      </div>
    `);
  }

  // --- 原始响应 ---
  parts.push(renderRawCard(url, parseRes, matchRes));

  el.resultArea.innerHTML = parts.join("");
}

/** 匹配结果横幅 */
function renderMatchBanner(matchRes: ActionResult<MatchResult>): string {
  if (matchRes.success && matchRes.data) {
    const m = matchRes.data;
    if (m.matched) {
      return `
        <div class="alert alert-success py-2 d-flex flex-wrap align-items-center gap-3 mb-3">
          <strong>匹配成功</strong>
          <span>站点：<code>${escapeHtml(m.site)}</code></span>
          <span>路由：<code>${escapeHtml(m.route)}</code></span>
        </div>
      `;
    }
    return `
      <div class="alert alert-secondary py-2 mb-3">
        <strong>未匹配</strong> 该 URL 未匹配到任何站点路由规则
      </div>
    `;
  }
  return `
    <div class="alert alert-danger py-2 mb-3">
      <strong>匹配请求失败：</strong>${escapeHtml(matchRes.error || "未知错误")}
    </div>
  `;
}

/** 页面解析信息卡片 */
function renderPageCard(page: Page | null | undefined): string {
  if (!page) {
    return `
      <div class="card">
        <div class="card-header bg-transparent fw-medium">页面解析</div>
        <div class="card-body text-muted">无页面信息</div>
      </div>
    `;
  }

  const tags = (page.tags || [])
    .map(t => `<span class="badge bg-secondary me-1">${escapeHtml(t)}</span>`)
    .join("") || '<span class="text-muted">无</span>';

  const argsRows = Object.entries(page.args || {})
    .map(([k, v]) => `
      <tr>
        <th>${escapeHtml(k)}</th>
        <td><code class="parse-value">${escapeHtml(String(v))}</code></td>
      </tr>
    `)
    .join("");

  return `
    <div class="card h-100">
      <div class="card-header bg-transparent fw-medium">页面解析</div>
      <div class="card-body">
        <table class="table table-sm mb-3">
          <tbody>
            <tr>
              <th>HyperId</th>
              <td><code class="parse-value">${escapeHtml(page.hyperId ?? "-")}</code></td>
            </tr>
            <tr>
              <th>站点</th>
              <td><code class="parse-value">${escapeHtml(page.site ?? "-")}</code></td>
            </tr>
            <tr>
              <th>路由</th>
              <td><code class="parse-value">${escapeHtml(page.route ?? "-")}</code></td>
            </tr>
            <tr>
              <th>标准 URL</th>
              <td><code class="parse-value">${escapeHtml(page.std ?? "-")}</code></td>
            </tr>
            <tr>
              <th>标签</th>
              <td>${tags}</td>
            </tr>
          </tbody>
        </table>
        <div class="fw-medium small text-muted mb-1">路由参数 (args)</div>
        ${argsRows ? `
          <table class="table table-sm mb-0">
            <tbody>${argsRows}</tbody>
          </table>
        ` : '<div class="text-muted small">无参数</div>'}
      </div>
    </div>
  `;
}

/** 收藏信息卡片 */
function renderLinkCard(link: Link | null): string {
  if (!link) {
    return `
      <div class="card h-100">
        <div class="card-header bg-transparent fw-medium">收藏信息</div>
        <div class="card-body">
          <div class="text-muted">该 URL 未被收藏（link 为 null）</div>
        </div>
      </div>
    `;
  }

  const tags = (link.tags || [])
    .map(t => `<span class="badge bg-secondary me-1">${escapeHtml(t)}</span>`)
    .join("") || '<span class="text-muted">无</span>';

  return `
    <div class="card h-100">
      <div class="card-header bg-transparent fw-medium">收藏信息</div>
      <div class="card-body">
        <table class="table table-sm mb-0">
          <tbody>
            <tr>
              <th>URL</th>
              <td><code class="parse-value">${escapeHtml(link.url ?? "-")}</code></td>
            </tr>
            <tr>
              <th>标题</th>
              <td>${escapeHtml(link.title || "-")}</td>
            </tr>
            <tr>
              <th>分类</th>
              <td>${escapeHtml(link.category || "无分类")}</td>
            </tr>
            <tr>
              <th>收藏时间</th>
              <td>${escapeHtml(formatDate(link.createdAt))}</td>
            </tr>
            <tr>
              <th>标签</th>
              <td>${tags}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  `;
}

/** 原始响应卡片 */
function renderRawCard(
  url: string,
  parseRes: ActionResult<ParseResult>,
  matchRes: ActionResult<MatchResult>,
): string {
  const raw = {
    url,
    match: matchRes.success ? matchRes.data : { error: matchRes.error },
    parse: parseRes.success ? parseRes.data : { error: parseRes.error },
  };
  return `
    <div class="card">
      <div class="card-header bg-transparent fw-medium">原始响应</div>
      <div class="card-body">
        <pre class="parse-json">${escapeHtml(JSON.stringify(raw, null, 2))}</pre>
      </div>
    </div>
  `;
}
