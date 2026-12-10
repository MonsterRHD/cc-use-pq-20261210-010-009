import { stepNames } from '../rehearsal/fixtures.js';

import { changeoverEvidence } from './turnarounds.js';
import { applyAmendments } from './handovers.js';

export function actuals(run, edition, trail = run.trail) {
  const start = new Map();
  const skipped = new Map();
  const end = new Map();
  const pauses = new Map();
  const pending = new Map();
  for (const row of trail) {
    if (row.kind === 'started') start.set(row.card, row.at);
    if (row.kind === 'skipped') skipped.set(row.card, row.at);
    if (row.kind === 'finished') end.set(row.card, row.at);
    if (row.kind === 'paused') pending.set(row.card, row.at);
    if (row.kind === 'resumed') {
      pauses.set(row.card, (pauses.get(row.card) ?? 0) + row.at - pending.get(row.card));
      pending.delete(row.card);
    }
  }
  return edition.cards.map(card => {
    const from = start.get(card.id) ?? null;
    const to = end.get(card.id) ?? null;
    const plan = run.opened + card.start;
    return {
      id: card.id, title: card.title, plan, plannedEnd: plan + card.duration,
      from, to, skippedAt: skipped.get(card.id) ?? null, idle: pauses.get(card.id) ?? 0,
      delay: from === null ? null : from - plan,
      played: to === null ? null : to - from - (pauses.get(card.id) ?? 0),
      corrected: trail.some(row => row.card === card.id && row.corrected),
    };
  });
}

export function archive(run, edition, amendments = []) {
  const trail = applyAmendments(run.trail, amendments);
  const cards = actuals(run, edition, trail);
  return {
    edition: edition.version, seal: edition.seal, state: run.state,
    title: edition.title, cards, events: trail,
    last: run.lastAt, turnarounds: changeoverEvidence(edition, trail),
    amendments: amendments.map(({ id, revision, type, reason, confirmedAt, at, memo }) => ({
      id, revision, type, reason, confirmedAt, ...(type === 'finish' ? { at } : { memo }),
    })),
  };
}

function cell(input) {
  const value = String(input ?? '');
  const safe = typeof input === 'string' && /^\s*[=+@-]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function csv(report) {
  const rows = [
    ['台本版', report.edition], ['签发摘要', report.seal], [],
    ['节目号', '节目', '计划开始', '计划结束', '实际上场', '实际退场', '跳过', '累计暂停', '首场偏移', '净演出', '已更正'],
    ...report.cards.map(card => [card.id, card.title, card.plan, card.plannedEnd, card.from, card.to,
      card.skippedAt, card.idle, card.delay, card.played, card.corrected ? '是' : '']),
    [], ['操作版本', '事件', '节目号', '字幕编号', '现场秒数', '现场说明', '更正'],
    ...report.events.map(row => [row.revision, stepNames[row.kind], row.card, row.cue === null ? null : row.cue + 1,
      row.at, row.memo, row.corrected ? '已更正' : '']),
    [], ['实际换景', '离场节目', '上场节目', '交台', '接台', '要求秒数', '实际秒数', '余量秒数'],
    ...report.turnarounds.map(row => [row.id, row.fromTitle, row.title, row.releasedAt, row.nextAt,
      row.required, row.observed, row.deviation]),
  ];
  return '﻿' + rows.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
