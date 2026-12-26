// The news: one event at the end of each turn. See "Events" in docs/rules.md.
//
// What the players see is s.news, a single page: { id, title, text: [], player,
// squares, choices }. If it has choices, answerNews() carries on the story;
// if it has "pick", the player picks a square instead.
import { rnd, rint, pick } from './rng.js';
import { TERRAIN, BRUSH, COAST, CITY, DESERT, FOREST, ICE, JUNGLE, LAKE, MOUNTAIN, OCEAN, PLAINS, SWAMP, ARCTIC } from './terrain.js';
import { H, SIZE, at, xy } from './map.js';
import { netWorth, pay, receive, wellsByTerrain, parcelSquares, usable, best, loseWell } from './core.js';
import { nextTurn } from './game.js';
import { upkeepShare } from './perks.js';
import { PRESIDENTS, COUNTRIES, QUIPS, STORMS } from './names.js';

const usd = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const percent = (n) => `${Math.round(n * 100)}%`;
const where = (i) => { const [x, y] = xy(i); return `${x + 1}, ${y + 1}`; };
const land = (t) => TERRAIN[t].name.toLowerCase();
const upTo = (s, base, perTurn) => base + rint(s, s.turn * perTurn);
const upToText = (s, base, perTurn) => `costs up to ${usd(base + s.turn * perTurn)}`;

/** What a company can have on its record. */
export const MARKS = {
  bribery: 'bribing officials', trust: 'breaking competition law', pollution: 'damaging the environment', crime: 'links to organized crime',
  tax: 'dodging taxes', cover: 'covering up evidence', rules: 'ignoring regulations', fraud: 'fraud',
};

export function newNewsState(s) {
  return {
    news: null, newsQueue: [],
    payoff: s.factors.map((f) => f?.payoff ?? 0), barrel: 25,
    surveyExtra: 0, drillExtra: 0,
    banned: null, parks: {}, embargo: false, embargoNext: false, skipDrilling: false,
    skip: s.players.map(() => false), records: s.players.map(() => null), underInvestigation: null,
    president: pick(s, PRESIDENTS),
  };
}

// ------------------------------------------------------------- the pages

// "scene" names what the board shows on the page's squares: fire, blowout, slick, hurricane, quake or storm.
const page = (s, title, text, more = {}) => {
  s.news = { id: null, title, text: [text].flat(), player: null, squares: [], choices: null, pick: null, scene: null, ...more };
};
const anyone = (s) => rint(s, s.players.length);
const name = (s, p) => s.players[p].name;
const wellSquares = (s) => s.sites.map((site, i) => (site.status === 'well' ? i : -1)).filter((i) => i >= 0);

export function startNews(s) {
  s.phase = 'news';
  s.newsQueue = [];
  if (rnd(s) < 0.08) {
    election(s);
    s.newsQueue.push(chooseEvent(s));
  } else EVENTS[chooseEvent(s)](s);
}

/** Turns the page: the next story if there is one, or on to the next turn. */
export function leaveNews(s) {
  if (s.phase !== 'news' || s.news.choices || s.news.pick) return;
  const again = s.news.again && rnd(s) < 0.05 ? s.news.again : null;
  const next = s.winner ? null : again ?? s.newsQueue.shift();
  if (next) EVENTS[next](s);
  else nextTurn(s);
}

export function chooseEvent(s) {
  const good = () => pick(s, ['seepage', 'freeParcel', 'windfall', 'interest']);
  const table = () => pick(s, ['embargo', 'glut', 'prices', 'disaster', 'maintenance', 'maintenance', 'maintenance', 'costs', 'fire',
    'blowout', 'blowout', 'investigation', 'investigation', 'investigation', 'lawsuit', 'lawsuit', 'lawsuit', 'inspection', 'inspection', null]) ?? good();
  if (rnd(s) < 0.008) return 'redistribution';
  const r = rnd(s);
  if (s.turn < 4) {
    if (r > 0.61) return 'congress';
    if (r < 0.2) return 'freeParcel';
    if (rnd(s) <= 0.9) return pick(s, ['interest', 'seepage', 'windfall', 'dilemma']);
    if (rnd(s) < 0.9) return pick(s, ['costs', 'embargo', 'glut', 'prices']);
    return pick(s, ['maintenance', 'fire', 'blowout', 'redistribution', 'investigation', 'lawsuit', 'disaster', 'inspection']);
  }
  if (s.turn < 12) return r > 0.6 ? pick(s, ['seepage', 'freeParcel', 'freeParcel', 'windfall', 'windfall', 'interest']) : table();
  if (r > 0.74) return 'congress';
  return r < 0.11 ? 'dilemma' : table();
}

export function answerNews(s, n) {
  const { news } = s, choice = news?.choices?.[n];
  if (s.phase !== 'news' || !choice) return;
  ANSWERS[news.id](s, choice.id, news);
}

// ------------------------------------------------------ friendly events

function election(s) {
  const old = s.president;
  const rival = pick(s, PRESIDENTS.filter((p) => p !== old));
  const stays = rnd(s) > 0.3, share = 50 + rint(s, 25) + 1;
  s.president = stays ? old : rival;
  page(s, stays ? `${old} wins again` : `${rival} is the new President`,
    [`${s.president} took ${share}% of the vote, against ${100 - share}% for ${stays ? rival : old}.`, `The winner called the result "${pick(s, QUIPS)}".`]);
}

function freeParcel(s) {
  const p = anyone(s);
  for (let tries = 0; tries < 500; tries++) {
    const parcel = s.parcel[rint(s, SIZE)];
    if (s.owners[parcel] !== null || s.parks[parcel] || !usable(s, parcel)) continue;
    s.owners[parcel] = p;
    const squares = parcelSquares(s, parcel);
    return page(s, 'A gift of land', [`A distant admirer has left ${name(s, p)} a parcel of ${squares.length} squares around ${where(squares[0])}.`], { player: p, squares });
  }
  return page(s, 'A quiet week', 'There is no news worth printing.');
}

const SEEP = [DESERT, PLAINS, BRUSH, COAST, FOREST, MOUNTAIN, JUNGLE, SWAMP];
export const canSeep = (s, p, i) => s.owners[s.parcel[i]] === p && s.sites[i].status === 'new' && SEEP.includes(s.terrain[i]);

function seepage(s) {
  const p = anyone(s);
  if (!s.sites.some((_, i) => canSeep(s, p, i))) {
    return page(s, 'False alarm', `Oil was reported bubbling up near ${name(s, p)}'s land. It turned out to be gravy.`, { player: p });
  }
  return page(s, 'Oil bubbles up by itself', [`Oil is seeping out of the ground on land owned by ${name(s, p)}, who gets a free well.`,
    'Pick any untouched square on your land. Ice, water and cities don\'t count.'], { player: p, pick: 'seepage' });
}

export function pickSquare(s, i) {
  const { news } = s;
  if (s.phase !== 'news' || news.pick !== 'seepage' || !canSeep(s, news.player, i)) return false;
  Object.assign(s.sites[i], { status: 'well', wells: 1, player: news.player });
  page(s, 'A free well', `${name(s, news.player)} now has a working well at ${where(i)}.`, { player: news.player, squares: [i], again: 'seepage' });
  return true;
}

function windfall(s) {
  const p = anyone(s), sum = rint(s, 6_000_000) + rint(s, Math.floor(s.turn / 3) * 1_000_000);
  const text = [`${name(s, p)} has come into ${usd(sum)}, thanks to ${pick(s, ['a forgotten bank account', 'a very lucky horse', 'an aunt nobody had met',
    'the sale of some spare pipes', 'a vein of silver behind the office', 'a winning raffle ticket', 'a painting found in the attic'])}.`];
  receive(s.players[p], sum);
  if (rnd(s) < 0.42) {
    const rate = 2 + rint(s, 110), tax = Math.floor((sum * rate) / 100);
    pay(s.players[p], tax);
    text.push(`Congress acted fast and took ${rate}% of it: ${usd(tax)}.`);
  }
  page(s, 'Money from nowhere', text, { player: p });
}

function interest(s) {
  const change = pick(s, [
    [() => s.interest * 2, `President ${s.president} has tightened the money supply. Borrowing just got much dearer.`],
    [() => s.interest * 0.8, 'The economy is purring, and banks have cut their rates.'],
    [() => s.interest * 1.2, 'The economy is racing, and banks have raised their rates.'],
    [() => rnd(s) * 0.75, 'Nobody trusts the government, and interest rates are all over the place.'],
    [() => 0.03, 'Banks are almost giving money away.'],
  ]);
  s.interest = Math.round(Math.min(0.75, Math.max(0.01, change[0]())) * 100) / 100;
  page(s, `Interest rate now ${percent(s.interest)}`, [change[1], 'You pay interest on debt at the end of each turn.']);
}

// ------------------------------------------------------ prices and costs

function movePrices(s, by, title, text) {
  s.payoff = s.payoff.map((v) => (v ? Math.max(10, Math.floor(v * by)) : v));
  s.barrel = Math.max(1, Math.round(s.barrel * by * 100) / 100);
  const now = Math.max(0.01, Math.round(s.barrel * s.swing * 100) / 100);
  page(s, title, [...text, `A barrel now sells for ${usd(now)}. Royalties ${by >= 1 ? 'rise' : 'fall'} by ${percent(Math.abs(by - 1))} from now on.`]);
}

function prices(s) {
  const by = [() => 1.5 + rnd(s) / 2, () => 1.5 + rnd(s) / 2, () => 1 + rnd(s), () => 1.6 + rnd(s) * 0.6, () => 0.6 + rnd(s) * 0.6, () => 0.75 + rnd(s) / 2][rint(s, 6)]();
  movePrices(s, by, by >= 1 ? 'Oil prices climb' : 'Oil prices slip', [`President ${s.president} called the market "${pick(s, QUIPS)}".`]);
}

function embargo(s) {
  if (rnd(s) < 0.5) return prices(s);
  s.embargoNext = true;
  return movePrices(s, 1 + rnd(s) + rnd(s), 'Oil embargo!', [`${capital(pick(s, COUNTRIES))} and its neighbors have stopped selling oil.`,
    'Next turn only, you may drill in cities, national parks and reservations that you own.']);
}

const glut = (s) => movePrices(s, rnd(s) * rnd(s), 'The world is swimming in oil', [`Tankers from ${pick(s, COUNTRIES)} are queuing outside every port, and nobody is buying.`]);
const capital = (text) => text[0].toUpperCase() + text.slice(1);

function costs(s) {
  const add = (survey, drill) => { s.surveyExtra += survey; s.drillExtra += drill * 1000; };
  const [title, text, act] = pick(s, [
    ['Surveyors raise their fees', 'The surveyors\' guild has voted itself a raise.', () => add(rint(s, 50_000), 0)],
    ['Surveying costs creep up', 'Everything costs more these days, and surveys are no exception.', () => add(rint(s, 25_000) + 1000, 0)],
    ['Back to old survey prices', 'All survey surcharges are gone.', () => { s.surveyExtra = 0; }],
    ['Drilling costs creep up', 'Steel is up, and so are wages.', () => add(0, rint(s, 16) + 1)],
    ['Drilling costs jump', 'There is a shortage of drill bits.', () => add(0, rint(s, 50) + 5)],
    ['Back to old drilling prices', 'All drilling surcharges are gone.', () => { s.drillExtra = 0; }],
    ['A cheap year for everyone', 'All surcharges on surveying and drilling are gone.', () => { s.surveyExtra = 0; s.drillExtra = 0; }],
    ['New rules for surveyors', 'Surveyors must now wear a tie, and they are charging for it.', () => add(rint(s, 33_000) + 1000, 0)],
    ['New rules for drillers', 'Every rig now needs a rig inspector inspector.', () => add(0, rint(s, 33) + 3)],
    ['Costs up across the board', `President ${s.president} called it "${pick(s, QUIPS)}".`, () => add(rint(s, 50_000) + 2000, rint(s, 50))],
  ]);
  act();
  page(s, title, [text, `Surcharge per survey: ${usd(s.surveyExtra)}. Surcharge per rig: ${usd(s.drillExtra)}.`]);
}

// -------------------------------------------------------------- congress

function congress(s) {
  const p = anyone(s), bigSum = upTo(s, 50_000, 100_000), smallSum = upTo(s, 5000, 20_000);
  const everyone = (move, sum) => s.players.forEach((player) => move(player, sum));
  const more = {};
  const bills = {
    park() {
      if (s.mode === 'timed' && s.turnLimit - s.turn === 1) {
        const turns = 2 + rint(s, 5);
        return ['Congress extends the game', `The game will last ${turns} turns longer.`, () => { s.turnLimit += turns; }];
      }
      const i = rint(s, SIZE), parcel = s.parcel[i], kind = rnd(s) < 0.5 ? 'national park' : 'government reservation';
      more.squares = parcelSquares(s, parcel);
      return [`A new ${kind}`, `The parcel around ${where(i)} is now a ${kind}. Wells already there may keep running, but nobody may survey or drill.`, () => { s.parks[parcel] = kind; }];
    },
    grant: () => { more.player = p; return ['A grant from the government', `${name(s, p)} gets ${usd(bigSum)} in contracts and grants.`, () => receive(s.players[p], bigSum)]; },
    ban() {
      if (s.banned) return [`Drilling allowed again: ${land(s.banned)}`, 'Congress has lifted its ban.', () => { s.banned = null; }];
      const t = 1 + rint(s, 12);
      return [`Drilling banned: ${land(t)}`, 'To protect nature, nobody may survey or drill on this terrain until further notice.', () => { s.banned = t; }];
    },
    tax() {
      if (s.tax > 0 && rnd(s) > 0.94) return ['No more oil tax', 'Congress has scrapped the tax on royalties.', () => { s.tax = 0; }];
      let rate = Math.round((s.tax + rnd(s) * 0.25) * 100) / 100;
      if (rate > 0.75) rate = 0.8;
      return ['Higher taxes on oil', `Royalties will be taxed at ${percent(rate)}.`, () => { s.tax = rate; }];
    },
    survey: () => { const sum = upTo(s, 1000, 1000); return ['A fee on surveys', `Every survey will cost ${usd(sum)} more.`, () => { s.surveyExtra += sum; }]; },
    pause: () => ['A turn without drilling', 'Congress thinks oil companies earn quite enough. Next turn there is no auction and no drilling.', () => { s.skipDrilling = true; }],
    levy: () => ['Every company must pay', `To be fair to everyone, Congress is charging each company ${usd(bigSum)}.`, () => everyone(pay, bigSum)],
    gift: () => ['Money for clean energy', `Each company gets ${usd(smallSum)} to look into sunshine and wind.`, () => everyone(receive, smallSum)],
    seize: () => ['Congress seizes the oil industry', 'All oil companies now belong to the state. The game ends here.', () => { s.winner = { player: best(s), seized: true }; }],
  };
  // One draw in nine is "lift the ban", which is drawn again when there is no ban.
  const list = ['park', 'grant', 'ban', 'tax', 'survey', 'pause', 'levy', 'gift'];
  if (s.banned) list.push('ban');
  const bill = rnd(s) > 0.985 ? 'seize' : pick(s, list);
  const [title, text, act] = bills[bill]();
  const quip = pick(s, QUIPS);
  if (rnd(s) < 0.3) {
    return page(s, 'Vetoed!', [`Congress passed a bill: "${title}". ${text}`, `President ${s.president} vetoed it, calling it "${quip}". Nothing changes.`], more);
  }
  act();
  return page(s, title, [text, `President ${s.president} signed the bill and called it "${quip}".`], more);
}

// --------------------------------------------- trouble at the well

const outcome = {
  repair(s, i) {
    const cost = Math.round(upTo(s, 25_000, 15_000 * s.terrain[i]) * upkeepShare(s.players[s.sites[i].player]));
    pay(s.players[s.sites[i].player], cost);
    return `The well at ${where(i)} is damaged. Repairs cost ${name(s, s.sites[i].player)} ${usd(cost)}.`;
  },
  destroy(s, i) {
    const cost = upTo(s, 25_000, 10_000), p = s.sites[i].player;
    pay(s.players[p], cost);
    loseWell(s, i, true);
    return `The well at ${where(i)} is destroyed. Clearing up costs ${name(s, p)} ${usd(cost)}.`;
  },
  lucky: (s, i) => `The well at ${where(i)}, owned by ${name(s, s.sites[i].player)}, came through without a scratch.`,
};
const strikeWell = (s, i) => outcome[rnd(s) > 0.9 ? 'destroy' : rnd(s) < 0.1 ? 'lucky' : 'repair'](s, i);

/** A random well in a wide strip around a random point, or null. */
function unluckyWell(s) {
  const [cx, cy] = xy(rint(s, SIZE));
  const near = wellSquares(s).filter((i) => Math.abs(xy(i)[0] - cx) <= 22 && Math.abs(xy(i)[1] - cy) <= 6);
  return near.length ? pick(s, near) : null;
}

const WEATHER = {
  [DESERT]: 'Sandstorm', [PLAINS]: 'Tornado', [BRUSH]: 'Wildfire', [ICE]: 'Ice storm', [LAKE]: 'Waterspout', [COAST]: 'Tidal wave', [FOREST]: 'Wildfire',
  [MOUNTAIN]: 'Earthquake', [JUNGLE]: 'Flood', [SWAMP]: 'Flood', [OCEAN]: 'Storm at sea', [ARCTIC]: 'Iceberg', [CITY]: 'Tornado',
};

function disaster(s) {
  const i = unluckyWell(s);
  if (i === null) {
    const spot = rint(s, SIZE);
    return page(s, 'Tornado!', s.sites[spot].status === 'well' ? strikeWell(s, spot) : `It touched down at ${where(spot)} and hit nothing but a mailbox.`, { squares: [spot], scene: 'storm' });
  }
  const [x, y] = xy(i);
  if (x >= 39 && y >= 22) return hurricane(s);
  const player = s.sites[i].player;
  return page(s, `${WEATHER[s.terrain[i]]}!`, strikeWell(s, i), { player, squares: [i], scene: s.terrain[i] === BRUSH || s.terrain[i] === FOREST ? 'fire' : s.terrain[i] === MOUNTAIN ? 'quake' : 'storm' });
}

function hurricane(s) {
  const storm = `Hurricane ${pick(s, STORMS)}`, path = [], text = [];
  let x = 40 + rint(s, 10), y = H - 1;
  for (let step = 10 + rint(s, 15); step >= 0 && x >= 0 && y >= 0; step--) {
    const i = at(x, y);
    path.push(i);
    if (s.sites[i].status === 'well') text.push(strikeWell(s, i));
    const way = rint(s, 3);
    if (way !== 1) x--;
    if (way !== 0) y--;
  }
  page(s, `${storm} comes ashore`, [`${storm} arrived at ${where(path[0])} and blew itself out at ${where(path.at(-1))}.`, ...(text.length ? text : ['No wells were hit.'])], { squares: path, scene: 'hurricane' });
}

const CREWS = [
  { id: 'expert', label: 'Call the best crew in the country', win: 0.95, base: 5000, perTurn: 75_000 },
  { id: 'decent', label: 'Call a decent local crew', win: 0.63, base: 2000, perTurn: 35_000 },
  { id: 'cheap', label: 'Call a man with a bucket', win: 0.22, base: 1000, perTurn: 5000 },
];

function accident(s, kind) {
  const i = unluckyWell(s);
  if (i === null) return page(s, 'A safe week in the oil fields', 'No accidents to report. Well done, everyone.');
  const player = s.sites[i].player, blowout = kind === 'blowout';
  return page(s, blowout ? 'Blowout!' : 'Well on fire!', [`${blowout ? 'Oil is spraying out of' : 'Flames are pouring from'} ${name(s, player)}'s well at ${where(i)}.`, 'What do you want to do?'], {
    id: 'accident', kind, scene: kind, player, squares: [i],
    choices: [...CREWS.map((c) => ({ id: c.id, label: c.label, hint: `Works ${percent(c.win)} of the time, ${upToText(s, c.base, c.perTurn)}` })),
      { id: 'self', label: 'Do it yourself', hint: 'Free, and anyone\'s guess' }, { id: 'ignore', label: 'Leave it', hint: 'You lose the well, and people will talk' }],
  });
}

function answerAccident(s, choice, { kind, player, squares }) {
  const i = squares[0], t = s.terrain[i], crew = CREWS.find((c) => c.id === choice);
  const win = crew ? crew.win : choice === 'self' ? rnd(s) : 0;
  const cost = crew ? upTo(s, crew.base, crew.perTurn) : 0;
  const saved = rnd(s) < win, blowout = kind === 'blowout';
  const text = [];
  pay(s.players[player], cost);
  if (saved) text.push(blowout ? 'The well is capped and running again.' : 'The fire is out and the well is saved.');
  else {
    const gusher = s.sites[i].wells > 1, all = gusher && rnd(s) > 0.9;
    loseWell(s, i, all);
    text.push(gusher && !all ? 'Half of the gusher is lost. The other half still runs.' : 'The well is lost.');
  }
  if (cost) text.push(`The crew charged ${usd(cost)}.`);
  if (choice === 'ignore' || (blowout && !saved && t === ICE)) s.records[player] = 'pollution';
  const wet = [LAKE, COAST, SWAMP, OCEAN, ARCTIC].includes(t);
  const spill = blowout && wet && (!saved || rnd(s) < 0.5);
  page(s, saved ? 'Saved!' : 'Too late', text, { player, squares, again: spill ? null : kind });
  if (spill) slick(s, player, i, text);
}

function slick(s, player, i, before) {
  const sea = [OCEAN, ARCTIC].includes(s.terrain[i]);
  const cost = sea ? upTo(s, 500_000, 125_000) : upTo(s, 5000, 25_000);
  page(s, sea ? 'A huge oil slick' : 'An oil slick', [...before, `Oil has spread across the water around ${where(i)}.`], {
    id: 'slick', scene: 'slick', player, squares: [i], sea, cost,
    choices: [{ id: 'clean', label: 'Clean it up', hint: `Costs ${usd(cost)}` }, { id: 'ignore', label: 'Look the other way', hint: 'Free, but you will probably be hauled to court' }],
  });
}

function answerSlick(s, choice, { player, squares, cost, sea }) {
  if (choice === 'clean') {
    pay(s.players[player], cost);
    return page(s, 'Clean again', 'The water is clear and the ducks are back.', { player, squares });
  }
  s.records[player] = 'pollution';
  if (rnd(s) > (sea ? 0.97 : 0.95)) return page(s, 'Nobody noticed', 'The tide carried it off. You were lucky.', { player, squares });
  return rnd(s) < 0.5 ? lawsuit(s, player) : investigation(s, player);
}

// --------------------------------------------------- bills and paperwork

function maintenance(s) {
  const each = upTo(s, 5000, 10_000), none = 2000 + 1000 * s.turn;
  const all = rnd(s) <= 0.55, one = anyone(s), text = [`The yearly service costs ${usd(each)} per well.`];
  s.players.forEach((player, p) => {
    if (!all && p !== one) return;
    const wells = wellsByTerrain(s, p).reduce((a, b) => a + b, 0), cost = wells ? Math.round(wells * each * upkeepShare(player)) : none;
    pay(player, cost);
    text.push(wells ? `${player.name} pays ${usd(cost)} for ${wells} well${wells > 1 ? 's' : ''}.` : `${player.name} has no wells, and pays ${usd(cost)} for the visit.`);
  });
  page(s, 'Maintenance bills are in', text, { player: all ? null : one });
}

function inspection(s) {
  const p = anyone(s);
  if (rnd(s) > 0.9) return page(s, 'A medal for safety', `${name(s, p)} has the cleanest rigs in the country, says President ${s.president}. There is a small plaque.`, { player: p });
  const cost = upTo(s, 1000, 500_000);
  return page(s, 'Failed the safety check', [`Inspectors found loose bolts, bare wires and a goat on ${name(s, p)}'s rigs.`, `Putting it right costs ${usd(cost)}.`], {
    id: 'inspection', player: p, cost,
    choices: [{ id: 'fix', label: 'Fix everything', hint: usd(cost) }, { id: 'fake', label: 'Fake the paperwork', hint: 'Free, but it goes on your record' },
      { id: 'bribe', label: 'Bribe the inspector', hint: `Up to ${usd(11_000 * s.turn)}, and it might not work` }, { id: 'ignore', label: 'Ignore the report', hint: 'Free, but it goes on your record' }],
  });
}

function answerInspection(s, choice, { player, cost }) {
  const p = s.players[player], more = { player };
  if (choice === 'fix') { pay(p, cost); return page(s, 'All shipshape', 'Every bolt is tight. The goat has been rehomed.', more); }
  if (choice === 'bribe') {
    const bribe = (rint(s, 5000) + 6000) * s.turn;
    pay(p, bribe);
    s.records[player] = 'bribery';
    if (rnd(s) <= 0.85) return page(s, 'The report has vanished', `The inspector took ${usd(bribe)} and remembers nothing.`, more);
    pay(p, cost);
    return page(s, 'The inspector ran off', `The inspector took your ${usd(bribe)} and left town. You still had to pay ${usd(cost)} for the repairs.`, more);
  }
  s.records[player] = rnd(s) > (choice === 'fake' ? 0.7 : 0.8) ? 'cover' : choice === 'fake' ? 'fraud' : 'rules';
  return page(s, choice === 'fake' ? 'Looks fine on paper' : 'Report filed under "later"', 'For now, nobody asks any questions.', more);
}

// ------------------------------------------------------ company dilemmas

const YES_NO = (yes, yesHint, no, noHint) => [{ id: 'yes', label: yes, hint: yesHint }, { id: 'no', label: no, hint: noHint }];

function dilemma(s) {
  const p = anyone(s), small = upTo(s, 5000, 20_000), big = upTo(s, 50_000, 100_000), rate = Math.min(0.75, Math.round((s.interest + 0.1 + rnd(s) * 0.1) * 100) / 100);
  const who = name(s, p);
  const stories = {
    smuggle: ['A quiet word at the docks', `A minister from ${pick(s, COUNTRIES)} offers ${who} ${usd(small)} for some oil, with no receipts.`, YES_NO('Take the money', usd(small), 'Walk away', 'Nothing happens')],
    strike: ['Your crew is unhappy', `${who}'s workers want ${usd(big)} in back pay, or they will walk out.`, YES_NO('Pay them', usd(big), 'Let them strike', 'You miss your next turn')],
    tax: ['A tax just for you', `The state wants a special tax from ${who}: ${usd(small)}. It can't quite say why.`, YES_NO('Pay it', usd(small), 'Refuse', 'Free, but risky')],
    merger: ['A small company for sale', `${who} can buy a small rival for ${usd(small)}. That would add ${usd(big)} to the company's value, and break competition law.`, YES_NO('Buy it', usd(small), 'Leave it', 'Nothing happens')],
    mistake: ['The bank made a mistake', `${usd(small)} has landed in ${who}'s account by accident. An official is asking around.`, YES_NO('Keep it', usd(small), 'Give it back', 'Nothing happens')],
    records: ['The keys to the archive', `${who} has a chance to wipe every company's record clean.`, YES_NO('Wipe them all', 'Everyone\'s record is cleared', 'Better not', 'Nothing happens')],
    rates: ['Lunch with the central bank', `${who} could talk the bank into raising interest from ${percent(s.interest)} to ${percent(rate)}.`, YES_NO('Raise it', 'Hurts everyone in debt', 'Leave it', 'Nothing happens')],
    waste: ['Barrels of something nasty', `${who} has dangerous waste to get rid of. Doing it properly costs ${usd(big)}.`, YES_NO('Do it properly', usd(big), 'Bury it at night', 'Free, but it goes on your record')],
  };
  const story = pick(s, [...Object.keys(stories), 'waste']);
  const [title, text, choices] = stories[story];
  page(s, title, text, { id: 'dilemma', story, player: p, small, big, rate, choices });
}

function answerDilemma(s, choice, { story, player, small, big, rate }) {
  const p = s.players[player], yes = choice === 'yes';
  const mark = (kind) => { s.records[player] = kind; };
  const miss = (chance) => (rnd(s) < chance ? (s.skip[player] = true) : false);
  let title = 'Nothing more was said', text = 'The matter is closed.';
  if (story === 'smuggle' && yes) { receive(p, small); mark('rules'); [title, text] = ['A deal is a deal', `${usd(small)} arrived in a fruit crate.`]; }
  if (story === 'strike') {
    if (yes) { pay(p, big); [title, text] = ['Back to work', 'The crew is happy, and there is cake.']; } else { s.skip[player] = true; [title, text] = ['The strike is on', `${p.name} can't survey or drill next turn.`]; }
  }
  if (story === 'tax') {
    if (yes) { pay(p, small); [title, text] = ['Paid in full', 'The state sent a thank-you card.']; } else {
      mark('tax');
      [title, text] = miss(0.25) ? ['The tax office is not amused', `${p.name} is tied up with auditors and misses the next turn.`] : ['You refused', 'The tax office wrote your name down.'];
    }
  }
  if (story === 'merger' && yes) {
    pay(p, small); p.intrinsic += big; mark('trust');
    [title, text] = ['One rival fewer', `${p.name} is worth ${usd(big)} more.`];
    if (miss(0.2)) text += ' But lawyers are swarming all over it, and the company misses its next turn.';
  }
  if (story === 'mistake' && yes) { receive(p, small); mark(rnd(s) > 0.7 ? 'cover' : 'fraud'); [title, text] = ['Finders keepers', `${p.name} is ${usd(small)} richer.`]; }
  if (story === 'records' && yes) { s.records.fill(null); if (rnd(s) > 0.66) mark('cover'); [title, text] = ['A fire in the archive', 'Sadly, every company\'s file was lost.']; }
  if (story === 'rates' && yes) { s.interest = rate; if (rnd(s) > 0.8) mark('rules'); [title, text] = [`Interest rate now ${percent(rate)}`, 'It was a very good lunch.']; }
  if (story === 'waste') {
    if (yes) { pay(p, big); [title, text] = ['Properly disposed of', 'The barrels are somebody else\'s problem now.']; } else { mark(rnd(s) > 0.5 ? 'pollution' : 'rules'); [title, text] = ['Buried', 'The grass there has gone a funny color.']; }
  }
  page(s, title, text, { player });
}

// ----------------------------------------------------- the law, and money

/** A company with something on its record, or if there is none, anyone at all. */
function suspect(s) {
  const guilty = s.players.map((_, p) => p).filter((p) => s.records[p]);
  if (guilty.length) return pick(s, guilty);
  const p = anyone(s);
  s.records[p] = pick(s, Object.keys(MARKS));
  return p;
}

function investigation(s, forced = null) {
  if (forced === null && s.underInvestigation !== null) {
    const p = s.underInvestigation;
    s.underInvestigation = null;
    s.records[p] = null;
    if (rnd(s) > 0.46) return page(s, 'Case closed', `Investigators found nothing they could prove against ${name(s, p)}. No charges.`, { player: p });
    const fine = upTo(s, 100_000, 100_000);
    return trial(s, { player: p, amount: fine, criminal: true }, 'Charged!', [`${name(s, p)} is going to court. The penalty could be a fine of ${usd(fine)}, a missed turn, or both.`]);
  }
  const p = forced ?? suspect(s);
  s.underInvestigation = p;
  s.skip[p] = true;
  return page(s, `${name(s, p)} under investigation`, [`The government is looking into ${MARKS[s.records[p]]}.`, `${name(s, p)} can't survey or drill next turn. The findings will come out later.`], { player: p });
}

function lawsuit(s, forced = null) {
  const p = forced ?? suspect(s), amount = Math.floor(upTo(s, 5000, 99_000) * (rnd(s) + 0.75));
  trial(s, { player: p, amount, criminal: false }, `${name(s, p)} is being sued`, [`The claim is for ${MARKS[s.records[p]]}, and it comes to ${usd(amount)}.`]);
}

const LAWYERS = [
  { id: 'top', label: 'Hire a famous lawyer', win: 0.93, base: 50_000, perTurn: 75_000 },
  { id: 'good', label: 'Hire a good lawyer', win: 0.66, base: 20_000, perTurn: 35_000 },
  { id: 'cheap', label: 'Hire a cheap lawyer', win: 0.33, base: 1000, perTurn: 5000 },
  { id: 'free', label: 'Take the free lawyer', win: 0.22, base: 0, perTurn: 0 },
];

function trial(s, facts, title, text) {
  page(s, title, [...text, 'How will you defend yourself?'], {
    id: 'trial', ...facts,
    choices: [...LAWYERS.map((l) => ({ id: l.id, label: l.label, hint: `Wins ${percent(l.win)} of the time, ${l.base ? upToText(s, l.base, l.perTurn) : 'free'}` })),
      { id: 'self', label: 'Defend yourself', hint: 'Free, and anyone\'s guess' },
      { id: 'bribe', label: 'Bribe the judge', hint: `Up to ${usd(5000 + 10_000 * s.turn)}. Usually works, but goes on your record` },
      { id: 'boss', label: 'Let "a friend" sort it out', hint: 'The case goes away. The friend doesn\'t' }],
  });
}

function answerTrial(s, choice, { player, amount, criminal }) {
  const p = s.players[player], more = { player }, facts = { player, amount, criminal };
  let win = 0, note = [];
  if (choice === 'boss') {
    s.records[player] = 'crime';
    page(s, 'It has been taken care of', 'Nobody seems to remember the case. The judge has gone fishing.', more);
    if (rnd(s) > 0.4) s.newsQueue.unshift('investigation');
    return;
  }
  if (choice === 'bribe') {
    const bribe = upTo(s, 5000, 10_000);
    pay(p, bribe);
    s.records[player] = rnd(s) > 0.57 ? 'cover' : 'bribery';
    if (rnd(s) <= 0.8) {
      page(s, 'Case dismissed', `The judge has a new boat, worth about ${usd(bribe)}.`, more);
      if (rnd(s) > 0.83) s.newsQueue.unshift('investigation');
      return;
    }
    if (rnd(s) > 0.7) return void trial(s, facts, 'The judge kept the money', [`The judge took your ${usd(bribe)}, and the trial goes on.`]);
    note = [`The judge took your ${usd(bribe)} and told everyone.`];
  } else {
    const lawyer = LAWYERS.find((l) => l.id === choice), fee = lawyer?.base ? upTo(s, lawyer.base, lawyer.perTurn) : 0;
    win = lawyer ? lawyer.win : rnd(s);
    pay(p, fee);
    if (fee) note = [`Your lawyer charged ${usd(fee)}.`];
  }
  if (rnd(s) < win) {
    if (rnd(s) > 0.9) {
      const deal = Math.floor(amount * rnd(s) * rnd(s));
      pay(p, deal);
      s.records[player] = null;
      return void page(s, 'Settled out of court', [`${p.name} paid ${usd(deal)} to end it.`, ...note], more);
    }
    if (rnd(s) > 0.95) return void trial(s, facts, 'Mistrial!', ['Half the jury fell asleep. The case starts again.', ...note]);
    s.records[player] = null;
    return void page(s, 'Not guilty', [`${p.name} walks free.`, ...note], more);
  }
  s.records[player] = null;
  const text = [];
  let fine = true, miss = false;
  if (criminal) { fine = rnd(s) > 0.3; miss = !fine || rnd(s) < 0.5; }
  if (fine) { pay(p, amount); text.push(`${p.name} must pay ${usd(amount)}.`); }
  if (miss) { s.skip[player] = true; text.push(`${p.name} can't survey or drill next turn.`); }
  page(s, 'Guilty!', [...text, ...note], more);
}

function redistribution(s) {
  const sum = rint(s, 1_000_000) + s.turn * 50_000, rich = best(s);
  const poor = s.players.reduce((low, p, i) => (netWorth(p) < netWorth(s.players[low]) ? i : low), 0);
  const move = (from, to) => { if (from !== to) { pay(s.players[from], sum); receive(s.players[to], sum); } };
  const text = pick(s, [
    () => { s.players.forEach((_, p) => move(rich, p)); return `${name(s, rich)}, the richest company, must give every other company ${usd(sum)}.`; },
    () => { move(rich, poor); return `${name(s, rich)}, the richest company, must give ${usd(sum)} to ${name(s, poor)}, the poorest.`; },
    () => { s.players.forEach((_, p) => move(p, poor)); return `Every company must give ${usd(sum)} to ${name(s, poor)}, the poorest.`; },
  ])();
  page(s, 'Share the wealth', [`President ${s.president} has a plan to make things fairer.`, text]);
}

const EVENTS = {
  election, freeParcel, seepage, windfall, interest, prices, embargo, glut, costs, congress, disaster, maintenance, inspection, dilemma,
  investigation: (s) => investigation(s), lawsuit: (s) => lawsuit(s), redistribution,
  fire: (s) => accident(s, 'fire'), blowout: (s) => accident(s, 'blowout'),
};
export const EVENT_NAMES = Object.keys(EVENTS);
/** Runs one named event straight away. For tests. */
export const runEvent = (s, id) => { s.phase = 'news'; s.newsQueue = []; EVENTS[id](s); };

const ANSWERS = { accident: answerAccident, slick: answerSlick, inspection: answerInspection, dilemma: answerDilemma, trial: answerTrial };
