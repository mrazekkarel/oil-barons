// Seeded random numbers. The seed sits in the game state, so a saved game
// (or, later, an online one) always replays the same way.

/** Random number from 0 up to but not including 1. Advances state.rng. */
export function rnd(state) {
  state.rng = (state.rng + 0x6d2b79f5) >>> 0;
  let t = state.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Random whole number from 0 up to but not including n. */
export const rint = (state, n) => Math.floor(rnd(state) * n);

export const pick = (state, list) => list[rint(state, list.length)];
