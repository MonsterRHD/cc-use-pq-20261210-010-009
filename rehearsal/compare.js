const metadata = ['title', 'kind', 'team', 'kit', 'start', 'duration'];

function differences(before, after) {
  const fields = metadata.filter(name => before[name] !== after[name])
    .map(name => ({ name, before: before[name], after: after[name] }));
  const cues = [];
  for (let index = 0; index < Math.max(before.cues.length, after.cues.length); index++) {
    const left = before.cues[index] ?? null;
    const right = after.cues[index] ?? null;
    if (left?.at !== right?.at || left?.text !== right?.text) {
      cues.push({ index, before: left, after: right });
    }
  }
  return { fields, cues };
}

export function compareEditions(before, after) {
  const removed = new Map(before.cards.map(item => [item.id, item]));
  const changes = [];
  for (const card of after.cards) {
    const old = removed.get(card.id);
    if (old) {
      removed.delete(card.id);
      const delta = differences(old, card);
      if (delta.fields.length || delta.cues.length) changes.push({ id: card.id, title: card.title, kind: 'changed', ...delta });
    } else {
      changes.push({ id: card.id, title: card.title, kind: 'added', fields: [], cues: [] });
    }
  }
  for (const row of removed.values()) {
    changes.push({ id: row.id, title: row.title, kind: 'removed', fields: [], cues: [] });
  }
  return { from: before.version, to: after.version, beforeSeal: before.seal, afterSeal: after.seal, changes };
}
