/**
 * 标签管理：搜索、新增、编辑、删除（显示受影响的链接数）
 */
import { api } from './api.js';
import { esc, toast, getTagColorClass, formatDate, showModal, closeModal, confirmPopover } from './ui.js';
import { state, refreshSharedState } from './state.js';

let keyword = '';
let initialized = false;

export function init() {
  if (initialized) return;
  initialized = true;

  document.getElementById('addTagBtn').addEventListener('click', () => openTagModal());
  document.getElementById('tagSearch').addEventListener('input', (e) => {
    keyword = e.target.value;
    renderTagList();
  });
  document.getElementById('tagList').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const id = Number(btn.dataset.id);
    const tag = state.tags.find((t) => t.id === id);
    if (!tag) return;
    if (btn.dataset.action === 'edit') openTagModal(tag);
    else if (btn.dataset.action === 'delete') handleDelete(tag, btn);
  });
}

export async function enter() {
  await refreshSharedState();
  renderTagList();
}

function renderTagList() {
  const container = document.getElementById('tagList');
  const countEl = document.getElementById('tagCount');
  const kw = keyword.trim().toLowerCase();
  const tags = state.tags.filter((t) => {
    if (!kw) return true;
    return (t.name || '').toLowerCase().includes(kw) || (t.title || '').toLowerCase().includes(kw);
  });

  countEl.textContent = kw
    ? `筛选 ${tags.length} / 共 ${state.tags.length} 个`
    : `共 ${state.tags.length} 个`;

  if (!tags.length) {
    container.innerHTML = `<div class="empty">${state.tags.length ? '无匹配标签' : '暂无标签'}</div>`;
    return;
  }

  let html = '<div class="table-wrap"><table><thead><tr>' +
    '<th>ID</th><th>名称</th><th>标题</th><th>创建时间</th><th>操作</th>' +
    '</tr></thead><tbody>';
  for (const t of tags) {
    const cls = getTagColorClass(t.name);
    html += `<tr>
      <td>${t.id}</td>
      <td><span class="tag ${cls}">${esc(t.name)}</span></td>
      <td>${esc(t.title || '-')}</td>
      <td>${esc(formatDate(t.createdAt))}</td>
      <td class="actions">
        <button class="btn btn-sm btn-default" type="button" data-action="edit" data-id="${t.id}">编辑</button>
        <button class="btn btn-sm btn-danger" type="button" data-action="delete" data-id="${t.id}">删除</button>
      </td></tr>`;
  }
  html += '</tbody></table></div>';
  container.innerHTML = html;
}

function openTagModal(tag = null) {
  const isEdit = !!tag;
  const body = `
    <div class="form-group">
      <label for="editTagName">名称</label>
      <input id="editTagName" type="text" value="${esc(tag?.name || '')}" autocomplete="off">
      <div class="form-help">用于链接的标签匹配，例如 javascript</div>
    </div>
    <div class="form-group">
      <label for="editTagTitle">标题</label>
      <input id="editTagTitle" type="text" value="${esc(tag?.title || '')}" autocomplete="off">
      <div class="form-help">可选，显示名称，例如 JavaScript</div>
    </div>
    <div class="json-status" id="editTagStatus"></div>`;
  const footer = `
    <button class="btn btn-default" type="button" id="editTagCancel">取消</button>
    <button class="btn btn-primary" type="button" id="editTagSave">保存</button>`;

  showModal(isEdit ? '编辑标签' : '添加标签', body, footer);

  const nameEl = document.getElementById('editTagName');
  const titleEl = document.getElementById('editTagTitle');
  const statusEl = document.getElementById('editTagStatus');
  const saveBtn = document.getElementById('editTagSave');

  const setStatus = (msg, tone = '') => {
    statusEl.textContent = msg;
    statusEl.className = 'json-status' + (tone ? ` ${tone}` : '');
  };

  const save = async () => {
    const name = nameEl.value.trim();
    const title = titleEl.value.trim();
    if (!name) {
      setStatus('名称不能为空', 'invalid');
      nameEl.focus();
      return;
    }
    saveBtn.disabled = true;
    saveBtn.textContent = isEdit ? '保存中...' : '创建中...';
    try {
      if (isEdit) {
        await api('/api/tags/' + tag.id, {
          method: 'PUT',
          body: JSON.stringify({ name, title }),
          silent: true,
        });
      } else {
        await api('/api/tags', {
          method: 'POST',
          body: JSON.stringify({ name, title: title || name }),
          silent: true,
        });
      }
      closeModal();
      toast(isEdit ? '保存成功' : '标签添加成功');
      await refreshSharedState();
      renderTagList();
    } catch (e) {
      setStatus(`${isEdit ? '保存' : '创建'}失败：${e.message}`, 'invalid');
    } finally {
      if (document.body.contains(saveBtn)) {
        saveBtn.disabled = false;
        saveBtn.textContent = '保存';
      }
    }
  };

  document.getElementById('editTagCancel').addEventListener('click', closeModal);
  saveBtn.addEventListener('click', save);
  nameEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); save(); }
  });
  titleEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); save(); }
  });
  nameEl.focus();
  nameEl.select();
}

async function handleDelete(tag, anchor) {
  let countText = '未知';
  try {
    const result = await api('/api/links?tags=' + encodeURIComponent(tag.name) + '&limit=1', { silent: true });
    countText = String(result.total ?? 0);
  } catch (e) { /* 保留未知 */ }

  const ok = await confirmPopover({
    anchor,
    title: '确认删除标签',
    message: `确定要删除标签 "<strong>${esc(tag.name)}</strong>" 吗？<br>` +
      `该标签会从 <strong>${esc(countText)}</strong> 条链接中移除。`,
    confirmText: '确认删除',
    danger: true,
  });
  if (!ok) return;

  try {
    await api('/admin/tags/' + tag.id, { method: 'DELETE' });
    toast('标签已删除');
    await refreshSharedState();
    renderTagList();
  } catch (e) { /* api 已提示 */ }
}
