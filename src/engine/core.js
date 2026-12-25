// Small helpers shared by the rules and the news.
import { TERRAIN, CITY } from './terrain.js';
import { SIZE, at, xy, inside } from './map.js';

export const RIVAL = 100; // parcel owners from here up are computer companies
export const isRival = (owner) => owner !== null && owner >= RIVAL;
export const netWorth = (player) => player.cash + player.intrinsic;
export const thousands = (n) => Math.floor(n / 1000) * 1000;
export const bidderName = (s, bidder) => (isRival(bidder) ? s.rivals[bidder - RIVAL] : s.players[bidder]).name;

export const parcelSquares = (s, parcel) => {
  const out = [];
  for (let i = 0; i < SIZE; i++) if (s.parcel[i] === parcel) out.push(i);
  return out;
};

/** A parcel with somewhere to drill: not all closed city, and not used up. */
export const usable = (s, parcel) => parcelSquares(s, parcel).some((i) => squareOpen(s, i));
/** Why nobody may drill on a square right now, whoever owns it. Null if they may. */
export function closed(s, i) {
  const t = s.terrain[i], park = s.parks[s.parcel[i]];
  if (t === CITY && !s.citiesOpen && !s.embargo) return 'Cities are closed to drilling.';
  if (park && !s.embargo) return `This is a ${park}. No new drilling here.`;
  if (t === s.banned) return `Congress has banned drilling in this terrain: ${TERRAIN[t].name.toLowerCase()}.`;
  return null;
}

const squareOpen = (s, i) => ['new', 'surveyed'].includes(s.sites[i].status) && !closed(s, i);

/** Squares within the given distance, counted in rings, without the centre. */
export function around(s, i, reach) {
  const [x, y] = xy(i), out = [];
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      if ((dx || dy) && inside(x + dx, y + dy)) out.push(at(x + dx, y + dy));
    }
  }
  return out;
}

export function pay(player, amount) {
  player.cash -= amount;
  player.spent += amount;
}

export function receive(player, amount) {
  player.cash += amount;
  player.earned += amount;
}

export function wellsByTerrain(s, p) {
  const count = new Array(TERRAIN.length).fill(0);
  s.sites.forEach((site, i) => { if (site.status === 'well' && site.player === p) count[s.terrain[i]] += site.wells; });
  return count;
}

export const best = (s) => s.players.reduce((top, p, i) => (netWorth(p) > netWorth(s.players[top]) ? i : top), 0);

/** Takes one well off a site, or all of them. */
export function loseWell(s, i, all = false) {
  const site = s.sites[i];
  site.wells = all ? 0 : site.wells - 1;
  if (site.wells === 0) site.status = 'depleted';
}
