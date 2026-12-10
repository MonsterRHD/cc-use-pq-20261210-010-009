import { createHash } from 'node:crypto';
import { kits } from './fixtures.js';
import { bounded, cardInput, checkRevision, requireThat, wording } from './rules.js';

export function changeover(beforeKit, afterKit) {
  return beforeKit === afterKit ? 5 : kits[afterKit].change;
}

export const CAST_RESET = 50;
export const VENUE_CLOSE = 7200;

export function inspect(cards) {
  const issues = [];
  const schedule = cards.toSorted((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const priorTeam = new Map();
  let previous;
  for (const card of schedule) {
    if (previous) {
      const delay = changeover(previous.kit, card.kit);
      const minimum = previous.start + previous.duration + delay;
      if (minimum > card.start) issues.push({ code: 'stage', id: card.id, previous: previous.id, earliest: minimum });
    }
    const earlier = priorTeam.get(card.team);
    if (earlier) {
      const minimum = earlier.start + earlier.duration + CAST_RESET;
      if (minimum > card.start) issues.push({ code: 'cast', id: card.id, previous: earlier.id, earliest: minimum });
    }
    if (card.start + card.duration > VENUE_CLOSE) issues.push({ code: 'closing', id: card.id, latest: VENUE_CLOSE });
    if (card.kind === 'group' && card.kit !== 'choir') issues.push({ code: 'choir', id: card.id });
    previous = card;
    priorTeam.set(card.team, card);
  }
  return { schedule, issues };
}

export function addOrReplace(draft, raw) {
  checkRevision(raw.revision, draft.revision);
  const card = cardInput(raw.card);
  const old = draft.cards.findIndex(row => row.id === card.id);
  requireThat(old !== -1 || draft.cards.length < 40, 'program_limit', '单场最多 40 个节目');
  const cards = [...draft.cards];
  if (old === -1) cards.push(card);
  else cards[old] = card;
  return { ...draft, cards, revision: draft.revision + 1 };
}

export function remove(draft, raw) {
  checkRevision(raw.revision, draft.revision);
  const cards = draft.cards.filter(item => item.id !== raw.id);
  requireThat(cards.length !== draft.cards.length, 'missing_card', '没有该节目', 404);
  requireThat(cards.length > 0, 'empty_program', '至少保留一个节目');
  return { ...draft, cards, revision: draft.revision + 1 };
}

function hash(data) {
  return createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

export function seal(draft, previous, raw) {
  checkRevision(raw.revision, draft.revision);
  requireThat(!previous || previous.revision !== draft.revision, 'same_draft', '本版台本已经签发', 409);
  const { schedule, issues } = inspect(draft.cards);
  requireThat(issues.length === 0, 'schedule', '先处理走台冲突再签发', 409, { issues });
  const contents = {
    version: (previous?.version ?? 0) + 1,
    revision: draft.revision,
    title: draft.title,
    cards: schedule,
    note: wording(raw.note, '签发依据', 120),
  };
  return { ...contents, seal: hash(contents) };
}

export function editionAt(editions, version) {
  const index = bounded(version, '台本版号', 1, 10000);
  const entry = editions[index - 1];
  requireThat(entry?.version === index, 'edition', '查不到该版台本', 404);
  const { seal: digest, ...data } = entry;
  if (hash(data) !== digest) throw new Error('签发台本校验失败');
  return entry;
}
