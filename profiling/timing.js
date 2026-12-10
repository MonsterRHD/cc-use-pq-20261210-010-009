function total(items) {
  return {
    body: items.reduce((sum, item) => sum + item.bytes, 0),
    transfer: items.reduce((sum, item) => sum + item.transfer, 0),
    items,
  };
}

export function summarize(resources) {
  const data = [];
  const scripts = [];
  const other = [];
  for (const resource of resources) {
    const { pathname } = new URL(resource.name);
    const entry = {
      path: pathname, bytes: resource.encodedBodySize, transfer: resource.transferSize,
      start: Math.round(resource.startTime), end: Math.round(resource.responseEnd),
    };
    if (pathname.startsWith('/api/')) data.push(entry);
    else if (pathname.startsWith('/assets/') && pathname.endsWith('.js')) scripts.push(entry);
    else other.push(entry);
  }
  return { data: total(data), scripts: total(scripts), other: total(other) };
}

export function layoutShift(events) {
  let best = 0;
  let total = 0;
  let start = -Infinity;
  let previous = -Infinity;
  for (const row of events.filter(event => !event.input).sort((a, b) => a.at - b.at)) {
    if (row.at - previous > 1000 || row.at - start > 5000) {
      start = row.at;
      total = 0;
    }
    total += row.value;
    previous = row.at;
    best = Math.max(best, total);
  }
  return Number(best.toFixed(5));
}

export function coverage(raw) {
  return raw.filter(row => new URL(row.url).pathname.startsWith('/assets/')).map(row => ({
    path: new URL(row.url).pathname, functions: row.functions.length,
    covered: row.functions.filter(fn => fn.ranges[0]?.count > 0).length,
  }));
}
