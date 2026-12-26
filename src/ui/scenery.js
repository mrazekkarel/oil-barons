// The moving layer over the board: pumps that nod, gushers, and whatever the
// newspaper is about. It only runs while there is something to move, and stands
// still for people who asked their device for less motion.
import { xy } from '../engine/map.js';

const FRAME = 1000 / 24;
const INK = '#14110f';

export class Scenery {
  constructor(board, canvas) {
    Object.assign(this, { board, canvas, scene: null, since: 0, last: 0, running: false });
    this.still = window.matchMedia('(prefers-reduced-motion: reduce)');
    board.alive = true;
    this.tick = this.tick.bind(this);
  }

  /** Call after the board has been drawn. scene is { kind, squares } from the news, or null. */
  update(scene) {
    const key = scene && `${scene.kind} ${scene.squares}`;
    if (key !== this.key) { this.key = key; this.scene = scene; this.since = performance.now(); }
    const { board, canvas } = this;
    if (canvas.width !== board.canvas.width || canvas.height !== board.canvas.height) {
      canvas.width = board.canvas.width;
      canvas.height = board.canvas.height;
    }
    this.paint(performance.now());
    if (this.running || this.still.matches || !this.busy()) return;
    this.running = true;
    requestAnimationFrame(this.tick);
  }

  busy() { return Boolean(this.scene) || (this.board.shown?.sites.some((site) => site.status === 'well') ?? false); }

  tick(now) {
    if (!this.canvas.isConnected || this.still.matches || !this.busy()) { this.running = false; return; }
    if (now - this.last >= FRAME - 2) { this.last = now; this.paint(now); }
    requestAnimationFrame(this.tick);
  }

  paint(now) {
    const { board } = this, s = board.shown, c = this.canvas.getContext('2d'), u = board.cell;
    if (!s) return;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    board.frame(c);
    c.lineCap = c.lineJoin = 'round';
    const t = this.still.matches ? 0 : now / 1000;
    s.sites.forEach((site, i) => {
      if (site.status !== 'well') return;
      const [x, y] = xy(i);
      if (!board.inView(x, y)) return;
      pump(c, x * u, y * u, u, t * 1.7 + (i % 17) * 0.9, site.wells > 1);
      if (site.wells > 1) spray(c, x * u + u * 0.5, y * u + u * 0.2, u, t, 0.8);
    });
    if (this.scene) this.play(c, u, t, (now - this.since) / 1000);
  }

  play(c, u, t, age) {
    const { kind, squares } = this.scene, middle = (i) => { const [x, y] = xy(i); return [(x + 0.5) * u, (y + 0.5) * u]; };
    const big = Math.max(u, 13); // big enough to see on a small map
    if (kind === 'hurricane') {
      const step = this.still.matches ? squares.length - 1 : (age * 3.2) % (squares.length + 3), k = Math.min(squares.length - 1, Math.floor(step));
      const [ax, ay] = middle(squares[k]), [bx, by] = middle(squares[Math.min(squares.length - 1, k + 1)]), part = Math.min(1, step - k);
      return swirl(c, ax + (bx - ax) * part, ay + (by - ay) * part, big * 2.4, t * 5, 3);
    }
    for (const i of squares) {
      const [x, y] = middle(i);
      if (kind === 'fire') flames(c, x, y, big, t);
      if (kind === 'blowout') spray(c, x, y - big * 0.3, big, t, 2.2);
      if (kind === 'slick') slick(c, x, y, big, this.still.matches ? 1 : Math.min(1, age / 4), t);
      if (kind === 'storm') swirl(c, x + Math.sin(t * 1.3) * big * 0.6, y - big * 0.4 + Math.cos(t) * big * 0.2, big * 1.1, t * 8, 2);
      if (kind === 'quake') quake(c, x, y, big, t);
    }
    return undefined;
  }
}

/** A pump jack, or a pair of them for a gusher. */
function pump(c, l, t, u, turn, pair) {
  const one = (cx, w) => {
    const tilt = Math.sin(turn + cx) * 0.3, top = t + u * 0.36, base = t + u * 0.86;
    const end = (side) => [cx + side * w * Math.cos(tilt), top + side * w * Math.sin(tilt)];
    const [ax, ay] = end(-1), [bx, by] = end(1);
    c.beginPath();
    c.moveTo(cx - w * 0.6, base); c.lineTo(cx, top); c.lineTo(cx + w * 0.6, base);
    c.moveTo(ax, ay); c.lineTo(bx, by);
    c.moveTo(ax, ay); c.lineTo(ax, base);
    c.stroke();
    c.beginPath(); c.arc(bx, by + u * 0.05, u * 0.09, 0, 7); c.fill();
  };
  c.strokeStyle = c.fillStyle = '#fff';
  c.lineWidth = Math.max(0.9, u * 0.085);
  if (pair) { one(l + u * 0.28, u * 0.17); one(l + u * 0.74, u * 0.17); } else one(l + u * 0.5, u * 0.3);
}

function spray(c, x, y, u, t, force) {
  c.fillStyle = INK;
  const drops = force > 1 ? 26 : 9;
  for (let k = 0; k < drops; k++) {
    const a = (k * 0.618 + t * 0.9) % 1, side = ((k * 0.377) % 1) * 2 - 1;
    c.globalAlpha = 1 - a * 0.7;
    c.beginPath();
    c.arc(x + side * a * u * 0.75 * force, y - Math.sin(a * Math.PI * 0.85) * u * 0.75 * force + a * u * 0.4, Math.max(0.8, u * 0.075 * Math.sqrt(force)), 0, 7);
    c.fill();
  }
  c.globalAlpha = 1;
}

function flames(c, x, y, u, t) {
  for (let k = 0; k < 6; k++) { // smoke
    const a = (k / 6 + t * 0.35) % 1;
    c.fillStyle = `rgba(40,38,44,${0.5 * (1 - a)})`;
    c.beginPath(); c.arc(x + Math.sin(a * 4 + k) * u * 0.25 + a * u * 0.7, y - u * 0.6 - a * u * 2.2, u * (0.22 + a * 0.45), 0, 7); c.fill();
  }
  [['#d8412f', 1], ['#f08a24', 0.7], ['#ffd95a', 0.4]].forEach(([color, size], n) => {
    const tall = u * size * (1.25 + 0.18 * Math.sin(t * 9 + n * 2)), wide = u * 0.52 * size, lean = Math.sin(t * 6 + n) * u * 0.12;
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(x - wide, y + u * 0.3);
    c.quadraticCurveTo(x - wide * 1.1, y - tall * 0.35, x + lean, y - tall);
    c.quadraticCurveTo(x + wide * 1.1, y - tall * 0.35, x + wide, y + u * 0.3);
    c.fill();
  });
}

/** A spinning storm, seen from above. */
function swirl(c, x, y, r, turn, arms) {
  c.save();
  c.translate(x, y);
  c.fillStyle = 'rgba(235,241,246,.55)';
  c.beginPath(); c.arc(0, 0, r, 0, 7); c.fill();
  c.rotate(turn);
  for (const [color, width] of [['#17233b', 0.2], ['#fff', 0.1]]) {
    c.strokeStyle = color;
    c.lineWidth = Math.max(1.2, r * width);
    for (let k = 0; k < arms; k++) {
      c.rotate((Math.PI * 2) / arms);
      c.beginPath();
      for (let a = 0; a <= 1; a += 0.1) { const at = a * 2.6, d = r * (0.18 + 0.78 * a); c.lineTo(Math.cos(at) * d, Math.sin(at) * d); }
      c.stroke();
    }
  }
  c.restore();
}

function slick(c, x, y, u, size, t) {
  c.fillStyle = 'rgba(20,17,15,.78)';
  c.beginPath();
  for (let k = 0; k <= 24; k++) {
    const a = (k / 24) * Math.PI * 2, r = u * (0.4 + 1.3 * size) * (1 + 0.16 * Math.sin(a * 3 + t) + 0.08 * Math.sin(a * 5 - t * 1.4));
    c.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r * 0.7);
  }
  c.fill();
}

function quake(c, x, y, u, t) {
  c.lineWidth = Math.max(1.2, u * 0.1);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3 + t * 0.6) % 1;
    c.strokeStyle = `rgba(216,65,47,${1 - a})`;
    c.beginPath(); c.arc(x, y, u * (0.5 + a * 1.8), 0, 7); c.stroke();
  }
}
