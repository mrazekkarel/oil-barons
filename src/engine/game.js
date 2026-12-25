// The rules of the game. Nothing here touches the screen: every function takes
// the game state (plain data that can be saved as JSON) and changes it.
// Formulas and odds are explained in docs/rules.md.
import { rnd, rint, pick } from './rng.js';
import { ICE, OCEAN, ARCTIC, CITY } from './terrain.js';
import { applySettings, startCash, poolReading, classicFactors, BIDDERS, TURN_RANGES } from './modes.js';
import { makeMap, SIZE, at, xy, inside } from './map.js';
import { RIVAL_FIRST, RIVAL_LAST, FINDS } from './names.js';
import { RIVAL, isRival, netWorth, thousands, bidderName, parcelSquares, usable, around, pay, receive, wellsByTerrain, closed, best, loseWell } from './core.js';
import { startNews, newNewsState } from './events.js';

export { isRival, netWorth, bidderName, parcelSquares, wellsByTerrain };

export const MAX_PLAYERS = 8;
export const START_CASH = 1_500_000;
export const START_PARCELS = 4;
export const MAX_RAISE = 1_000_000;
const NEVER = 1e9; // "oil depth" where there is no oil
const RUIN = 1e12;

/**
 * Everything but names and mode is optional. applySettings in modes.js lists more options.
 * @param {{names: string[], mode: 'goal'|'timed'|'solo', goal?: number, turns?: number, turnRange?: number,
 *          secret?: boolean, skill?: number, quick?: boolean, seed?: number, map?: number[], president?: string,
 *          startParcels?: number, rivals?: {name?: string, style?: string}[],
 *          cash?: {kind: 'usual'|'own'|'random'|'uneven', amounts?: number[]}}} options
 */
export function newGame(options) {
  const { names, mode, quick = false } = options;
  if (names.length < (mode === 'solo' ? 2 : 1) || names.length > MAX_PLAYERS) throw new Error('Wrong number of companies');
  const s = {
    version: 3,
    rng: (options.seed ?? Math.floor(Math.random() * 2 ** 32)) >>> 0,
    mode, quick,
    secret: mode !== 'solo' && Boolean(options.secret), // the goal or the last turn is kept from the players
    goal: options.goal ?? null,
    turnLimit: options.turns ?? null,
    turn: 1,
    players: names.map((name) => ({ name, cash: 0, intrinsic: 0, spent: 0, earned: 0 })),
    phase: 'auction', // auction, field, report, dry, news, over
    current: 0,
    auction: null, drill: null, report: null, dryQueue: [], dryLog: [], winner: null,
    history: [], // net worth of every company after each turn
  };
  if (s.secret && s.goal) s.goal = Math.floor(s.goal * (0.75 + rnd(s) * 0.5));
  if (s.secret && mode === 'timed') {
    const [from, to] = TURN_RANGES[options.turnRange ?? 0];
    s.turnLimit = from + rint(s, to - from + 1);
  }
  applySettings(s, options);
  startCash(s, options, names.length, START_CASH).forEach((cash, p) => { s.players[p].cash = cash; });
  Object.assign(s, newNewsState(s));
  if (options.president) s.president = options.president;
  const { terrain, parcel } = makeMap(s, options.map ?? null);
  s.terrain = terrain;
  s.parcel = parcel;
  s.owners = new Array(Math.max(...parcel) + 1).fill(null);
  s.sites = Array.from({ length: SIZE }, () => ({ status: 'new', wells: 0, player: null, survey: null, sheet: null }));
  s.rivals = makeRivals(s, options.rivals ?? []);
  if (mode === 'solo') s.goal = soloGoal(s, options.turns, options.skill ?? 1);
  s.players.forEach((_, p) => {
    for (let n = 0; n < (options.startParcels ?? START_PARCELS); n++) {
      const parcel = freeParcel(s);
      if (parcel !== null) s.owners[parcel] = p;
    }
  });
  nextAuction(s, true);
  return s;
}

function makeRivals(s, chosen) {
  const first = [...RIVAL_FIRST], last = [...RIVAL_LAST];
  const take = (list) => list.splice(rint(s, list.length), 1)[0];
  return Array.from({ length: 5 }, (_, i) => ({
    name: chosen[i]?.name || `${take(first)} ${take(last)}`,
    reluctance: BIDDERS[chosen[i]?.style] ?? rnd(s),
  }));
}

function soloGoal(s, turns, skill) {
  const goal = turns ** (1 + skill / 12) * 1_750_000 + rnd(s) * 375_000;
  return Math.max(1_000_000, Math.floor(goal / 1_000_000) * 1_000_000);
}

function freeParcel(s) {
  for (let tries = 0; tries < 5000; tries++) {
    const parcel = s.parcel[rint(s, SIZE)];
    if (s.owners[parcel] === null && usable(s, parcel)) return parcel;
  }
  return null; // a hand-drawn map can run out of land
}

// ---------------------------------------------------------------- auctions

function nextAuction(s, first = false) {
  s.phase = 'auction';
  s.auction = null;
  if (s.quick && !first && rnd(s) < 0.6) return startField(s);
  if (rnd(s) > 0.79 + s.land / 200) {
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


/** Why a private sale can't go ahead, or null if it can. Buyers pay cash: no going into debt. */
export function dealProblem(s, from, to, parcel, price) {
  if (!dealsOpen(s)) return 'You can only trade land before drilling starts.';
  if (from === to || !s.players[from] || !s.players[to]) return 'Pick two different companies.';
  if (s.owners[parcel] !== from) return `Pick a parcel that belongs to ${s.players[from].name}.`;
  if (s.auction.stage === 'offer' && s.auction.parcel === parcel) return 'That parcel is up for auction right now.';
  if (!Number.isInteger(price) || price < 1) return 'Enter a price of at least $1.';
  if (price > s.players[to].cash) return `${s.players[to].name} doesn't have that much cash.`;
  return null;
}

/** Private sales happen around the auction, but not while bids are coming in. */
export const dealsOpen = (s) => s.phase === 'auction' && s.mode !== 'solo' && s.players.length > 1 && s.auction?.stage !== 'bidding';

export function sellLand(s, from, to, parcel, price) {
  const problem = dealProblem(s, from, to, parcel, price);
  if (problem) return problem;
  s.owners[parcel] = to;
  receive(s.players[from], price);
  pay(s.players[to], price);
  return null;
}

/** Leaves the auction. Now and then another parcel comes up straight away. */
export function leaveAuction(s) {
  const again = s.auction?.stage === 'sold' && (rnd(s) < s.land / 100 || (s.pools && rnd(s) < s.land / 100 + 0.1));
  if (again) offerParcel(s);
  else startField(s);
}

// ------------------------------------------------- surveying and drilling

function startField(s) {
  s.phase = 'field';
  s.auction = null;
  s.drill = null;
  s.current = -1;
  s.missed = [];
  nextPlayer(s);
}

/** Moves to the next company, passing over any that must miss a turn. */
function nextPlayer(s) {
  while (++s.current < s.players.length && s.skip[s.current]) {
    s.skip[s.current] = false;
    s.missed.push(s.current);
  }
  if (s.current >= s.players.length) endField(s);
}

/** Why the current player can't use a square, or null if they can. */
export function blocked(s, i) {
  const site = s.sites[i];
  if (site.status === 'well') return site.wells > 1 ? 'There is already a gusher here.' : 'There is already a well here.';
  if (site.status === 'dry') return 'This was drilled before and came up dry.';
  if (site.status === 'depleted') return 'The well here has run dry.';
  if (s.owners[s.parcel[i]] !== s.current) return 'You can only drill on your own land.';
  return closed(s, i);
}

export const hasWork = (s, p) => s.owners.some((owner, parcel) => owner === p && usable(s, parcel));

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
  const t = s.terrain[i], f = s.factors[t];
  const half = 10 + Math.floor(t / 2);
  const deep = s.pools || t === ICE || t > 8 ? 25 : Math.min(25, Math.floor(half + rnd(s) * half));
  const sheet = {
    survey: thousands(1000 * (f.survey + rnd(s) * (7 * f.survey + 10 * t))),
    rig: thousands(5700 * f.drill + 23_000 * f.drill * rnd(s)),
    perFoot: Math.floor(1 + Math.floor(f.drill / 10) + rnd(s) * f.drill),
    maxDepth: deep * 1000,
    seaFloor: t === OCEAN || t === ARCTIC ? 1000 + 100 * rint(s, 171) : 0,
    valueLuck: rnd(s) + rnd(s),
    // Hidden from players:
    base: (t === CITY && s.style === 'classic' ? rnd(s) : f.oil / 100) * rnd(s),
    luck: rnd(s),
    depthLuck: rnd(s),
  };
  site.sheet = sheet;
  return sheet;
}

// Prices as they stand today, with any surcharges from the news.
export const surveyCost = (s, i) => siteSheet(s, i).survey + s.surveyExtra;
export const rigCost = (s, i) => siteSheet(s, i).rig + s.drillExtra;

function oilDepth(s, i) {
  const sheet = s.sites[i].sheet;
  if (s.pools) {
    if (s.pools[i] === null) return NEVER;
    const depth = Math.floor((s.pools[i] + sheet.depthLuck) * 1000);
    return Math.max(depth, sheet.seaFloor) + 1; // a pool can't float in the sea
  }
  if (sheet.luck > chance(s, i)) return NEVER;
  const top = s.terrain[i] === ICE ? 19_000 : sheet.seaFloor;
  return Math.floor(top + sheet.depthLuck * (sheet.maxDepth - top)) + 1;
}

export function survey(s, i) {
  const site = s.sites[i];
  if (s.phase !== 'field' || s.drill || blocked(s, i) || site.status !== 'new') return null;
  pay(s.players[s.current], surveyCost(s, i));
  const reading = s.pools ? poolReading(s, i) : Math.min(0.96, Math.max(0, chance(s, i) + (rnd(s) * 2 - 1) * s.surveyError));
  site.survey = Math.floor(100 * reading);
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
  charge(rigCost(s, i));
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
  const d = s.drill, factor = s.factors[s.terrain[d.square]].drill;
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
  const t = s.terrain[d.square], factor = s.factors[t].drill;
  const wells = rnd(s) > 0.94 ? 2 : 1;
  d.fees = 1000 * (rint(s, 5 + t) + 1) + 1000 * (rint(s, t * 25) + rint(s, factor) + factor);
  d.value = 1000 * Math.round(s.payoff[t] * site.sheet.valueLuck) * wells;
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
  s.missed = [];
  nextPlayer(s);
}

function endField(s) {
  const missed = s.missed;
  if (rnd(s) < 0.07) {
    startField(s);
    s.bonusRound = true;
    s.missed = missed;
    return;
  }
  settle(s);
}

// ---------------------------------------------------- the end of each turn

function settle(s) {
  s.report = s.players.map((player, p) => {
    const lines = [];
    wellsByTerrain(s, p).forEach((wells, t) => {
      if (!wells) return;
      const payoff = s.payoff[t];
      const each = t === CITY && s.style === 'classic' ? rint(s, 7777) + 1 : payoff / 1.5 + rint(s, payoff);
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
  s.history.push(s.report.map((r) => r.net));
  s.phase = 'report';
  checkWin(s);
}

function checkWin(s) {
  const top = best(s);
  const reached = s.goal !== null && s.mode !== 'timed' && netWorth(s.players[top]) >= s.goal;
  const timeUp = s.turnLimit !== null && s.mode !== 'goal' && s.turn >= s.turnLimit;
  const extreme = s.players.some((p) => Math.abs(p.cash) > RUIN);
  if (!reached && !timeUp && !extreme) return;
  s.winner = s.mode === 'solo' && !reached ? { player: null } : { player: top };
}

/** Moves on from the royalty report: dry wells, then the next turn. */
export function leaveReport(s) {
  if (s.phase !== 'report') return;
  if (s.winner) return void (s.phase = 'over');
  s.dryQueue = [];
  s.dryLog = [];
  if (!s.quick && s.pools) dryStrip(s);
  else if (!s.quick && rnd(s) < 0.35) {
    // Only as many failures as the company has wells of that kind.
    const left = s.players.map((_, p) => wellsByTerrain(s, p));
    for (let pass = rint(s, s.players.length) + 1; pass > 0; pass--) {
      for (let t = 1; t < s.factors.length; t++) {
        const p = rint(s, s.players.length);
        if (!left[p][t] || rnd(s) <= s.factors[t].life / 1000) continue;
        left[p][t]--;
        s.dryQueue.push({ player: p, terrain: t });
      }
    }
  }
  s.phase = 'dry';
  runDry(s);
}

/** With hidden pools, wells fail in one strip of the board instead. */
function dryStrip(s) {
  const [cx, cy] = xy(rint(s, SIZE)), most = 3 + rint(s, 5);
  for (let x = cx - 5; x <= cx + 5; x++) {
    for (let y = cy - 1; y <= cy + 1; y++) {
      if (!inside(x, y) || s.dryLog.length >= most) continue;
      const i = at(x, y), site = s.sites[i];
      if (site.status !== 'well' || rnd(s) <= s.factors[s.terrain[i]].life / 1000) continue;
      s.dryLog.push({ player: site.player, terrain: s.terrain[i], square: i });
      loseWell(s, i, rnd(s) > 0.9);
    }
  }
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
  if (!s.dryLog.length) leaveDry(s);
}

function failWell(s, i) {
  s.dryLog.push({ ...s.dryQueue.shift(), square: i });
  loseWell(s, i);
}

export function chooseDry(s, i) {
  if (s.phase !== 'dry' || !s.dryQueue.length || !dryChoices(s, s.dryQueue[0]).includes(i)) return false;
  failWell(s, i);
  runDry(s);
  return true;
}

export function leaveDry(s) {
  if (s.phase !== 'dry' || s.dryQueue.length) return;
  if (s.quick) return nextTurn(s);
  startNews(s);
}

/** Closes the paper. Called once the news has nothing more to say. */
export function nextTurn(s) {
  if (s.winner) return void (s.phase = 'over');
  s.news = null;
  s.turn++;
  s.embargo = s.embargoNext;
  s.embargoNext = false;
  if (s.skipDrilling) {
    s.skipDrilling = false;
    return settle(s);
  }
  nextAuction(s);
}

/** Brings a game saved by an older version up to date. */
export function upgrade(s) {
  if (s?.version === 1) {
    Object.assign(s, { factors: classicFactors() });
    Object.assign(s, newNewsState(s), { version: 2, missed: [] });
    s.sites.forEach(({ sheet }, i) => { if (sheet) sheet.valueLuck = sheet.value / 1000 / s.factors[s.terrain[i]].payoff; });
  }
  if (s?.version === 2) {
    Object.assign(s, {
      version: 3, style: 'classic', factors: classicFactors(), pools: null, swap: true, land: 8, secret: false,
      surveyError: 0.15, accuracyKnown: true, factorsKnown: true,
    });
  }
  if (s?.version !== 3) return null;
  s.history ??= []; // the first games of this version didn't keep it
  return s;
}
