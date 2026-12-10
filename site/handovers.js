import { timecode } from '../rehearsal/fixtures.js';
import { load, write } from './client.js';
import { button, card, el, field, link, notice, table } from './ui.js';

const asTime = at => at === null || at === undefined ? '—' : timecode(at);

function statusBadge(row) {
  return el('span', { class: 'state-badge state-' + row.status }, row.statusText);
}

function boundaryMarks(row) {
  const marks = [];
  if (row.marks.crossingStart) marks.push('跨入起点');
  if (row.marks.crossingEnd) marks.push('跨过终点');
  if (row.marks.paused) marks.push('暂停于 ' + timecode(row.marks.pausedAt));
  return marks.join(' · ') || '—';
}

function summaryLine(summary) {
  return '共 ' + summary.total + ' 节：已上场 ' + summary.played + ' · 未开始 ' + summary.notStarted
    + ' · 已跳过 ' + summary.skipped + ' · 暂停中 ' + summary.paused
    + (summary.corrected ? ' · 含更正 ' + summary.corrected + ' 节' : '');
}

function rowsTable(rows) {
  return table('时段内节目',
    ['节目', '现场情况', '边界', '计划开始', '计划结束', '实演开始', '实演结束', '偏移秒', '净演出'],
    rows.map(row => [
      row.id + ' ' + row.title + (row.corrected ? '（已更正）' : ''),
      statusBadge(row), boundaryMarks(row),
      timecode(row.planStart), timecode(row.planEnd),
      asTime(row.actualStart), asTime(row.actualEnd),
      row.delay === null ? '—' : (row.delay > 0 ? '+' + row.delay : String(row.delay)),
      asTime(row.played),
    ]));
}

export async function page({ signal }) {
  const fromInput = el('input', { name: 'from', type: 'number', min: 0, max: 7199, value: 0, required: true });
  const toInput = el('input', { name: 'to', type: 'number', min: 0, max: 86400, value: 300, required: true });
  const handlerInput = el('input', { name: 'handler', required: true, maxlength: 40, placeholder: '交班经办人' });
  const noteInput = el('input', { name: 'note', required: true, maxlength: 120, placeholder: '本场确认的现场事实范围' });
  const result = el('div', { 'aria-live': 'polite' });
  const feedback = el('div');
  const inspectButton = button('查看此时段');
  const sealButton = button('确认并生成交班链接', 'submit');
  let latest = null;

  async function inspect() {
    inspectButton.disabled = true;
    result.replaceChildren(notice('正在读取时段…'));
    try {
      latest = await load('window?from=' + Number(fromInput.value) + '&to=' + Number(toInput.value), signal);
      if (signal.aborted) return;
      result.replaceChildren(
        el('p', { class: 'status' }, timecode(latest.window.from) + ' 至 ' + timecode(latest.window.to)
          + ' · 台本第 ' + latest.edition + ' 版 · ' + summaryLine(latest.summary)),
        rowsTable(latest.rows),
      );
    } catch (err) {
      if (!signal.aborted) result.replaceChildren(notice(err.message, true));
    } finally {
      inspectButton.disabled = false;
    }
  }

  inspectButton.addEventListener('click', inspect);

  const form = el('form', {},
    el('div', { class: 'grid' }, field('时段起点（秒）', fromInput), field('时段终点（秒）', toInput)),
    el('div', { class: 'actions' }, inspectButton),
    el('div', { class: 'grid' }, field('经办人', handlerInput), field('交班说明', noteInput)),
    sealButton, feedback);

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (sealButton.disabled) return;
    sealButton.disabled = true;
    try {
      const answer = await write('handover', {
        from: Number(fromInput.value), to: Number(toInput.value),
        handler: handlerInput.value, note: noteInput.value,
      });
      if (signal.aborted) return;
      feedback.replaceChildren(card(
        el('h2', {}, '交班链接已生成'),
        el('p', {}, answer.handler + ' · ' + timecode(answer.window.from) + ' 至 ' + timecode(answer.window.to)),
        link('打开接班人视图：' + answer.id, answer.link)));
      form.hidden = true;
    } catch (err) {
      if (!signal.aborted) feedback.replaceChildren(notice(err.message, true));
    } finally {
      sealButton.disabled = false;
    }
  });

  let handovers = [];
  try {
    handovers = await load('handovers', signal);
  } catch (err) {
    feedback.replaceChildren(notice(err.message, true));
  }
  const list = handovers.length ? table('已生成交班',
    ['生成时间', '时段', '经办人', '说明', '接班人链接'],
    handovers.map(row => [
      row.createdAt, timecode(row.window.from) + ' 至 ' + timecode(row.window.to),
      row.handler, row.note, link(row.id.slice(0, 8) + '…', row.link),
    ])) : notice('尚未生成交班链接。');

  await inspect();
  return [
    el('h1', {}, '时段交班'),
    card(el('h2', {}, '选择交接时段'), form),
    card(el('h2', {}, '时段摘要与偏差'), result),
    card(el('h2', {}, '交班记录'), list, link('查看整场复盘', '#archive')),
  ];
}
