import { publicStates } from '../rehearsal/fixtures.js';
import { el, notice } from './ui.js';

export async function projector({ signal }) {
  let latest = null;
  let etag;
  const indicator = el('p', { class: 'status', role: 'status' }, '正在连接现场');
  const title = el('h1', {}, '校园联演');
  const text = el('p', { class: 'caption', 'aria-live': 'polite' });
  const next = el('p');
  const warning = el('div');
  let timer;

  function render(snapshot) {
    indicator.textContent = publicStates[snapshot.state];
    indicator.dataset.state = snapshot.state;
    title.textContent = snapshot.now?.title ?? '校园联演';
    text.textContent = snapshot.state === 'paused' ? '请稍候' : snapshot.now?.caption ?? '';
    next.textContent = snapshot.next && snapshot.state !== 'paused' ? '下一节：' + snapshot.next : '';
  }

  async function refresh() {
    try {
      const response = await fetch('/api/screen', { signal, headers: etag ? { 'If-None-Match': etag } : {} });
      if (response.status !== 304) {
        if (!response.ok) throw new Error('无法读取舞台状态');
        const snapshot = await response.json();
        if (signal.aborted) return;
        if (latest && snapshot.revision < latest.revision) return;
        latest = snapshot;
        etag = response.headers.get('ETag');
        render(snapshot);
      }
      warning.replaceChildren();
    } catch (error) {
      if (signal.aborted) return;
      delete indicator.dataset.state;
      indicator.textContent = '现场状态待核';
      text.textContent = '';
      next.textContent = '';
      etag = undefined;
      warning.replaceChildren(notice('连接中断，恢复后将重新读取现场。', true));
    } finally {
      if (!signal.aborted) timer = setTimeout(refresh, 420);
    }
  }

  signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  await refresh();
  return [el('section', { class: 'projector' }, indicator, title, text, next), warning];
}
