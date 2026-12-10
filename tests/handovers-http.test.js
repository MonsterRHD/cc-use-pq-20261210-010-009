import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { stageServer } from '../stage/http.js';

async function withStage(callback, clock) {
  const folder = await mkdtemp(join(tmpdir(), 'stage-handover-'));
  const server = stageServer({
    root: join(folder, 'split'), database: ':memory:',
    ...(clock ? { clock: () => clock.value } : {}),
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const origin = 'http://127.0.0.1:' + server.address().port;
    const get = (path, options) => fetch(origin + path, options);
    const post = (op, key, value) => get('/api/write/' + op, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Stage-Operation': key },
      body: JSON.stringify(value),
    });
    await callback({ get, post });
  } finally {
    const closed = once(server, 'close');
    server.close();
    await closed;
    await rm(folder, { recursive: true, force: true });
  }
}

async function signedShow(post) {
  const signed = await post('sign', 'sign', { revision: 1, note: '交班演练签发' });
  assert.equal(signed.status, 201);
  const { seal, version } = await signed.json();
  let revision = 0;
  const operate = async (key, action, at, extra = {}) => {
    const response = await post('operate', key, {
      revision, version, action, at, memo: '现场记录 ' + key, ...extra,
    });
    const body = await response.json();
    assert.equal(response.status, 201, JSON.stringify(body));
    revision = body.revision;
    return revision;
  };
  await operate('open', 'open', 5);
  await operate('start-1', 'start', 7, { card: 'S01' });
  await operate('pause-1', 'pause', 28, { card: 'S01' });
  await operate('resume-1', 'resume', 45, { card: 'S01' });
  await operate('finish-1', 'finish', 86, { card: 'S01' });
  await operate('skip-2', 'skip', 89, { card: 'S02' });
  await operate('start-3', 'start', 240, { card: 'S03' });
  await operate('pause-3', 'pause', 300, { card: 'S03' });
  return { seal, revisionAt: revision => { revision = revision; }, getRevision: () => revision };
}

test('时段查询区分四种现场情况，计划与实演偏差只取真实重叠节目', async () => withStage(async ({ get, post }) => {
  await signedShow(post);
  const response = await get('/api/window?from=80&to=260');
  assert.equal(response.status, 200);
  const report = await response.json();
  const ids = report.rows.map(row => row.id);
  assert.ok(ids.includes('S01'));
  assert.ok(ids.includes('S02'));
  assert.ok(ids.includes('S03'));
  assert.ok(!ids.includes('S05'));
  const byId = Object.fromEntries(report.rows.map(row => [row.id, row]));
  assert.equal(byId.S01.status, 'played');
  assert.equal(byId.S01.marks.crossingStart, true);
  assert.equal(byId.S02.status, 'skipped');
  assert.equal(byId.S02.skippedAt, 89);
  assert.equal(byId.S03.status, 'paused');
  assert.equal(byId.S03.marks.crossingEnd, true);
  const future = await (await get('/api/window?from=400&to=420')).json();
  assert.equal(future.rows.find(row => row.id === 'S04').status, 'notStarted');
  const bad = await get('/api/window?from=500&to=10');
  assert.equal(bad.status, 422);
  assert.equal((await bad.json()).code, 'number');
}));

test('交班链接冻结经办人确认范围，后续更正只出现在新口径并保留旧显示', async () => {
  const clock = { value: '2026-12-10T12:00:00.000Z' };
  await withStage(async ({ get, post }) => {
    const show = await signedShow(post);
    const sealed = await post('handover', 'handover-1', {
      from: 80, to: 260, handler: '场控甲', note: '确认本时段事实范围',
    });
    assert.equal(sealed.status, 201);
    const link = await sealed.json();
    assert.match(link.link, /^\/#handover\?id=[a-zA-Z0-9-]+$/);

    const first = await (await get('/api/handover/' + link.id)).json();
    assert.equal(first.handler, '场控甲');
    assert.equal(first.seal, show.seal);
    assert.equal(first.edition, 1);
    assert.equal(first.snapshot.rows.find(row => row.id === 'S01').actualEnd, 86);
    assert.deepEqual(first.corrections, []);
    assert.deepEqual(first.rowChanges, []);

    let revision = show.getRevision();
    const next = async (key, action, at, extra = {}) => {
      const response = await post('operate', key, {
        revision, version: 1, action, at, memo: '后续记录 ' + key, ...extra,
      });
      const body = await response.json();
      assert.equal(response.status, 201, JSON.stringify(body));
      revision = body.revision;
    };
    await next('resume-3', 'resume', 320, { card: 'S03' });
    await next('finish-3', 'finish', 360, { card: 'S03' });
    for (const [index, card] of ['S04', 'S05', 'S06'].entries()) {
      await next('skip-' + card, 'skip', 400 + index, { card });
    }
    await next('close-1', 'close', 500);

    const beforeAmend = await (await get('/api/handover/' + link.id)).json();
    assert.equal(beforeAmend.snapshot.rows.find(row => row.id === 'S01').actualEnd, 86,
      '快照不受后续舞台操作影响');

    const amended = await post('amend', 'amend-1', {
      revision: 5, type: 'finish', at: 80, reason: '纸面退场表复核确认',
    });
    assert.equal(amended.status, 201);
    const memo = await post('amend', 'amend-2', {
      revision: 6, type: 'memo', memo: '讲解改场外已核实', reason: '主持纸质记录补录',
    });
    assert.equal(memo.status, 201);

    const duplicate = await post('amend', 'amend-3', {
      revision: 5, type: 'finish', at: 70, reason: '重复提交的更正',
    });
    assert.equal(duplicate.status, 409);
    assert.equal((await duplicate.json()).code, 'amendment');

    const after = await (await get('/api/handover/' + link.id)).json();
    assert.equal(after.snapshot.rows.find(row => row.id === 'S01').actualEnd, 86,
      '旧链接仍显示交班时原值');
    assert.equal(after.current.rows.find(row => row.id === 'S01').actualEnd, 80);
    assert.equal(after.current.rows.find(row => row.id === 'S01').corrected, true);
    assert.deepEqual(after.rowChanges[0].fields.map(field => field.field), ['actualEnd', 'played']);
    assert.equal(after.corrections.length, 2);

    const evidence = await (await get('/api/handover/' + link.id + '/evidence')).json();
    const snapshotFinish = evidence.events.find(row => row.revision === 5);
    assert.equal(snapshotFinish.at, 86);
    assert.equal(snapshotFinish.corrected, undefined);
    const currentFinish = evidence.currentEvents.find(row => row.revision === 5);
    assert.equal(currentFinish.at, 80);
    assert.equal(currentFinish.correctedFrom, 86);
    const currentMemo = evidence.currentEvents.find(row => row.revision === 6);
    assert.equal(currentMemo.memo, '讲解改场外已核实');
    assert.equal(currentMemo.correctedMemo, '现场记录 skip-2');

    const list = await (await get('/api/handovers')).json();
    assert.equal(list.length, 1);
    assert.equal(list[0].handler, '场控甲');
    assert.equal(list[0].correctedRows, 0);

    const archive = await (await get('/api/archive')).json();
    assert.equal(archive.cards.find(row => row.id === 'S01').to, 80);
    assert.equal(archive.amendments.length, 2);
    assert.equal(archive.amendments[0].reason, '纸面退场表复核确认');
    const csv = await (await get('/api/archive.csv')).text();
    assert.match(csv, /已更正/);
    assert.match(csv, /讲解改场外已核实/);
  }, clock);
});

test('未落幕拒绝纸面更正，无效交班参数和未知链接返回明确错误', async () => withStage(async ({ get, post }) => {
  await signedShow(post);
  const early = await post('amend', 'amend-early', { revision: 5, type: 'finish', at: 80, reason: '纸面条' });
  assert.equal(early.status, 409);
  assert.equal((await early.json()).code, 'stage');
  const badWindow = await post('handover', 'bad-window', {
    from: 300, to: 100, handler: '甲', note: '说明',
  });
  assert.equal(badWindow.status, 422);
  const missing = await get('/api/handover/does-not-exist-id');
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).code, 'handover');
  const malformed = await get('/api/handover/abc');
  assert.equal(malformed.status, 404);
  assert.equal((await malformed.json()).code, 'handover');
}));

test('窄窗首屏业务响应与冷开脚本线路传输均满足字节预算', async () => withStage(async ({ get, post }) => {
  await signedShow(post);
  await post('handover', 'budget-handover', {
    from: 80, to: 260, handler: '场控甲', note: '预算核算交班',
  });
  const list = await (await get('/api/handovers')).json();
  const id = list[0].id;
  for (const [name, path] of [
    ['window', '/api/window?from=80&to=260'],
    ['handover', '/api/handover/' + id],
  ]) {
    const response = await get(path);
    const text = await response.text();
    const wire = Math.max(brotliCompressSync(text).length, gzipSync(text).length);
    assert.ok(Buffer.byteLength(text) < 8 * 1024, name + ' 原始响应应小于 8 KiB');
    assert.ok(wire < 8 * 1024, name + ' 压缩传输应小于 8 KiB');
  }
  const manifest = JSON.parse(await readFile('dist/split/manifest.json', 'utf8'));
  const entry = manifest.parts.find(part => part.entry);
  assert.ok(entry.brotli < 16 * 1024, '入口脚本压缩传输应小于 16 KiB');
  assert.ok(entry.size < 16 * 1024, '入口脚本原始体积应小于 16 KiB');
  const handoverChunk = manifest.parts.find(part => part.sources.includes('site/handover-view.js'));
  assert.ok(entry.lazy.includes(handoverChunk.url), '接班人视图必须按需加载');
}));
