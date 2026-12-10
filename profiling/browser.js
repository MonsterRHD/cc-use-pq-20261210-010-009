import { chromium } from 'playwright-core';
import { coverage, layoutShift, summarize } from './timing.js';

export function launch() {
  return chromium.launch({
    headless: true, executablePath: process.env.CHROMIUM_PATH ?? chromium.executablePath(),
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
}

function init() {
  performance.setResourceTimingBufferSize(1000);
  window.stageShifts = [];
  window.stageLong = [];
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) {
      window.stageShifts.push({ at: entry.startTime, value: entry.value, input: entry.hadRecentInput });
    }
  }).observe({ type: 'layout-shift', buffered: true });
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) window.stageLong.push({ at: entry.startTime, duration: entry.duration });
  }).observe({ type: 'longtask', buffered: true });
}

export async function observe(browser, compact) {
  const context = await browser.newContext({
    viewport: compact ? { width: 390, height: 844 } : { width: 1400, height: 850 },
    deviceScaleFactor: 1, isMobile: compact, hasTouch: compact, acceptDownloads: true,
  });
  await context.addInitScript(init);
  const page = await context.newPage();
  page.setDefaultTimeout(6500);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.clearBrowserCache');
  await cdp.send('Performance.enable');
  if (compact) {
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: 58, downloadThroughput: 510000, uploadThroughput: 220000,
    });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 3 });
  }
  await page.coverage.startJSCoverage({ resetOnNavigation: false });
  const errors = [];
  const phases = [];
  page.on('pageerror', error => errors.push(error.message));

  async function phase(name, operation, navigation = false) {
    const since = navigation ? 0 : await page.evaluate(() => {
      performance.clearResourceTimings();
      return performance.now();
    });
    let outcome;
    try { outcome = await operation(); }
    catch (error) {
      const view = await page.locator('main').innerText().catch(() => '');
      throw new Error(name + ' · ' + page.url() + '\n' + view, { cause: error });
    }
    const stats = await page.evaluate(async mark => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return {
        elapsed: Math.round(performance.now() - mark),
        over: document.documentElement.scrollWidth > window.innerWidth,
        resources: performance.getEntriesByType('resource').map(row => row.toJSON()),
        shifts: window.stageShifts.filter(row => row.at >= mark),
        long: window.stageLong.filter(row => row.at >= mark).map(row => Math.round(row.duration)),
      };
    }, since);
    phases.push({ name, elapsed: stats.elapsed, overflow: stats.over, ...summarize(stats.resources),
      cls: layoutShift(stats.shifts), long: stats.long });
    return outcome;
  }

  async function report() {
    const results = await page.coverage.stopJSCoverage();
    const metrics = await cdp.send('Performance.getMetrics');
    return { phases, errors, coverage: coverage(results), runtime: metrics.metrics.filter(({ name }) =>
      /^(ScriptDuration|TaskDuration|LayoutDuration|JSHeapUsedSize)$/.test(name)) };
  }
  return { page, phase, report, close: () => context.close(), offline: state => context.setOffline(state) };
}
