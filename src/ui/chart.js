// Line charts by turn: net worth, and the price of oil.
import { COLORS } from './board.js';
import { shortMoney } from './dom.js';

const NS = 'http://www.w3.org/2000/svg';
const W = 332, H = 210, LEFT = 50, RIGHT = 26, TOP = 10, BOTTOM = 26;

function el(tag, props, text) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(props)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Round steps for the axis: 1, 2 or 5 times a power of ten. */
function ticks(low, high) {
  const rough = (high - low) / 4 || 1, power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * power).find((n) => n >= rough);
  const out = [];
  for (let v = Math.floor(low / step) * step; v < high + step; v += step) out.push(v);
  return out;
}

const tidy = (v) => (v ? shortMoney(v).replace(/\.0+(?=\D|$)/, '').replace(/(\.\d)0(?=\D|$)/, '$1') : '$0');

/** history: one list per turn, with the net worth of each player. */
export const netWorthChart = (history, names) => lineChart(history, names, { label: 'Net worth of each company' });

/**
 * rows: one list per turn, with a number for each name. from: the turn of the first row.
 * tags: whether to put the company numbers at the ends of the lines.
 */
export function lineChart(history, names, { label, from = 1, colors = COLORS, tags = true, format = shortMoney }) {
  const values = history.flat(), marks = ticks(Math.min(0, ...values), Math.max(1, ...values));
  const low = marks[0], high = marks.at(-1), last = history.length - 1;
  const x = (k) => LEFT + (k / last) * (W - LEFT - RIGHT), y = (v) => TOP + ((high - v) / (high - low)) * (H - TOP - BOTTOM);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', tabindex: 0, 'aria-label': `${label} from turn ${from} to ${from + last}. Use the left and right arrow keys to read each turn.` });
  for (const v of marks) {
    svg.append(el('line', { x1: LEFT, x2: W - RIGHT, y1: y(v), y2: y(v), class: v === 0 ? 'zero' : 'grid' }),
      el('text', { x: LEFT - 6, y: y(v) + 4, 'text-anchor': 'end' }, tidy(v)));
  }
  const every = Math.ceil(history.length / 8);
  history.forEach((_, k) => { if (k % every === 0) svg.append(el('text', { x: x(k), y: H - 8, 'text-anchor': 'middle' }, from + k)); });
  names.forEach((_, p) => svg.append(el('polyline', { points: history.map((row, k) => `${x(k)},${y(row[p])}`).join(' '), stroke: colors[p], class: 'series' })));

  // Player numbers at the line ends, pushed apart where lines finish close together.
  const ends = names.map((_, p) => ({ p, y: y(history[last][p]) })).sort((a, b) => a.y - b.y);
  ends.forEach((e, k) => { if (k) e.y = Math.max(e.y, ends[k - 1].y + 16); });
  const spare = ends.at(-1).y - (H - BOTTOM);
  if (spare > 0) ends.forEach((e, k) => { e.y = Math.max(TOP + k * 16, e.y - spare); });
  if (tags) ends.forEach((e) => svg.append(el('rect', { x: W - RIGHT + 6, y: e.y - 7, width: 15, height: 14, rx: 3, fill: colors[e.p] }), el('text', { x: W - RIGHT + 13.5, y: e.y + 4, 'text-anchor': 'middle', class: 'end' }, e.p + 1)));

  const rule = el('line', { y1: TOP, y2: H - BOTTOM, class: 'rule', visibility: 'hidden' });
  svg.append(rule);
  const box = document.createElement('div'), tip = document.createElement('div');
  box.className = 'chartbox';
  tip.className = 'readout';
  tip.setAttribute('aria-live', 'polite');
  box.append(svg, tip);
  let at = null;
  // The numbers sit below the chart, so they never cover the lines. With no turn picked they show the last one.
  const show = (picked) => {
    at = picked;
    const k = picked ?? last;
    rule.setAttribute('visibility', picked === null ? 'hidden' : 'visible');
    rule.setAttribute('x1', x(k));
    rule.setAttribute('x2', x(k));
    const order = names.map((_, p) => p).sort((a, b) => history[k][b] - history[k][a]);
    const title = document.createElement('p');
    title.textContent = `Turn ${from + k}`;
    tip.replaceChildren(title, ...order.map((p) => {
      const line = document.createElement('div'), key = document.createElement('i'), value = document.createElement('strong');
      key.style.background = colors[p];
      value.textContent = format(history[k][p]);
      line.append(key, value, ` ${names[p]}`);
      return line;
    }));
  };
  svg.addEventListener('pointermove', (e) => {
    const r = svg.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * W;
    show(Math.min(last, Math.max(0, Math.round(((px - LEFT) / (W - LEFT - RIGHT)) * last))));
  });
  svg.addEventListener('pointerleave', () => show(null));
  svg.addEventListener('blur', () => show(null));
  svg.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    show(Math.min(last, Math.max(0, (at ?? (step > 0 ? -1 : last + 1)) + step)));
  });
  show(null);
  return box;
}
