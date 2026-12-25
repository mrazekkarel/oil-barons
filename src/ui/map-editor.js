// Lets players paint their own map before a game.
import { makeMap, SIZE, W, H, at, xy, inside } from '../engine/map.js';
import { TERRAIN, PLAINS } from '../engine/terrain.js';
import { Board, LAND } from './board.js';
import { h } from './dom.js';

const BRUSHES = [[0, 'Small'], [1, 'Medium'], [3, 'Large']];

export function showMapEditor(root, { map, onDone }) {
  const randomMap = () => makeMap({ rng: Math.floor(Math.random() * 2 ** 32) }).terrain;
  // A stand-in for a game with nothing on the board yet.
  const s = { terrain: map ? [...map] : randomMap(), parcel: new Array(SIZE).fill(0), owners: [null], sites: [], players: [], parks: {} };
  let land = PLAINS, reach = 1, painting = false, waiting = false;

  const canvas = h('canvas', { tabindex: '0', role: 'application', 'aria-label': 'Map. Use the arrow keys to move and Enter to paint.' });
  const board = new Board(canvas), live = document.getElementById('live');
  const repaint = () => {
    if (waiting) return;
    waiting = true;
    requestAnimationFrame(() => { waiting = false; board.paintBase(s); board.draw(s); });
  };
  const paint = (i) => {
    const [x, y] = xy(i);
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) if (inside(x + dx, y + dy) && Math.hypot(dx, dy) <= reach + 0.5) s.terrain[at(x + dx, y + dy)] = land;
    }
    repaint();
  };
  canvas.addEventListener('pointerdown', (e) => {
    const i = board.squareAt(e);
    if (i === null) return;
    canvas.setPointerCapture(e.pointerId);
    painting = true;
    paint(i);
  });
  canvas.addEventListener('pointermove', (e) => {
    board.cursor = board.squareAt(e);
    if (painting && board.cursor !== null) paint(board.cursor);
    else repaint();
  });
  for (const end of ['pointerup', 'pointercancel']) canvas.addEventListener(end, () => { painting = false; });
  canvas.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (step) {
      const [x, y] = xy(board.cursor ?? at(W / 2, H / 2));
      if (inside(x + step[0], y + step[1])) board.cursor = at(x + step[0], y + step[1]);
      live.textContent = `${TERRAIN[s.terrain[board.cursor]].name}, ${xy(board.cursor).map((n) => n + 1).join(', ')}`;
      repaint();
    } else if ((e.key === 'Enter' || e.key === ' ') && board.cursor !== null) paint(board.cursor);
    else return;
    e.preventDefault();
  });

  const radio = (name, checked, onchange, ...label) => h('label', {}, h('input', { type: 'radio', name, checked, onchange }), ...label);
  const button = (label, onclick, main) => h('button', { type: 'button', class: main ? 'btn main' : 'btn', onclick }, label);
  const area = h('div', { class: 'map paint' }, canvas);
  const leave = (result) => { watch.disconnect(); onDone(result); };
  root.replaceChildren(h('main', { class: 'editor' }, area,
    h('section', { class: 'panel' }, h('h1', {}, 'Draw your map'), h('p', {}, 'Pick a terrain, then drag across the map to paint.'),
      h('fieldset', { class: 'swatches' }, h('legend', {}, 'Terrain'),
        TERRAIN.map((t, i) => t && radio('land', i === land, () => { land = i; }, h('i', { style: { background: LAND[i] } }), t.name))),
      h('fieldset', { class: 'swatches' }, h('legend', {}, 'Brush'), BRUSHES.map(([r, label]) => radio('brush', r === reach, () => { reach = r; }, label))),
      h('div', { class: 'row' }, button('Fill the whole map', () => { s.terrain.fill(land); repaint(); }), button('New random map', () => { s.terrain = randomMap(); repaint(); })),
      h('div', { class: 'row' }, button('Use this map', () => leave(s.terrain), true), button('Cancel', () => leave(map ?? null))))));
  const watch = new ResizeObserver(() => {
    const narrow = window.matchMedia('(max-width: 860px)').matches;
    const width = area.clientWidth - (narrow ? 12 : 26), height = narrow ? 1e4 : area.clientHeight - 26;
    if (width !== board.fitW || height !== board.fitH) { Object.assign(board, { fitW: width, fitH: height }); board.resize(s, width, height); }
  });
  watch.observe(area);
}
