import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openLedger } from '../stage/ledger.js';

test('交班与更正随 SQLite 持久化，重开后旧链接仍可追溯', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'handover-persist-'));
  const file = join(dir, 'stage.sqlite3');
  try {
    const book = openLedger(file);
    book.write('sign', 'sign', { revision: 1, note: '签发' });
    let rev = 0;
    const op = (key, action, at, extra = {}) => {
      const { answer } = book.write('operate', key, { revision: rev, version: 1, action, at, memo: '记录', ...extra });
      rev = answer.revision;
    };
    op('open', 'open', 5);
    op('start', 'start', 7, { card: 'S01' });
    op('finish', 'finish', 86, { card: 'S01' });
    op('skip', 'skip', 89, { card: 'S02' });
    for (const [i, card] of ['S03', 'S04', 'S05', 'S06'].entries()) op('sk' + card, 'skip', 95 + i, { card });
    op('close', 'close', 110);
    const { answer: handover } = book.write('handover', 'h1', { from: 80, to: 260, handler: '甲', note: '交班' });
    book.write('amend', 'a1', { revision: 3, type: 'finish', at: 80, reason: '纸面复核' });
    book.close();

    const reopened = openLedger(file);
    try {
      const view = reopened.handover(handover.id);
      assert.equal(view.snapshot.rows.find(row => row.id === 'S01').actualEnd, 86);
      assert.equal(view.current.rows.find(row => row.id === 'S01').actualEnd, 80);
      assert.equal(view.corrections.length, 1);
      assert.equal(reopened.archive().amendments.length, 1);
      const listed = reopened.handovers();
      assert.equal(listed.length, 1);
      assert.equal(listed[0].handler, '甲');
    } finally { reopened.close(); }
  } finally { await rm(dir, { recursive: true, force: true }); }
});
