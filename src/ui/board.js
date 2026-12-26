// Draws the board. The map itself is painted once per size and zoom, and kept;
// land ownership, wells and the cursor go on top each time.
import { W, H, at, xy } from '../engine/map.js';
import { isRival } from '../engine/game.js';

// Checked to stay apart for color-blind players too, above all the first four.
export const COLORS = ['#d8412f', '#1f5fbf', '#038638', '#a904a9', '#863a27', '#ef0692', '#647811', '#3788be'];
export const LAND = [null, '#ecd49c', '#d3df9f', '#bcc283', '#f4f8fa', '#7db7d8', '#f5e6bd', '#86b182', '#b9ada1',
  '#5b9a6c', '#929f80', '#a8cfe2', '#cfe2ec', '#d5d0da'];

const MAX_ZOOM = 6;

const jitter = (i, n) => { const v = Math.sin(i * 127.1 + n * 311.7) * 43758.5453; return v - Math.floor(v); };

function glyph(c, t, x, y, u, i) {
  const px = (v) => x + v * u, py = (v) => y + v * u;
  const line = (color, ...pts) => {
    c.strokeStyle = color;
    c.beginPath();
    pts.forEach(([a, b], k) => (k ? c.lineTo(px(a), py(b)) : c.moveTo(px(a), py(b))));
    c.stroke();
  };
  const dot = (color, a, b, r) => { c.fillStyle = color; c.beginPath(); c.arc(px(a), py(b), r * u, 0, 7); c.fill(); };
  const wave = (color, a, b) => {
    c.strokeStyle = color;
    c.beginPath();
    c.moveTo(px(a), py(b));
    c.quadraticCurveTo(px(a + 0.13), py(b - 0.14), px(a + 0.26), py(b));
    c.quadraticCurveTo(px(a + 0.39), py(b + 0.14), px(a + 0.52), py(b));
    c.stroke();
  };
  const j = jitter(i, 1), k = jitter(i, 2);
  c.lineWidth = Math.max(0.7, u * 0.07);
  switch (t) {
    case 1: if (j > 0.45) line('#cfae68', [0.2 + k * 0.2, 0.6], [0.45 + k * 0.2, 0.42], [0.75 + k * 0.1, 0.6]); break;
    case 2: if (j > 0.5) { line('#a9bb68', [0.3, 0.65], [0.3, 0.45]); line('#a9bb68', [0.45, 0.65], [0.45, 0.4]); line('#a9bb68', [0.6, 0.65], [0.6, 0.45]); } break;
    case 3: dot('#8f9853', 0.25 + j * 0.3, 0.35 + k * 0.2, 0.1); dot('#8f9853', 0.6 + k * 0.15, 0.65, 0.08); break;
    case 4: if (j > 0.6) line('#c3d6e0', [0.25, 0.4 + k * 0.2], [0.5, 0.55 + k * 0.2], [0.75, 0.4 + k * 0.2]); break;
    case 5: wave('#5a9bc2', 0.24, 0.5); break;
    case 6: dot('#d8bf82', 0.3 + j * 0.3, 0.3 + k * 0.4, 0.05); dot('#d8bf82', 0.7, 0.3 + j * 0.4, 0.05); break;
    case 7: [[0.3 + j * 0.1, 0.62], [0.68, 0.5 + k * 0.2]].forEach(([a, b]) => {
      c.fillStyle = '#4c8152';
      c.beginPath(); c.moveTo(px(a), py(b - 0.36)); c.lineTo(px(a + 0.17), py(b + 0.1)); c.lineTo(px(a - 0.17), py(b + 0.1)); c.fill();
    }); break;
    case 8:
      c.fillStyle = '#8d8075';
      c.beginPath(); c.moveTo(px(0.5), py(0.16 + j * 0.15)); c.lineTo(px(0.9), py(0.82)); c.lineTo(px(0.1), py(0.82)); c.fill();
      c.fillStyle = '#f7f5f2';
      c.beginPath(); c.moveTo(px(0.5), py(0.16 + j * 0.15)); c.lineTo(px(0.62), py(0.42 + j * 0.1)); c.lineTo(px(0.38), py(0.42 + j * 0.1)); c.fill();
      break;
    case 9: dot('#37764c', 0.32, 0.38 + j * 0.15, 0.17); dot('#2f6a43', 0.68, 0.5 + k * 0.15, 0.19); break;
    case 10: line('#6b7a58', [0.3, 0.7], [0.24, 0.4]); line('#6b7a58', [0.36, 0.7], [0.4, 0.35]); wave('#b9cad0', 0.45, 0.68); break;
    case 11: if (j > 0.72) wave('#7fb3cd', 0.24, 0.3 + k * 0.4); break;
    case 12: if (j > 0.8) { c.fillStyle = '#fff'; c.beginPath(); c.moveTo(px(0.25), py(0.6)); c.lineTo(px(0.45), py(0.35)); c.lineTo(px(0.75), py(0.6)); c.fill(); } break;
    case 13: [[0.16, 0.4, 0.2], [0.42, 0.18, 0.22], [0.7, 0.46, 0.16]].forEach(([a, b, w]) => {
      c.fillStyle = '#6d6880'; c.fillRect(px(a), py(b), w * u, (0.84 - b) * u);
    }); break;
    default:
  }
}

export class Board {
  constructor(canvas) {
    this.canvas = canvas;
    this.base = document.createElement('canvas');
    this.cursor = null;
    this.selected = null;
    this.marked = null; // squares to choose from
    this.focus = null; // parcel on offer
    this.glow = null; // squares in the news
    this.zoom = 1;
    this.left = this.top = 0; // how far the view has moved over the map, in CSS pixels
    this.onView = null; // called after every change of zoom, place or size
  }

  /** Fits the board to a box, in CSS pixels. */
  resize(state, width, height) {
    const fit = Math.max(6, Math.floor(Math.min(width / W, height / H) * 4) / 4), ratio = window.devicePixelRatio || 1;
    const middle = this.fit ? [this.left / this.cell, this.top / this.cell] : [0, 0];
    this.fit = fit;
    this.ratio = ratio;
    this.cell = fit * this.zoom;
    [this.left, this.top] = middle.map((v) => v * this.cell);
    for (const c of [this.canvas, this.base]) {
      c.width = Math.round(W * fit * ratio);
      c.height = Math.round(H * fit * ratio);
    }
    this.canvas.style.width = `${W * fit}px`;
    this.canvas.style.height = `${H * fit}px`;
    this.look(state);
  }

  /** Repaints everything after the view has changed, and keeps it on the map. */
  look(state) {
    const spare = (squares) => squares * (this.cell - this.fit);
    this.left = Math.min(spare(W), Math.max(0, this.left));
    this.top = Math.min(spare(H), Math.max(0, this.top));
    this.paintBase(state);
    this.draw(state);
    this.onView?.();
  }

  /** Zooms in or out while the point under x, y (CSS pixels on the canvas) stays where it is. */
  zoomTo(state, zoom, x = (W * this.fit) / 2, y = (H * this.fit) / 2) {
    const next = Math.min(MAX_ZOOM, Math.max(1, zoom)), by = next / this.zoom;
    if (by === 1) return;
    this.left = (this.left + x) * by - x;
    this.top = (this.top + y) * by - y;
    this.zoom = next;
    this.cell = this.fit * next;
    this.look(state);
  }

  pan(state, dx, dy) {
    this.left += dx;
    this.top += dy;
    this.look(state);
  }

  /** Moves the view just far enough to show a square. */
  reveal(state, i) {
    const u = this.cell, [x, y] = xy(i), wide = W * this.fit, high = H * this.fit;
    const left = Math.min(x * u - u, Math.max((x + 2) * u - wide, this.left)), top = Math.min(y * u - u, Math.max((y + 2) * u - high, this.top));
    if (this.zoom > 1 && (left !== this.left || top !== this.top)) { Object.assign(this, { left, top }); this.look(state); }
  }

  /** Points the drawing at the part of the map that is in view. */
  frame(c) { c.setTransform(this.ratio, 0, 0, this.ratio, -Math.round(this.left * this.ratio), -Math.round(this.top * this.ratio)); }

  inView(x, y) {
    const u = this.cell, l = x * u - this.left, t = y * u - this.top;
    return l > -u && t > -u && l < W * this.fit && t < H * this.fit;
  }

  paintBase(s) {
    const c = this.base.getContext('2d'), u = this.cell;
    this.frame(c);
    const seen = s.terrain.map((_, i) => i).filter((i) => this.inView(...xy(i)));
    seen.forEach((i) => {
      const [x, y] = xy(i);
      c.fillStyle = LAND[s.terrain[i]];
      c.fillRect(x * u, y * u, u + 0.5, u + 0.5);
    });
    seen.forEach((i) => { const [x, y] = xy(i); glyph(c, s.terrain[i], x * u, y * u, u, i); });
    c.strokeStyle = 'rgba(23,35,59,.28)';
    c.lineWidth = 0.75;
    this.edges(c, (i, j) => s.parcel[i] !== s.parcel[j]);
  }

  /** Strokes every line between two squares for which differ(i, j) is true. */
  edges(c, differ) {
    const u = this.cell;
    c.beginPath();
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = at(x, y);
        if (x < W - 1 && differ(i, i + 1)) { c.moveTo((x + 1) * u, y * u); c.lineTo((x + 1) * u, (y + 1) * u); }
        if (y < H - 1 && differ(i, i + W)) { c.moveTo(x * u, (y + 1) * u); c.lineTo((x + 1) * u, (y + 1) * u); }
      }
    }
    c.stroke();
  }

  /** Outlines a set of squares just inside its edge. */
  outline(c, has, inset) {
    const u = this.cell, k = inset;
    c.beginPath();
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (!has(x, y)) continue;
        const l = x * u, t = y * u, r = l + u, b = t + u;
        const up = !has(x, y - 1), dn = !has(x, y + 1), lf = !has(x - 1, y), rt = !has(x + 1, y);
        const x0 = lf ? l + k : l - k, x1 = rt ? r - k : r + k;
        const y0 = up ? t + k : t - k, y1 = dn ? b - k : b + k;
        if (up) { c.moveTo(lf ? x0 : l, t + k); c.lineTo(rt ? x1 : r, t + k); }
        if (dn) { c.moveTo(lf ? x0 : l, b - k); c.lineTo(rt ? x1 : r, b - k); }
        if (lf) { c.moveTo(l + k, up ? y0 : t); c.lineTo(l + k, dn ? y1 : b); }
        if (rt) { c.moveTo(r - k, up ? y0 : t); c.lineTo(r - k, dn ? y1 : b); }
      }
    }
    c.stroke();
  }

  draw(s) {
    const c = this.canvas.getContext('2d'), u = this.cell;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(this.base, 0, 0);
    this.frame(c);
    this.shown = s;
    c.lineCap = 'round';
    const ownerAt = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? null : s.owners[s.parcel[at(x, y)]]);

    c.fillStyle = 'rgba(23,35,59,.16)';
    s.parcel.forEach((p, i) => { if (isRival(s.owners[p])) { const [x, y] = xy(i); c.fillRect(x * u, y * u, u, u); } });

    s.players.forEach((_, p) => {
      const has = (x, y) => ownerAt(x, y) === p;
      c.fillStyle = `${COLORS[p]}${s.phase === 'field' && s.current === p ? '70' : '2e'}`; // stronger on your go
      s.parcel.forEach((par, i) => { if (s.owners[par] === p) { const [x, y] = xy(i); c.fillRect(x * u, y * u, u, u); } });
      c.strokeStyle = '#fff';
      c.lineWidth = Math.max(3, u * 0.3);
      this.outline(c, has, u * 0.1);
      c.strokeStyle = COLORS[p];
      c.lineWidth = Math.max(2, u * 0.18);
      this.outline(c, has, u * 0.1);
    });

    if (Object.keys(s.parks).length) this.hatch(c, (i) => s.parks[s.parcel[i]]);
    s.sites.forEach((site, i) => this.site(c, site, i));
    if (this.glow?.length) {
      const lit = new Set(this.glow);
      this.shine(c, (x, y) => x >= 0 && y >= 0 && x < W && y < H && lit.has(at(x, y)));
    }
    if (this.focus !== null) this.shine(c, (x, y) => x >= 0 && y >= 0 && x < W && y < H && s.parcel[at(x, y)] === this.focus);
    if (this.marked) this.marked.forEach((i) => this.ring(c, i, '#f0b429'));
    if (this.selected !== null) this.ring(c, this.selected, '#17233b');
    if (this.cursor !== null) {
      const [x, y] = xy(this.cursor);
      c.strokeStyle = '#17233b';
      c.lineWidth = 1.5;
      c.strokeRect(x * u + 0.75, y * u + 0.75, u - 1.5, u - 1.5);
    }
  }

  /** Stripes over land that is closed to drilling: green for parks, gray for reservations. */
  hatch(c, kindOf) {
    const u = this.cell;
    c.lineWidth = Math.max(1, u * 0.12);
    for (let i = 0; i < W * H; i++) {
      const kind = kindOf(i);
      if (!kind) continue;
      const [x, y] = xy(i), l = x * u, t = y * u;
      c.strokeStyle = kind === 'national park' ? '#1c6b3c' : '#4a4f5c';
      c.beginPath();
      c.moveTo(l, t + u / 2); c.lineTo(l + u / 2, t);
      c.moveTo(l, t + u); c.lineTo(l + u, t);
      c.moveTo(l + u / 2, t + u); c.lineTo(l + u, t + u / 2);
      c.stroke();
    }
  }

  shine(c, has) {
    const u = this.cell;
    c.strokeStyle = '#17233b';
    c.lineWidth = Math.max(5, u * 0.42);
    this.outline(c, has, 0);
    c.strokeStyle = '#f0b429';
    c.lineWidth = Math.max(3, u * 0.24);
    this.outline(c, has, 0);
  }

  ring(c, i, color) {
    const u = this.cell, [x, y] = xy(i);
    c.strokeStyle = '#fff';
    c.lineWidth = Math.max(4, u * 0.34);
    c.strokeRect(x * u, y * u, u, u);
    c.strokeStyle = color;
    c.lineWidth = Math.max(2, u * 0.18);
    c.strokeRect(x * u, y * u, u, u);
  }

  site(c, site, i) {
    if (site.status === 'new') return;
    const u = this.cell, [x, y] = xy(i), l = x * u, t = y * u, mid = l + u / 2;
    if (site.status === 'surveyed') {
      c.fillStyle = '#fff';
      c.fillRect(l + u * 0.08, t + u * 0.2, u * 0.84, u * 0.6);
      c.fillStyle = '#17233b';
      c.font = `700 ${u * 0.56}px ${FONT}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(site.survey, mid, t + u * 0.52);
      return;
    }
    if (site.status === 'well') {
      c.fillStyle = COLORS[site.player];
      c.fillRect(l, t, u, u);
      c.strokeStyle = '#fff';
      c.lineWidth = Math.max(1, u * 0.1);
      if (this.alive) return; // the moving layer draws the pumps
      const tower = (cx, w) => {
        c.beginPath();
        c.moveTo(cx - w, t + u * 0.86); c.lineTo(cx, t + u * 0.14); c.lineTo(cx + w, t + u * 0.86);
        c.moveTo(cx - w * 0.6, t + u * 0.58); c.lineTo(cx + w * 0.6, t + u * 0.58);
        c.stroke();
      };
      if (site.wells > 1) { tower(l + u * 0.3, u * 0.17); tower(l + u * 0.7, u * 0.17); } else tower(mid, u * 0.27);
      return;
    }
    c.fillStyle = 'rgba(255,255,255,.75)';
    c.beginPath(); c.arc(mid, t + u / 2, u * 0.4, 0, 7); c.fill();
    c.strokeStyle = '#17233b';
    c.lineWidth = Math.max(1.2, u * 0.12);
    const d = u * 0.2, m = t + u / 2;
    c.beginPath();
    c.moveTo(mid - d, m - d); c.lineTo(mid + d, m + d);
    if (site.status === 'dry') { c.moveTo(mid + d, m - d); c.lineTo(mid - d, m + d); }
    c.stroke();
  }

  squareAt(event) {
    const box = this.canvas.getBoundingClientRect();
    return this.squareNear(event.clientX - box.left, event.clientY - box.top);
  }

  /** The square at a point on the canvas, in CSS pixels, or null. */
  squareNear(px, py) {
    const x = Math.floor((px + this.left) / this.cell), y = Math.floor((py + this.top) / this.cell);
    return x >= 0 && y >= 0 && x < W && y < H ? at(x, y) : null;
  }
}

export const FONT = '"Bahnschrift", "DIN Alternate", "Barlow Condensed", "Roboto Condensed", "Arial Narrow", sans-serif';
