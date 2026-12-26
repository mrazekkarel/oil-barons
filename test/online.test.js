import test from 'node:test';
import assert from 'node:assert/strict';
import * as g from '../src/engine/game.js';
import * as n from '../src/engine/events.js';
import { rint } from '../src/engine/rng.js';
import { Room } from '../src/online/room.js';
import { onMove, pageTurn } from '../src/engine/moves.js';
import { publicView, Differ, applyPatch } from '../src/online/view.js';
import { openSquares } from './helpers.js';

const NAMES = ['Ada', 'Ben', 'Cy'];
function table(options = {}, names = NAMES) {
  const room = new Room({ mode: 'timed', turns: 6, ...options });
  names.forEach((name) => assert.equal(typeof room.join(`token-${name}`, name), 'object'));
  room.start(7);
  return room;
}
const act = (room, by, type, more = {}) => room.act(by, { type, step: room.step, ...more });
const everyone = (room, type, more) => room.seats.forEach((_, p) => act(room, p, type, more));

/** Plays one step the way the players would, only through act() and tick(). */
function step(room, luck) {
  const { s } = room, mover = onMove(s), pick = (list) => list[rint(luck, list.length)];
  if (room.delay() !== null) return room.tick();
  if (pageTurn(s)) return everyone(room, 'ready');
  if (mover === null) return act(room, rint(luck, room.seats.length), 'vote', { choice: 'start' });
  if (s.phase === 'auction') return act(room, mover, 'sell', { yes: true });
  if (s.phase === 'dry') return act(room, mover, 'dry', { i: g.dryChoices(s, s.dryQueue[0])[0] });
  if (s.phase === 'news') return s.news.choices ? act(room, mover, 'answer', { k: rint(luck, s.news.choices.length) }) : act(room, mover, 'pick', { i: s.sites.findIndex((_, i) => n.canSeep(s, mover, i)) });
  if (s.drill?.stage === 'waiting') return act(room, mover, 'stop');
  const spots = s.drill ? [] : openSquares(s);
  if (!spots.length) return act(room, mover, 'endGo');
  const i = pick(spots);
  act(room, mover, 'open', { i });
  act(room, mover, 'survey', { i });
  return act(room, mover, 'drill', { i, depth: 9000 });
}

test('whole online games can be played, and every player always sees what the host has', () => {
  for (const options of [{}, { style: 'reality', secret: true }, { style: 'gamble' }, { style: 'custom', custom: { terrain: 'scramble' } }]) {
    const room = table(options), differ = new Differ(), luck = { rng: 5 };
    let copy = null, steps = 0;
    while (room.s.phase !== 'over') {
      assert.ok(++steps < 20_000, `stuck in ${room.s.phase}`);
      step(room, luck);
      if (steps % 5 && room.s.phase !== 'over') continue;
      const view = publicView(room.s);
      copy = applyPatch(copy, JSON.parse(JSON.stringify(differ.next(view))));
      assert.deepEqual(copy, JSON.parse(JSON.stringify(view)));
    }
  }
});

test('players are never sent the secrets of the game', () => {
  const room = table({ style: 'gamble', secret: true, mode: 'goal', goal: 5e6 });
  const s = room.s;
  while (s.phase === 'auction') step(room, { rng: 1 });
  const i = openSquares(s)[0];
  act(room, s.current, 'open', { i });
  act(room, s.current, 'drill', { i, depth: 1 });
  const text = JSON.stringify(publicView(s));
  for (const key of ['rng', 'oil', 'base', 'luck', 'depthLuck', 'valueLuck', 'reluctance', 'limit', 'patience', 'newsQueue']) assert.ok(!text.includes(`"${key}":`), key);
  const view = publicView(s);
  assert.deepEqual([view.goal, view.factors, view.payoff, view.surveyError], [true, null, null, null]);
  const pools = publicView(table({ style: 'reality' }).s).pools;
  assert.equal(pools, true);
});

test('only the company whose go it is can move', () => {
  const room = table();
  while (room.s.phase !== 'field') step(room, { rng: 1 });
  const { s } = room, i = openSquares(s)[0], before = JSON.stringify(s);
  assert.match(act(room, 1, 'survey', { i }), /your move/);
  assert.match(act(room, 1, 'endGo'), /your move/);
  assert.match(act(room, 2, 'drill', { i, depth: 5000 }), /your move/);
  assert.equal(JSON.stringify(s), before);
  act(room, 0, 'survey', { i });
  assert.equal(s.sites[i].status, 'surveyed');
});

test('nonsense from another computer changes nothing', () => {
  const room = table();
  while (room.s.phase !== 'field') step(room, { rng: 1 });
  const i = openSquares(room.s)[0], before = JSON.stringify(room.s);
  for (const cmd of [null, 5, 'x', {}, { type: 'constructor' }, { type: '__proto__' }]) room.act(0, cmd);
  for (const bad of [-1, 2000, 1.5, 'length', null, '__proto__']) for (const type of ['open', 'survey', 'drill']) act(room, 0, type, { i: bad, depth: 5000 });
  for (const depth of [NaN, 'deep', null, Infinity]) act(room, 0, 'drill', { i, depth });
  room.act(9, { type: 'endGo', step: room.step });
  assert.equal(JSON.stringify(room.s), before);
});

test('a page turns when everyone here is ready, and a late click does not turn the next one', () => {
  const room = table();
  while (room.s.phase !== 'report') step(room, { rng: 1 });
  const old = room.step;
  act(room, 0, 'ready');
  act(room, 1, 'ready');
  assert.equal(room.s.phase, 'report');
  room.leave(room.seats[2]); // the last one we waited for is gone
  assert.notEqual(room.s.phase, 'report');
  const phase = room.s.phase, now = room.step;
  assert.ok(now > old);
  room.act(0, { type: 'ready', step: old });
  assert.deepEqual([room.votes, room.s.phase], [{}, phase]);
});

test('anyone can start an auction, but skipping it takes a majority of everyone', () => {
  const room = table();
  room.s.auction = { stage: 'offer', square: 1000, parcel: room.s.parcel[1000], seller: null };
  act(room, 0, 'vote', { choice: 'skip' });
  act(room, 1, 'vote', { choice: 'skip' });
  assert.equal(room.s.phase, 'auction');
  act(room, 2, 'vote', { choice: 'other' });
  assert.equal(room.s.phase, 'field');
  const again = table();
  again.s.auction = { stage: 'offer', square: 1000, parcel: again.s.parcel[1000], seller: null };
  act(again, 2, 'vote', { choice: 'start' });
  assert.equal(again.s.auction.stage, 'bidding');
});

test('the clock stops for a raised hand, but not forever', () => {
  const room = table();
  room.s.auction = { stage: 'offer', square: 1000, parcel: room.s.parcel[1000], seller: null };
  g.openAuction(room.s);
  act(room, 1, 'hand');
  act(room, 2, 'hand');
  assert.equal(room.hand.player, 1);
  assert.ok(room.delay() > 15_000);
  assert.match(act(room, 2, 'bid', { amount: room.s.auction.price + 5000 }), /ran out/);
  assert.match(act(room, 1, 'bid', { amount: 1 }), /at least/);
  assert.match(act(room, 1, 'bid', { amount: '9' }), /at least/);
  assert.equal(act(room, 1, 'bid', { amount: room.s.auction.price + 5000 }), null);
  assert.deepEqual([room.s.auction.bidder, room.hand], [1, null]);
  act(room, 2, 'hand');
  room.tick(); // time is up
  assert.equal(room.hand, null);
  assert.equal(room.s.auction.bidder, 1);
});

test('a land deal needs a yes from the other side', () => {
  const room = table(), { s } = room, parcel = s.owners.indexOf(1);
  s.auction = { stage: 'none' };
  const deal = { from: 1, to: 0, parcel, price: 1000 };
  assert.match(act(room, 2, 'deal', deal), /your own/);
  assert.match(act(room, 0, 'deal', { ...deal, price: 9e9 }), /cash/);
  assert.equal(act(room, 0, 'deal', deal), null);
  const [{ id }] = room.deals;
  act(room, 0, 'answerDeal', { id, yes: true });
  assert.match(act(room, 2, 'answerDeal', { id, yes: true }), /gone/);
  assert.equal(s.owners[parcel], 1);
  act(room, 1, 'answerDeal', { id, yes: true });
  assert.equal(s.owners[parcel], 0);
  assert.equal(s.players[1].cash, g.START_CASH + 1000);
});

test('the host plays for someone who is gone, until they are back', () => {
  const room = table();
  while (room.s.phase !== 'field') step(room, { rng: 1 });
  act(room, 0, 'endGo');
  assert.equal(room.s.current, 1);
  assert.match(act(room, 0, 'endGo'), /your move/);
  room.leave(room.seats[1]);
  assert.match(act(room, 2, 'endGo'), /your move/);
  assert.equal(room.join('token-Ben', 'x'), room.seats[1]);
  assert.match(act(room, 0, 'endGo'), /your move/);
  act(room, 0, 'away', { seat: 1 });
  act(room, 0, 'endGo');
  assert.equal(room.s.current, 2);
});

test('seats: names are unique, the game closes at the start, and lost players can come back', () => {
  const room = new Room({ mode: 'timed', turns: 6 });
  room.join('token-1', '  Ada\n ');
  assert.equal(room.seats[0].name, 'Ada');
  assert.match(room.join('token-2', 'ADA'), /already has that name/);
  const ben = room.join('token-2', 'Ben');
  room.leave(ben);
  assert.equal(room.seats.length, 1);
  for (let k = 2; k <= 8; k++) room.join(`token-${k}`, `P${k}`);
  assert.match(room.join('token-9', 'Late'), /full/);
  room.start(1);
  assert.match(room.join('token-9', 'Late'), /already started/);
  assert.match(room.join('token-9', 'p2'), /already started/, 'nobody can take the seat of someone who is here');
  room.leave(room.seats[1]);
  assert.equal(room.join('another device', 'p2'), room.seats[1]);
  assert.match(room.join('token-9', 'ada'), /already started/);
});

test('a hosted game can be saved and opened again', () => {
  const room = table(), luck = { rng: 3 };
  for (let k = 0; k < 60; k++) step(room, luck);
  const saved = JSON.parse(JSON.stringify(room.save()));
  const back = new Room(saved.options, saved);
  assert.deepEqual(back.s, JSON.parse(JSON.stringify(room.s)));
  assert.ok(back.seats.every((seat) => !seat.online));
  assert.equal(back.join('token-Cy', ''), back.seats[2]);
});
