import { kits, roles, teams } from './fixtures.js';
import { changeover } from './plan.js';
import { requireThat } from './rules.js';

const desks = {
  all: '全部岗位',
  floor: '舞台与换景',
  cast: '出演队候场',
  captions: '主持与字幕',
};

export function runningSheet(edition, desk = 'all') {
  requireThat(Object.hasOwn(desks, desk), 'sheet_desk', '请选择走台单岗位');
  const { version, title, note, seal, cards } = edition;
  const lines = cards.map((row, index) => {
    const before = cards[index - 1];
    const end = row.start + row.duration;
    const reset = before ? changeover(before.kit, row.kit) : 0;
    const setup = before ? row.start - reset : 0;
    const action = { id: row.id, title: row.title, role: roles[row.kind], start: row.start, end };
    if (desk === 'floor' || desk === 'all') {
      action.floor = {
        setup,
        reset,
        kit: kits[row.kit].title,
        handoff: before ? before.id : null,
        slack: before ? setup - before.start - before.duration : row.start,
      };
    }
    if (desk === 'cast' || desk === 'all') {
      action.cast = { team: teams[row.team], ready: setup };
    }
    if (desk === 'captions' || desk === 'all') {
      action.cues = row.cues.map(({ at, text }) => ({ at, planned: row.start + at, text }));
    }
    return action;
  });
  return { version, title, note, seal, desk, label: desks[desk], lines };
}
