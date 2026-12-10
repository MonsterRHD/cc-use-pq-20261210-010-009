import { stepNames, timecode } from '../rehearsal/fixtures.js';
import { load, write } from './client.js';
import { button, card, el, field, link, notice, select, table } from './ui.js';

const asTime = at => at === null ? '—' : timecode(at);

function eventRows(records) {
  return table('现场原据', ['操作版本', '时间', '动作', '节目', '说明', '更正'], records.map(row => [
    String(row.revision), timecode(row.at), stepNames[row.kind], row.card, row.memo,
    row.corrected
      ? (row.correctedFrom !== undefined ? '原值 ' + row.correctedFrom + ' 秒' : '原说明：' + row.correctedMemo)
      : '—',
  ]));
}

function correctionForm(report, refresh) {
  const finishOptions = Object.fromEntries(report.events
    .filter(row => row.kind === 'finished')
    .map(row => [String(row.revision), row.revision + ' · ' + row.card + ' 退场（' + row.at + ' 秒）']));
  const memoOptions = Object.fromEntries(report.events
    .filter(row => row.card !== null)
    .map(row => [String(row.revision), row.revision + ' · ' + stepNames[row.kind] + ' · ' + row.card]));
  const type = select('amendType', { finish: '更正退场秒数', memo: '更正现场说明' }, 'finish');
  const target = select('amendTarget', finishOptions);
  const at = el('input', { name: 'at', type: 'number', min: 0, max: 86400, required: true });
  const memo = el('input', { name: 'memo', required: true, maxlength: 120 });
  const reason = el('input', { name: 'reason', required: true, maxlength: 120, placeholder: '纸面记录确认依据' });
  const feedback = el('div', { 'aria-live': 'polite' });
  const submitButton = button('确认纸面更正', 'submit');

  function adapt() {
    const isFinish = type.value === 'finish';
    target.replaceChildren(...Object.entries(isFinish ? finishOptions : memoOptions)
      .map(([key, title]) => el('option', { value: key }, title)));
    at.parentElement.hidden = !isFinish;
    memo.parentElement.hidden = isFinish;
  }
  type.addEventListener('change', adapt);
  adapt();

  const form = el('form', {},
    el('div', { class: 'grid' }, field('更正类型', type), field('原操作版本', target)),
    el('div', { class: 'grid' }, field('更正后秒数', at), field('更正后说明', memo)),
    field('确认依据', reason), submitButton, feedback);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submitButton.disabled) return;
    submitButton.disabled = true;
    try {
      const payload = {
        revision: Number(target.value), type: type.value, reason: reason.value,
        ...(type.value === 'finish' ? { at: Number(at.value) } : { memo: memo.value }),
      };
      await write('amend', payload);
      feedback.replaceChildren(notice('更正已确认；旧交班链接仍保留原显示。'));
      await refresh();
    } catch (err) {
      feedback.replaceChildren(notice(err.message, true));
    } finally {
      submitButton.disabled = false;
    }
  });
  return card(el('h2', {}, '纸面记录更正'),
    el('p', {}, '落幕后确认积压的纸面记录。更正进入新交班范围，已生成的交班快照不会被改写。'),
    form);
}

export async function page({ signal, reload }) {
  const report = await load('archive', signal);
  const diagram = el('canvas', { width: 720, height: 250, 'aria-hidden': true });
  const selector = select('program', { all: '全部节目', ...Object.fromEntries(report.cards.map(row => [row.id, row.title])) });
  const records = el('div');
  const feedback = el('div');
  const showPlot = button('展开实演时间线');
  const extent = Math.max(report.last, ...report.cards.map(row => row.plannedEnd));
  let draw;

  function selectRows() {
    records.replaceChildren(eventRows(report.events.filter(row => selector.value === 'all' || row.card === selector.value)));
    if (draw) draw(diagram, report.cards, extent, selector.value);
  }

  selector.addEventListener('change', selectRows);
  showPlot.addEventListener('click', async () => {
    if (showPlot.disabled) return;
    showPlot.disabled = true;
    try {
      ({ draw } = await import('./plot.js'));
      if (signal.aborted) return;
      selectRows();
      diagram.hidden = false;
      showPlot.hidden = true;
    } catch (err) {
      feedback.replaceChildren(notice(err.message, true));
    } finally {
      showPlot.disabled = false;
    }
  });
  selectRows();
  diagram.hidden = true;
  const schedule = table('计划与实演', ['节目', '计划', '实演', '跳过', '暂停', '净演出', '更正'], report.cards.map(row => [
    row.title, timecode(row.plan), asTime(row.from) + ' 至 ' + asTime(row.to),
    asTime(row.skippedAt), timecode(row.idle), asTime(row.played), row.corrected ? '已更正' : '—',
  ]));
  const turnovers = report.turnarounds.length ? table('实际换景',
    ['前一节目', '接台节目', '最低秒数', '实际秒数', '余量'],
    report.turnarounds.map(row => [row.fromTitle, row.title, row.required, row.observed,
      row.deviation < 0 ? '压缩 ' + Math.abs(row.deviation) + ' 秒' : row.deviation + ' 秒']))
    : notice('尚无相邻上场记录。');
  const amendmentLog = report.amendments.length ? table('已确认更正',
    ['类型', '原操作版本', '确认时间', '依据', '更正内容'],
    report.amendments.map(item => [
      item.type === 'finish' ? '退场秒数' : '现场说明', String(item.revision),
      item.confirmedAt, item.reason, item.type === 'finish' ? item.at + ' 秒' : item.memo,
    ])) : null;
  return [
    el('h1', {}, '演出复盘'),
    card(el('p', {}, '使用台本第 ' + report.edition + ' 版（开场版本）'), el('code', {}, report.seal), schedule, turnovers),
    report.state === 'done' ? correctionForm(report, reload) : notice('落幕后才能登记纸面记录更正。'),
    card(el('h2', {}, '实演和原据'), field('筛选节目', selector), showPlot, diagram, feedback, records,
      amendmentLog, link('下载演出 CSV', '/api/archive.csv'), link('打开时段交班', '#handovers')),
  ];
}
