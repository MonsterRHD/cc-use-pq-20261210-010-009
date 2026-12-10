import { load } from './client.js';
import { button, card, el, field, link, notice, select, table } from './ui.js';

export async function versions(signal) {
  const history = await load('versions', signal);
  if (!history.length) return notice('尚未签发台本。');
  const log = table('台本签发记录', ['版号', '工作稿', '签发说明', '摘要', '走台单'], history.map(row => [
    String(row.version), String(row.revision), row.note, el('code', {}, row.seal),
    link('查看第 ' + row.version + ' 版走台单', '#sheet?version=' + row.version),
  ]));
  if (history.length === 1) return log;
  const options = Object.fromEntries(history.map(row => [String(row.version), '第 ' + row.version + ' 版']));
  const from = select('from', options, '1');
  const to = select('to', options, String(history.at(-1).version));
  const region = el('div', { 'aria-live': 'polite' });
  const run = button('对照节目与字幕');
  run.addEventListener('click', async () => {
    run.disabled = true;
    region.replaceChildren(notice('正在校对两版台本…'));
    try {
      const diff = await load('compare?from=' + from.value + '&to=' + to.value, signal);
      if (signal.aborted) return;
      const labels = { changed: '变更', added: '增加', removed: '移除' };
      const rows = diff.changes.map(row => [
        row.id, row.title, labels[row.kind],
        row.fields.map(field => field.before + ' → ' + field.after).join('；'),
        row.cues.map(cue => (cue.index + 1) + '. ' + (cue.before?.text ?? '—') + ' → ' + (cue.after?.text ?? '—')).join('；'),
      ]);
      region.replaceChildren(rows.length ? table('台本差异', ['节目号', '节目', '动作', '资料', '字幕'], rows)
        : notice('节目与字幕内容一致。'));
    } catch (err) {
      if (!signal.aborted) region.replaceChildren(notice(err.message, true));
    } finally { run.disabled = false; }
  });
  return card(log, el('div', { class: 'grid' }, field('原版', from), field('比较版本', to)), run, region);
}
