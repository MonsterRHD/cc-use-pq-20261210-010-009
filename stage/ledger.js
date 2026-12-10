import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { alternatives } from '../rehearsal/alternatives.js';
import { compareEditions } from '../rehearsal/compare.js';
import { firstDraft } from '../rehearsal/fixtures.js';
import { addOrReplace, editionAt, inspect, remove, seal } from '../rehearsal/plan.js';
import { requestKey, requireThat, wording } from '../rehearsal/rules.js';
import { archive } from './evidence.js';
import {
  HANDOVER_LIMIT, applyAmendments, correctionsSince, diffRows,
  validateAmendment, windowReport,
} from './handovers.js';
import { blankStage, desk, operate, screen } from './live.js';

function stable(object) {
  if (Array.isArray(object)) return object.map(stable);
  if (object !== null && typeof object === 'object') {
    return Object.fromEntries(Object.keys(object).sort().map(name => [name, stable(object[name])]));
  }
  return object;
}

function current(state) {
  return state.run.version ? editionAt(state.editions, state.run.version) : state.editions.at(-1);
}

const operations = {
  save(state, raw) {
    state.draft = addOrReplace(state.draft, raw);
    return { revision: state.draft.revision };
  },
  remove(state, raw) {
    state.draft = remove(state.draft, raw);
    return { revision: state.draft.revision };
  },
  sign(state, raw) {
    const entry = seal(state.draft, state.editions.at(-1), raw);
    state.editions.push(entry);
    return { version: entry.version, seal: entry.seal };
  },
  operate(state, raw) {
    const edition = current(state);
    requireThat(edition, 'edition', '先签发可使用的台本', 409);
    state.run = operate(state.run, edition, raw);
    return { revision: state.run.revision, state: state.run.state, published: screen(state.run, edition) };
  },
  amend(state, raw, clock) {
    const change = validateAmendment(state.run, raw);
    requireThat(!state.amendments.some(item => item.revision === change.revision),
      'amendment', '该原操作版本已有确认更正', 409);
    const entry = { id: randomUUID(), confirmedAt: clock(), ...change };
    state.amendments.push(entry);
    return { id: entry.id, revision: entry.revision, type: entry.type, confirmedAt: entry.confirmedAt };
  },
  handover(state, raw, clock) {
    requireThat(state.run.version, 'stage', '本场演出尚未开场', 404);
    const from = Number(raw.from);
    const to = Number(raw.to);
    requireThat(Number.isSafeInteger(from) && Number.isSafeInteger(to)
      && from >= 0 && from <= HANDOVER_LIMIT && to >= from && to <= 86400,
      'window', '请选择有效的交接时段', 422);
    const edition = current(state);
    const report = windowReport(state.run, edition, from, to, state.amendments);
    const id = randomUUID();
    const createdAt = clock();
    const entry = {
      id,
      createdAt,
      window: { from, to },
      handler: wording(raw.handler, '经办人', 40),
      note: wording(raw.note, '交班说明', 120),
      edition: edition.version,
      seal: edition.seal,
      snapshot: {
        generatedAt: report.generatedAt,
        state: report.state,
        revision: report.revision,
        summary: report.summary,
        rows: report.rows,
        events: report.events,
      },
    };
    state.handovers.push(entry);
    return {
      id, link: '/#handover?id=' + id, createdAt,
      window: entry.window, handler: entry.handler, note: entry.note,
    };
  },
};

export function openLedger(path, options = {}) {
  const clock = options.clock ?? (() => new Date().toISOString());
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=2500;
    CREATE TABLE IF NOT EXISTS stagebook (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS receipts (operation TEXT PRIMARY KEY, payload TEXT NOT NULL, reply TEXT NOT NULL);
  `);
  const seed = { draft: firstDraft(), editions: [], run: blankStage(), amendments: [], handovers: [] };
  db.prepare('INSERT OR IGNORE INTO stagebook VALUES (1,?)').run(JSON.stringify(seed));
  const query = db.prepare('SELECT body FROM stagebook WHERE id=1');
  const replace = db.prepare('UPDATE stagebook SET body=? WHERE id=1');
  const receipt = db.prepare('SELECT payload,reply FROM receipts WHERE operation=?');
  const remember = db.prepare('INSERT INTO receipts VALUES (?,?,?)');
  const get = () => JSON.parse(query.get().body);

  function write(op, key, payload) {
    requestKey(key);
    requireThat(Object.hasOwn(operations, op), 'operation', '无效的场控操作', 404);
    const signature = JSON.stringify([op, stable(payload)]);
    db.exec('BEGIN IMMEDIATE');
    try {
      const known = receipt.get(key);
      if (known) {
        requireThat(known.payload === signature, 'receipt', '操作编号已绑定不同请求', 409);
        db.exec('COMMIT');
        return { answer: JSON.parse(known.reply), changed: false };
      }
      const state = get();
      const answer = operations[op](state, payload, clock);
      replace.run(JSON.stringify(state));
      remember.run(key, signature, JSON.stringify(answer));
      db.exec('COMMIT');
      return { answer, changed: true };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function findHandover(state, id) {
    requireThat(typeof id === 'string' && /^[a-zA-Z0-9-]{8,80}$/.test(id), 'handover', '交班链接无效', 404);
    const entry = state.handovers.find(row => row.id === id);
    requireThat(entry, 'handover', '查不到该交班记录', 404);
    return entry;
  }

  return {
    write,
    alternatives: (id, from, to) => alternatives(get().draft, id, from, to),
    versions() {
      return get().editions.map(({ version, revision, seal, note }) => ({ version, revision, seal, note }));
    },
    compare(from, to) {
      const { editions } = get();
      requireThat(from < to, 'edition_order', '请选择从早到晚的不同台本');
      return compareEditions(editionAt(editions, from), editionAt(editions, to));
    },
    edition: version => editionAt(get().editions, version),
    draft() {
      const state = get();
      return { draft: state.draft, ...inspect(state.draft.cards),
        signed: state.editions.at(-1)?.version ?? null };
    },
    desk() {
      const state = get();
      return desk(state.run, current(state));
    },
    screen() {
      const state = get();
      return screen(state.run, current(state));
    },
    archive() {
      const state = get();
      requireThat(state.run.version, 'stage', '本场演出尚未开场', 404);
      return archive(state.run, current(state), state.amendments);
    },
    window(from, to) {
      const state = get();
      return windowReport(state.run, current(state), from, to, state.amendments);
    },
    handovers() {
      return get().handovers.map(({ id, createdAt, window, handler, note, edition, snapshot }) => ({
        id, link: '/#handover?id=' + id, createdAt, window, handler, note, edition,
        correctedRows: snapshot.summary.corrected,
      }));
    },
    handover(id) {
      const state = get();
      const entry = findHandover(state, id);
      const edition = editionAt(state.editions, entry.edition);
      const currentReport = windowReport(state.run, edition, entry.window.from, entry.window.to,
        state.amendments);
      return {
        id: entry.id,
        createdAt: entry.createdAt,
        window: entry.window,
        handler: entry.handler,
        note: entry.note,
        edition: entry.edition,
        seal: entry.seal,
        snapshot: entry.snapshot,
        current: {
          state: currentReport.state,
          revision: currentReport.revision,
          generatedAt: currentReport.generatedAt,
          summary: currentReport.summary,
          rows: currentReport.rows,
        },
        rowChanges: diffRows(entry.snapshot.rows, currentReport.rows),
        corrections: correctionsSince(entry.snapshot.generatedAt, state.amendments),
      };
    },
    handoverEvidence(id) {
      const state = get();
      const entry = findHandover(state, id);
      const edition = editionAt(state.editions, entry.edition);
      const trail = applyAmendments(state.run.trail, state.amendments);
      const revisions = new Set(entry.snapshot.events.map(row => row.revision));
      return {
        id: entry.id,
        edition: entry.edition,
        seal: entry.seal,
        window: entry.window,
        events: entry.snapshot.events,
        currentEvents: trail.filter(row => revisions.has(row.revision)),
        corrections: correctionsSince(entry.snapshot.generatedAt, state.amendments),
        editionTitle: edition.title,
      };
    },
    close: () => db.close(),
  };
}
