import { kits, roles, teams, timecode } from '../rehearsal/fixtures.js';
import { versions } from './version-view.js';
import { load, write } from './client.js';
import { button, card, el, field, link, notice, select, submit, table } from './ui.js';

const issueText = {
  stage: '舞台未完成换景',
  cast: '同组未完成准备',
  closing: '超出演出场地时间',
  choir: '合唱需要合唱架',
};
function input(name, value, attrs = {}) {
  return el('input', { name, value, required: true, ...attrs });
}

function editor(view, context, messages) {
  const entries = new Map(view.schedule.map(item => [item.id, item]));
  const choose = select('choose', { new: '新增节目', ...Object.fromEntries(view.schedule.map(row => [row.id, row.title])) }, view.schedule[0].id);
  const id = input('id', '', { maxlength: 13 });
  const title = input('title', '', { maxlength: 48 });
  const kind = select('kind', roles);
  const team = select('team', teams);
  const kit = select('kit', Object.fromEntries(Object.entries(kits).map(([key, row]) => [key, row.title])));
  const start = input('start', '0', { type: 'number', min: 0, max: 7199 });
  const duration = input('duration', '60', { type: 'number', min: 20, max: 900 });
  const cues = el('textarea', { name: 'cues', required: true });
  const save = button('保存节目', 'submit');
  const review = button('查找可放置时段');
  const timings = el('div', { 'aria-live': 'polite' });
  const remove = button('删除此节目');
  const form = el('form', {},
    el('div', { class: 'grid' }, field('选择节目', choose), field('节目号', id), field('节目名', title),
      field('类别', kind), field('出演队', team), field('换景配置', kit), field('开场秒数', start), field('时长（秒）', duration)),
    field('字幕，每行填写秒数及文字，以空格分隔', cues),
    el('div', { class: 'actions' }, save, remove, review), timings);
  const fields = { id, title, kind, team, kit, start, duration };
  function selectRow() {
    const row = entries.get(choose.value);
    for (const [key, control] of Object.entries(fields)) {
      const defaults = { kind: 'recital', team: 'host', kit: 'handheld', start: 0, duration: 60 };
      control.value = row?.[key] ?? defaults[key] ?? '';
    }
    id.readOnly = Boolean(row);
    cues.value = row?.cues.map(cue => cue.at + ' ' + cue.text).join('\n') ?? '';
    remove.hidden = !row;
    review.hidden = !row;
    timings.replaceChildren();
  }
  choose.addEventListener('change', selectRow);
  selectRow();
  async function commit(operation, payload) {
    try {
      await write(operation, { ...payload, revision: view.draft.revision });
      if (!context.signal.aborted) await context.reload();
    } catch (err) {
      if (!context.signal.aborted) messages.replaceChildren(notice(err.message, true));
    }
  }
  review.addEventListener('click', async () => {
    const selected = choose.value;
    review.disabled = true;
    try {
      const answer = await load('alternatives?id=' + encodeURIComponent(selected), context.signal);
      if (context.signal.aborted || selected !== choose.value) return;
      if (answer.revision !== view.draft.revision) {
        timings.replaceChildren(notice('工作稿已变更，请重新打开再查时段。', true));
        return;
      }
      timings.replaceChildren(answer.ranges.length
        ? table('当前节目可开场时段', ['起秒', '末秒'], answer.ranges.map(row => [String(row.from), String(row.to)]))
        : notice('现有台本没有可直接使用的时段。'));
    } catch (err) {
      if (!context.signal.aborted) timings.replaceChildren(notice(err.message, true));
    } finally { review.disabled = false; }
  });
  remove.addEventListener('click', async () => {
    if (remove.disabled) return;
    remove.disabled = true;
    try { await commit('remove', { id: choose.value }); }
    finally { remove.disabled = false; }
  });
  submit(form, save, async raw => {
    const item = Object.fromEntries(raw);
    delete item.choose;
    item.start = Number(item.start);
    item.duration = Number(item.duration);
    item.cues = item.cues.split('\n').filter(line => line.trim()).map(line => {
      const parts = /^(\d+)\s+(.+)$/.exec(line.trim());
      return { at: parts ? Number(parts[1]) : null, text: parts?.[2] };
    });
    await commit('save', { card: item });
  });
  return form;
}

export async function page(context) {
  const [view, history] = await Promise.all([load('draft', context.signal), versions(context.signal)]);
  const feedback = el('div', { 'aria-live': 'polite' });
  const sign = button('签发台本', 'submit');
  const form = el('form', {},
    field('签发说明', input('note', '', { maxlength: 120 })), el('div', { class: 'actions' }, sign));
  submit(form, sign, async fields => {
    try {
      await write('sign', { note: fields.get('note'), revision: view.draft.revision });
      if (!context.signal.aborted) await context.reload();
    } catch (err) {
      if (!context.signal.aborted) feedback.replaceChildren(notice(err.message, true));
    }
  });
  const issues = view.issues.map(issue => [issue.id, issueText[issue.code], issue.previous,
    issue.earliest == null ? '—' : timecode(issue.earliest)]);
  return [
    el('h1', {}, '节目校核'),
    card(el('p', {}, '工作稿 ' + view.draft.revision
      + (view.signed ? ' · 最近签发第 ' + view.signed + ' 版' : ' · 尚未签发')),
      table('计划节目', ['编号', '节目', '出演队', '换景', '上场', '退场'], view.schedule.map(row => [
        row.id, row.title, teams[row.team], kits[row.kit].title, timecode(row.start), timecode(row.start + row.duration),
      ]))),
    card(el('h2', {}, '修改节目'), editor(view, context, feedback)),
    card(el('h2', {}, '确认签发'), issues.length ? table('待处理冲突', ['节目', '问题', '前序', '最早可开'], issues)
      : notice('舞台、出演队和场地时段校核通过。'), form, feedback, link('返回场控', '#desk')),
    card(el('h2', {}, '已签发版本'), history),
  ];
}
