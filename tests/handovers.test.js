import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstDraft } from '../rehearsal/fixtures.js';
import { seal } from '../rehearsal/plan.js';
import { blankStage, operate } from '../stage/live.js';
import {
  applyAmendments, correctionsSince, diffRows, validateAmendment, windowBounds, windowReport,
} from '../stage/handovers.js';

const edition = seal(firstDraft(), null, { revision: 1, note: '签发完成' });

function step(run, action, at, changes = {}) {
  return operate(run, edition, {
    revision: run.revision, version: 1, action, at,
    card: edition.cards[run.cursor]?.id, memo: '演练', ...changes,
  });
}

function rehearsedRun() {
  let run = step(blankStage(), 'open', 0);
  run = step(run, 'start', 2);
  run = step(run, 'pause', 30);
  run = step(run, 'resume', 40);
  run = step(run, 'finish', 100);
  run = step(run, 'skip', 120);
  run = step(run, 'start', 240);
  run = step(run, 'pause', 300);
  return run;
}

test('时段报告只返回计划或实演与窗口有实际重叠的节目', () => {
  const run = rehearsedRun();
  const report = windowReport(run, edition, 95, 130);
  assert.deepEqual(report.window, { from: 95, to: 130 });
  assert.equal(report.edition, 1);
  assert.equal(report.seal, edition.seal);
  const ids = report.rows.map(row => row.id);
  assert.ok(ids.includes('S01'));
  assert.ok(ids.includes('S02'));
  assert.ok(!ids.includes('S04'), 'S04 计划起点 382，与窗口无重叠');
  const distant = windowReport(run, edition, 600, 650);
  assert.deepEqual(distant.rows.map(row => row.id), ['S05']);
  const beyond = windowReport(run, edition, 140, 237);
  assert.deepEqual(beyond.rows.map(row => row.id), ['S02'], 'S03 暂停于 300，其演出区间不伸入该窗口');
});

test('未开始、跳过、跨越边界和尚在暂停四种情况分别标注', () => {
  const run = rehearsedRun();
  const report = windowReport(run, edition, 95, 260);
  const byId = Object.fromEntries(report.rows.map(row => [row.id, row]));
  const s01 = byId.S01;
  assert.equal(s01.status, 'played');
  assert.equal(s01.statusText, '已上场');
  assert.equal(s01.marks.crossingStart, true, 'S01 第 2 秒上场，跨入窗口左边界');
  assert.equal(s01.marks.crossingEnd, false);
  assert.equal(s01.actualEnd, 100);
  assert.equal(s01.played, 100 - 2 - 10);

  const s02 = byId.S02;
  assert.equal(s02.status, 'skipped');
  assert.equal(s02.statusText, '已跳过');
  assert.equal(s02.skippedAt, 120);
  assert.equal(s02.actualStart, null);

  const s03 = byId.S03;
  assert.equal(s03.status, 'paused');
  assert.equal(s03.statusText, '暂停中');
  assert.equal(s03.marks.paused, true);
  assert.equal(s03.marks.pausedAt, 300);
  assert.equal(s03.marks.crossingEnd, true, '暂停未恢复，跨越窗口右边界');

  const future = windowReport(run, edition, 400, 420);
  const s04 = future.rows.find(row => row.id === 'S04');
  assert.equal(s04.status, 'notStarted');
  assert.equal(s04.statusText, '未开始');
  assert.equal(s04.delay, null);
  assert.equal(s04.played, null);
  assert.equal(report.summary.notStarted, 0);
  assert.equal(report.summary.skipped, 1);
  assert.equal(report.summary.paused, 1);
  assert.equal(report.summary.played, report.summary.total - 2);
  assert.equal(report.summary.corrected, 0);
});

test('窗口内原据只保留该时段事件，并以操作版本可追溯', () => {
  const run = rehearsedRun();
  const report = windowReport(run, edition, 100, 240);
  assert.deepEqual(report.events.map(row => row.revision), [5, 6, 7]);
  assert.deepEqual(report.events.map(row => row.kind), ['finished', 'skipped', 'started']);
  assert.ok(report.events.every(row => row.at >= 100 && row.at <= 240));
});

test('暂停始于窗口之前且未恢复时，窗口内仍标注为暂停中', () => {
  let run = step(blankStage(), 'open', 0);
  run = step(run, 'start', 10);
  run = step(run, 'pause', 30);
  const inside = windowReport(run, edition, 31, 60);
  const row = inside.rows.find(item => item.id === 'S01');
  assert.equal(row.status, 'paused');
  assert.equal(row.marks.crossingStart, true);
  assert.equal(row.marks.crossingEnd, true);
  const before = windowReport(run, edition, 0, 29);
  assert.equal(before.rows.find(item => item.id === 'S01').status, 'paused');
  assert.equal(before.rows.find(item => item.id === 'S01').marks.crossingEnd, true);
});

test('时段边界参数必须是有序整数，未开场不能查时段', () => {
  assert.throws(() => windowBounds(new URLSearchParams('from=10&to=9')), { code: 'number' });
  assert.throws(() => windowBounds(new URLSearchParams('from=7200&to=7201')), { code: 'number' });
  assert.deepEqual(windowBounds(new URLSearchParams('from=10&to=80')), { from: 10, to: 80 });
  assert.throws(() => windowReport(blankStage(), edition, 0, 10), { code: 'stage' });
});

function finishedRun() {
  let run = rehearsedRun();
  run = step(run, 'resume', 320);
  run = step(run, 'finish', 360);
  for (let cursor = 3; cursor < 6; cursor++) run = step(run, 'skip', 400 + cursor);
  run = step(run, 'close', 500);
  return run;
}

test('纸面记录更正经校验后调整窗口视图，原操作版本保留可对照', () => {
  const run = finishedRun();
  assert.throws(() => validateAmendment(run, { revision: 1, type: 'finish', at: 90, reason: '纸质表更正' }),
    { code: 'amendment' });
  const change = validateAmendment(run, { revision: 5, type: 'finish', at: 96, reason: '纸质表更正' });
  assert.deepEqual(change, { type: 'finish', revision: 5, at: 96, reason: '纸质表更正' });
  const amendment = { id: 'am-1', confirmedAt: '2026-12-10T10:00:00.000Z', ...change };
  const adjusted = applyAmendments(run.trail, [amendment]);
  const finished = adjusted.find(row => row.revision === 5);
  assert.equal(finished.at, 96);
  assert.equal(finished.correctedFrom, 100);
  assert.equal(finished.corrected, true);
  const report = windowReport(run, edition, 90, 130, [amendment]);
  const s01 = report.rows.find(row => row.id === 'S01');
  assert.equal(s01.actualEnd, 96);
  assert.equal(s01.corrected, true);
  assert.equal(report.summary.corrected, 1);
  assert.equal(report.events.find(row => row.revision === 5).correctedFrom, 100);
});

test('说明更正只替换现场说明，不动秒数；未落幕不能登记更正', () => {
  const live = rehearsedRun();
  assert.throws(() => validateAmendment(live, { revision: 6, type: 'memo', memo: '新说明', reason: '纸质表' }),
    { code: 'stage' });
  const run = finishedRun();
  const change = validateAmendment(run, { revision: 6, type: 'memo', memo: '场外讲解确认', reason: '纸质表补录' });
  const adjusted = applyAmendments(run.trail,
    [{ id: 'am-2', confirmedAt: '2026-12-10T10:05:00.000Z', ...change }]);
  const skipped = adjusted.find(row => row.revision === 6);
  assert.equal(skipped.memo, '场外讲解确认');
  assert.equal(skipped.correctedMemo, '演练');
  assert.equal(skipped.at, 120);
  assert.throws(() => validateAmendment(run, { revision: 1, type: 'memo', memo: '开场改说明', reason: 'x' }),
    { code: 'amendment' });
});

test('更正前后行差异与新增更正清单都能由旧快照追溯', () => {
  const run = finishedRun();
  const frozen = windowReport(run, edition, 80, 130);
  const amendment = {
    id: 'am-3', confirmedAt: new Date(Date.now() + 60000).toISOString(),
    type: 'finish', revision: 5, at: 90, reason: '纸质表复核',
  };
  const later = windowReport(run, edition, 80, 130, [amendment]);
  const diff = diffRows(frozen.rows, later.rows);
  assert.deepEqual(diff, [{
    id: 'S01', title: '纸上行旅',
    fields: [
      { field: 'actualEnd', before: 100, after: 90 },
      { field: 'played', before: 88, after: 78 },
    ],
  }]);
  const list = correctionsSince(frozen.generatedAt, [amendment]);
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'am-3');
  assert.equal(correctionsSince('2026-12-12T00:00:00.000Z', [amendment]).length, 0);
});
