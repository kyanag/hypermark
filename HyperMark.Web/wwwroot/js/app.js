/**
 * 管理后台入口：hash 路由、侧边栏切换、共享状态初始化
 */
import { changeApiKey } from './api.js';
import { loadSharedState } from './state.js';
import * as sites from './sites.js';
import * as links from './links.js';
import * as categories from './categories.js';
import * as tags from './tags.js';
import * as domains from './domains.js';
import * as parse from './parse.js';
import * as tools from './tools.js';

const PANELS = { sites, links, categories, tags, domains, parse, tools };
const VALID = Object.keys(PANELS);
const initialized = new Set();
let currentPanel = '';

async function switchPanel(name) {
  if (!VALID.includes(name)) name = 'sites';
  if (name === currentPanel) return;
  currentPanel = name;

  document.querySelectorAll('.sidebar .nav-item[data-panel]').forEach((el) => {
    el.classList.toggle('active', el.dataset.panel === name);
  });
  document.querySelectorAll('.panel').forEach((el) => {
    el.classList.toggle('active', el.id === 'panel-' + name);
  });

  const mod = PANELS[name];
  try {
    if (!initialized.has(name)) {
      mod.init?.();
      initialized.add(name);
    }
    await mod.enter?.();
  } catch (e) {
    console.error(`初始化面板 ${name} 失败`, e);
  }
}

function panelFromHash() {
  const name = location.hash.replace(/^#\/?/, '');
  return VALID.includes(name) ? name : '';
}

async function main() {
  document.getElementById('changeApiKeyBtn')?.addEventListener('click', changeApiKey);

  document.querySelectorAll('.sidebar .nav-item[data-panel]').forEach((el) => {
    el.addEventListener('click', () => {
      const panel = el.dataset.panel;
      if (!VALID.includes(panel)) return;
      if (location.hash === '#' + panel) {
        switchPanel(panel);
      } else {
        location.hash = '#' + panel;
      }
    });
  });

  window.addEventListener('hashchange', () => {
    const panel = panelFromHash() || 'sites';
    switchPanel(panel);
  });

  await loadSharedState();

  const initial = panelFromHash() || 'sites';
  if (location.hash !== '#' + initial) {
    history.replaceState(null, '', '#' + initial);
  }
  await switchPanel(initial);
}

main();
