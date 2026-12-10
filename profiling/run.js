import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { stageServer } from '../stage/http.js';
import { launch, observe } from './browser.js';

async function ready(page, title) {
  await page.getByRole('heading', { name: title, exact: true }).waitFor();
  await page.locator('main[aria-busy=false]').waitFor();
}

async function navigate(page, title) {
  await page.getByRole('navigation').getByRole('link', { name: title, exact: true }).click();
  await ready(page, title === '场控' ? '现场场控' : title);
}

async function operation(page, action, second, memo, version) {
  await page.getByLabel('现场动作').selectOption(action);
  await page.getByLabel('现场秒数').fill(String(second));
  await page.getByLabel('现场说明').fill(memo);
  await page.getByRole('button', { name: '登记场控' }).click();
  await page.locator('[data-revision="' + version + '"]').waitFor();
  await ready(page, '现场场控');
}

async function screenState(page, state, caption) {
  await page.locator('.projector [data-state="' + state + '"]').waitFor();
  if (caption !== undefined) {
    await page.waitForFunction(expected => document.querySelector('.caption')?.textContent === expected, caption);
  }
}

async function boot(mode) {
  const server = stageServer({ root: resolve('dist', mode) });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    origin: 'http://127.0.0.1:' + server.address().port,
    close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }),
  };
}

async function call(origin, path, payload) {
  const response = await fetch(origin + '/api/' + path, payload && {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Stage-Operation': randomUUID() },
    body: JSON.stringify(payload),
  });
  return { code: response.status, body: await response.json() };
}

async function skipRest(origin, revision) {
  for (let number = 3; number <= 6; number++) {
    const result = await call(origin, 'write/operate', {
      revision, action: 'skip', card: 'S0' + number, at: 99 + number, memo: '开场演练结束',
    });
    assert.equal(result.code, 201);
    revision = result.body.revision;
  }
  return revision;
}

async function exported(page) {
  const pending = page.waitForEvent('download');
  await page.getByRole('link', { name: '下载演出 CSV' }).click();
  const exportFile = await pending;
  assert.equal(exportFile.suggestedFilename(), 'stage-log.csv');
  const buffers = [];
  for await (const chunk of await exportFile.createReadStream()) buffers.push(chunk);
  return Buffer.concat(buffers).toString();
}

async function scenario(browser, mode) {
  const local = await boot(mode);
  const controller = await observe(browser, false);
  const projector = await observe(browser, true);
  const desk = controller.page;
  const screen = projector.page;
  try {
    await projector.phase('投影冷开', async () => {
      await screen.goto(local.origin + '/screen');
      await screenState(screen, 'idle');
    }, true);
    await controller.phase('签发演出本', async () => {
      await desk.goto(local.origin + '/#draft');
      await ready(desk, '节目校核');
      await desk.getByLabel('签发说明').fill('联合走台已核准');
      await desk.getByRole('button', { name: '签发台本' }).click();
      await desk.getByRole('table', { name: '台本签发记录' }).waitFor();
      await desk.getByRole('link', { name: '查看第 1 版走台单' }).click();
      await desk.getByRole('heading', { name: '诗画校园联演走台单' }).waitFor();
      await desk.getByLabel('岗位').selectOption('floor');
      await desk.getByText('第 1 版 · 舞台与换景 · 联合走台已核准').waitFor();
      assert.equal(await desk.getByRole('table', { name: '提示与字幕' }).count(), 0);
      await navigate(desk, '场控');
    }, true);

    await projector.phase('上场、暂停和恢复', () => controller.phase('控场交接', async () => {
      await operation(desk, 'open', 5, '开始联演', 1);
      await operation(desk, 'start', 7, '第一节上台', 2);
      await screenState(screen, 'live', '校园书画巡展开始');
      const late = await call(local.origin, 'write/operate', { revision: 1, card: 'S01', action: 'skip', at: 8, memo: '旧工位操作' });
      assert.equal(late.code, 409);
      await operation(desk, 'pause', 28, '暂待展架调整', 3);
      await screenState(screen, 'paused', '请稍候');
      await operation(desk, 'resume', 45, '展架调整完成', 4);
      await operation(desk, 'caption', 69, '主持交代参观动线', 5);
      await screenState(screen, 'live', '请在展架前留出通道');
    }));

    await projector.phase('断线后恢复当前投影', async () => {
      await projector.offline(true);
      await screen.getByRole('alert').waitFor();
      assert.equal(await screen.locator('.caption').textContent(), '');
      await operation(desk, 'finish', 86, '第一节目退场', 6);
      await operation(desk, 'skip', 89, '展览讲解改为场外', 7);
      await projector.offline(false);
      await screenState(screen, 'live');
      assert.equal(await screen.locator('.caption').textContent(), '');
      assert.match(await screen.locator('.projector').innerText(), /我走过的小路/);
    });
    const last = await skipRest(local.origin, 7);
    await controller.phase('结束后进入现场复盘', async () => {
      await navigate(desk, '节目校核');
      await navigate(desk, '场控');
      await operation(desk, 'close', 110, '演练落幕', last + 1);
      await navigate(desk, '演出复盘');
      const plan = desk.getByRole('table', { name: '计划与实演' });
      assert.match(await plan.getByRole('row').filter({ hasText: '纸上行旅' }).innerText(), /01:02/);
    });
    await screenState(screen, 'done');
    const csv = await controller.phase('展开时间线和原据', async () => {
      await desk.getByRole('button', { name: '展开实演时间线' }).click();
      await desk.locator('canvas').waitFor();
      await desk.getByLabel('筛选节目').selectOption('S01');
      const evidence = desk.getByRole('table', { name: '现场原据' });
      assert.equal(await evidence.getByRole('row').count(), 6);
      const file = await exported(desk);
      assert.match(file, /展览讲解改为场外/);
      assert.doesNotMatch(file, /旧工位操作/);
      return file;
    });

    await controller.phase('生成时段交班并确认纸面更正', async () => {
      await navigate(desk, '时段交班');
      await desk.getByLabel('时段起点（秒）').fill('80');
      await desk.getByLabel('时段终点（秒）').fill('260');
      await desk.getByRole('button', { name: '查看此时段' }).click();
      await desk.getByRole('table', { name: '时段内节目' }).waitFor();
      await desk.getByLabel('经办人').fill('场控甲');
      await desk.getByLabel('交班说明').fill('确认本时段现场事实');
      await desk.getByRole('button', { name: '确认并生成交班链接' }).click();
      await desk.getByRole('heading', { name: '交班链接已生成' }).waitFor();
      await navigate(desk, '演出复盘');
      await desk.getByRole('button', { name: '确认纸面更正' }).waitFor();
      await desk.getByLabel('原操作版本').selectOption('6');
      await desk.getByLabel('更正后秒数').fill('84');
      await desk.getByLabel('确认依据').fill('纸面记录复核');
      await desk.getByRole('button', { name: '确认纸面更正' }).click();
      await desk.getByRole('table', { name: '已确认更正' }).waitFor();
    });
    const handover = await call(local.origin, 'handovers');
    assert.equal(handover.code, 200);
    const handoverId = handover.body[0].id;

    const tv = await projector.report();
    const staff = await controller.report();
    assert.deepEqual(tv.errors, []);
    assert.deepEqual(staff.errors, []);
    assert.ok(tv.phases.every(phase => !phase.overflow));
    return { tv, staff, evidence: csv, handoverId };
  } finally {
    await Promise.all([projector.close(), controller.close()]);
    await local.close();
  }
}

async function handoverScenario(browser, mode, handoverId) {
  const local = await boot(mode);
  const mobile = await observe(browser, true);
  const page = mobile.page;
  try {
    await mobile.phase('390 像素冷开交班链接', async () => {
      await page.goto(local.origin + '/#handover?id=' + handoverId);
      await page.getByRole('heading', { name: '时段交班' }).waitFor();
      await page.locator('main[aria-busy=false]').waitFor();
      await page.getByText('经办人 场控甲 确认的现场事实范围').waitFor();
      await page.getByRole('table', { name: '交班确认范围（快照）' }).waitFor();
    }, true);
    await mobile.phase('展开原据保留时段与快照', async () => {
      await page.getByRole('button', { name: '展开对应原据' }).click();
      await page.getByRole('table', { name: '快照原据（与旧链接显示一致）' }).waitFor();
      assert.match(page.url(), new RegExp('handover\\?id=' + handoverId));
    });
    const report = await mobile.report();
    assert.deepEqual(report.errors, []);
    assert.ok(report.phases.every(phase => !phase.overflow));
    const cold = report.phases[0];
    assert.ok(cold.scripts.transfer <= 16 * 1024, '冷开脚本线路传输须在 16 KiB 内');
    assert.ok(cold.data.transfer <= 8 * 1024, '首屏业务响应须在 8 KiB 内');
    return report;
  } finally {
    await mobile.close();
    await local.close();
  }
}

const browser = await launch();
try {
  const manifest = JSON.parse(await readFile('dist/split/manifest.json', 'utf8'));
  const split = await scenario(browser, 'split');
  const single = await scenario(browser, 'single');
  assert.equal(split.evidence, single.evidence);
  const mobile = await handoverScenario(browser, 'split', split.handoverId);
  const small = split.tv.phases[0];
  const whole = single.tv.phases[0];
  assert.deepEqual(small.scripts.items.map(row => row.path), [manifest.entry]);
  assert.ok(small.data.items.every(row => row.path === '/api/screen'));
  assert.ok(small.scripts.body < whole.scripts.body * .6);
  const plot = manifest.parts.find(part => part.sources.includes('site/plot.js')).url;
  assert.ok(split.staff.phases.slice(0, -1).every(phase => !phase.scripts.items.some(row => row.path === plot)));
  assert.ok(split.staff.phases.at(-1).scripts.items.some(row => row.path === plot));
  const handoverChunk = manifest.parts.find(part => part.sources.includes('site/handover-view.js'));
  const cold = mobile.phases[0];
  assert.ok(cold.scripts.items.some(row => row.path === handoverChunk.url));
  assert.ok(!cold.scripts.items.some(row => row.path === plot), '交班首屏不得加载时间线绘图');
  console.log(JSON.stringify({
    chromium: browser.version(),
    projectorCold: { split: small.scripts.body, single: whole.scripts.body,
      splitTransfer: small.scripts.transfer, singleTransfer: whole.scripts.transfer },
    handoverCold: { scriptsTransfer: cold.scripts.transfer, dataTransfer: cold.data.transfer,
      scriptsBody: cold.scripts.body, dataBody: cold.data.body },
    split: { tv: split.tv, staff: split.staff }, single: { tv: single.tv, staff: single.staff },
    mobile,
  }, null, 2));
} finally { await browser.close(); }
