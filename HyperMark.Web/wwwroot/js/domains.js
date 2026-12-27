/**
 * 域名映射管理（附属域名 → 主域名 / 站点 ID）
 */
import { api } from './api.js';
import { esc, toast, confirmPopover } from './ui.js';

let initialized = false;
let currentMappings = [];
let inlineAddTarget = null;

export function init() {
  if (initialized) return;
  initialized = true;

  const listEl = document.getElementById('domainList');
  listEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === 'delete') {
      deleteDomainMapping(btn.dataset.domain || '', btn.dataset.cname || '', btn);
    } else if (action === 'add') {
      inlineAddTarget = btn.dataset.cname || '';
      renderDomainList(currentMappings);
    } else if (action === 'cancel-inline') {
      inlineAddTarget = null;
      renderDomainList(currentMappings);
    }
  });
  listEl.addEventListener('submit', (e) => {
    const form = e.target.closest('.cname-inline-add');
    if (!form) return;
    e.preventDefault();
    const input = form.querySelector('input');
    submitInlineAdd(form.dataset.cname || '', input?.value || '');
  });

  const bulkInput = document.getElementById('bulkCnameInput');
  bulkInput.addEventListener('input', renderBulkPreview);
  document.getElementById('bulkCnameSubmit').addEventListener('click', submitBulkMappings);
  renderBulkPreview();
}

export async function enter() {
  await loadDomainCnames();
}

async function loadDomainCnames() {
  const container = document.getElementById('domainList');
  try {
    const mappings = await api('/api/domain-cnames', { silent: true });
    currentMappings = Array.isArray(mappings) ? mappings : [];
    renderDomainList(currentMappings);
  } catch (e) {
    container.innerHTML = `<div class="empty">加载失败：${esc(e.message)}</div>`;
  }
}

function groupMappings(mappings) {
  const groups = new Map();
  for (const m of mappings) {
    if (!groups.has(m.cname)) groups.set(m.cname, []);
    groups.get(m.cname).push(m.domain);
  }
  return groups;
}

function renderDomainList(mappings) {
  const container = document.getElementById('domainList');
  if (!mappings.length) {
    container.innerHTML = `<div class="empty cname-empty">
      <div class="cname-empty-icon">🌐</div>
      <div>暂无域名映射</div>
      <div class="muted-small">在右侧填写映射后点击「确认添加」</div>
    </div>`;
    return;
  }

  const groups = groupMappings(mappings);
  let html = '<div class="cname-groups">';
  for (const [cname, domains] of groups) {
    const inlineForm = inlineAddTarget === cname
      ? `<form class="cname-inline-add" data-cname="${esc(cname)}">
          <input id="inlineAliasInput" type="text" placeholder="输入附属域名..." autocomplete="off">
          <button class="btn btn-sm btn-primary" type="submit">添加</button>
          <button class="btn btn-sm btn-default" type="button" data-action="cancel-inline">取消</button>
        </form>`
      : `<button class="cname-add-btn" type="button" data-action="add" data-cname="${esc(cname)}">＋ 新增附属域名</button>`;

    html += `<section class="cname-group">
      <header class="cname-group-header">
        <div class="cname-group-title">
          <span class="cname-group-icon">🌐</span>
          <div class="cname-group-target-wrap">
            <span class="cname-group-label">主域名 / 站点 ID</span>
            <code class="cname-group-target">${esc(cname)}</code>
          </div>
        </div>
        <span class="cname-group-count">${domains.length} 个附属域名</span>
      </header>
      <div class="cname-group-body">
        <ul class="cname-domain-list">
          ${domains.map((domain) => `<li class="cname-domain-item">
            <code class="cname-domain-name" title="${esc(domain)}">${esc(domain)}</code>
            <button class="btn btn-sm btn-danger cname-remove-btn" type="button" data-action="delete"
              data-domain="${esc(domain)}" data-cname="${esc(cname)}"
              title="删除映射" aria-label="删除 ${esc(domain)} 的映射">删除</button>
          </li>`).join('')}
        </ul>
        ${inlineForm}
      </div>
    </section>`;
  }
  html += '</div>';
  container.innerHTML = html;

  if (inlineAddTarget) {
    const input = document.getElementById('inlineAliasInput');
    input?.focus();
  }
}

async function submitInlineAdd(cname, rawDomain) {
  const domain = rawDomain.trim();
  if (!domain) {
    toast('请输入附属域名', 'error');
    return;
  }
  try {
    await api('/api/domain-cnames', {
      method: 'POST',
      body: JSON.stringify({ domain, cname }),
      silent: true,
    });
    inlineAddTarget = null;
    toast('域名映射添加成功');
    await loadDomainCnames();
  } catch (e) {
    toast(`添加失败：${e.message}`, 'error');
  }
}

function parseBulkMappings(text) {
  const mappings = [];
  const errors = [];
  const seen = new Set();
  const lines = text.split(/\r?\n/);

  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (!line) return;
    const parts = line.split(/[\s\t]+/);
    if (parts.length !== 2) {
      errors.push(`第 ${index + 1} 行格式错误，应为「附属域名 目标域名/站点id」`);
      return;
    }
    const [domain, cname] = parts;
    if (seen.has(domain)) {
      errors.push(`第 ${index + 1} 行：附属域名 "${domain}" 重复`);
      return;
    }
    seen.add(domain);
    mappings.push({ domain, cname });
  });

  return { mappings, errors };
}

function renderBulkPreview() {
  const input = document.getElementById('bulkCnameInput');
  const previewEl = document.getElementById('bulkCnamePreview');
  const statusEl = document.getElementById('bulkCnameStatus');
  const submitBtn = document.getElementById('bulkCnameSubmit');
  if (!input || !previewEl || !statusEl || !submitBtn) return;

  const { mappings, errors } = parseBulkMappings(input.value);
  const groups = groupMappings(mappings);

  let html = '';
  if (!input.value.trim()) {
    html = '<div class="muted-small">输入映射后将在此处预览</div>';
  } else if (groups.size) {
    html += '<div class="cname-preview"><div class="cname-preview-title">解析预览</div>';
    for (const [cname, domains] of groups) {
      html += `<div class="cname-preview-group">
        <div class="cname-preview-target"><code>${esc(cname)}</code></div>
        ${domains.map((d) => `<div class="cname-preview-domain">${esc(d)}</div>`).join('')}
      </div>`;
    }
    html += '</div>';
  }
  if (errors.length) {
    html += `<div class="cname-preview-errors">${errors.map(esc).join('<br>')}</div>`;
  }
  previewEl.innerHTML = html;

  const canSubmit = mappings.length > 0 && errors.length === 0;
  submitBtn.disabled = !canSubmit;
  if (errors.length) {
    statusEl.textContent = `存在 ${errors.length} 处格式问题，请修正后再提交`;
    statusEl.className = 'json-status invalid';
  } else if (mappings.length) {
    statusEl.textContent = `已解析 ${mappings.length} 条映射，确认后提交`;
    statusEl.className = 'json-status valid';
  } else {
    statusEl.textContent = '';
    statusEl.className = 'json-status';
  }
}

async function submitBulkMappings() {
  const input = document.getElementById('bulkCnameInput');
  const submitBtn = document.getElementById('bulkCnameSubmit');
  const { mappings, errors } = parseBulkMappings(input.value);
  if (!mappings.length || errors.length) return;

  submitBtn.disabled = true;
  submitBtn.textContent = '提交中...';
  let success = 0;
  let failed = 0;
  for (const mapping of mappings) {
    try {
      await api('/api/domain-cnames', {
        method: 'POST',
        body: JSON.stringify(mapping),
        silent: true,
      });
      success++;
    } catch (e) {
      failed++;
    }
  }
  submitBtn.textContent = '确认添加';
  toast(
    failed ? `添加完成：成功 ${success} 个，失败 ${failed} 个` : `已添加 ${success} 个映射`,
    failed ? 'error' : 'success',
  );
  if (success > 0) input.value = '';
  renderBulkPreview();
  await loadDomainCnames();
}

async function deleteDomainMapping(domain, cname, anchor) {
  if (!domain) return;
  const ok = await confirmPopover({
    anchor,
    title: '确认删除映射',
    message: `确定删除附属域名 "<strong>${esc(domain)}</strong>" 到 "<strong>${esc(cname)}</strong>" 的映射吗？`,
    confirmText: '删除映射',
    danger: true,
  });
  if (!ok) return;

  try {
    await api('/api/domain-cnames/' + encodeURIComponent(domain), { method: 'DELETE', silent: true });
    toast('删除成功');
    await loadDomainCnames();
  } catch (e) {
    toast(`删除失败：${e.message}`, 'error');
  }
}

// 保留旧函数名供潜在调用
export { submitBulkMappings as addDomainCname };
