/** Builds an element: h('button', { class: 'x', onclick: fn }, 'text', child…) */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'style') for (const [k, v] of Object.entries(value)) el.style.setProperty(k, v);
    else if (key === 'value' || key === 'checked') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export const money = (n) => `${n < 0 ? '−' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;

export function shortMoney(n) {
  const a = Math.abs(n), sign = n < 0 ? '−' : '';
  for (const [size, unit] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) {
    if (a >= size) return `${sign}$${(a / size).toFixed(a / size < 10 ? 2 : a / size < 100 ? 1 : 0)}${unit}`;
  }
  return `${sign}$${a}`;
}

export const feet = (n) => `${n.toLocaleString('en-US')} ft`;
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
