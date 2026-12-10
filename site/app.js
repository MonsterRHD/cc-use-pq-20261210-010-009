import { el, link, notice } from './ui.js';
import { projector } from './screen.js';

const workspace = document.querySelector('#workspace');
const menu = document.querySelector('#navigation');
const modules = {
  sheet: () => import('./print-sheet.js'),
  desk: () => import('./cue-desk.js'),
  draft: () => import('./score-editor.js'),
  archive: () => import('./archive.js'),
  handovers: () => import('./handovers.js'),
  handover: () => import('./handover-view.js'),
};
let active;

function locationOf() {
  if (location.pathname === '/screen') return 'screen';
  const key = location.hash.slice(1).split('?')[0];
  return Object.hasOwn(modules, key) ? key : 'desk';
}

async function show(focus = false) {
  active?.abort();
  active = new AbortController();
  const { signal } = active;
  const area = locationOf();
  const nav = [['desk', '场控'], ['draft', '节目校核'], ['archive', '演出复盘'], ['handovers', '时段交班']];
  menu.replaceChildren(el('div', { class: 'wrap' },
    el('strong', {}, '校园联演控场台'), area !== 'screen' && el('nav', { 'aria-label': '工作区' },
      nav.map(([key, name]) => el('a', { href: '#' + key, 'aria-current': key === area ? 'page' : null }, name)),
      link('投影屏', '/screen'))));
  workspace.setAttribute('aria-busy', 'true');
  workspace.replaceChildren(notice('正在加载工作区…'));
  try {
    const display = area === 'screen' ? projector : (await modules[area]()).page;
    if (signal.aborted) return;
    const elements = await display({ signal, reload: () => show(true) });
    if (signal.aborted) return;
    workspace.replaceChildren(...elements);
    if (focus) workspace.focus();
  } catch (err) {
    if (!signal.aborted) workspace.replaceChildren(notice(err.message, true));
  } finally {
    if (!signal.aborted) workspace.setAttribute('aria-busy', 'false');
  }
}

window.addEventListener('hashchange', () => show(true));
show();
