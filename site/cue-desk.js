import { kits, publicStates, teams, timecode } from '../rehearsal/fixtures.js';
import { load, write } from './client.js';
import { button, card, el, field, link, notice, select, submit, table } from './ui.js';

function choices(view) {
  if (view.state === 'idle') return view.latestVersion ? { open: '开场' } : {};
  if (view.state === 'done') return {};
  if (view.state === 'paused') return { resume: '恢复演出' };
  if (!view.current) return { close: '落幕' };
  if (!view.active) return { start: '节目上场', skip: '跳过节目' };
  return {
    ...(view.cue + 1 < view.current.cues.length ? { caption: '发送下一段字幕' } : {}),
    pause: '暂停演出', finish: '节目退场',
  };
}

function command(view, context) {
  const options = choices(view);
  if (!Object.keys(options).length) return null;
  const action = select('action', options);
  const memo = el('input', { name: 'memo', required: true, maxlength: 120 });
  const at = el('input', { name: 'at', type: 'number', min: view.lastAt, max: 86400, value: view.lastAt, required: true });
  const help = el('p');
  const feedback = el('div', { 'aria-live': 'polite' });
  const commit = button('登记场控', 'submit');
  const form = el('form', {}, el('div', { class: 'grid' },
    field('现场动作', action), field('现场秒数', at), field('现场说明', memo)), help, commit, feedback);
  function explain() {
    const cue = view.current?.cues[view.cue + 1];
    help.textContent = action.value === 'caption' && cue
      ? '字幕：' + cue.text + ' · 最早可发 ' + timecode(view.started + view.pausedFor + cue.at)
      : '状态变化会同步到投影屏。';
  }
  action.addEventListener('change', explain);
  explain();
  submit(form, commit, async values => {
    try {
      await write('operate', {
        revision: view.revision, action: values.get('action'), at: Number(values.get('at')),
        memo: values.get('memo'), card: view.current?.id, version: view.latestVersion,
        ...(values.get('action') === 'caption' && { cue: view.cue + 1 }),
      });
      if (!context.signal.aborted) await context.reload();
    } catch (err) {
      if (!context.signal.aborted) {
        const refresh = button('读取当前舞台');
        refresh.addEventListener('click', context.reload);
        feedback.replaceChildren(notice(err.message, true), refresh);
      }
    }
  });
  return card(el('h2', {}, '登记现场动作'), form);
}

export async function page(context) {
  const view = await load('desk', context.signal);
  const current = view.current;
  return [
    el('h1', {}, '现场场控'),
    card(el('p', { class: 'status', 'data-state': view.state }, publicStates[view.state]),
      el('p', { 'data-revision': view.revision }, '操作版本 ' + view.revision
        + (view.version ? ' · 使用台本第 ' + view.version + ' 版' : '')),
      el('p', {}, '已演 ' + view.completedCount + ' 节 · 跳过 ' + view.skippedCount + ' 节'),
      !view.latestVersion && notice('先校核节目并签发可用台本。'),
      current && el('h2', {}, current.title + ' · ' + teams[current.team]),
      current && el('p', {}, kits[current.kit].title + ' · 计划 ' + timecode(current.start)),
      view.turnaround && notice('承接 ' + view.turnaround.previous + '，计划换景 '
        + view.turnaround.required + ' 秒，建议 ' + timecode(view.turnaround.earliest) + ' 后上场。'),
      view.active && table('字幕台本', ['顺序', '台本秒数', '字幕', '已发'], current.cues.map((cue, index) => [
        String(index + 1), timecode(cue.at), cue.text, index <= view.cue ? '是' : '否',
      ]))),
    command(view, context),
    link('打开投影屏', '/screen'),
  ].filter(Boolean);
}
