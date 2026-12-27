/**
 * 通用 UI 工具：转义、Toast、模态框、标签颜色、时间格式
 */
import { setErrorToastHandler } from './api.js';

export function esc(s) {
  if (s == null) return '';
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

export function toast(msg, type = 'success') {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  const el = document.createElement('div');
  el.className = 'toast toast-' + (type === 'error' ? 'error' : type === 'info' ? 'info' : 'success');
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

// api.js 内部的默认错误提示统一走 toast
setErrorToastHandler((msg) => toast(msg, 'error'));

export function getTagColorClass(name) {
  if (!name) return 'tag-gray';
  if (name.startsWith('system:')) return 'tag-gray';
  const colors = ['tag-blue', 'tag-green', 'tag-orange', 'tag-purple', 'tag-red'];
  let h = 0;
  for (let i = 0; i < name.length; i++) h = name.charCodeAt(i) + ((h << 5) - h);
  return colors[Math.abs(h) % colors.length];
}

export function formatDate(dateStr) {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('zh-CN');
}

export function formatDateTime(dateStr) {
  if (!dateStr) return { date: '-', time: '' };
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return { date: '-', time: '' };
  const pad = (n) => String(n).padStart(2, '0');
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`,
  };
}

// ==================== 模态框 ====================

let modalOnClose = null;

export function showModal(title, bodyHtml, footerHtml, { wide = false, onClose = null } = {}) {
  const overlay = document.getElementById('modalOverlay');
  const content = document.getElementById('modalContent');
  if (!overlay || !content) return;

  modalOnClose = onClose || null;
  content.className = 'modal' + (wide ? ' modal-lg' : '');
  content.innerHTML = `
    <div class="modal-header">
      <h3>${esc(title)}</h3>
      <button class="modal-close" type="button" aria-label="关闭">&times;</button>
    </div>
    <div class="modal-body">${bodyHtml}</div>
    <div class="modal-footer">${footerHtml}</div>`;
  content.querySelector('.modal-close')?.addEventListener('click', closeModal);
  overlay.classList.add('show');
}

export function closeModal() {
  const overlay = document.getElementById('modalOverlay');
  if (!overlay || !overlay.classList.contains('show')) return;
  overlay.classList.remove('show');
  const cb = modalOnClose;
  modalOnClose = null;
  if (cb) cb();
}

export function isModalOpen() {
  return document.getElementById('modalOverlay')?.classList.contains('show') || false;
}

// ==================== 锚定确认浮层 ====================

let activePopover = null;

function normalizeAnchor(anchor) {
  if (!anchor) {
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    return { left: cx, right: cx, top: cy, bottom: cy };
  }
  if (typeof anchor.getBoundingClientRect === 'function') {
    const rect = anchor.getBoundingClientRect();
    // 元素已被移除或不可见时，退回到视口中央
    if (!rect.width && !rect.height && !rect.left && !rect.top) {
      const cx = window.innerWidth / 2;
      const cy = window.innerHeight / 2;
      return { left: cx, right: cx, top: cy, bottom: cy };
    }
    return rect;
  }
  return anchor;
}

/**
 * 在触发元素旁弹出确认浮层，返回 Promise<boolean>。
 * message 中的 HTML 需由调用方自行转义。
 * anchor 可以是元素、DOMRect 或 {left,right,top,bottom}。
 */
export function confirmPopover({
  anchor,
  title = '',
  message = '',
  confirmText = '确认',
  cancelText = '取消',
  danger = true,
  checkboxLabel = '',
}) {
  if (activePopover) activePopover.cancel();

  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'confirm-popover';
    el.setAttribute('role', 'dialog');
    el.innerHTML = `
      ${title ? `<div class="confirm-popover-title">${esc(title)}</div>` : ''}
      <div class="confirm-popover-body">${message}</div>
      ${checkboxLabel ? `<label class="checkbox-row confirm-popover-check">
        <input type="checkbox">
        <span>${esc(checkboxLabel)}</span>
      </label>` : ''}
      <div class="confirm-popover-actions">
        <button class="btn btn-sm btn-default" type="button" data-role="cancel">${esc(cancelText)}</button>
        <button class="btn btn-sm ${danger ? 'btn-danger' : 'btn-primary'}" type="button" data-role="confirm">${esc(confirmText)}</button>
      </div>`;

    const cancelBtn = el.querySelector('[data-role="cancel"]');
    const confirmBtn = el.querySelector('[data-role="confirm"]');
    const checkbox = el.querySelector('input[type="checkbox"]');

    if (checkbox) {
      confirmBtn.disabled = true;
      checkbox.addEventListener('change', () => {
        confirmBtn.disabled = !checkbox.checked;
      });
    }

    let settled = false;
    const position = () => {
      const rect = normalizeAnchor(anchor);
      const popRect = el.getBoundingClientRect();
      const gap = 8;
      const margin = 8;
      let placement = 'bottom';
      let top = rect.bottom + gap;
      if (top + popRect.height > window.innerHeight - margin) {
        const above = rect.top - popRect.height - gap;
        if (above >= margin) {
          top = above;
          placement = 'top';
        } else {
          top = Math.max(margin, Math.min(top, window.innerHeight - popRect.height - margin));
        }
      }
      let left = rect.right - popRect.width;
      if (left < margin) left = rect.left;
      left = Math.max(margin, Math.min(left, window.innerWidth - popRect.width - margin));
      el.style.left = `${Math.round(left)}px`;
      el.style.top = `${Math.round(top)}px`;
      el.dataset.placement = placement;
    };

    const onOutside = (e) => {
      if (!el.contains(e.target)) finish(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      }
    };
    const onReflow = () => position();

    const finish = (value) => {
      if (settled) return;
      settled = true;
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onReflow);
      window.removeEventListener('scroll', onReflow, true);
      el.remove();
      if (activePopover && activePopover.el === el) activePopover = null;
      resolve(value);
    };

    cancelBtn.addEventListener('click', () => finish(false));
    confirmBtn.addEventListener('click', () => finish(true));

    el.style.visibility = 'hidden';
    document.body.appendChild(el);
    activePopover = { el, cancel: () => finish(false) };

    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onReflow);
    window.addEventListener('scroll', onReflow, true);

    position();
    el.style.visibility = '';
    (checkbox || cancelBtn).focus({ preventScroll: true });
  });
}

// 初始化模态框的全局关闭事件（点击遮罩、Esc）
const overlayEl = document.getElementById('modalOverlay');
if (overlayEl) {
  overlayEl.addEventListener('click', (e) => {
    if (e.target === overlayEl) closeModal();
  });
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isModalOpen()) closeModal();
});
