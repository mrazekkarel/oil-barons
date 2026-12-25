// The four kinds of game, and the options that can be set for any of them.
// See "Game modes" in docs/rules.md.
import { rnd, rint } from './rng.js';
import { TERRAIN, CITY } from './terrain.js';
import { SIZE, neighbours4, xy, inside, at } from './map.js';

const each = (make) => TERRAIN.map((_, t) => (t ? make(t) : null));
const shuffled = (s, list) => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = rint(s, i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
};

const REAL_SURVEY = [0, 10, 10, 20, 10, 10, 10, 15, 30, 25, 25, 30, 30, 40];
const REAL_DRILL = [0, 5, 5, 8, 10, 12, 5, 17, 25, 35, 40, 150, 160, 125];
export const classicFactors = () => each((t) => { const { oil, life, payoff, survey, drill } = TERRAIN[t]; return { oil, life, payoff, survey, drill }; });
export const realityFactors = () => each((t) => ({ oil: 0, life: 800, payoff: 2000, survey: REAL_SURVEY[t], drill: REAL_DRILL[t] }));
/** What a custom game starts from. Cities follow the same rules as other land, so they have factors of their own. */
export const customFactors = () => classicFactors().map((f, t) => (t === CITY ? { ...f, oil: 99, survey: 65, drill: 185 } : f));

/** Limits for factors that players type in themselves. */
export const LIMITS = { oil: [1, 99], drill: [2, 255], life: [11, 996], payoff: [16, 8192] };
/** How keen a rival is to bid. Lower numbers bid more. */
export const BIDDERS = { fierce: 0.075, keen: 0.22, eager: 0.33, steady: 0.5, shy: 0.67, timid: 0.75 };
export const TURN_RANGES = [[5, 15], [16, 25], [26, 39], [40, 50], [51, 70], [71, 100], [101, 200], [201, 300]];

/**
 * Works out the settings of a new game and puts them in the state.
 * @param {{style?: 'classic'|'reality'|'custom'|'gamble', custom?: {
 *   pools?: boolean, richness?: number, terrain?: 'normal'|'scramble'|'equal'|'own', model?: number, factors?: object[],
 *   oil?: string, cost?: string, life?: string, payoff?: string}, citiesOpen?: boolean, swap?: boolean, land?: number,
 *   accuracy?: number|'random', tax?: number, interest?: number, startParcels?: number}} o
 */
export function applySettings(s, o) {
  const style = o.style ?? 'classic';
  const real = style === 'reality' || (style === 'custom' && Boolean(o.custom?.pools));
  Object.assign(s, {
    style,
    factors: real ? realityFactors() : style === 'custom' ? customFactors() : classicFactors(),
    citiesOpen: o.citiesOpen ?? style === 'reality',
    swap: o.swap ?? style !== 'reality', // may players ask for a different parcel?
    land: o.land ?? 8,
    surveyError: 0.01 * (o.accuracy === 'random' ? 5 + rint(s, 45) : o.accuracy ?? (real ? 9 : 15)),
    accuracyKnown: o.accuracy !== 'random',
    factorsKnown: true,
    tax: o.tax ?? (style === 'reality' ? 0.05 : 0),
    interest: o.interest ?? 0.1,
    pools: null,
  });
  if (style === 'custom') customize(s, o.custom ?? {}, real);
  if (style === 'gamble') gamble(s);
  if (real) s.pools = makePools(s, style === 'custom' ? o.custom.richness ?? 5 : null);
}

function customize(s, c, real) {
  if (!real) {
    if (c.terrain === 'scramble') {
      const order = shuffled(s, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]), from = s.factors;
      s.factors = each((t) => ({ ...from[order[t - 1]] }));
      s.factorsKnown = false;
    }
    if (c.terrain === 'equal') { const model = s.factors[c.model ?? 1]; s.factors = each(() => ({ ...model })); }
    if (c.terrain === 'own') {
      // The table is final: the easy and hard settings below don't apply to it.
      s.factors = each((t) => ({ ...c.factors[t], survey: Math.floor(c.factors[t].drill / 2) + 1 }));
      return;
    }
  }
  const lifeStep = rint(s, 200);
  s.factors = each((t) => {
    const f = { ...s.factors[t] };
    if (c.oil === 'easy') f.oil = Math.min(99, f.oil + rint(s, 40));
    if (c.oil === 'hard') f.oil = Math.max(9, f.oil - rint(s, 40));
    if (c.cost === 'low') { f.drill = Math.round(f.drill / 2) + 1; f.survey = Math.round(f.drill / 2) + 1; }
    if (c.cost === 'high') { f.drill = f.drill * 2 + 1; f.survey = Math.round(f.drill / 2) + 1; }
    if (c.life === 'long') f.life = Math.min(998, f.life + lifeStep);
    if (c.life === 'short') f.life = Math.max(48, f.life - lifeStep);
    if (c.payoff === 'big') f.payoff = f.payoff * 2 + 1;
    if (c.payoff === 'small') f.payoff = Math.round(f.payoff / 2) + 1;
    return f;
  });
}

/** The computer picks everything, and tells nobody. */
function gamble(s) {
  s.factors = each(() => {
    const drill = rint(s, 255) + 2;
    return { oil: rint(s, 99) + 1, life: rint(s, 988) + 11, payoff: rint(s, 9000) + 20, survey: Math.floor(drill / 2), drill };
  });
  Object.assign(s, {
    factorsKnown: false, accuracyKnown: false,
    swap: rnd(s) > 0.75, land: rint(s, 40) + 1, surveyError: 0.01 * (rint(s, 45) + 5),
    citiesOpen: rnd(s) > 0.5, tax: 0.01 * rint(s, 75), interest: 0.01 * rint(s, 75),
  });
}

/** Cash for each company at the start. */
export function startCash(s, o, count, usual) {
  const cash = o.cash ?? {}, max = 25_000_000;
  if (s.style === 'gamble') {
    const top = s.goal && s.mode === 'goal' ? Math.min(10_000_000, Math.floor(s.goal / 2)) : 10_000_000;
    const same = rint(s, top), differ = rnd(s) >= 0.92;
    return Array.from({ length: count }, () => (differ ? rint(s, top) : same));
  }
  if (s.mode !== 'timed') return new Array(count).fill(usual); // more cash would just be a head start on the goal
  if (cash.kind === 'own') return Array.from({ length: count }, (_, p) => cash.amounts[p] ?? usual);
  if (cash.kind === 'random') return new Array(count).fill(rint(s, max));
  if (cash.kind === 'uneven') return Array.from({ length: count }, () => rint(s, max));
  return new Array(count).fill(usual);
}

// ----------------------------------------------------------- hidden pools

/**
 * Hides oil under the board: a depth in thousands of feet per square, or null.
 * Richness, 1 to 9, is for custom games; without it we use the standard amount.
 */
function makePools(s, richness) {
  const total = richness === null ? 255 + rint(s, 150)
    : richness === 1 ? 1 + rint(s, 125) : richness === 9 ? 550 + rint(s, 1000) : richness * 50 + rint(s, richness * 100);
  const count = 8 + rint(s, 10), steps = Math.floor(total / count);
  const pools = new Array(SIZE).fill(null);
  for (let k = 0; k < count; k++) {
    let i = rint(s, SIZE);
    const depth = rint(s, 22) + rint(s, 3);
    pools[i] = depth;
    for (let n = 0; n < steps; n++) {
      const next = neighbours4(i);
      i = next[rint(s, next.length)];
      pools[i] = depth + rint(s, 3);
    }
  }
  // The deepest strip of a pool can lie below the reach of any rig.
  return pools.map((d) => (d !== null && d > 24 ? null : d));
}

/** What a survey reads in a game with hidden pools, from 0 to 1. */
export function poolReading(s, i) {
  const [x, y] = xy(i), e = s.surveyError;
  let near = 0;
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      if ((!dx && !dy) || !inside(x + dx, y + dy) || s.pools[at(x + dx, y + dy)] === null) continue;
      const ring = Math.max(Math.abs(dx), Math.abs(dy));
      near += ring === 3 ? 0.01 : ring === 2 ? 0.03 : dx && dy ? 0.07 : 0.1;
    }
  }
  let v;
  if (s.pools[i] !== null) v = rnd(s) * 0.5 + 0.5 - e;
  else if (near > 0) {
    v = rnd(s) * e + 0.1 + near;
    if (v > 0.65) v = 0.4 + rnd(s) * 0.4;
  } else v = rnd(s) * 0.5 * e;
  if (rnd(s) > 0.989) v = rnd(s);
  return Math.min(0.97, Math.max(0.01, v));
}
