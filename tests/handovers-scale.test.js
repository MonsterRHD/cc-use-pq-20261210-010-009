import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { brotliCompressSync } from 'node:zlib';
import { stageServer } from '../stage/http.js';

const SCRIPT_BUDGET = 16 * 1024;
const DATA_BUDGET = 8 * 1024;

function replacementCard(index, seedId) {
  return {
    id: seedId ?? 'P' + String(index + 1).padStart(2, '0'),
    title: '联演节目' + String(index + 1).padStart(2, '0'),
    kind: 'recital', team: 'host', kit: 'clear',
    start: index * 175, duration: 120,
    cues: [
      { at: 0, text: '第' + (index + 1) + '节开场字幕内容' },
      { at: 60, text: '第' + (index + 1) + '节结束字幕内容' },
    ],
  };
}

test('40 节台本窄窗首屏不被整场资料阻塞，脚本与业务响应满足字节预算', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'stage-scale-'));
  const server = stageServer({ root: join(folder, 'split'), database: ':memory:' }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const origin = 'http://127.0.0.1:' + server.address().port;
    const post = (op, key, value) => fetch(origin + '/api/write/' + op, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Stage-Operation': key },
      body: JSON.stringify(value),
    });
    let revision = 1;
    for (let i = 0; i < 40; i++) {
      const seedId = i < 6 ? 'S0' + (i + 1) : null;
      const response = await post('save', 'save-' + i, { revision, card: replacementCard(i, seedId) });
      const saved = await response.json();
      assert.equal(response.status, 201, JSON.stringify(saved));
      revision = saved.revision;
    }
    const signed = await (await post('sign', 'sign', { revision, note: '四十节目联演' })).json();

    let runRevision = 0;
    const operate = async (key, action, at, extra = {}) => {
      const response = await post('operate', key, {
        revision: runRevision, version: signed.version, action, at, memo: '现场登记', ...extra,
      });
      const body = await response.json();
      assert.equal(response.status, 201, JSON.stringify(body));
      runRevision = body.revision;
    };
    await operate('open', 'open', 10);
    for (let i = 0; i < 40; i++) {
      const id = i < 6 ? 'S0' + (i + 1) : 'P' + String(i + 1).padStart(2, '0');
      const base = 10 + i * 175;
      if (i % 7 === 2) {
        await operate('skip-' + i, 'skip', base + 5, { card: id });
        continue;
      }
      await operate('start-' + i, 'start', base + 3, { card: id });
      if (i % 5 === 1) {
        await operate('pause-' + i, 'pause', base + 40, { card: id });
        await operate('resume-' + i, 'resume', base + 55, { card: id });
      }
      await operate('finish-' + i, 'finish', base + 130, { card: id });
    }
    await operate('close', 'close', 10 + 40 * 175);

    const sealed = await post('handover', 'handover-scale', {
      from: 360, to: 480, handler: '场控甲', note: '四十节目窄窗交班',
    });
    assert.equal(sealed.status, 201);
    const handoverId = (await sealed.json()).id;

    const sizes = {};
    for (const [name, path] of [
      ['window', '/api/window?from=360&to=480'],
      ['handover', '/api/handover/' + handoverId],
      ['evidence', '/api/handover/' + handoverId + '/evidence'],
      ['archive', '/api/archive'],
    ]) {
      const response = await fetch(origin + path);
      const text = await response.text();
      assert.equal(response.status, 200);
      sizes[name] = { raw: Buffer.byteLength(text), brotli: brotliCompressSync(text).length };
    }
    assert.ok(sizes.window.brotli < DATA_BUDGET, '窄窗业务响应应在 8 KiB 内');
    assert.ok(sizes.handover.brotli < DATA_BUDGET, '交班快照业务响应应在 8 KiB 内');
    assert.ok(sizes.evidence.brotli < DATA_BUDGET, '原据业务响应应在 8 KiB 内');
    assert.ok(sizes.archive.raw > sizes.window.raw * 5, '整场复盘资料应明显大于窄窗响应');

    const narrow = await (await fetch(origin + '/api/window?from=360&to=480')).json();
    assert.ok(narrow.rows.length <= 4, '窄窗只返回实际重叠的少量节目');
    assert.equal(narrow.events.length, narrow.events.filter(row => row.at >= 360 && row.at <= 480).length);

    const manifest = JSON.parse(await readFile('dist/split/manifest.json', 'utf8'));
    const entry = manifest.parts.find(part => part.entry);
    assert.ok(entry.brotli < SCRIPT_BUDGET, '冷开入口脚本线路传输应在 16 KiB 内');
    const view = manifest.parts.find(part => part.sources.includes('site/handover-view.js'));
    assert.ok(entry.lazy.includes(view.url), '接班人视图必须按需分块');
    assert.ok(entry.brotli + view.brotli < SCRIPT_BUDGET, '入口加接班人分块仍应在 16 KiB 内');
  } finally {
    const closed = once(server, 'close');
    server.close();
    await closed;
    await rm(folder, { recursive: true, force: true });
  }
});
