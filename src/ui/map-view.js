// Moving around the map: pinch, drag, wheel and buttons to zoom. On a phone a
// square is only a few pixels wide until you do.
import { W, H, at, xy } from '../engine/map.js';
import { h } from './dom.js';

const SLACK = 7; // pixels a finger may slip and still count as a tap
const REACH = 16; // pixels around a tap in which a finger may have meant another square

/**
 * Hooks up a board. game() returns the state to draw, usable(i) says whether a square can be chosen now,
 * and onTap(i) gets the square. Returns the element to put on the page.
 */
export function mapView(board, layers, { game, usable, onTap, onMove }) {
  const { canvas } = board, fingers = new Map();
  let moved = false, pinch = null;
  const button = (label, name, go) => h('button', { type: 'button', 'aria-label': name, title: name, onclick: go }, label);
  const out = button('−', 'Zoom out', () => board.zoomTo(game(), board.zoom / 1.6));
  const into = button('+', 'Zoom in', () => board.zoomTo(game(), board.zoom * 1.6));
  const all = button('⤢', 'Show the whole map', () => board.zoomTo(game(), 1));
  const box = h('div', { class: 'board' }, canvas, layers, h('div', { class: 'zoom' }, into, out, all));

  board.onView = () => {
    // Zoomed out, a finger on the map still scrolls the page. Zoomed in, it moves the map.
    canvas.style.touchAction = board.zoom > 1 ? 'none' : 'pan-x pan-y';
    out.hidden = all.hidden = board.zoom === 1;
    onMove();
  };

  const point = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const spread = () => {
    const [[ax, ay], [bx, by]] = [...fingers.values()];
    return { x: (ax + bx) / 2, y: (ay + by) / 2, gap: Math.max(10, Math.hypot(ax - bx, ay - by)) };
  };

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    if (!fingers.size) moved = false;
    fingers.set(e.pointerId, point(e));
    if (fingers.size === 2) { pinch = spread(); moved = true; }
  });
  canvas.addEventListener('pointermove', (e) => {
    const was = fingers.get(e.pointerId);
    if (!was) return;
    const now = point(e);
    if (fingers.size === 2) {
      fingers.set(e.pointerId, now);
      const next = spread();
      board.left -= next.x - pinch.x;
      board.top -= next.y - pinch.y;
      const zoom = board.zoom * (next.gap / pinch.gap);
      if (Math.min(6, Math.max(1, zoom)) === board.zoom) board.look(game()); else board.zoomTo(game(), zoom, next.x, next.y);
      pinch = next;
    } else if (board.zoom > 1 && (moved || Math.hypot(now[0] - was[0], now[1] - was[1]) > SLACK)) {
      if (!moved) canvas.setPointerCapture(e.pointerId);
      moved = true;
      fingers.set(e.pointerId, now);
      board.pan(game(), was[0] - now[0], was[1] - now[1]);
    }
  });
  for (const end of ['pointerup', 'pointercancel', 'pointerleave']) {
    canvas.addEventListener(end, (e) => { fingers.delete(e.pointerId); if (fingers.size < 2) pinch = null; });
  }
  // Safari scrolls the page with two fingers unless we say no.
  for (const kind of ['touchstart', 'touchmove']) canvas.addEventListener(kind, (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
  canvas.addEventListener('wheel', (e) => {
    if (!e.ctrlKey && window.matchMedia('(max-width: 860px)').matches) return; // in this layout the wheel has to scroll the page
    e.preventDefault();
    board.zoomTo(game(), board.zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), ...point(e));
  }, { passive: false });
  canvas.addEventListener('click', (e) => {
    if (moved) { moved = false; return; }
    const [x, y] = point(e), i = board.squareNear(x, y);
    if (i !== null) onTap(e.pointerType === 'mouse' ? i : nearest(x, y, i));
  });

  /** A finger covers several squares, so take the closest one that can be chosen. */
  function nearest(x, y, i) {
    if (usable(i)) return i;
    const u = board.cell, reach = Math.ceil(REACH / u), [cx, cy] = xy(i);
    let best = i, least = REACH;
    for (let b = Math.max(0, cy - reach); b <= Math.min(H - 1, cy + reach); b++) {
      for (let a = Math.max(0, cx - reach); a <= Math.min(W - 1, cx + reach); a++) {
        const away = Math.hypot((a + 0.5) * u - board.left - x, (b + 0.5) * u - board.top - y);
        if (away < least && usable(at(a, b))) { best = at(a, b); least = away; }
      }
    }
    return best;
  }

  canvas.addEventListener('keydown', (e) => {
    const zoom = { '+': 1.6, '=': 1.6, '-': 1 / 1.6 }[e.key];
    if (!zoom || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const spot = board.cursor === null ? [] : xy(board.cursor).map((v, k) => (v + 0.5) * board.cell - (k ? board.top : board.left));
    board.zoomTo(game(), board.zoom * zoom, ...spot);
  });
  return box;
}
