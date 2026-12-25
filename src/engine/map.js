// Draws a new map for every game: terrain first, then parcel outlines.
import { rnd, rint } from './rng.js';
import { DESERT, PLAINS, BRUSH, ICE, LAKE, COAST, FOREST, MOUNTAIN, JUNGLE, SWAMP, OCEAN, ARCTIC, CITY } from './terrain.js';

export const W = 50, H = 40, SIZE = W * H;
export const PARCELS = 250;
export const at = (x, y) => y * W + x;
export const xy = (i) => [i % W, Math.floor(i / W)];
export const inside = (x, y) => x >= 0 && x < W && y >= 0 && y < H;

export function neighbours4(i) {
  const [x, y] = xy(i);
  return [[x, y - 1], [x + 1, y], [x, y + 1], [x - 1, y]]
    .filter(([a, b]) => inside(a, b)).map(([a, b]) => at(a, b));
}

/** Smooth noise, 0 to 1, made of a few layers of blended random grids. */
function noise(state, cell) {
  const out = new Array(SIZE).fill(0);
  let total = 0;
  for (let c = cell, amp = 1; c >= 2; c /= 2, amp *= 0.5) {
    const gw = Math.ceil(W / c) + 2, gh = Math.ceil(H / c) + 2;
    const g = Array.from({ length: gw * gh }, () => rnd(state));
    const ease = (t) => t * t * (3 - 2 * t);
    for (let i = 0; i < SIZE; i++) {
      const [x, y] = xy(i);
      const gx = Math.floor(x / c), gy = Math.floor(y / c);
      const fx = ease(x / c - gx), fy = ease(y / c - gy);
      const top = g[gy * gw + gx] * (1 - fx) + g[gy * gw + gx + 1] * fx;
      const low = g[(gy + 1) * gw + gx] * (1 - fx) + g[(gy + 1) * gw + gx + 1] * fx;
      out[i] += (top * (1 - fy) + low * fy) * amp;
    }
    total += amp;
  }
  return out.map((v) => v / total);
}

/** Value below which the given share of the list falls. */
const quantile = (list, share) => [...list].sort((a, b) => a - b)[Math.floor(share * (list.length - 1))];

function drawTerrain(state) {
  const height = noise(state, 12), wet = noise(state, 10), wobble = noise(state, 8), ponds = noise(state, 4);
  const land = height.map((v, i) => {
    const [x, y] = xy(i);
    const edge = Math.min(x, W - 1 - x, (H - 1 - y) * 1.3, y * 1.6 + 3) / 9;
    return v * 0.75 + Math.min(1, edge) * 0.45;
  });
  const sea = quantile(land, 0.27);
  const dryLand = [...land.keys()].filter((i) => land[i] > sea);
  const peak = quantile(dryLand.map((i) => height[i]), 0.86);
  const pond = quantile(ponds, 0.955);
  const damp = (q) => quantile(dryLand.map((i) => wet[i]), q);
  const [w25, w45, w60, w80] = [0.25, 0.45, 0.6, 0.8].map(damp);

  const map = land.map((v, i) => {
    const y = xy(i)[1];
    const south = y / (H - 1) + (wobble[i] - 0.5) * 0.35;
    if (v <= sea) return south < 0.2 ? ARCTIC : OCEAN;
    if (south < 0.15) return ICE;
    if (height[i] > peak) return MOUNTAIN;
    if (ponds[i] > pond) return LAKE;
    if (south > 0.68) return wet[i] < w60 ? DESERT : wet[i] < w80 ? BRUSH : JUNGLE;
    if (south > 0.45) return wet[i] < w25 ? BRUSH : wet[i] < w45 ? PLAINS : wet[i] < w80 ? JUNGLE : SWAMP;
    return wet[i] < w25 ? PLAINS : wet[i] < w45 ? BRUSH : wet[i] < w80 ? FOREST : SWAMP;
  });

  const coast = map.map((t, i) => t !== OCEAN && t !== ARCTIC && t !== ICE
    && neighbours4(i).some((n) => map[n] === OCEAN) && rnd(state) < 0.85);
  coast.forEach((yes, i) => { if (yes) map[i] = COAST; });

  const cities = [];
  for (let tries = 0; tries < 2000 && cities.length < 30; tries++) {
    const i = rint(state, SIZE), [x, y] = xy(i);
    if ([OCEAN, ARCTIC, LAKE].includes(map[i])) continue;
    if (cities.some((c) => Math.hypot(xy(c)[0] - x, xy(c)[1] - y) < 4)) continue;
    cities.push(i);
    map[i] = CITY;
  }
  return map;
}

/** Splits the board into joined-up, irregular parcels. Returns a parcel number per square. */
function parcels(state) {
  const owner = new Array(SIZE).fill(-1);
  const frontier = [];
  for (let p = 0; p < PARCELS;) {
    const i = rint(state, SIZE);
    if (owner[i] >= 0) continue;
    owner[i] = p++;
    frontier.push(i);
  }
  while (frontier.length) {
    const k = rint(state, frontier.length), i = frontier[k];
    const free = neighbours4(i).filter((n) => owner[n] < 0);
    if (!free.length) {
      frontier[k] = frontier[frontier.length - 1];
      frontier.pop();
      continue;
    }
    const n = free[rint(state, free.length)];
    owner[n] = owner[i];
    frontier.push(n);
  }
  return owner;
}

/** A whole map. Players can bring their own terrain, one number per square. */
export function makeMap(state, own = null) {
  let map = own;
  for (let tries = 0; !own && tries < 200; tries++) {
    map = drawTerrain(state);
    const count = new Array(14).fill(0);
    map.forEach((t) => count[t]++);
    if (count.slice(1).every((n) => n >= 15)) break;
  }
  return { terrain: map, parcel: parcels(state) };
}
