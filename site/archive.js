import { stepNames, timecode } from '../rehearsal/fixtures.js';
import { load } from './client.js';
import { button, card, el, field, link, notice, select, table } from './ui.js';

const asTime = at => at === null ? '—' : timecode(at);

function eventRows(records) {
  return table('现场原据', ['操作版本', '时间', '动作', '节目', '说明'], records.map(row => [
    String(row.revision), timecode(row.at), stepNames[row.kind], row.card, row.memo,
  ]));
}

export async function page({ signal }) {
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
  const schedule = table('计划与实演', ['节目', '计划', '实演', '跳过', '暂停', '净演出'], report.cards.map(row => [
    row.title, timecode(row.plan), asTime(row.from) + ' 至 ' + asTime(row.to),
    asTime(row.skippedAt), timecode(row.idle), asTime(row.played),
  ]));
  const turnovers = report.turnarounds.length ? table('实际换景',
    ['前一节目', '接台节目', '最低秒数', '实际秒数', '余量'],
    report.turnarounds.map(row => [row.fromTitle, row.title, row.required, row.observed,
      row.deviation < 0 ? '压缩 ' + Math.abs(row.deviation) + ' 秒' : row.deviation + ' 秒']))
    : notice('尚无相邻上场记录。');
  return [
    el('h1', {}, '演出复盘'),
    card(el('p', {}, '使用台本第 ' + report.edition + ' 版'), el('code', {}, report.seal), schedule, turnovers),
    card(el('h2', {}, '实演和原据'), field('筛选节目', selector), showPlot, diagram, feedback, records,
      link('下载演出 CSV', '/api/archive.csv')),
  ];
}
