import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runningSheet } from '../rehearsal/running-sheet.js';
import { openLedger } from './ledger.js';
import { csv } from './evidence.js';
import { windowBounds } from './handovers.js';
import { Reject, requireThat } from '../rehearsal/rules.js';

const staticTypes = {
  '/': ['index.html', 'text/html'],
  '/screen': ['index.html', 'text/html'],
  '/stage.css': ['stage.css', 'text/css'],
};
const asset = /^\/assets\/[a-zA-Z0-9_-]+\.js$/;

function send(response, payload, status = 200, type = 'application/json', header = {}) {
  response.writeHead(status, {
    'Content-Type': type + '; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...header,
  });
  response.end(type === 'application/json' ? JSON.stringify(payload) : payload);
}

async function body(request) {
  requireThat(/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? ''),
    'media', '需要 JSON 对象', 415);
  const buffers = [];
  let length = 0;
  for await (const part of request.iterator({ destroyOnReturn: false })) {
    length += part.length;
    if (length > 32000) {
      request.resume();
      requireThat(false, 'size', '提交超过尺寸上限', 413);
    }
    buffers.push(part);
  }
  let raw;
  try { raw = JSON.parse(Buffer.concat(buffers).toString()); }
  catch { requireThat(false, 'body', '需要 JSON 对象', 400); }
  requireThat(raw && typeof raw === 'object' && !Array.isArray(raw), 'body', '需要 JSON 对象', 400);
  return raw;
}

function views(book, request, response, path, params) {
  if (path === '/api/draft') return send(response, book.draft());
  if (path === '/api/versions') return send(response, book.versions());
  if (path === '/api/compare') return send(response, book.compare(Number(params.get('from')), Number(params.get('to'))));
  if (path === '/api/alternatives') return send(response, book.alternatives(params.get('id'),
    Number(params.get('from')), Number(params.get('to') ?? 7199)));
  if (path === '/api/desk') return send(response, book.desk());
  if (path === '/api/screen') {
    const current = book.screen();
    const etag = '"screen-' + current.revision + '-' + (current.edition ?? 0) + '"';
    if (request.headers['if-none-match'] === etag) {
      response.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' });
      response.end();
      return;
    }
    return send(response, current, 200, 'application/json', { 'Cache-Control': 'no-cache', ETag: etag });
  }
  if (path === '/api/archive') return send(response, book.archive());
  if (path === '/api/archive.csv') return send(response, csv(book.archive()), 200, 'text/csv',
    { 'Content-Disposition': 'attachment; filename="stage-log.csv"' });
  if (path === '/api/window') {
    const { from, to } = windowBounds(params);
    return send(response, book.window(from, to));
  }
  if (path === '/api/handovers') return send(response, book.handovers());
  const handoverRoot = /^\/api\/handover(?:\/([^/]+))?(\/evidence)?\/?$/.exec(path);
  if (handoverRoot) {
    const id = handoverRoot[1] ?? '';
    if (handoverRoot[2]) return send(response, book.handoverEvidence(id));
    return send(response, book.handover(id));
  }
  const sheet = /^\/api\/sheet\/(\d{1,5})$/.exec(path);
  if (sheet) return send(response, runningSheet(book.edition(Number(sheet[1])), params.get('desk') ?? 'all'));
  const edition = /^\/api\/edition\/(\d{1,5})$/.exec(path);
  if (edition) return send(response, book.edition(Number(edition[1])));
  requireThat(false, 'missing', '此入口不存在', 404);
}

async function dispatch(book, root, request, response) {
  const { pathname: path, searchParams } = new URL(request.url, 'http://127.0.0.1');
  if (request.method === 'POST') {
    const op = /^\/api\/write\/(save|remove|sign|operate|amend|handover)$/.exec(path);
    requireThat(op, 'missing', '此入口不存在', 404);
    const raw = await body(request);
    const { answer } = book.write(op[1], request.headers['x-stage-operation'], raw);
    return send(response, answer, 201);
  }
  requireThat(request.method === 'GET', 'method', '不支持此方法', 405);
  if (path.startsWith('/api/')) return views(book, request, response, path, searchParams);
  const file = staticTypes[path] ?? (asset.test(path) ? [path.slice(1), 'application/javascript'] : null);
  requireThat(file, 'missing', '页面不存在', 404);
  return send(response, await readFile(join(root, file[0])), 200, file[1],
    { 'Cache-Control': asset.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache' });
}

export function stageServer({ root, database = ':memory:' }) {
  const book = openLedger(database);
  const server = createServer(async (request, response) => {
    try {
      await dispatch(book, root, request, response);
    } catch (err) {
      if (response.destroyed) return;
      const known = err instanceof Reject;
      const missing = err.code === 'ENOENT';
      if (!known && !missing) console.error(err);
      send(response, {
        code: known ? err.code : missing ? 'build' : 'internal',
        message: known ? err.message : missing ? '请先构建页面' : '办理暂不可用',
        details: known ? err.details : undefined,
      }, known ? err.status : missing ? 404 : 500);
    }
  });
  server.on('close', () => book.close());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const database = resolve(process.env.STAGE_DB || 'var/stage.sqlite3');
  mkdirSync(dirname(database), { recursive: true });
  const root = resolve(process.env.STAGE_WEB || 'dist/split');
  const server = stageServer({ root, database });
  server.listen(Number(process.env.PORT || 4190), '127.0.0.1', () => {
    console.log('校园联演控场台 http://127.0.0.1:' + server.address().port);
  });
}
