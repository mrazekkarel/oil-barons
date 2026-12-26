// The computer players. They only use what a person at the table could know:
// the hidden half of a site's sheet, the pools and a secret goal are never read.
//
// botMove() returns one move for the company that has to act, in the form that
// MOVES in moves.js takes. botsBid() and botOffer() cover auctions and deals.
import * as g from './game.js';
import * as n from './events.js';
import { rnd, rint, pick } from './rng.js';
import { CITY } from './terrain.js';
import { closed, parcelSquares } from './core.js';
import { onMove } from './moves.js';
import { GEAR, gearPrice, drillShare } from './perks.js';

// look: sites compared per go. surveys: most per go. hope: how much it trusts unsurveyed land to surprise. debt and
// credit: how far below zero it goes, as a share of what it is worth and as a fixed sum. care: weighs the risk of a
// dry hole. bid: how much of a parcel's value it pays. slip: how often it just does something. noise: how far off its bids are.
const LEVELS = {
  easy: { look: 3, surveys: 1, hope: 0, debt: 0, credit: 0, care: false, bid: 0.3, slip: 0.3, noise: 0.5 },
  normal: { look: 10, surveys: 2, hope: 0, debt: 0.1, credit: 300_000, care: true, bid: 0.5, slip: 0.06, noise: 0.2 },
  hard: { look: 60, surveys: 8, hope: 0.6, debt: 0.3, credit: 5_000_000, care: false, bid: 0.65, slip: 0, noise: 0.05 },
};
export const BOT_LEVELS = Object.keys(LEVELS);
const levelOf = (s, p) => LEVELS[s.players[p].bot] ?? LEVELS.normal;
export const isBot = (s, p) => p !== null && Boolean(s.players[p]?.bot);

/** Turns a new well can still pay. With a goal or a secret end it's a guess. */
function turnsLeft(s) {
  if (s.secret || s.turnLimit === null) return 9;
  return Math.max(1, s.turnLimit - s.turn + 1);
}

/** What the company thinks of a kind of land. Without a table to look at, it assumes the usual. */
const factorsOf = (s, t) => (s.factorsKnown ? { ...s.factors[t], payoff: s.payoff[t] } : { oil: 50, drill: 60, survey: 30, payoff: 2500, life: 850 });

/** What a working well on this terrain is worth in royalties for the rest of the game. */
function wellIncome(s, t, turns = turnsLeft(s)) {
  const { payoff, life } = factorsOf(s, t);
  const each = t === CITY && s.style === 'classic' ? 3_900_000 : payoff * 1170;
  const lasting = Math.min(turns, 25) * (1 - (1 - life / 1000) * 0.15 * Math.min(turns, 10) * 0.2);
  return each * (1 - s.tax) * s.swing ** 0.3 * lasting;
}

function chanceAt(s, i) {
  const site = s.sites[i], near = g.wellsNear(s, i);
  if (s.pools !== null) {
    if (site.status === 'surveyed') return site.survey >= 50 ? 0.72 : site.survey >= 38 ? 0.45 : 0.02;
    return Math.min(0.7, 0.13 + 0.16 * near.beside + 0.1 * near.diagonal + 0.03 * near.second);
  }
  if (site.status === 'surveyed') return site.survey / 100;
  const base = factorsOf(s, s.terrain[i]).oil / 200;
  return Math.min(0.96, base + 0.05 + near.beside ** 1.33 / 7 + near.diagonal ** 1.33 / 10 + near.second ** 1.45 / 33 + near.third ** 1.3 / 50);
}

/** How far above the average a site's chance may be. */
const spread = (s, i) => (s.pools ? 0.5 : factorsOf(s, s.terrain[i]).oil / 200);

/** Cost and expected profit of a well. Uses the real prices once the site has been opened. */
function outlook(s, i, p) {
  const t = s.terrain[i], f = factorsOf(s, t), { sheet } = s.sites[i], share = drillShare(s.players[p], t);
  const drilling = sheet && s.current === p ? g.rigCost(s, i) + sheet.maxDepth * g.footCost(s, i) : 29_000 * f.drill * share + s.drillExtra;
  const cost = drilling + (t === CITY ? 500_000 : 0);
  const fees = 1000 * (3 + t / 2 + 12 * t + 1.5 * f.drill);
  const chance = chanceAt(s, i), strike = f.payoff * 1000 + wellIncome(s, t) - fees;
  return { i, cost, chance, strike, profit: chance * strike - cost };
}

const openLand = (s, p, parcels = null) => s.sites.flatMap((site, i) => ((parcels ? parcels.has(s.parcel[i]) : s.owners[s.parcel[i]] === p)
  && ['new', 'surveyed'].includes(site.status) && !closed(s, i) ? [i] : []));

/** The most a company would spend on one well. The rules let it go into debt, and good players use that. */
function purse(s, p) {
  const { cash, intrinsic } = s.players[p], { credit, debt } = levelOf(s, p);
  const late = turnsLeft(s) < 4 ? 0.3 : 1, dear = Math.min(1, 0.12 / Math.max(0.01, s.interest));
  // Even a broke company tries its cheapest land: sitting still in debt only makes it worse.
  return Math.max(turnsLeft(s) > 2 ? 400_000 : 0, cash + (credit + debt * Math.max(0, intrinsic)) * late * dear);
}

/** How good a well looks. Careful companies weigh what a dry hole would do to them, not just the average. */
function appeal(s, p, o) {
  const wealth = purse(s, p) + Math.max(0, s.players[p].intrinsic) * 0.5 + 1, { care } = levelOf(s, p);
  const growth = o.chance * Math.log1p(Math.max(-0.99, (o.strike - o.cost) / wealth)) + (1 - o.chance) * Math.log1p(Math.max(-0.99, -o.cost / wealth));
  return care ? growth * wealth : o.profit;
}

// --------------------------------------------------------------- drilling

function fieldMove(s, p) {
  const level = levelOf(s, p), d = s.drill;
  if (d) return d.stage === 'waiting' ? deeperOrStop(s, p) : { type: 'endGo' };
  const extra = shopping(s, p, level);
  if (extra) return extra;
  const land = openLand(s, p);
  if (!land.length) return { type: 'endGo' };
  // Look at the most promising sites, then open them to see the real prices.
  const rate = (i) => { const o = outlook(s, i, p); return { ...o, score: appeal(s, p, o) }; }, order = (a, b) => b.score - a.score || a.i - b.i;
  const guesses = land.map(rate).sort(order);
  const shortlist = guesses.filter((o) => s.sites[o.i].status === 'surveyed' || o.cost < purse(s, p) * 2).slice(0, level.look);
  shortlist.forEach((o) => g.siteSheet(s, o.i));
  const list = shortlist.map((o) => rate(o.i)).filter((o) => o.cost <= purse(s, p)).sort(order);
  if (!list.length) return { type: 'endGo' };
  const [top] = list, surveyed = s.players[p].surveys?.turn === s.turn ? s.players[p].surveys.count : 0;
  if (rnd(s) < level.slip) {
    const any = pick(s, list);
    return { type: 'drill', i: any.i, depth: depthFor(s, any.i, level) };
  }
  // A survey is worth it where the land could turn out better than the best site so far.
  if (surveyed < level.surveys) {
    const spare = purse(s, p) - top.cost, hopes = list.filter((o) => s.sites[o.i].status === 'new' && g.surveyCost(s, o.i) < Math.min(spare, o.strike * 0.05))
      .map((o) => {
        const chance = Math.min(0.95, o.chance + level.hope * spread(s, o.i));
        return { ...o, score: appeal(s, p, { ...o, chance, profit: chance * o.strike - o.cost }) };
      }).sort(order);
    if (hopes.length && hopes[0].score > Math.max(0, s.sites[top.i].status === 'new' ? 0 : top.score)) {
      s.players[p].surveys = { turn: s.turn, count: surveyed + 1 };
      return { type: 'survey', i: hopes[0].i };
    }
  }
  return top.score > 0 ? { type: 'drill', i: top.i, depth: depthFor(s, top.i, level) } : { type: 'endGo' };
}

/** Careful drillers go all the way, because a second stretch costs more per foot. Beginners stop short. */
function depthFor(s, i, level) {
  const { maxDepth } = g.siteSheet(s, i);
  return level === LEVELS.easy ? Math.round(maxDepth * (0.6 + 0.4 * rnd(s))) : maxDepth;
}

function deeperOrStop(s, p) {
  const { square: i, depth, perFoot } = s.drill, { maxDepth } = s.sites[i].sheet, o = outlook(s, i, p);
  const missed = depth / maxDepth, chance = (o.chance * (1 - missed)) / (1 - o.chance * missed), cost = (maxDepth - depth) * perFoot;
  return chance * o.strike > cost && cost <= purse(s, p) ? { type: 'deeper', depth: maxDepth } : { type: 'stop' };
}

/** Equipment and the oil tank, in games that have them. */
function shopping(s, p, level) {
  const player = s.players[p], turns = turnsLeft(s);
  if (s.trading) {
    const last = !s.secret && s.turnLimit !== null && turns <= 1;
    if (player.tank && (last || s.swing >= 1.12 || (player.cash < 0 && s.swing > 0.8))) return { type: 'sellOil', share: 1 };
    const store = level !== LEVELS.easy && player.cash > 0 && !last && s.swing <= 0.85 ? 1 : 0;
    if (player.store !== store) return { type: 'store', share: store };
  }
  if (s.upgrades && level !== LEVELS.easy && turns >= 5) {
    const income = s.sites.reduce((sum, site, i) => sum + (site.status === 'well' && site.player === p ? site.wells * factorsOf(s, s.terrain[i]).payoff * 1170 : 0), 0);
    const saved = { pumps: income * 0.08, drill: 600_000 * 0.12, safety: income * 0.03, survey: 0 };
    for (const gear of Object.keys(GEAR)) {
      const price = gearPrice(player, gear);
      if (price && price * 2.5 < player.cash && saved[gear] * turns > price * 1.2) return { type: 'buyGear', gear };
    }
  }
  return null;
}

// ------------------------------------------------------------------ land

/** What a company's best sites would earn, one well a turn. */
function landValue(s, p, parcels) {
  const turns = Math.min(10, turnsLeft(s)), most = Math.max(purse(s, p), s.players[p].cash + s.players[p].intrinsic * 0.5) * 1.2;
  const profits = openLand(s, p, parcels).map((i) => outlook(s, i, p)).filter((o) => o.cost < most && o.profit > 0).map((o) => o.profit).sort((a, b) => b - a);
  return profits.slice(0, turns).reduce((sum, v, k) => sum + v * (1 - k / (turns + 2)), 0);
}

const ownParcels = (s, p) => new Set(s.owners.flatMap((owner, parcel) => (owner === p ? [parcel] : [])));

/** How much better off a company is with a parcel than without it. */
export function parcelWorth(s, p, parcel) {
  const own = ownParcels(s, p), other = new Set(own);
  if (own.has(parcel)) other.delete(parcel); else own.add(parcel);
  const spare = 4000 * openLand(s, p, new Set([parcel])).length; // even land it doesn't need now is worth something
  return Math.max(0, landValue(s, p, own) - landValue(s, p, other)) + spare;
}

/** The highest bid each computer player will go to. Worked out once per auction, and never sent to anyone. */
function limits(s) {
  const a = s.auction;
  a.botLimits ??= s.players.map((player, p) => {
    if (!isBot(s, p) || p === a.seller) return 0;
    const level = levelOf(s, p), mood = 1 + (rnd(s) * 2 - 1) * level.noise;
    return Math.floor(Math.min(parcelWorth(s, p, a.parcel) * level.bid * mood, Math.max(0, player.cash) * 0.6) / 1000) * 1000;
  });
  return a.botLimits;
}

/** Lets one computer player bid, if any wants to. Returns true if one did, which takes up a beat of the auction. */
export function botsBid(s) {
  const a = s.auction;
  if (a?.stage !== 'bidding' || !s.players.some((_, p) => isBot(s, p))) return false;
  const most = limits(s), able = s.players.map((_, p) => p).filter((p) => p !== a.bidder && most[p] >= a.price + 1000);
  if (!able.length || rnd(s) > (a.patience > 20 ? 0.8 : 0.35)) return false;
  const p = pick(s, able), raise = Math.max(1000, a.price * (0.03 + rnd(s) * 0.14));
  return g.placeBid(s, p, Math.min(most[p], a.price + g.MAX_RAISE, Math.ceil((a.price + raise) / 1000) * 1000)) === null;
}

/** One beat of an auction that computer players take part in. */
export function auctionBeat(s) {
  if (!botsBid(s)) g.auctionTick(s);
}

const round = (v) => { const unit = v >= 1e6 ? 50_000 : v >= 1e5 ? 10_000 : 1000; return Math.max(1000, Math.round(v / unit) * unit); };

/** The price at which a computer player would sell a parcel, or the most it would pay for it. */
export function dealLimit(s, p, parcel) {
  const worth = parcelWorth(s, p, parcel);
  return s.owners[parcel] === p ? round(worth * 0.9 + 60_000) : Math.min(round(worth * 0.45), Math.floor(Math.max(0, s.players[p].cash) * 0.35));
}

/** What a computer player says to a deal that could go ahead: null for yes, or why not. */
export function botRefuses(s, p, { from, parcel, price }) {
  const limit = dealLimit(s, p, parcel), { name } = s.players[p], usd = `$${limit.toLocaleString('en-US')}`;
  if (from === p) return price >= limit ? null : `${name} says no. They want at least ${usd}.`;
  if (price <= limit) return null;
  return limit > 1000 ? `${name} says no. They would pay ${usd} at most.` : `${name} doesn't want this land.`;
}

/** Now and then a computer player offers a person a deal. Returns { by, from, to, parcel, price } or null. */
export function botOffer(s) {
  if (!g.dealsOpen(s)) return null;
  const bots = s.players.map((_, p) => p).filter((p) => isBot(s, p)), people = s.players.map((_, p) => p).filter((p) => !isBot(s, p));
  if (!bots.length || !people.length || rnd(s) > 0.3) return null;
  const by = pick(s, bots), other = pick(s, people);
  const sells = s.players[by].cash < 300_000, from = sells ? by : other, to = sells ? other : by;
  const parcels = [...ownParcels(s, from)].filter((parcel) => parcelSquares(s, parcel).some((i) => ['new', 'surveyed'].includes(s.sites[i].status) && !closed(s, i)));
  if (parcels.length < 2) return null;
  // Compare a few parcels, not all: working out what land is worth takes a while.
  const tries = Array.from({ length: 3 }, () => pick(s, parcels)).map((parcel) => ({ parcel, limit: dealLimit(s, by, parcel) }));
  const { parcel, limit } = tries.reduce((a, b) => ((sells ? a.limit <= b.limit : a.limit >= b.limit) ? a : b));
  const price = sells ? Math.min(limit, s.players[to].cash) : round(limit * (0.7 + rnd(s) * 0.3));
  if ((sells && price < limit) || price < 20_000 || g.dealProblem(s, from, to, parcel, price)) return null;
  return { by, from, to, parcel, price };
}

/** The owner's answer when its land comes up for auction. It gets little, so only a company in need sells. */
function sellMove(s, p) {
  const { parcel } = s.auction, empty = !openLand(s, p, new Set([parcel])).length;
  return { type: 'sell', yes: empty || s.players[p].cash < 0 || (levelOf(s, p) === LEVELS.easy && rnd(s) < 0.3) || (s.players[p].cash < 200_000 && ownParcels(s, p).size > 3) };
}

// ------------------------------------------------------------------ news

/** Picks an answer by its id, or the first one if that isn't on offer. */
const answer = (s, id) => ({ type: 'answer', k: Math.max(0, s.news.choices.findIndex((c) => c.id === id)) });

function newsMove(s, p) {
  const { news } = s, player = s.players[p], level = levelOf(s, p);
  if (news.pick) {
    const spots = s.sites.map((_, i) => i).filter((i) => n.canSeep(s, p, i)).map((i) => ({ i, v: wellIncome(s, s.terrain[i]) + Object.values(g.wellsNear(s, i)).reduce((a, b) => a + b, 0) * 1000 }));
    return { type: 'pick', i: spots.reduce((a, b) => (b.v > a.v ? b : a)).i };
  }
  if (rnd(s) < level.slip) return { type: 'answer', k: rint(s, news.choices.length) };
  const rich = Math.max(0, player.cash);
  if (news.id === 'accident') {
    const worth = wellIncome(s, s.terrain[news.squares[0]]);
    const crews = [['expert', 0.95, 5000 + 37_500 * s.turn], ['decent', 0.63, 2000 + 17_500 * s.turn], ['cheap', 0.22, 1000 + 2500 * s.turn], ['self', 0.5, 0]];
    return answer(s, crews.reduce((a, b) => (b[1] * worth - b[2] > a[1] * worth - a[2] ? b : a))[0]);
  }
  if (news.id === 'slick') return answer(s, news.cost < rich ? 'clean' : 'ignore');
  if (news.id === 'inspection') return answer(s, news.cost < rich * 0.4 ? 'fix' : 'fake');
  if (news.id === 'trial') {
    const lawyers = [['top', 0.93, 50_000 + 37_500 * s.turn], ['good', 0.66, 20_000 + 17_500 * s.turn], ['cheap', 0.33, 1000 + 2500 * s.turn], ['self', 0.5, 0]];
    return answer(s, lawyers.reduce((a, b) => (b[1] * news.amount - b[2] > a[1] * news.amount - a[2] ? b : a))[0]);
  }
  const yes = {
    smuggle: false, strike: news.big < Math.max(rich * 0.4, 300_000), tax: news.small < rich, merger: news.big > news.small * 2.5 && news.small < rich,
    mistake: false, records: Boolean(s.records[p]), rates: false, waste: news.big < rich * 0.5,
  }[news.story];
  return answer(s, yes ? 'yes' : 'no');
}

/** The next move of the computer player that has to act, or null if it is someone else's turn. */
export function botMove(s) {
  const p = onMove(s);
  if (!isBot(s, p)) return null;
  if (s.phase === 'field') return fieldMove(s, p);
  if (s.phase === 'auction') return sellMove(s, p);
  if (s.phase === 'dry') {
    const near = (i) => Object.values(g.wellsNear(s, i)).reduce((a, b) => a + b, 0); // wells close together make new sites better
    return { type: 'dry', i: g.dryChoices(s, s.dryQueue[0]).reduce((a, b) => (near(b) < near(a) ? b : a)) };
  }
  return newsMove(s, p);
}

export const BOT_NAMES = ['Dusty Derricks', 'Lucky Strike Lou', 'Big Bore Betty', 'Slick Saunders', 'Prairie Pat', 'Gusher Gus', 'Crude Clementine', 'Rusty Rigsby'];
