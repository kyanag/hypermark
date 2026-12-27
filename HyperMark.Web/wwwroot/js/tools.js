/**
 * 工具箱：批量重新解析、操作日志回放
 */
import { api } from './api.js';
import { esc, toast, confirmPopover } from './ui.js';

let initialized = false;

export function init() {
  if (initialized) return;
  initialized = true;

  document.getElementById('batchParseAllBtn').addEventListener('click', async (e) => {
    const ok = await confirmPopover({
      anchor: e.currentTarget,
      title: '批量重新解析',
      message: '确定对所有链接进行重新解析吗？这可能需要一些时间。',
      confirmText: '开始重建',
      danger: false,
    });
    if (!ok) return;
    toolLog('开始重新解析全部链接...');
    try {
      const result = await api('/api/parse/batch', { method: 'POST' });
      const msg = `解析完成：共 ${result.total} 条，成功 ${result.success} 条，失败 ${result.fail} 条`;
      toolLog(msg);
      toast(msg);
      document.dispatchEvent(new CustomEvent('hypermark:links-changed'));
    } catch (e) { /* api 已提示 */ }
  });

  document.getElementById('replayLinksBtn').addEventListener('click', async (e) => {
    const ok = await confirmPopover({
      anchor: e.currentTarget,
      title: '操作日志回放',
      message: '确定从操作日志回放链接数据吗？',
      confirmText: '回放日志',
      danger: false,
    });
    if (!ok) return;
    toolLog('开始回放操作日志...');
    try {
      const result = await api('/admin/replay/links', { method: 'POST' });
      const msg = result.message || '回放完成';
      toolLog(msg);
      toast(msg);
      document.dispatchEvent(new CustomEvent('hypermark:links-changed'));
    } catch (e) { /* api 已提示 */ }
  });
}

export function enter() {
  // 无需加载数据
}

function toolLog(msg) {
  const el = document.getElementById('toolLog');
  if (!el) return;
  const time = new Date().toLocaleTimeString('zh-CN');
  el.innerHTML += `<div>[${time}] ${esc(msg)}</div>`;
  el.scrollTop = el.scrollHeight;
}
