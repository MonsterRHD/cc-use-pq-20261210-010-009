import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { firstDraft } from '../rehearsal/fixtures.js';
import { seal } from '../rehearsal/plan.js';
import { archive, csv } from '../stage/evidence.js';
import { openLedger } from '../stage/ledger.js';
import { blankStage, desk, operate, screen } from '../stage/live.js';

const edition = seal(firstDraft(), null, { revision: 1, note: '签发完成' });
function step(run, action, at, changes = {}) {
  return operate(run, edition, { revision: run.revision, version: 1, action, at,
    card: edition.cards[run.cursor]?.id, memo: '演练', ...changes });
}

test('开场、选择节目与落幕之间强制按签发版逐节推进', () => {
  const initial = blankStage();
  assert.deepEqual(screen(initial), { revision: 0, state: 'idle', edition: null, now: null, next: null });
  assert.throws(() => step(initial, 'start', 1), { code: 'edition' });
  assert.throws(() => step(initial, 'open', 1, { version: 0 }), { code: 'stale' });
  const live = step(initial, 'open', 4);
  assert.equal(live.opened, 4);
  assert.equal(live.revision, 1);
  assert.equal(live.version, 1);
  assert.equal(live.trail[0].kind, 'opened');
  assert.equal(screen(live, edition).next, '纸上行旅');
  assert.throws(() => step(live, 'open', 4), { code: 'state' });
  assert.throws(() => step(live, 'start', 6, { card: 'S02' }), { code: 'card_changed' });
  assert.throws(() => step(live, 'close', 6), { code: 'state' });
  const playing = step(live, 'start', 6);
  assert.equal(playing.active, 'S01');
  assert.equal(playing.cue, 0);
  assert.equal(playing.trail.at(-1).cue, 0);
  assert.equal(screen(playing, edition).now.caption, '校园书画巡展开始');
  assert.equal(screen(playing, edition).next, '笔下的远山');
  assert.throws(() => step(playing, 'skip', 10), { code: 'state' });
  assert.throws(() => step(playing, 'start', 10), { code: 'state' });
  assert.throws(() => step(playing, 'finish', 5), { code: 'number' });
  let cleared = step(playing, 'finish', 96);
  for (let index = 1; index < 6; index++) {
    cleared = step(cleared, 'skip', 96 + index);
    assert.equal(cleared.cursor, index + 1);
    assert.equal(cleared.trail.at(-1).card, edition.cards[index].id);
  }
  assert.equal(screen(cleared, edition).next, null);
  assert.throws(() => step(cleared, 'start', 104), { code: 'state' });
  assert.throws(() => step(cleared, 'caption', 104, { cue: 1 }), { code: 'state' });
  const done = step(cleared, 'close', 104);
  assert.equal(done.state, 'done');
  assert.equal(done.trail.at(-1).card, null);
  assert.equal(done.trail.at(-1).kind, 'closed');
  assert.throws(() => step(done, 'close', 105), { code: 'state' });
  assert.equal(desk(done, edition).completedCount, 1);
  assert.equal(desk(done, edition).skippedCount, 5);
  assert.equal(desk(done, edition).current, null);
});

test('暂停时间按两段累积，跳发、提前发、重复暂停和未恢复退场均被拒绝', () => {
  let run = step(blankStage(), 'open', 0);
  run = step(run, 'start', 8);
  run = step(run, 'pause', 18);
  assert.equal(run.state, 'paused');
  assert.equal(run.pauseStart, 18);
  assert.throws(() => step(run, 'pause', 19), { code: 'state' });
  assert.throws(() => step(run, 'caption', 30, { cue: 1 }), { code: 'state' });
  assert.throws(() => step(run, 'finish', 35), { code: 'state' });
  run = step(run, 'resume', 25);
  assert.equal(run.pausedFor, 7);
  assert.equal(run.pauseStart, null);
  run = step(run, 'pause', 30);
  run = step(run, 'resume', 39);
  assert.equal(run.pausedFor, 16);
  const before = structuredClone(run);
  assert.throws(() => step(run, 'caption', 68, { cue: 1 }), { code: 'cue_early' });
  assert.throws(() => step(run, 'caption', 69, { cue: 0 }), { code: 'cue_order' });
  assert.deepEqual(run, before);
  run = step(run, 'caption', 69, { cue: 1 });
  assert.equal(screen(run, edition).now.caption, '请在展架前留出通道');
  assert.equal(run.trail.at(-1).at, 69);
  assert.equal(run.trail.at(-1).cue, 1);
  assert.throws(() => step(run, 'caption', 71, { cue: 1 }), { code: 'cue_order' });
  assert.throws(() => step(run, 'caption', 71, { cue: 2 }), { code: 'number' });
});

test('复盘和 CSV 对照原签版、暂停、跳过与实际换景，保留负余量', () => {
  let run = step(blankStage(), 'open', 5);
  run = step(run, 'start', 7);
  run = step(run, 'pause', 28);
  run = step(run, 'resume', 45);
  run = step(run, 'caption', 69, { cue: 1, memo: '=原始"说明' });
  run = step(run, 'finish', 86);
  run = step(run, 'skip', 89);
  assert.deepEqual(desk(run, edition).turnaround, { previous: '纸上行旅', required: 12, earliest: 98 });
  run = step(run, 'start', 94);
  run = step(run, 'finish', 176);
  const evidence = archive(run, edition);
  assert.equal(evidence.seal, edition.seal);
  assert.equal(evidence.last, 176);
  assert.deepEqual(evidence.cards[0], { id: 'S01', title: '纸上行旅', plan: 5, plannedEnd: 95,
    from: 7, to: 86, skippedAt: null, idle: 17, delay: 2, played: 62, corrected: false });
  assert.equal(evidence.cards[1].skippedAt, 89);
  assert.equal(evidence.cards[1].from, null);
  assert.equal(evidence.cards[1].played, null);
  assert.equal(evidence.cards[2].delay, -149);
  assert.equal(evidence.cards[2].played, 82);
  assert.equal(evidence.cards[3].skippedAt, null);
  assert.equal(evidence.cards[3].from, null);
  assert.deepEqual(evidence.turnarounds, [{
    id: 'S03', fromId: 'S01', fromTitle: '纸上行旅', title: '我走过的小路',
    releasedAt: 86, nextAt: 94, required: 12, observed: 8, deviation: -4,
  }]);
  const document = csv(evidence);
  assert.ok(document.startsWith('\ufeff"台本版","1"\r\n'));
  assert.match(document, /"S01","纸上行旅","5","95","7","86","","17","2","62"/);
  assert.match(document, /"S02","笔下的远山","115","215","","","89","0","",""/);
  assert.ok(document.includes('"\'=原始""说明"'));
  assert.match(document, /"S03","纸上行旅","我走过的小路","86","94","12","8","-4"/);
});

test('SQLite 保存后重开保留幂等凭据，竞争请求不能覆盖已推进的舞台', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'stage-ledger-'));
  const file = join(dir, 'stage.sqlite3');
  try {
    const a = openLedger(file);
    try {
      assert.throws(() => a.archive(), { code: 'stage' });
      assert.throws(() => a.write('operate', 'missing', { action: 'open' }), { code: 'edition' });
      assert.throws(() => a.write('show', 'unknown', {}), { code: 'operation' });
      assert.throws(() => a.write('sign', '空格 ', { revision: 1, note: '走台通过' }), { code: 'key' });
      assert.equal(a.write('sign', 'sign-a', { revision: 1, note: '走台通过' }).answer.version, 1);
      const payload = { revision: 0, action: 'open', version: 1, at: 2, memo: '开场' };
      const opened = a.write('operate', 'open-a', payload);
      assert.ok(opened.changed);
      assert.equal(opened.answer.state, 'live');
      const b = openLedger(file);
      try {
        const action = { revision: 1, action: 'start', card: 'S01', at: 3, memo: '正常上场' };
        assert.ok(b.write('operate', 'start-a', action).changed);
        assert.throws(() => a.write('operate', 'skip-a', { ...action, action: 'skip' }), { code: 'stale' });
        assert.deepEqual(a.write('operate', 'open-a', {
          memo: '开场', at: 2, version: 1, action: 'open', revision: 0,
        }), { changed: false, answer: opened.answer });
        assert.throws(() => b.write('operate', 'start-a', { ...action, at: 4 }), { code: 'receipt' });
      } finally { b.close(); }
    } finally { a.close(); }
    const restored = openLedger(file);
    try {
      assert.equal(restored.desk().revision, 2);
      assert.equal(restored.screen().now.caption, '校园书画巡展开始');
      assert.equal(restored.archive().events.length, 2);
      assert.equal(restored.archive().cards[0].from, 3);
      assert.equal(restored.archive().cards[0].to, null);
      assert.deepEqual(restored.versions().map(v => v.version), [1]);
    } finally { restored.close(); }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('演出时另行签发不会让 JSON 投影、复盘和在场场控读到新台本', () => {
  const book = openLedger(':memory:');
  try {
    const older = book.write('sign', 'sign-v1', { revision: 1, note: '第一稿' }).answer;
    book.write('operate', 'open-v1', { revision: 0, action: 'open', version: 1, at: 0, memo: '开场' });
    book.write('operate', 'start-v1', { revision: 1, action: 'start', card: 'S01', at: 0, memo: '第一节' });
    const card = book.draft().draft.cards[0];
    book.write('save', 'edit-v2', { revision: 1, card: { ...card, title: '下一场的新标题',
      cues: [{ at: 0, text: '下场演出字幕' }] } });
    const newer = book.write('sign', 'sign-v2', { revision: 2, note: '下一场走台' }).answer;
    assert.equal(newer.version, 2);
    assert.notEqual(newer.seal, older.seal);
    assert.equal(book.edition(2).cards[0].title, '下一场的新标题');
    assert.equal(book.edition(1).cards[0].title, '纸上行旅');
    assert.equal(book.desk().latestVersion, 1);
    assert.equal(book.desk().current.title, '纸上行旅');
    assert.equal(book.screen().edition, 1);
    assert.equal(book.screen().now.title, '纸上行旅');
    assert.equal(book.screen().now.caption, '校园书画巡展开始');
    assert.equal(book.archive().seal, older.seal);
    assert.equal(book.archive().cards[0].title, '纸上行旅');
    assert.equal(book.compare(1, 2).changes[0].afterSeal, undefined);
    assert.equal(book.compare(1, 2).afterSeal, newer.seal);
    assert.throws(() => book.compare(2, 1), { code: 'edition_order' });
  } finally { book.close(); }
});
