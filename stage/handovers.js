import { bounded, requireThat, wording } from '../rehearsal/rules.js';

export const HANDOVER_LIMIT = 7199;

const statusText = {
  notStarted: '未开始',
  skipped: '已跳过',
  paused: '暂停中',
  played: '已上场',
};

export function windowBounds(params) {
  const from = bounded(Number(params.get('from')), '时段起点', 0, HANDOVER_LIMIT);
  const to = bounded(Number(params.get('to')), '时段终点', from, 86400);
  return { from, to };
}

function indexFacts(trail) {
  const start = new Map();
  const skipped = new Map();
  const end = new Map();
  const pauseTotal = new Map();
  const pendingPause = new Map();
  for (const row of trail) {
    if (row.kind === 'started') start.set(row.card, row.at);
    if (row.kind === 'skipped') skipped.set(row.card, row.at);
    if (row.kind === 'finished') end.set(row.card, row.at);
    if (row.kind === 'paused') pendingPause.set(row.card, row.at);
    if (row.kind === 'resumed') {
      pauseTotal.set(row.card, (pauseTotal.get(row.card) ?? 0) + row.at - pendingPause.get(row.card));
      pendingPause.delete(row.card);
    }
  }
  return { start, skipped, end, pauseTotal, pendingPause };
}

function overlaps(start, end, from, to) {
  return start < to && end > from;
}

function buildRows(edition, adjustedTrail, from, to, openedAt) {
  const facts = indexFacts(adjustedTrail);
  const rows = [];
  for (const card of edition.cards) {
    const planStart = openedAt + card.start;
    const planEnd = planStart + card.duration;
    const actualStart = facts.start.get(card.id);
    const actualEnd = facts.end.get(card.id);
    const skippedAt = facts.skipped.get(card.id) ?? null;
    const pausedAt = facts.pendingPause.get(card.id) ?? null;
    const actualInterval = actualStart !== undefined
      ? [actualStart, pausedAt ?? actualEnd ?? Infinity]
      : (skippedAt !== null ? [skippedAt, skippedAt + 1] : null);
    const actualTouches = actualInterval ? overlaps(actualInterval[0], actualInterval[1], from, to) : false;
    if (!overlaps(planStart, planEnd, from, to) && !actualTouches) continue;

    let status;
    if (pausedAt !== null && actualStart !== undefined && actualStart < to) {
      status = 'paused';
    } else if (skippedAt !== null && skippedAt >= from && skippedAt <= to && actualTouches) {
      status = 'skipped';
    } else if (actualStart === undefined) {
      status = 'notStarted';
    } else {
      status = 'played';
    }

    const idle = facts.pauseTotal.get(card.id) ?? 0;
    rows.push({
      id: card.id,
      title: card.title,
      status,
      statusText: statusText[status],
      marks: {
        crossingStart: planStart < from || (actualStart !== undefined && actualStart < from)
          || (pausedAt !== null && pausedAt < from),
        crossingEnd: planEnd > to
          || (actualEnd !== null && actualEnd > to)
          || (actualEnd === undefined && actualStart !== undefined && status !== 'skipped'),
        paused: status === 'paused',
        pausedAt,
      },
      planStart,
      planEnd,
      actualStart: actualStart ?? null,
      actualEnd: actualEnd ?? null,
      skippedAt,
      idle,
      delay: actualStart === undefined ? null : actualStart - planStart,
      played: actualEnd === undefined || actualStart === undefined ? null
        : actualEnd - actualStart - idle,
      corrected: adjustedTrail.some(row => row.card === card.id && row.corrected),
    });
  }
  return rows;
}

export function windowReport(run, edition, from, to, amendments = []) {
  requireThat(run.version, 'stage', '本场演出尚未开场', 404);
  const adjusted = applyAmendments(run.trail, amendments);
  const rows = buildRows(edition, adjusted, from, to, run.opened);
  const cardIds = new Set(edition.cards.map(card => card.id));
  const events = adjusted.filter(row => row.at >= from && row.at <= to
    && (row.card === null || cardIds.has(row.card)));
  return {
    edition: edition.version,
    seal: edition.seal,
    openedAt: run.opened,
    window: { from, to },
    state: run.state,
    revision: run.revision,
    generatedAt: new Date().toISOString(),
    rows,
    summary: {
      total: rows.length,
      notStarted: rows.filter(row => row.status === 'notStarted').length,
      skipped: rows.filter(row => row.status === 'skipped').length,
      paused: rows.filter(row => row.status === 'paused').length,
      played: rows.filter(row => row.status === 'played').length,
      corrected: rows.filter(row => row.corrected).length,
    },
    events,
  };
}

export function validateAmendment(run, raw) {
  requireThat(run.state === 'done', 'stage', '落幕后才能确认纸面记录更正', 409);
  requireThat(raw && typeof raw === 'object', 'amendment', '需要更正内容');
  const revision = bounded(raw.revision, '原操作版本', 1, run.revision);
  const target = run.trail.find(row => row.revision === revision);
  requireThat(target, 'amendment', '找不到该原操作版本', 404);
  requireThat(raw.type === 'finish' || raw.type === 'memo', 'amendment', '不支持的更正类型');
  if (raw.type === 'finish') {
    requireThat(target.kind === 'finished', 'amendment', '只能更正退场时间', 422);
    return {
      type: 'finish', revision,
      at: bounded(raw.at, '更正秒数', 0, 86400),
      reason: wording(raw.reason, '更正依据', 120),
    };
  }
  requireThat(target.card !== null, 'amendment', '只能更正节目的现场说明', 422);
  return {
    type: 'memo', revision,
    memo: wording(raw.memo, '更正说明', 120),
    reason: wording(raw.reason, '更正依据', 120),
  };
}

export function applyAmendments(trail, amendments) {
  const byRevision = new Map(amendments.map(item => [item.revision, item]));
  return trail.map(row => {
    const change = byRevision.get(row.revision);
    if (!change) return structuredClone(row);
    if (change.type === 'finish') {
      return { ...structuredClone(row), at: change.at, corrected: true,
        correctedFrom: row.at, amendmentId: change.id };
    }
    return { ...structuredClone(row), memo: change.memo, corrected: true,
      correctedMemo: row.memo, amendmentId: change.id };
  });
}

export function diffRows(beforeRows, afterRows) {
  const earlier = new Map(beforeRows.map(row => [row.id, row]));
  const corrections = [];
  for (const after of afterRows) {
    const before = earlier.get(after.id);
    if (!before || !after.corrected) continue;
    const fields = [];
    if (before.actualEnd !== after.actualEnd) {
      fields.push({ field: 'actualEnd', before: before.actualEnd, after: after.actualEnd });
    }
    if (before.played !== after.played) {
      fields.push({ field: 'played', before: before.played, after: after.played });
    }
    if (fields.length) corrections.push({ id: after.id, title: after.title, fields });
  }
  return corrections;
}

export function correctionsSince(reportGeneratedAt, amendments) {
  return amendments
    .filter(item => item.confirmedAt > reportGeneratedAt)
    .map(({ id, revision, type, reason, confirmedAt, at, memo }) => ({
      id, revision, type, reason, confirmedAt, ...(type === 'finish' ? { at } : { memo }),
    }));
}
