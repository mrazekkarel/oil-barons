// The rules of the game. Nothing here touches the screen: every function takes
// the game state (plain data that can be saved as JSON) and changes it.
// Formulas and odds are explained in docs/rules.md.
import { rnd, rint, pick } from './rng.js';
import { TERRAIN, ICE, OCEAN, ARCTIC, CITY } from './terrain.js';
import { makeMap, SIZE, at, xy, inside } from './map.js';
import { RIVAL_FIRST, RIVAL_LAST, FINDS } from './names.js';

export const MAX_PLAYERS = 8;
export const START_CASH = 1_500_000;
export const START_PARCELS = 4;
export const MAX_RAISE = 1_000_000;
const RIVAL = 100; // parcel owners from here up are computer companies
const NEVER = 1e9; // "oil depth" where there is no oil
const RUIN = 1e12;
const SURVEY_ERROR = 0.15;
const thousands = (n) => Math.floor(n / 1000) * 1000;

export const isRival = (owner) => owner !== null && owner >= RIVAL;
export const netWorth = (player) => player.cash + player.intrinsic;

/**
 * @param {{names: string[], mode: 'goal'|'timed'|'solo', goal?: number, turns?: number,
 *          skill?: number, quick?: boolean, citiesOpen?: boolean, seed?: number}} options
 */
export function newGame(options) {
  const { names, mode, quick = false, citiesOpen = false } = options;
  if (names.length < (mode === 'solo' ? 2 : 1) || names.length > MAX_PLAYERS) throw new Error('Wrong number of companies');
  const s = {
    version: 1,
    rng: (options.seed ?? Math.floor(Math.random() * 2 ** 32)) >>> 0,
    mode, quick, citiesOpen,
    goal: options.goal ?? null,
    turnLimit: options.turns ?? null,
    turn: 1,
    interest: 0.1,
    tax: 0,
    players: names.map((name) => ({ name, cash: START_CASH, intrinsic: 0, spent: 0, earned: 0 })),
    phase: 'auction', // auction, field, report, dry, over
    current: 0,
    auction: null, drill: null, report: null, dryQueue: [], dryLog: [], winner: null,
  };
  const { terrain, parcel } = makeMap(s);
  s.terrain = terrain;
  s.parcel = parcel;
  s.owners = new Array(Math.max(...parcel) + 1).fill(null);
  s.sites = Array.from({ length: SIZE }, () => ({ status: 'new', wells: 0, player: null, survey: null, sheet: null }));
  s.rivals = makeRivals(s);
  if (mode === 'solo') s.goal = soloGoal(s, options.turns, options.skill ?? 1);
  s.players.forEach((_, p) => {
    for (let n = 0; n < START_PARCELS; n++) s.owners[freeParcel(s)] = p;
  });
  nextAuction(s, true);
  return s;
}

function makeRivals(s) {
  const first = [...RIVAL_FIRST], last = [...RIVAL_LAST];
  const take = (list) => list.splice(rint(s, list.length), 1)[0];
  return Array.from({ length: 5 }, () => ({ name: `${take(first)} ${take(last)}`, reluctance: rnd(s) }));
}

function soloGoal(s, turns, skill) {
  const goal = turns ** (1 + skill / 12) * 1_750_000 + rnd(s) * 375_000;
  return Math.max(1_000_000, Math.floor(goal / 1_000_000) * 1_000_000);
}

export const parcelSquares = (s, parcel) => {
  const out = [];
  for (let i = 0; i < SIZE; i++) if (s.parcel[i] === parcel) out.push(i);
  return out;
};

/** A parcel with somewhere to drill: not all closed city, and not used up. */
const usable = (s, parcel) => parcelSquares(s, parcel).some((i) => squareOpen(s, i));
const squareOpen = (s, i) => ['new', 'surveyed'].includes(s.sites[i].status) && (s.terrain[i] !== CITY || s.citiesOpen);

function freeParcel(s) {
  for (;;) {
    const parcel = s.parcel[rint(s, SIZE)];
    if (s.owners[parcel] === null && usable(s, parcel)) return parcel;
  }
}

// ---------------------------------------------------------------- auctions

function nextAuction(s, first = false) {
  s.phase = 'auction';
  s.auction = null;
  if (s.quick && !first && rnd(s) < 0.6) return startField(s);
  if (rnd(s) > 0.83) {
    s.auction = { stage: 'none' };
    return;
  }
  offerParcel(s);
}

/** Puts up a new random parcel. Also used for "offer a different one". */
export function offerParcel(s) {
  for (let tries = 0; tries < 1000; tries++) {
    const square = rint(s, SIZE), parcel = s.parcel[square], owner = s.owners[parcel];
    const taken = owner !== null && !isRival(owner);
    if (!usable(s, parcel) || (taken && s.mode === 'solo')) continue;
    s.auction = { stage: 'offer', square, parcel, seller: taken ? owner : null };
    return;
  }
  s.auction = { stage: 'none' };
}

export function openAuction(s) {
  const a = s.auction;
  if (a?.stage !== 'offer') return;
  const nearby = around(s, a.square, 3).reduce((n, i) => n + (s.sites[i].status === 'well' ? 1 : 0), 0);
  const luck = rint(s, s.turn) + 1;
  let price = 1000 * Math.floor((rnd(s) * 12 + 1) * luck * (nearby ** 1.85 + 1) * (1 + s.interest));
  if (a.seller !== null) price = Math.max(1000, thousands(price / 5));
  Object.assign(a, {
    stage: 'bidding', price, opening: price, nearby, luck,
    bidder: null, limit: 0.74 + rnd(s) * 0.25, next: 0, patience: 0, calls: 0, log: [],
  });
}

/** One beat of the auction: one rival decides, or the auctioneer calls "going". */
export function auctionTick(s) {
  const a = s.auction;
  if (a?.stage !== 'bidding') return;
  if (a.patience > 20) {
    a.calls++;
    if (a.calls > 2) closeAuction(s);
    return;
  }
  const rival = a.next;
  a.next = (a.next + 1) % s.rivals.length;
  a.patience++;
  if (s.rivals[rival].reluctance >= a.limit || a.bidder === RIVAL + rival) return;
  a.price += rivalRaise(s, a);
  a.bidder = RIVAL + rival;
  a.log.push({ bidder: a.bidder, price: a.price });
  a.patience++;
  if (rnd(s) > 0.97) a.patience += 20;
}

function rivalRaise(s, a) {
  const base = 1000 * rint(s, a.nearby + a.luck);
  let extra = 1000;
  if (a.price > 1_000_000 && rnd(s) > 0.8) return base + Math.max(1000, 1000 * rint(s, 500));
  if (rnd(s) > a.limit && a.patience > 10) extra = 60_000 + 1000 * rint(s, 60);
  if (a.nearby > 1 && rnd(s) > 0.75) extra = 10_000 + 1000 * rint(s, a.nearby * 63);
  return base + extra;
}

/** Returns a message if the bid is not allowed, otherwise null. */
export function placeBid(s, p, amount) {
  const a = s.auction;
  if (a?.stage !== 'bidding') return 'The bidding is closed.';
  if (p === a.seller) return 'You can\'t bid on your own land.';
  if (!Number.isFinite(amount) || amount < a.price + 1000) return 'Raise by at least $1,000.';
  if (amount > a.price + MAX_RAISE) return 'You can raise by $1 million at most.';
  const raise = amount / a.price;
  if (raise > 1.5) a.limit = 0.5;
  else if (raise > 1.3) a.limit = 0.6;
  else if (raise > 1.2) a.limit = 0.75;
  else if (raise > 1.1) a.limit = 0.85;
  a.price = amount;
  a.bidder = p;
  a.log.push({ bidder: p, price: amount });
  a.calls = 0;
  // Once "going" is called the rivals are out, and only players can still bid.
  if (a.patience <= 20) a.patience = a.patience ? a.patience - 1 : 18;
  return null;
}

function closeAuction(s) {
  const a = s.auction;
  a.stage = 'sold';
  if (a.bidder === null) return;
  s.owners[a.parcel] = a.bidder;
  if (a.seller !== null) receive(s.players[a.seller], a.price);
  if (!isRival(a.bidder)) pay(s.players[a.bidder], a.price);
}

export const bidderName = (s, bidder) => (isRival(bidder) ? s.rivals[bidder - RIVAL] : s.players[bidder]).name;

/** Leaves the auction. Now and then another parcel comes up straight away. */
export function leaveAuction(s) {
  const again = s.auction?.stage === 'sold' && rnd(s) < 0.08;
  if (again) offerParcel(s);
  else startField(s);
}

// ------------------------------------------------- surveying and drilling

function startField(s) {
  s.phase = 'field';
  s.auction = null;
  s.current = 0;
  s.drill = null;
}

/** Why the current player can't use a square, or null if they can. */
export function blocked(s, i) {
  const site = s.sites[i];
  if (site.status === 'well') return site.wells > 1 ? 'There is already a gusher here.' : 'There is already a well here.';
  if (site.status === 'dry') return 'This was drilled before and came up dry.';
  if (site.status === 'depleted') return 'The well here has run dry.';
  if (s.owners[s.parcel[i]] !== s.current) return 'You can only drill on your own land.';
  if (s.terrain[i] === CITY && !s.citiesOpen) return 'Cities are closed to drilling.';
  return null;
}

export const hasWork = (s, p) => s.owners.some((owner, parcel) => owner === p && usable(s, parcel));

/** Squares within the given distance, counted in rings, without the centre. */
function around(s, i, reach) {
  const [x, y] = xy(i), out = [];
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      if ((dx || dy) && inside(x + dx, y + dy)) out.push(at(x + dx, y + dy));
    }
  }
  return out;
}

/** Active wells near a square: beside, diagonal, second ring and third ring. */
export function wellsNear(s, i) {
  const [x, y] = xy(i), n = { beside: 0, diagonal: 0, second: 0, third: 0 };
  for (const j of around(s, i, 3)) {
    const site = s.sites[j];
    if (site.status !== 'well') continue;
    const [a, b] = xy(j), dx = Math.abs(a - x), dy = Math.abs(b - y), ring = Math.max(dx, dy);
    const key = ring === 3 ? 'third' : ring === 2 ? 'second' : dx && dy ? 'diagonal' : 'beside';
    n[key] += site.wells;
  }
  return n;
}

function chance(s, i) {
  const n = wellsNear(s, i);
  return Math.min(0.96, s.sites[i].sheet.base + 0.05
    + n.beside ** 1.33 / 7 + n.diagonal ** 1.33 / 10 + n.second ** 1.45 / 33 + n.third ** 1.3 / 50);
}

/** Costs for a site. Rolled the first time it is opened, then fixed. */
export function siteSheet(s, i) {
  const site = s.sites[i];
  if (site.sheet) return site.sheet;
  const t = s.terrain[i], f = TERRAIN[t];
  const half = 10 + Math.floor(t / 2);
  const deep = t === ICE || t > 8 ? 25 : Math.min(25, Math.floor(half + rnd(s) * half));
  const sheet = {
    survey: thousands(1000 * (f.survey + rnd(s) * (7 * f.survey + 10 * t))),
    rig: thousands(5700 * f.drill + 23_000 * f.drill * rnd(s)),
    perFoot: Math.floor(1 + Math.floor(f.drill / 10) + rnd(s) * f.drill),
    maxDepth: deep * 1000,
    seaFloor: t === OCEAN || t === ARCTIC ? 1000 + 100 * rint(s, 171) : 0,
    value: 1000 * Math.round(f.payoff * (rnd(s) + rnd(s))),
    // Hidden from players:
    base: (f.oil / 100) * rnd(s),
    luck: rnd(s),
    depthLuck: rnd(s),
  };
  site.sheet = sheet;
  return sheet;
}

function oilDepth(s, i) {
  const sheet = s.sites[i].sheet;
  if (sheet.luck > chance(s, i)) return NEVER;
  const top = s.terrain[i] === ICE ? 19_000 : sheet.seaFloor;
  return Math.floor(top + sheet.depthLuck * (sheet.maxDepth - top)) + 1;
}

export function survey(s, i) {
  const site = s.sites[i];
  if (s.phase !== 'field' || s.drill || blocked(s, i) || site.status !== 'new') return null;
  const sheet = siteSheet(s, i);
  pay(s.players[s.current], sheet.survey);
  const reading = chance(s, i) + (rnd(s) * 2 - 1) * SURVEY_ERROR;
  site.survey = Math.floor(100 * Math.min(0.96, Math.max(0, reading)));
  site.status = 'surveyed';
  return site.survey;
}

/**
 * Starts a well. Results are kept in s.drill, whose stage is one of:
 * protest (city job cancelled), waiting (nothing yet), dry, strike.
 */
export function startDrill(s, i, depth) {
  if (s.phase !== 'field' || s.drill || blocked(s, i)) return;
  const sheet = siteSheet(s, i), player = s.players[s.current];
  s.drill = { square: i, from: 0, depth: 0, perFoot: sheet.perFoot, spent: 0, oil: oilDepth(s, i), stage: 'waiting', find: null };
  const d = s.drill;
  const charge = (n) => { pay(player, n); d.spent += n; };
  if (s.terrain[i] === CITY) {
    if (rnd(s) < 0.082) return void (d.stage = 'protest');
    charge(10_000 + rint(s, 900_000) + rint(s, s.turn * 20_000));
    if (rnd(s) < 0.082) return void (d.stage = 'protest');
  }
  charge(sheet.rig);
  bore(s, depth, charge);
  if (d.stage === 'waiting') d.perFoot = 0; // the next stretch is priced afresh
  if (d.stage === 'waiting') raiseFootage(s);
}

export function drillDeeper(s, depth) {
  const d = s.drill;
  if (d?.stage !== 'waiting' || !(depth > d.depth)) return;
  bore(s, depth, (n) => { pay(s.players[s.current], n); d.spent += n; });
  if (d.stage === 'waiting') raiseFootage(s);
}

function raiseFootage(s) {
  const d = s.drill, factor = TERRAIN[s.terrain[d.square]].drill;
  d.perFoot = Math.min(1000, d.perFoot + factor + rint(s, factor));
}

function bore(s, depth, charge) {
  const d = s.drill, sheet = s.sites[d.square].sheet;
  const target = Math.min(sheet.maxDepth, Math.max(1, Math.floor(depth)));
  charge((target - d.depth) * d.perFoot);
  d.from = d.depth;
  if (d.oil <= target) {
    d.depth = d.oil;
    return strike(s);
  }
  d.depth = target;
  const t = s.terrain[d.square];
  const list = t === ICE && target < 19_000 ? FINDS.frozen : target < sheet.seaFloor ? FINDS.wet : FINDS.dry;
  d.find = pick(s, list);
  if (target >= sheet.maxDepth) capDry(s);
}

function capDry(s) {
  s.drill.stage = 'dry';
  s.sites[s.drill.square].status = 'dry';
}

export function stopDrill(s) {
  if (s.drill?.stage === 'waiting') capDry(s);
}

function strike(s) {
  const d = s.drill, site = s.sites[d.square], player = s.players[s.current];
  const t = s.terrain[d.square], factor = TERRAIN[t].drill;
  const wells = rnd(s) > 0.94 ? 2 : 1;
  d.fees = 1000 * (rint(s, 5 + t) + 1) + 1000 * (rint(s, t * 25) + rint(s, factor) + factor);
  d.value = site.sheet.value * wells;
  d.wells = wells;
  d.stage = 'strike';
  pay(player, d.fees);
  player.intrinsic += d.value;
  Object.assign(site, { status: 'well', wells, player: s.current });
}

/** Ends the current player's go, and the round after the last player. */
export function endGo(s) {
  if (s.phase !== 'field' || s.drill?.stage === 'waiting') return;
  s.drill = null;
  s.bonusRound = false;
  if (++s.current < s.players.length) return;
  if (rnd(s) < 0.07) {
    s.current = 0;
    s.bonusRound = true;
    return;
  }
  settle(s);
}

// ---------------------------------------------------- the end of each turn

function pay(player, amount) {
  player.cash -= amount;
  player.spent += amount;
}

function receive(player, amount) {
  player.cash += amount;
  player.earned += amount;
}

export function wellsByTerrain(s, p) {
  const count = new Array(TERRAIN.length).fill(0);
  s.sites.forEach((site, i) => { if (site.status === 'well' && site.player === p) count[s.terrain[i]] += site.wells; });
  return count;
}

function settle(s) {
  s.report = s.players.map((player, p) => {
    const lines = [];
    wellsByTerrain(s, p).forEach((wells, t) => {
      if (!wells) return;
      const { payoff } = TERRAIN[t];
      const each = t === CITY ? rint(s, 7777) + 1 : payoff / 1.5 + rint(s, payoff);
      lines.push({ terrain: t, wells, amount: Math.round(each * wells) * 1000 });
    });
    const royalties = lines.reduce((sum, line) => sum + line.amount, 0);
    const tax = Math.floor(royalties * s.tax);
    const interest = player.cash + royalties - tax < 0 ? Math.floor(-player.cash * s.interest) : 0;
    player.cash += royalties - tax - interest;
    const row = { lines, royalties, tax, interest, spent: player.spent, earned: player.earned, cash: player.cash, net: netWorth(player) };
    player.spent = 0;
    player.earned = 0;
    return row;
  });
  s.phase = 'report';
  checkWin(s);
}

function checkWin(s) {
  const best = s.players.reduce((top, p, i) => (netWorth(p) > netWorth(s.players[top]) ? i : top), 0);
  const reached = s.goal !== null && s.mode !== 'timed' && netWorth(s.players[best]) >= s.goal;
  const timeUp = s.turnLimit !== null && s.mode !== 'goal' && s.turn >= s.turnLimit;
  const extreme = s.players.some((p) => Math.abs(p.cash) > RUIN);
  if (!reached && !timeUp && !extreme) return;
  s.winner = s.mode === 'solo' && !reached ? { player: null } : { player: best };
}

/** Moves on from the royalty report: dry wells, then the next turn. */
export function leaveReport(s) {
  if (s.phase !== 'report') return;
  if (s.winner) return void (s.phase = 'over');
  s.dryQueue = [];
  s.dryLog = [];
  if (!s.quick && rnd(s) < 0.35) {
    // Only as many failures as the company has wells of that kind.
    const left = s.players.map((_, p) => wellsByTerrain(s, p));
    for (let pass = rint(s, s.players.length) + 1; pass > 0; pass--) {
      for (let t = 1; t < TERRAIN.length; t++) {
        const p = rint(s, s.players.length);
        if (!left[p][t] || rnd(s) <= TERRAIN[t].life / 1000) continue;
        left[p][t]--;
        s.dryQueue.push({ player: p, terrain: t });
      }
    }
  }
  s.phase = 'dry';
  runDry(s);
}

export const dryChoices = (s, { player, terrain }) => s.sites
  .map((site, i) => (site.status === 'well' && site.player === player && s.terrain[i] === terrain ? i : -1))
  .filter((i) => i >= 0);

/** Settles failures that leave no choice; stops where the owner must choose. */
function runDry(s) {
  while (s.dryQueue.length) {
    const choices = dryChoices(s, s.dryQueue[0]);
    if (choices.length > 1) return;
    failWell(s, choices[0]);
  }
  if (!s.dryLog.length) nextTurn(s);
}

function failWell(s, i) {
  const site = s.sites[i];
  s.dryLog.push({ ...s.dryQueue.shift(), square: i });
  site.wells--;
  if (site.wells === 0) site.status = 'depleted';
}

export function chooseDry(s, i) {
  if (s.phase !== 'dry' || !s.dryQueue.length || !dryChoices(s, s.dryQueue[0]).includes(i)) return false;
  failWell(s, i);
  runDry(s);
  return true;
}

export function nextTurn(s) {
  if (s.phase !== 'dry' || s.dryQueue.length) return;
  s.turn++;
  nextAuction(s);
}
