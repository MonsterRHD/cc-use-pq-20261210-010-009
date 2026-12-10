import { changeover } from '../rehearsal/plan.js';

function indexFacts(trail) {
  const arrivals = new Map();
  const exits = new Map();
  let lastExit;
  for (const entry of trail) {
    if (entry.kind === 'started') {
      arrivals.set(entry.card, { at: entry.at, after: lastExit });
    } else if (entry.kind === 'finished') {
      lastExit = entry.card;
      exits.set(lastExit, entry.at);
    }
  }
  return { arrivals, exits, lastExit };
}

function turnaround(previous, card, release, nextAt) {
  const required = changeover(previous.kit, card.kit);
  const observed = Math.max(0, nextAt - release);
  return {
    id: card.id,
    fromId: previous.id,
    fromTitle: previous.title,
    title: card.title,
    releasedAt: release,
    nextAt,
    required,
    observed,
    deviation: observed - required,
  };
}

export function changeoverEvidence(edition, trail) {
  const cards = new Map(edition.cards.map(item => [item.id, item]));
  const { arrivals, exits } = indexFacts(trail);
  return [...arrivals].flatMap(([id, row]) => row.after ? [
    turnaround(cards.get(row.after), cards.get(id), exits.get(row.after), row.at),
  ] : []);
}

export function pendingTurnaround(run, edition) {
  if (run.state !== 'live' || run.active || !edition.cards[run.cursor]) return null;
  const { exits, lastExit } = indexFacts(run.trail);
  if (!lastExit) return null;
  const previous = edition.cards.find(row => row.id === lastExit);
  const next = edition.cards[run.cursor];
  const release = exits.get(lastExit);
  const required = changeover(previous.kit, next.kit);
  return { previous: previous.title, required, earliest: release + required };
}
