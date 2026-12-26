// A slice through the ground, with the drill on its way down.
import { FONT, LAND } from './board.js';

const ROCK = ['#c9a878', '#b48d62', '#a27c5b', '#8b6a55', '#75594e', '#5f4a47', '#4b3c40'];

/** Milliseconds the drill takes on screen. */
export const drillTime = (feet, maxDepth) => 700 + (feet / maxDepth) * 2300;

export function animateDrill(canvas, { terrain, sheet, from, to, strike, gusher, still = false, pace = 1, onDrill, done }) {
  const ratio = window.devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w) return void done?.();
  canvas.width = w * ratio;
  canvas.height = h * ratio;
  const c = canvas.getContext('2d');
  c.scale(ratio, ratio);
  const ground = 74, scale = (h - ground - 14) / sheet.maxDepth, x = w * 0.42;
  const yAt = (d) => ground + d * scale;

  const frame = (depth, t, landed) => {
    c.fillStyle = '#dcebf2';
    c.fillRect(0, 0, w, ground);
    ROCK.forEach((color, k) => {
      const top = ground + ((h - ground) * k) / ROCK.length;
      c.fillStyle = color;
      c.beginPath();
      c.moveTo(0, h);
      for (let px = 0; px <= w; px += 8) c.lineTo(px, k ? top + Math.sin(px / 37 + k * 2) * 5 + Math.sin(px / 13 + k) * 2 : top);
      c.lineTo(w, h);
      c.fill();
    });
    if (sheet.seaFloor) {
      c.fillStyle = LAND[terrain];
      c.fillRect(0, ground, w, sheet.seaFloor * scale);
    } else if (terrain === 4) {
      c.fillStyle = '#e9f2f6';
      c.fillRect(0, ground, w, 19_000 * scale);
    } else {
      c.fillStyle = LAND[terrain];
      c.fillRect(0, ground - 5, w, 9);
    }
    if (landed && strike) {
      c.fillStyle = '#14110f';
      c.beginPath();
      c.ellipse(x, yAt(to) + 7, 58, 11, 0, 0, 7);
      c.fill();
    }
    c.fillStyle = '#17233b';
    c.fillRect(x - 2.5, ground, 5, yAt(depth) - ground);
    c.beginPath(); c.moveTo(x - 6, yAt(depth) - 7); c.lineTo(x + 6, yAt(depth) - 7); c.lineTo(x, yAt(depth) + 2); c.fill();
    if (landed && strike) {
      const height = gusher ? 70 : 34;
      c.fillStyle = '#14110f';
      c.fillRect(x - 2.5, ground - height + 4, 5, height + (yAt(to) - ground));
      for (let k = 0; k < (gusher ? 26 : 10); k++) {
        const a = (k * 0.618 + t / 900) % 1, side = k % 2 ? 1 : -1;
        c.beginPath();
        c.arc(x + side * a * (gusher ? 60 : 26), ground - height + 6 + a * a * height, gusher ? 3 : 2, 0, 7);
        c.fill();
      }
    }
    c.strokeStyle = '#17233b';
    c.lineWidth = 2.5;
    c.lineJoin = 'round';
    c.beginPath();
    c.moveTo(x - 20, ground - 4); c.lineTo(x - 4, 14); c.lineTo(x + 4, 14); c.lineTo(x + 20, ground - 4);
    c.moveTo(x - 15, ground - 22); c.lineTo(x + 15, ground - 22);
    c.moveTo(x - 10, ground - 40); c.lineTo(x + 10, ground - 40);
    c.stroke();
    const label = `${Math.round(depth).toLocaleString('en-US')} ft`;
    c.font = `700 17px ${FONT}`;
    const lw = c.measureText(label).width + 16, ly = Math.min(h - 14, Math.max(ground + 14, yAt(depth)));
    c.fillStyle = '#fff';
    c.fillRect(x + 18, ly - 12, lw, 24);
    c.fillStyle = '#17233b';
    c.textBaseline = 'middle';
    c.fillText(label, x + 26, ly + 1);
  };

  if (still || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    frame(to, 0, true);
    if (done) setTimeout(done, 0);
    return;
  }
  const length = drillTime(to - from, sheet.maxDepth) * pace, begin = performance.now();
  onDrill?.(length / 1000);
  const step = (now) => {
    if (!canvas.isConnected) return;
    const t = now - begin, k = Math.min(1, t / length);
    frame(from + (to - from) * k, t, k === 1);
    if (t < length + (strike ? 1100 : 250) * pace) requestAnimationFrame(step);
    else done?.();
  };
  requestAnimationFrame(step);
}
