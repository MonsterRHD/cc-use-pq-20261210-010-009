export function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, raw] of Object.entries(attributes)) {
    if (raw != null && raw !== false) node.setAttribute(name, raw === true ? '' : raw);
  }
  for (const child of children.flat()) if (child != null && child !== false) node.append(child);
  return node;
}
export const card = (...children) => el('section', { class: 'card' }, children);
export const link = (name, href) => el('a', { href }, name);
export const button = (name, type = 'button') => el('button', { type }, name);
export const notice = (text, problem) => el('p', { role: problem ? 'alert' : 'status',
  class: 'note' + (problem ? ' warning' : '') }, text);

let sequence = 0;
export function field(name, control) {
  const caption = 'field-' + (++sequence);
  control.setAttribute('aria-labelledby', caption);
  return el('label', {}, el('span', { id: caption }, name), control);
}

export function select(name, options, chosen) {
  const input = el('select', { name }, Object.entries(options).map(([key, title]) => el('option', { value: key }, title)));
  if (chosen != null) input.value = chosen;
  return input;
}

export function table(caption, columns, rows) {
  return el('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': caption },
    el('table', {}, el('caption', {}, caption),
      el('thead', {}, el('tr', {}, columns.map(column => el('th', { scope: 'col' }, column)))),
      el('tbody', {}, rows.map(row => el('tr', {}, row.map(data => el('td', {}, data ?? '—')))))));
}

export function submit(form, control, handler) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (control.disabled) return;
    control.disabled = true;
    try { await handler(new FormData(form)); }
    finally { control.disabled = false; }
  });
}
