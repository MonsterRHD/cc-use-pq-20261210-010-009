import { bounded, requireThat } from './rules.js';
import { CAST_RESET, VENUE_CLOSE, changeover, inspect } from './plan.js';

export function alternatives(draft, id, from, to) {
  const selected = draft.cards.find(card => card.id === id);
  requireThat(selected, 'missing_card', '找不到该节目', 404);
  const earliest = bounded(from, '搜索起点', 0, VENUE_CLOSE - 1);
  const last = bounded(to, '搜索终点', earliest, VENUE_CLOSE - 1);
  const { schedule, issues } = inspect(draft.cards.filter(card => card.id !== id));
  const ranges = [];
  if (selected.kind === 'group' && selected.kit !== 'choir') {
    issues.push({ code: 'choir', id });
  }
  if (issues.length) return { id, revision: draft.revision, ranges, unresolved: issues };

  let castBefore;
  let castAfter = schedule.filter(card => card.team === selected.team);
  for (let index = 0; index <= schedule.length; index++) {
    const before = schedule[index - 1];
    const after = schedule[index];
    if (before?.team === selected.team) {
      [castBefore, ...castAfter] = castAfter;
    }
    let lower = earliest;
    let upper = Math.min(last, VENUE_CLOSE - selected.duration);
    if (before) lower = Math.max(lower, before.start + before.duration + changeover(before.kit, selected.kit));
    if (after) upper = Math.min(upper, after.start - selected.duration - changeover(selected.kit, after.kit));
    if (castBefore) lower = Math.max(lower, castBefore.start + castBefore.duration + CAST_RESET);
    if (castAfter.length) upper = Math.min(upper, castAfter[0].start - selected.duration - CAST_RESET);
    if (lower <= upper) ranges.push({ from: lower, to: upper });
  }
  return { id, revision: draft.revision, ranges, unresolved: [] };
}
