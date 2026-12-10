import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alternatives } from '../rehearsal/alternatives.js';
import { compareEditions } from '../rehearsal/compare.js';
import { firstDraft } from '../rehearsal/fixtures.js';
import { addOrReplace, editionAt, inspect, remove, seal } from '../rehearsal/plan.js';
import { cardInput } from '../rehearsal/rules.js';
import { runningSheet } from '../rehearsal/running-sheet.js';

const newCard = (properties = {}) => ({
  id: 'N01',
  title: '最后的画幅',
  kind: 'exhibit',
  team: 'violet',
  kit: 'clear',
  start: 850,
  duration: 30,
  cues: [{ at: 0, text: '最后一幅' }, { at: 15, text: '谢幕' }],
  ...properties,
});

test('节目规范化保留内容并拒绝歧义时间和错误字幕', () => {
  const raw = newCard({ title: ' 最后的画幅 ', extra: false });
  const card = cardInput(raw);
  assert.equal(card.title, '最后的画幅');
  assert.equal(card.extra, undefined);
  assert.notStrictEqual(raw.cues, card.cues);
  assert.throws(() => cardInput(newCard({ duration: '30' })), { code: 'number' });
  assert.throws(() => cardInput(newCard({ start: 0.5 })), { code: 'number' });
  assert.throws(() => cardInput(newCard({ team: 'constructor' })), { code: 'category' });
  assert.throws(() => cardInput(newCard({ id: '0x1' })), { code: 'id' });
  assert.throws(() => cardInput(newCard({ cues: [{ at: 1, text: '缺开头' }] })), { code: 'caption_order' });
  assert.throws(() => cardInput(newCard({ cues: [{ at: 0, text: ' ' }] })), { code: 'words' });
  assert.throws(() => cardInput(newCard({ cues: [{ at: 0, text: '第一\u0000段' }] })), { code: 'words' });
  assert.throws(() => cardInput(newCard({ cues: [{ at: 0, text: '首段' }, { at: 0, text: '次段' }] })),
    { code: 'caption_order' });
  assert.throws(() => cardInput(newCard({ cues: [{ at: 0, text: '首段' }, { at: 30, text: '次段' }] })),
    { code: 'number' });
});

test('换景、同组间隔和场地结束边界分别校核', () => {
  const a = newCard({ id: 'N01', start: 100, kit: 'stands', team: 'elm' });
  const b = newCard({ id: 'N02', start: 164, kit: 'choir', kind: 'group', team: 'host' });
  const c = newCard({ id: 'N03', start: 170, kit: 'clear', team: 'elm' });
  const d = newCard({ id: 'N04', start: 7171, kit: 'handheld', kind: 'group' });
  const report = inspect([d, c, a, b]);
  assert.deepEqual(report.schedule.map(row => row.id), ['N01', 'N02', 'N03', 'N04']);
  assert.deepEqual(report.issues, [
    { code: 'stage', id: 'N02', previous: 'N01', earliest: 165 },
    { code: 'stage', id: 'N03', previous: 'N02', earliest: 202 },
    { code: 'cast', id: 'N03', previous: 'N01', earliest: 180 },
    { code: 'closing', id: 'N04', latest: 7200 },
    { code: 'choir', id: 'N04' },
  ]);
  const good = inspect([a, { ...b, start: 165 }, { ...c, start: 203 }, { ...d, kit: 'choir', start: 7170 }]);
  assert.deepEqual(good.issues, []);
  assert.equal(good.schedule.at(-1).start + good.schedule.at(-1).duration, 7200);
});

test('已有草稿修改在成功时推进版本，错误删除或过时提交保留原稿', () => {
  const draft = firstDraft();
  const next = addOrReplace(draft, { revision: 1, card: newCard() });
  assert.equal(draft.cards.length, 6);
  assert.equal(next.cards.length, 7);
  assert.equal(next.revision, 2);
  const replacement = addOrReplace(next, { revision: 2, card: newCard({ title: '整理后的画幅' }) });
  assert.equal(replacement.cards.length, 7);
  assert.equal(replacement.cards.at(-1).title, '整理后的画幅');
  assert.equal(next.cards.at(-1).title, '最后的画幅');
  assert.throws(() => remove(replacement, { revision: 2, id: 'N01' }), { code: 'stale' });
  assert.throws(() => remove(replacement, { revision: 3, id: 'N11' }), { code: 'missing_card' });
  const back = remove(replacement, { revision: 3, id: 'N01' });
  assert.deepEqual(back.cards, draft.cards);
  assert.equal(back.revision, 4);
  assert.throws(() => remove({ revision: 1, cards: [newCard()] }, { revision: 1, id: 'N01' }),
    { code: 'empty_program' });
});

test('超出容量的新节目被拒绝，但原节目可改', () => {
  const many = Array.from({ length: 40 }, (_, i) => newCard({ id: 'X' + (i + 10) }));
  const draft = { revision: 8, title: '满场联演', cards: many };
  assert.throws(() => addOrReplace(draft, { revision: 8, card: newCard() }), { code: 'program_limit' });
  const result = addOrReplace(draft, { revision: 8, card: newCard({ id: 'X10', title: '更新' }) });
  assert.equal(result.cards.length, 40);
  assert.equal(result.cards[0].title, '更新');
  assert.equal(draft.cards[0].title, '最后的画幅');
});

test('移动时段在既定舞台、同组和闭场约束下与逐秒校核一致', () => {
  const draft = firstDraft();
  for (const selected of draft.cards) {
    const result = alternatives(draft, selected.id, 0, 7199);
    assert.deepEqual(result.unresolved, []);
    const feasible = new Set();
    for (const interval of result.ranges) {
      assert.ok(interval.from <= interval.to);
      for (let start = interval.from; start <= interval.to; start++) {
        assert.ok(!feasible.has(start));
        feasible.add(start);
      }
    }
    assert.ok(feasible.has(selected.start));
    for (let start = 0; start < 7200; start++) {
      const cards = draft.cards.map(row => row.id === selected.id ? { ...row, start } : row);
      const checks = inspect(cards);
      assert.equal(feasible.has(start), checks.issues.length === 0, selected.id + ' @ ' + start);
    }
  }
});

test('避开远处展具不额外占用相邻两段可用空档', () => {
  const draft = { revision: 3, cards: [
    newCard({ id: 'N11', start: 0, duration: 20, kit: 'clear', team: 'violet' }),
    newCard({ id: 'N12', start: 25, duration: 20, kit: 'clear', team: 'host' }),
    newCard({ id: 'N13', start: 80, duration: 20, kit: 'choir', team: 'elm' }),
  ] };
  const result = alternatives(draft, 'N11', 0, 0);
  assert.deepEqual(result.ranges, [{ from: 0, to: 0 }]);
  const noSlot = alternatives(draft, 'N11', 79, 79);
  assert.deepEqual(noSlot.ranges, []);
  assert.throws(() => alternatives(draft, 'bad', 0, 90), { code: 'missing_card' });
  assert.throws(() => alternatives(draft, 'N11', 91, 90), { code: 'number' });
});

test('移动选择无法隐藏其他节目冲突或本节目类别错误', () => {
  const draft = firstDraft();
  draft.cards[1].start = 10;
  const result = alternatives(draft, 'S03', 0, 7199);
  assert.equal(result.revision, 1);
  assert.deepEqual(result.ranges, []);
  assert.equal(result.unresolved[0].id, 'S02');
  assert.equal(result.unresolved[0].previous, 'S01');
  const baseline = firstDraft();
  baseline.cards[4].kit = 'clear';
  const noFit = alternatives(baseline, 'S05', 0, 7199);
  assert.deepEqual(noFit.ranges, []);
  assert.deepEqual(noFit.unresolved, [{ code: 'choir', id: 'S05' }]);
});

test('签发保留签发次序与摘要，冲突版本不能取代已签发版本', () => {
  const original = firstDraft();
  const first = seal(original, undefined, { revision: 1, note: '联合签发' });
  assert.equal(first.version, 1);
  assert.match(first.seal, /^[a-f0-9]{64}$/);
  assert.throws(() => seal(original, first, { revision: 1, note: '再签发' }), { code: 'same_draft' });
  const next = addOrReplace(original, { revision: 1, card: newCard({ start: 10 }) });
  assert.throws(() => seal(next, first, { revision: 2, note: '未经走台' }), error =>
    error.code === 'schedule' && error.details.issues.some(row => row.id === 'N01'));
  assert.deepEqual(editionAt([first], 1), first);
  assert.throws(() => editionAt([first], 2), { code: 'edition' });
  assert.throws(() => editionAt([{ ...first, note: '已被修改' }], 1), /校验失败/);
});

test('版本比较发现移除、新增、字幕正文和秒数的变更', () => {
  const original = firstDraft();
  const first = seal(original, null, { revision: 1, note: '第一版' });
  let later = addOrReplace(original, { revision: 1, card: newCard() });
  const after = structuredClone(later.cards[0]);
  after.cues[1].at = 50;
  after.cues[1].text = '保留参观动线';
  later = addOrReplace(later, { revision: 2, card: after });
  later = remove(later, { revision: 3, id: 'S03' });
  const second = seal(later, first, { revision: 4, note: '更新字幕' });
  const diff = compareEditions(first, second);
  assert.equal(diff.from, 1);
  assert.equal(diff.to, 2);
  assert.equal(diff.beforeSeal, first.seal);
  assert.equal(diff.afterSeal, second.seal);
  assert.equal(diff.changes[0].kind, 'changed');
  assert.equal(diff.changes[0].cues[0].before.at, 45);
  assert.equal(diff.changes[0].cues[0].after.at, 50);
  assert.equal(diff.changes[0].cues[0].after.text, '保留参观动线');
  assert.equal(diff.changes[1].kind, 'added');
  assert.equal(diff.changes[1].id, 'N01');
  assert.equal(diff.changes[2].kind, 'removed');
  assert.equal(diff.changes[2].id, 'S03');
});

test('走台单可按岗位只带签发版所需的准备与提示信息', () => {
  const edition = seal(firstDraft(), null, { revision: 1, note: '确认使用' });
  const floor = runningSheet(edition, 'floor');
  const cast = runningSheet(edition, 'cast');
  const captions = runningSheet(edition, 'captions');
  assert.equal(floor.seal, edition.seal);
  assert.deepEqual(floor.lines[0].floor, { setup: 0, reset: 0, kit: '展架', handoff: null, slack: 0 });
  assert.deepEqual(floor.lines[1].floor, { setup: 105, reset: 5, kit: '展架', handoff: 'S01', slack: 15 });
  assert.equal(floor.lines[2].floor.setup, 226);
  assert.equal(floor.lines[2].floor.slack, 16);
  assert.equal(floor.lines[1].cues, undefined);
  assert.equal(cast.lines[0].floor, undefined);
  assert.deepEqual(cast.lines[1].cast, { team: '榆荫组', ready: 105 });
  assert.equal(captions.lines[2].cues[1].planned, 303);
  assert.equal(captions.lines[2].cues[1].at, 65);
  assert.equal(captions.lines[2].cast, undefined);
  assert.equal(runningSheet(edition).lines.length, 6);
  assert.throws(() => runningSheet(edition, 'constructor'), { code: 'sheet_desk' });
});
