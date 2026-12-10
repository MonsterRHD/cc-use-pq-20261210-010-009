export function cells(cards, max, width) {
  const scale = (width - 104) / Math.max(max, 1);
  return cards.map((row, index) => ({
    id: row.id, y: 18 + index * 36,
    plan: { x: 81 + scale * row.plan, width: (row.plannedEnd - row.plan) * scale },
    actual: row.from === null ? null : { x: 81 + row.from * scale, width: Math.max(3, ((row.to ?? max) - row.from) * scale) },
    skip: row.skippedAt === null ? null : 81 + row.skippedAt * scale,
  }));
}

export function draw(canvas, cards, max, selected) {
  canvas.height = cards.length * 36 + 30;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = '14px sans-serif';
  for (const row of cells(cards, max, canvas.width)) {
    if (row.id === selected) {
      ctx.fillStyle = '#d8e9df';
      ctx.fillRect(0, row.y - 4, canvas.width, 34);
    }
    ctx.fillStyle = '#24463a';
    ctx.fillText(row.id, 12, row.y + 14);
    ctx.fillStyle = '#9dbdaa';
    ctx.fillRect(row.plan.x, row.y, row.plan.width, 8);
    ctx.fillStyle = '#285a48';
    if (row.actual) ctx.fillRect(row.actual.x, row.y + 12, row.actual.width, 9);
    ctx.fillStyle = '#986326';
    if (row.skip !== null) ctx.fillRect(row.skip, row.y + 12, 4, 9);
  }
}
