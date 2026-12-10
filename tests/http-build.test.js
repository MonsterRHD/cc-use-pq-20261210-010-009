import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { bundle } from '../profiling/bundle.js';
import { coverage, layoutShift, summarize } from '../profiling/timing.js';
import { stageServer } from '../stage/http.js';

async function withStage(callback) {
  const folder = await mkdtemp(join(tmpdir(), 'stage-http-'));
  const server = stageServer({ root: join(folder, 'split') }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const origin = 'http://127.0.0.1:' + server.address().port;
    const get = (path, options) => fetch(origin + path, options);
    const post = (op, key, value, raw = false) => get('/api/write/' + op, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Stage-Operation': key },
      body: raw ? value : JSON.stringify(value),
    });
    await callback({ folder, get, post });
  } finally {
    const closed = once(server, 'close');
    server.close();
    await closed;
    await rm(folder, { recursive: true, force: true });
  }
}

test('公开轮询缓存版号恰随可见舞台变化，拒绝的内容不会占用版本', async () => withStage(async ({ get, post }) => {
  const initial = await get('/api/screen');
  assert.equal(initial.status, 200);
  assert.equal(initial.headers.get('etag'), '"screen-0-0"');
  assert.equal(initial.headers.get('cache-control'), 'no-cache');
  assert.deepEqual(await initial.json(), { revision: 0, edition: null, state: 'idle', now: null, next: null });
  const unchanged = await get('/api/screen', { headers: { 'If-None-Match': '"screen-0-0"' } });
  assert.equal(unchanged.status, 304);
  assert.equal(await unchanged.text(), '');
  const signed = await post('sign', 'sign1', { revision: 1, note: '走台通过' });
  assert.equal(signed.status, 201);
  const receipt = await signed.json();
  const updated = await get('/api/screen', { headers: { 'If-None-Match': '"screen-0-0"' } });
  assert.equal(updated.status, 200);
  assert.equal(updated.headers.get('etag'), '"screen-0-1"');
  assert.equal((await updated.json()).next, '纸上行旅');
  const opened = await post('operate', 'open1', { action: 'open', revision: 0, version: 1, at: 9, memo: '开场' });
  assert.equal(opened.status, 201);
  const openedJSON = await opened.json();
  assert.equal(openedJSON.revision, 1);
  const start = { action: 'start', revision: 1, card: 'S01', at: 11, memo: '上场' };
  const skip = { action: 'skip', revision: 1, card: 'S01', at: 11, memo: '旧工位跳场' };
  const first = await post('operate', 'start1', start);
  assert.equal(first.status, 201);
  const firstJSON = await first.json();
  const stale = await post('operate', 'old1', skip);
  assert.equal(stale.status, 409);
  assert.deepEqual((await stale.json()).details, { current: 2 });
  const retry = await post('operate', 'start1', start);
  assert.deepEqual(await retry.json(), firstJSON);
  const current = await get('/api/screen', { headers: { 'If-None-Match': '"screen-1-1"' } });
  assert.equal(current.headers.get('etag'), '"screen-2-1"');
  assert.deepEqual(await current.json(), firstJSON.published);
  const past = await get('/api/archive');
  const archive = await past.json();
  assert.equal(archive.events.length, 2);
  assert.equal(archive.seal, receipt.seal);
  assert.equal(archive.cards[0].from, 11);
  const document = await get('/api/archive.csv');
  assert.match(document.headers.get('content-type'), /^text\/csv/);
  assert.match(document.headers.get('content-disposition'), /stage-log\.csv/);
  const contents = await document.text();
  assert.match(contents, /"节目上场"/);
  assert.doesNotMatch(contents, /旧工位跳场/);
}));

test('错误请求不会改变工作稿或签发台本，可继续按岗位读取', async () => withStage(async ({ get, post }) => {
  const method = await get('/api/screen', { method: 'DELETE' });
  assert.equal(method.status, 405);
  assert.equal((await method.json()).code, 'method');
  const invalid = await post('sign', 'only1', '[]', true);
  assert.equal(invalid.status, 400);
  const media = await get('/api/write/sign', { method: 'POST', body: '{}' });
  assert.equal(media.status, 415);
  const big = await post('sign', 'only1', { note: 'N'.repeat(33000), revision: 1 });
  assert.equal(big.status, 413);
  const missing = await get('/api/archive');
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).code, 'stage');
  const before = await get('/api/versions');
  assert.deepEqual(await before.json(), []);
  const draft = await get('/api/draft');
  const first = await draft.json();
  assert.equal(first.draft.revision, 1);
  const signed = await post('sign', 'only1', { note: '工作组通过', revision: 1 });
  assert.equal(signed.status, 201);
  const result = await signed.json();
  const kit = await get('/api/sheet/1?desk=floor');
  assert.equal(kit.status, 200);
  const sheet = await kit.json();
  assert.equal(sheet.seal, result.seal);
  assert.equal(sheet.lines.find(row => row.id === 'S02').floor.setup, 105);
  assert.equal(sheet.lines[0].cues, undefined);
  const caption = await get('/api/sheet/1?desk=captions');
  const script = await caption.json();
  assert.equal(script.lines[0].cues[1].planned, 45);
  assert.equal(script.lines[0].floor, undefined);
  const absent = await get('/api/sheet/2?desk=floor');
  assert.equal(absent.status, 404);
  const unknown = await get('/api/sheet/1?desk=other');
  assert.equal(unknown.status, 422);
}));

test('拆分入口只携带投影依赖，打印走台与复盘时间线按需获取', async () => withStage(async ({ folder, get }) => {
  const builds = await bundle(folder);
  const { split, single } = builds;
  assert.equal(single.parts.length, 1);
  assert.ok(split.parts.length > 4);
  const entry = split.parts.find(row => row.entry);
  assert.ok(entry.sources.includes('site/screen.js'));
  assert.ok(entry.sources.includes('site/app.js'));
  assert.ok(!entry.sources.includes('site/cue-desk.js'));
  assert.ok(!entry.sources.includes('site/print-sheet.js'));
  assert.ok(!entry.sources.includes('site/archive.js'));
  assert.ok(entry.size < single.parts[0].size * .6);
  const archive = split.parts.find(row => row.sources.includes('site/archive.js'));
  const plot = split.parts.find(row => row.sources.includes('site/plot.js'));
  assert.ok(archive.lazy.includes(plot.url));
  assert.ok(!entry.imports.includes(plot.url));
  const sheet = split.parts.find(row => row.sources.includes('site/print-sheet.js'));
  assert.ok(entry.lazy.includes(sheet.url));
  const landing = await get('/screen');
  assert.equal(landing.status, 200);
  assert.equal(landing.headers.get('cache-control'), 'no-cache');
  const html = await landing.text();
  assert.ok(html.includes(entry.url));
  const asset = await get(entry.url);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get('content-type'), /^application\/javascript/);
  assert.match(asset.headers.get('cache-control'), /immutable/);
  const entryText = await asset.text();
  const digest = text => createHash('sha256').update(text).digest('hex');
  assert.equal(digest(entryText), digest(await readFile(join(folder, 'split', entry.url), 'utf8')));
}));

test('浏览器计量区分资源负载、线路传输、布局窗口与已运行脚本覆盖', () => {
  const timing = [
    { name: 'http://127.0.0.1/assets/stage-1.js', encodedBodySize: 90, transferSize: 120, duration: 2 },
    { name: 'http://127.0.0.1/api/screen', encodedBodySize: 30, transferSize: 55, duration: 15 },
    { name: 'http://127.0.0.1/api/screen', encodedBodySize: 0, transferSize: 20, duration: 5 },
    { name: 'http://127.0.0.1/stage.css', encodedBodySize: 45, transferSize: 70, duration: 4 },
  ];
  const summary = summarize(timing);
  assert.equal(summary.scripts.body, 90);
  assert.equal(summary.scripts.transfer, 120);
  assert.equal(summary.scripts.items[0].path, '/assets/stage-1.js');
  assert.equal(summary.data.items.length, 2);
  assert.equal(summary.data.body, 30);
  assert.equal(summary.data.transfer, 75);
  const shift = layoutShift([
    { at: 0, value: .1, input: false }, { at: 500, value: .2, input: false },
    { at: 700, value: .7, input: true }, { at: 2000, value: .15, input: false },
  ]);
  assert.ok(Math.abs(shift - .3) < .00001);
  const used = coverage([{ url: 'http://127.0.0.1/assets/stage-1.js', functions: [{ ranges: [{ count: 2 }] }, { ranges: [{ count: 0 }] }] }]);
  assert.equal(used[0].path, '/assets/stage-1.js');
  assert.equal(used[0].functions, 2);
  assert.equal(used[0].covered, 1);
});
