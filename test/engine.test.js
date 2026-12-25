import test from 'node:test';
import assert from 'node:assert/strict';
import * as g from '../src/engine/game.js';
import { SIZE, neighbours4, at } from '../src/engine/map.js';
import { TERRAIN, CITY, ICE, PLAINS } from '../src/engine/terrain.js';
import { rint } from '../src/engine/rng.js';

const game = (more = {}) => g.newGame({ names: ['Ada', 'Ben', 'Cy'], mode: 'timed', turns: 15, seed: 7, ...more });

function toField(s) {
  while (s.phase === 'auction') {
    if (s.auction.stage === 'offer') g.openAuction(s);
    if (s.auction.stage === 'bidding') g.auctionTick(s);
    else g.leaveAuction(s);
  }
}
const openSquares = (s) => s.sites.map((_, i) => i).filter((i) => !g.blocked(s, i));

function playTurn(s) {
  toField(s);
  while (s.phase === 'field') {
    const spots = openSquares(s);
    if (spots.length) {
      const i = spots[rint(s, spots.length)];
      g.survey(s, i);
      g.startDrill(s, i, g.siteSheet(s, i).maxDepth);
    }
    g.endGo(s);
  }
  g.leaveReport(s);
  while (s.phase === 'dry') {
    if (s.dryQueue.length) g.chooseDry(s, g.dryChoices(s, s.dryQueue[0])[0]);
    else g.nextTurn(s);
  }
}

test('maps hold every terrain, and parcels are joined up', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const s = game({ seed });
    const count = new Array(14).fill(0);
    s.terrain.forEach((t) => count[t]++);
    assert.equal(count.reduce((a, b) => a + b), SIZE);
    TERRAIN.forEach((t, n) => { if (t) assert.ok(count[n] >= 15, `seed ${seed}: only ${count[n]} ${t.name}`); });
    const seen = new Set();
    let pieces = 0;
    for (let i = 0; i < SIZE; i++) {
      if (seen.has(i)) continue;
      pieces++;
      const todo = [i];
      seen.add(i);
      while (todo.length) {
        for (const n of neighbours4(todo.pop())) {
          if (!seen.has(n) && s.parcel[n] === s.parcel[i]) { seen.add(n); todo.push(n); }
        }
      }
    }
    assert.equal(pieces, s.owners.length);
  }
});

test('everyone starts with $1.5 million and four parcels', () => {
  const s = game();
  s.players.forEach((p, n) => {
    assert.equal(p.cash, 1_500_000);
    assert.equal(s.owners.filter((o) => o === n).length, 4);
  });
});

test('the same seed plays out the same way, also after a save', () => {
  const a = game();
  playTurn(a);
  const b = JSON.parse(JSON.stringify(a));
  playTurn(a);
  playTurn(b);
  assert.deepEqual(a, b);
});

test('bids: limits, payment and ownership', () => {
  const s = game();
  g.offerParcel(s);
  g.openAuction(s);
  const { price, parcel, seller } = s.auction;
  const p = seller === 0 ? 1 : 0;
  assert.match(g.placeBid(s, p, price), /at least/);
  assert.match(g.placeBid(s, p, price + 1_000_001), /at most/);
  assert.match(g.placeBid(s, p, NaN), /at least/);
  s.rivals.forEach((r) => { r.reluctance = 1; });
  assert.equal(g.placeBid(s, p, price + 5000), null);
  while (s.auction.stage === 'bidding') g.auctionTick(s);
  assert.equal(s.owners[parcel], p);
  assert.equal(s.players[p].cash, 1_500_000 - price - 5000);
});

test('rivals stop bidding once the auctioneer calls going', () => {
  const s = game();
  g.offerParcel(s);
  g.openAuction(s);
  s.rivals.forEach((r) => { r.reluctance = 0; });
  while (s.auction.patience <= 20) g.auctionTick(s);
  const p = s.auction.seller === 0 ? 1 : 0;
  g.auctionTick(s);
  assert.equal(g.placeBid(s, p, s.auction.price + 1000), null);
  assert.equal(s.auction.calls, 0);
  while (s.auction.stage === 'bidding') g.auctionTick(s);
  assert.equal(s.auction.bidder, p);
});

test('selling land pays the owner', () => {
  const s = game();
  const parcel = s.owners.indexOf(1);
  s.auction = { stage: 'offer', square: s.parcel.indexOf(parcel), parcel, seller: 1 };
  g.openAuction(s);
  s.rivals.forEach((r) => { r.reluctance = 1; });
  assert.match(g.placeBid(s, 1, s.auction.price + 1000), /own land/);
  const bid = s.auction.price + 9000;
  g.placeBid(s, 2, bid);
  while (s.auction.stage === 'bidding') g.auctionTick(s);
  assert.equal(s.players[1].cash, 1_500_000 + bid);
  assert.equal(s.owners[parcel], 2);
});

test('you can only drill your own open land', () => {
  const s = game();
  toField(s);
  const other = s.parcel.indexOf(s.owners.indexOf(1));
  assert.match(g.blocked(s, other), /own land/);
  g.startDrill(s, other, 5000);
  assert.equal(s.drill, null);
  s.terrain[openSquares(s)[0]] = CITY;
  assert.equal(openSquares(s).some((i) => s.terrain[i] === CITY), false);
});

test('nearby wells raise the chance of oil', () => {
  const s = game();
  const rate = (wells) => {
    let hits = 0;
    for (let n = 0; n < 4000; n++) {
      toField(s);
      Object.assign(s, { phase: 'field', current: 0, drill: null });
      const i = at(20, 20);
      s.owners[s.parcel[i]] = 0;
      s.terrain[i] = PLAINS;
      s.sites[i] = { status: 'new', wells: 0, player: null, survey: null, sheet: null };
      s.sites[i + 1] = { status: wells ? 'well' : 'new', wells, player: 1, survey: null, sheet: null };
      g.startDrill(s, i, g.siteSheet(s, i).maxDepth);
      if (s.drill.stage === 'strike') hits++;
    }
    return hits / 4000;
  };
  // Average of 0.84 x random + 0.05, then + 1/7 and + 2^1.33/7.
  assert.ok(Math.abs(rate(0) - 0.47) < 0.03);
  assert.ok(Math.abs(rate(1) - 0.61) < 0.03);
  assert.ok(Math.abs(rate(2) - 0.79) < 0.05);
});

test('surveys stay close to the real chance', () => {
  const s = game();
  toField(s);
  for (const i of openSquares(s)) {
    const { base } = g.siteSheet(s, i);
    const reading = g.survey(s, i);
    assert.ok(Math.abs(reading / 100 - Math.min(0.96, base + 0.05)) <= 0.161);
  }
});

test('stopping early leaves a dry hole, going deeper costs more', () => {
  const s = game();
  toField(s);
  const i = openSquares(s).find((n) => s.terrain[n] !== ICE);
  g.siteSheet(s, i).luck = 1; // no oil
  g.startDrill(s, i, 1000);
  const { rig, perFoot } = s.sites[i].sheet;
  assert.equal(s.drill.stage, 'waiting');
  assert.equal(s.drill.spent, rig + 1000 * perFoot);
  const rate = s.drill.perFoot;
  g.drillDeeper(s, 3000);
  assert.equal(s.drill.spent, rig + 1000 * perFoot + 2000 * rate);
  assert.ok(s.drill.perFoot > rate);
  g.endGo(s);
  assert.equal(s.current, 0, 'a go cannot end with the drill still running');
  g.stopDrill(s);
  assert.equal(s.sites[i].status, 'dry');
  g.endGo(s);
  assert.equal(s.current, 1);
});

test('oil lies below 19,000 ft in ice and below the sea floor at sea', () => {
  for (const t of [ICE, 11, 12]) {
    const s = game();
    for (let n = 0; n < 200; n++) {
      Object.assign(s, { phase: 'field', current: 0, drill: null });
      const i = n;
      s.owners[s.parcel[i]] = 0;
      s.terrain[i] = t;
      g.siteSheet(s, i).luck = 0;
      g.startDrill(s, i, 25_000);
      assert.equal(s.drill.stage, 'strike');
      assert.ok(s.drill.depth > (t === ICE ? 19_000 : s.sites[i].sheet.seaFloor));
      assert.ok(s.drill.depth <= 25_000);
    }
  }
});

test('interest is only charged when royalties leave a debt', () => {
  const s = game();
  s.phase = 'field';
  s.players[0].cash = -1_000_000;
  while (s.phase === 'field') g.endGo(s);
  assert.equal(s.report[0].interest, 100_000);
  assert.equal(s.players[0].cash, -1_100_000);
  assert.equal(s.report[1].interest, 0);
});

test('a goal game ends when someone passes the goal', () => {
  const s = game({ mode: 'goal', goal: 5_000_000, turns: undefined });
  toField(s);
  s.players[2].intrinsic = 6_000_000;
  while (s.phase === 'field') g.endGo(s);
  g.leaveReport(s);
  assert.equal(s.phase, 'over');
  assert.equal(s.winner.player, 2);
});

test('solo: running out of time is a loss', () => {
  const s = g.newGame({ names: ['A', 'B'], mode: 'solo', turns: 6, skill: 9, seed: 3 });
  assert.equal(s.goal % 1_000_000, 0);
  s.turn = 6;
  toField(s);
  while (s.phase === 'field') g.endGo(s);
  assert.equal(s.winner.player, null);
});

test('a gusher loses one well at a time', () => {
  const s = game();
  const i = at(10, 10);
  s.sites[i] = { status: 'well', wells: 2, player: 0, survey: null, sheet: null };
  s.sites[i + 5] = { status: 'well', wells: 1, player: 0, survey: null, sheet: null };
  s.terrain[i] = s.terrain[i + 5] = PLAINS;
  s.phase = 'dry';
  s.dryQueue = [{ player: 0, terrain: PLAINS }];
  assert.equal(g.chooseDry(s, i + 1), false);
  assert.equal(g.chooseDry(s, i), true);
  assert.equal(s.sites[i].status, 'well');
  assert.equal(s.sites[i].wells, 1);
});

test('whole games finish for 1 to 8 companies without bad numbers', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const n = (seed % 8) + 1;
    const solo = n === 1;
    const names = Array.from({ length: solo ? 2 : n }, (_, k) => `P${k + 1}`);
    const s = g.newGame({ names, mode: solo ? 'solo' : 'timed', turns: 20, skill: 3, seed, quick: seed % 3 === 0, citiesOpen: seed % 2 === 0 });
    for (let k = 0; k < 40 && s.phase !== 'over'; k++) playTurn(s);
    assert.equal(s.phase, 'over');
    s.players.forEach((p) => { assert.ok(Number.isInteger(p.cash)); assert.ok(Number.isInteger(p.intrinsic)); });
  }
});
