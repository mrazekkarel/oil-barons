// The Charts window: net worth, the oil price, and what every well has earned.
import { TERRAIN } from '../engine/terrain.js';
import { xy } from '../engine/map.js';
import { COLORS } from './board.js';
import { netWorthChart, lineChart } from './chart.js';
import { h, shortMoney } from './dom.js';
import { open } from './records.js';

const TABS = [['worth', 'Net worth'], ['price', 'Oil price'], ['wells', 'Wells']];
const dollars = (v) => `$${v.toFixed(2)}`;
let tab = 'worth', whose = 'all';

/** hidden is a square whose drill is still turning, so its result stays out of the table. */
export function showStats(s, hidden = null) {
  const body = h('div', { class: 'stats', role: 'tabpanel' });
  const buttons = TABS.map(([id, label]) => h('button', { type: 'button', class: 'btn', role: 'tab', onclick: () => { tab = id; draw(); } }, label));
  const later = () => h('p', {}, 'There is something to show after the second turn.');

  function worth() {
    return s.history.length > 1 ? netWorthChart(s.history, s.players.map((p) => p.name)) : later();
  }

  function price() {
    // Games from before this was kept have gaps at the start.
    const first = s.prices.findIndex((v) => v !== null), rows = first < 0 ? [] : s.prices.slice(first).map((v) => [v]);
    if (rows.length < 2) return later();
    return [lineChart(rows, ['a barrel'], { label: 'Price of a barrel of oil', from: first + 1, colors: ['#17233b'], tags: false, format: dollars }),
      h('p', { class: 'muted' }, 'Royalties move with this price.')];
  }

  function wells() {
    const rows = s.sites.map((site, i) => ({ ...site, i })).filter((site) => site.i !== hidden && ['well', 'depleted'].includes(site.status) && site.player !== null
      && (whose === 'all' || site.player === whose)).sort((a, b) => (b.earned ?? 0) - (a.earned ?? 0) || a.i - b.i);
    const most = Math.max(1, ...rows.map((site) => site.earned ?? 0));
    const list = [['all', 'All companies'], ...s.players.map((p, k) => [k, p.name])];
    return [h('label', { class: 'field' }, h('span', {}, 'Company'), h('select', { onchange: (e) => { whose = list[e.target.selectedIndex][0]; draw(); } }, list.map(([k, name]) => h('option', { selected: k === whose }, name)))),
      !rows.length ? h('p', {}, 'No wells yet.') : h('div', { class: 'scroll' }, h('table', { class: 'sheet wells' },
        h('thead', {}, h('tr', {}, ['Well', 'Cost', 'Last turn', 'Earned so far'].map((text) => h('th', { scope: 'col' }, text)))),
        h('tbody', {}, rows.map((site) => h('tr', { class: site.status === 'depleted' ? 'dead' : null },
          h('th', { scope: 'row' }, h('span', { class: 'badge', style: { '--c': COLORS[site.player] } }, site.player + 1), ` ${TERRAIN[s.terrain[site.i]].name} ${xy(site.i).map((v) => v + 1).join(', ')}${site.wells > 1 ? ' (gusher)' : site.status === 'depleted' ? ' (dry)' : ''}`),
          h('td', {}, site.cost ? shortMoney(site.cost) : 'Free'), h('td', {}, site.status === 'well' && site.last ? shortMoney(site.last) : '–'),
          h('td', {}, h('i', { class: 'bar-of', style: { width: `${Math.round(((site.earned ?? 0) / most) * 70)}px`, background: COLORS[site.player] } }), shortMoney(site.earned ?? 0)))))))];
  }

  function draw() {
    if (whose !== 'all' && !s.players[whose]) whose = 'all';
    buttons.forEach((b, k) => b.setAttribute('aria-selected', String(TABS[k][0] === tab)));
    body.replaceChildren(...[{ worth, price, wells }[tab]()].flat().filter(Boolean));
  }

  draw();
  open(h('dialog', { class: 'help wide', 'aria-label': 'Charts' }, h('div', { class: 'tabs', role: 'tablist' }, buttons), body,
    h('form', { method: 'dialog' }, h('button', { class: 'btn main', autofocus: true }, 'Close'))));
}
