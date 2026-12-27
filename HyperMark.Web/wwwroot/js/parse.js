/**
 * 解析测试：输入 URL 查看站点路由匹配、页面解析信息与收藏状态（只读）
 */
import { api } from './api.js';
import { esc, toast, formatDate } from './ui.js';

const EMPTY_HTML = '<div class="card"><div class="empty">输入 URL 并点击「解析」查看结果</div></div>';
let initialized = false;

export function init() {
  if (initialized) return;
  initialized = true;

  const form = document.getElementById('parseForm');
  const input = document.getElementById('parseUrl');
  const clearBtn = document.getElementById('parseClearBtn');

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    runParse();
  });
  clearBtn.addEventListener('click', () => {
    input.value = '';
    document.getElementById('parseResult').innerHTML = EMPTY_HTML;
    input.focus();
  });

  document.getElementById('parseResult').innerHTML = EMPTY_HTML;
}

export function enter() {
  const input = document.getElementById('parseUrl');
  input?.focus();
}

async function runParse() {
  const input = document.getElementById('parseUrl');
  const btn = document.getElementById('parseBtn');
  const resultEl = document.getElementById('parseResult');
  const url = input.value.trim();

  if (!url) {
    toast('请输入要解析的 URL', 'error');
    input.focus();
    return;
  }
  try {
    new URL(url);
  } catch (e) {
    toast('URL 格式不正确', 'error');
    input.focus();
    return;
  }

  btn.disabled = true;
  btn.textContent = '解析中...';
  resultEl.innerHTML = '<div class="card"><div class="empty">解析中...</div></div>';

  const [parseRes, matchRes] = await Promise.all([
    api('/api/parse?url=' + encodeURIComponent(url), { silent: true })
      .then((data) => ({ ok: true, data }))
      .catch((e) => ({ ok: false, error: e.message })),
    api('/api/parse/match?url=' + encodeURIComponent(url), { silent: true })
      .then((data) => ({ ok: true, data }))
      .catch((e) => ({ ok: false, error: e.message })),
  ]);

  btn.disabled = false;
  btn.textContent = '解析';
  renderResult(url, parseRes, matchRes);
}

function renderResult(url, parseRes, matchRes) {
  const resultEl = document.getElementById('parseResult');
  const parts = [];

  // 匹配结果横幅
  if (matchRes.ok && matchRes.data) {
    const m = matchRes.data;
    if (m.matched) {
      parts.push(`
        <div class="parse-banner ok">
          <strong>匹配成功</strong>
          <span>站点：<code>${esc(m.site ?? '-')}</code></span>
          <span>路由：<code>${esc(m.route ?? '-')}</code></span>
        </div>`);
    } else {
      parts.push(`
        <div class="parse-banner no">
          <strong>未匹配</strong> 该 URL 未匹配到任何站点路由规则
        </div>`);
    }
  } else {
    parts.push(`
      <div class="parse-banner error">
        <strong>匹配请求失败：</strong>${esc(matchRes.error || '未知错误')}
      </div>`);
  }

  // 页面解析 + 收藏信息
  if (parseRes.ok && parseRes.data) {
    parts.push(`
      <div class="parse-grid">
        <div class="card">${renderPageCard(parseRes.data.page)}</div>
        <div class="card">${renderLinkCard(parseRes.data.link)}</div>
      </div>`);
  } else {
    parts.push(`
      <div class="parse-banner error">
        <strong>解析失败：</strong>${esc(parseRes.error || '未知错误')}
      </div>`);
  }

  // 原始响应
  const raw = {
    url,
    match: matchRes.ok ? matchRes.data : { error: matchRes.error },
    parse: parseRes.ok ? parseRes.data : { error: parseRes.error },
  };
  parts.push(`
    <div class="card">
      <div class="card-title">原始响应</div>
      <pre class="parse-json">${esc(JSON.stringify(raw, null, 2))}</pre>
    </div>`);

  resultEl.innerHTML = parts.join('');
}

function renderPageCard(page) {
  const header = '<div class="card-title">页面解析</div>';
  if (!page) {
    return `${header}<div class="empty" style="padding:20px 0">无页面信息</div>`;
  }

  const tags = (page.tags || []).length
    ? page.tags.map((t) => `<span class="tag tag-blue">${esc(t)}</span>`).join('')
    : '<span class="muted-small">无</span>';

  const argsEntries = Object.entries(page.args || {});
  const argsHtml = argsEntries.length
    ? `<div class="parse-section-title">路由参数 (args)</div>
       <table class="kv-table"><tbody>${argsEntries.map(([k, v]) =>
         `<tr><th>${esc(k)}</th><td><code class="parse-value">${esc(String(v))}</code></td></tr>`).join('')}</tbody></table>`
    : '<div class="parse-section-title">路由参数 (args)</div><div class="muted-small">无参数</div>';

  return `${header}
    <table class="kv-table"><tbody>
      <tr><th>HyperId</th><td><code class="parse-value">${esc(page.hyperId ?? '-')}</code></td></tr>
      <tr><th>站点</th><td><code class="parse-value">${esc(page.site ?? '-')}</code></td></tr>
      <tr><th>路由</th><td><code class="parse-value">${esc(page.route ?? '-')}</code></td></tr>
      <tr><th>标准 URL</th><td><code class="parse-value">${esc(page.std ?? '-')}</code></td></tr>
      <tr><th>标签</th><td>${tags}</td></tr>
    </tbody></table>
    ${argsHtml}`;
}

function renderLinkCard(link) {
  const header = '<div class="card-title">收藏信息</div>';
  if (!link) {
    return `${header}<div class="empty" style="padding:20px 0">该 URL 未被收藏</div>`;
  }
  const tags = (link.tags || []).length
    ? link.tags.map((t) => `<span class="tag tag-blue">${esc(t)}</span>`).join('')
    : '<span class="muted-small">无</span>';

  return `${header}
    <table class="kv-table"><tbody>
      <tr><th>URL</th><td><code class="parse-value">${esc(link.url ?? '-')}</code></td></tr>
      <tr><th>标题</th><td>${esc(link.title || '-')}</td></tr>
      <tr><th>分类</th><td>${esc(link.category || '无分类')}</td></tr>
      <tr><th>收藏时间</th><td>${esc(formatDate(link.createdAt))}</td></tr>
      <tr><th>标签</th><td>${tags}</td></tr>
    </tbody></table>`;
}
