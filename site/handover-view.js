import { stepNames, timecode } from '../rehearsal/fixtures.js';
import { load } from './client.js';
import { button, card, el, link, notice, table } from './ui.js';

const asTime = at => at === null || at === undefined ? '—' : timecode(at);

function badge(status, text) {
  return el('span', { class: 'state-badge state-' + status }, text);
}

function marks(row) {
  const parts = [];
  if (row.marks.crossingStart) parts.push('跨入起点');
  if (row.marks.crossingEnd) parts.push('跨过终点');
  if (row.marks.paused) parts.push('暂停于 ' + timecode(row.marks.pausedAt));
  return parts.join(' · ') || '—';
}

function rowsTable(rows, current) {
  const byId = new Map((current ?? []).map(row => [row.id, row]));
  return table(current ? '当前范围（新交班口径）' : '交班确认范围（快照）',
    ['节目', '现场情况', '边界', '计划', '实演', '偏移秒', '净演出'],
    rows.map(row => {
      const now = byId.get(row.id);
      const changed = now && (now.actualEnd !== row.actualEnd || now.played !== row.played
        || now.status !== row.status);
      return [
        row.id + ' ' + row.title + (row.corrected ? '（已更正）' : ''),
        badge(row.status, row.statusText), marks(row),
        timecode(row.planStart) + ' 至 ' + timecode(row.planEnd),
        asTime(row.actualStart) + ' 至 ' + asTime(row.actualEnd),
        row.delay === null ? '—' : (row.delay > 0 ? '+' + row.delay : String(row.delay)),
        asTime(row.played) + (changed ? '（快照后已变，见下）' : ''),
      ];
    }));
}

function eventTable(caption, events) {
  return table(caption, ['操作版本', '时间', '动作', '节目', '说明', '更正痕迹'], events.map(row => [
    String(row.revision), timecode(row.at), stepNames[row.kind] ?? row.kind, row.card, row.memo,
    row.corrected
      ? (row.correctedFrom !== undefined ? '原值 ' + row.correctedFrom + ' 秒' : '原说明：' + row.correctedMemo)
      : '—',
  ]));
}

export async function page({ signal }) {
  const params = new URLSearchParams(location.hash.split('?')[1]);
  const id = params.get('id') ?? '';
  const report = await load('handover/' + encodeURIComponent(id), signal);
  const { snapshot } = report;

  const scope = card(
    el('h1', {}, '时段交班'),
    el('p', { class: 'status' }, '经办人 ' + report.handler + ' 确认的现场事实范围'),
    el('p', {}, timecode(report.window.from) + ' 至 ' + timecode(report.window.to)
      + ' · 生成于 ' + report.createdAt),
    el('p', {}, '交班说明：' + report.note),
    el('p', {}, '使用台本第 ' + report.edition + ' 版（开场版本）'),
    el('code', {}, report.seal),
  );

  const summary = card(
    el('h2', {}, '交班快照'),
    el('p', {}, '快照操作版本 ' + snapshot.revision + ' · 当时舞台状态 ' + snapshot.state),
    el('p', {}, '共 ' + snapshot.summary.total + ' 节：已上场 ' + snapshot.summary.played
      + ' · 未开始 ' + snapshot.summary.notStarted + ' · 已跳过 ' + snapshot.summary.skipped
      + ' · 暂停中 ' + snapshot.summary.paused),
    rowsTable(snapshot.rows),
  );

  const blocks = [scope, summary];

  if (report.rowChanges.length || report.corrections.length) {
    blocks.push(card(
      el('h2', {}, '快照之后的确认更正'),
      notice('以下更正只影响新的交班范围；本链接保留原始显示。'),
      report.rowChanges.length ? table('节目数据变化',
        ['节目', '字段', '快照原值', '当前值'],
        report.rowChanges.flatMap(row => row.fields.map(field => [
          row.id + ' ' + row.title,
          field.field === 'actualEnd' ? '实际退场（秒）' : '净演出（秒）',
          String(field.before), String(field.after),
        ]))) : notice('本范围节目数值无变化。'),
      report.corrections.length ? table('已登记更正',
        ['类型', '原操作版本', '依据', '确认时间'],
        report.corrections.map(item => [
          item.type === 'finish' ? '退场秒数更正为 ' + item.at : '说明更正：' + item.memo,
          String(item.revision), item.reason, item.confirmedAt,
        ])) : null,
    ));
    blocks.push(card(el('h2', {}, '同一时段的当前范围'), rowsTable(report.current.rows, snapshot.rows),
      el('p', {}, '当前操作版本 ' + report.current.revision + ' · ' + report.current.generatedAt)));
  }

  const evidenceRegion = el('div');
  const evidenceButton = button('展开对应原据');
  evidenceButton.addEventListener('click', async () => {
    if (evidenceButton.disabled) return;
    evidenceButton.disabled = true;
    evidenceRegion.replaceChildren(notice('正在读取原据…'));
    try {
      const evidence = await load('handover/' + encodeURIComponent(id) + '/evidence', signal);
      if (signal.aborted) return;
      evidenceRegion.replaceChildren(
        el('p', {}, '台本第 ' + evidence.edition + ' 版 · 摘要 '),
        el('code', {}, evidence.seal),
        eventTable('快照原据（与旧链接显示一致）', evidence.events),
        evidence.corrections.length
          ? eventTable('当前原据（含已确认更正）', evidence.currentEvents)
          : notice('暂无后续更正，快照原据即为当前原据。'),
        link('对照整场复盘的相同证据', '#archive'),
      );
      evidenceButton.hidden = true;
    } catch (err) {
      if (!signal.aborted) evidenceRegion.replaceChildren(notice(err.message, true));
      evidenceButton.disabled = false;
    }
  });
  blocks.push(card(el('h2', {}, '现场原据'),
    el('p', {}, '展开后仍保留所选时段与快照，证据与整场复盘同源。'),
    evidenceButton, evidenceRegion));

  return blocks;
}
