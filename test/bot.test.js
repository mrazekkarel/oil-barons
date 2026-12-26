import test from 'node:test';
import assert from 'node:assert/strict';
import * as g from '../src/engine/game.js';
import { MOVES, onMove, pageTurn } from '../src/engine/moves.js';
import { auctionBeat, botMove, botOffer, botRefuses, dealLimit } from '../src/engine/bot.js';
import { SIZE } from '../src/engine/map.js';
import { Room } from '../src/online/room.js';
import { publicView } from '../src/online/view.js';
import { cleanDate, dailyOptions, dailyResult, seedOf } from '../src/daily.js';
import { game, toField } from './helpers.js';

/** Plays a game with only computer players, up to the given moment. */
function play(options, until = (s) => s.phase === 'over') {
  const s = game({ bots: ['easy', 'normal', 'hard'], ...options });
  for (let k = 0; !until(s); k++) {
    assert.ok(k < 20_000, `stuck in ${s.phase}`);
    const turn = pageTurn(s), cmd = turn ? null : botMove(s);
    if (turn) turn(s);
    else if (cmd) MOVES[cmd.type](s, cmd);
    else if (s.auction.stage === 'offer') g.openAuction(s);
    else auctionBeat(s);
  }
  return s;
}

test('computer players finish every kind of game without bad numbers', () => {
  const extras = { specialties: true, upgrades: true, trading: true };
  const kinds = [{}, { style: 'reality' }, { style: 'gamble', secret: true, turnRange: 0, turns: undefined }, extras, { style: 'reality', ...extras }, { quick: true },
    { mode: 'goal', goal: 10e6, turns: undefined }, { style: 'custom', custom: { terrain: 'scramble' }, citiesOpen: true }];
  kinds.forEach((kind, k) => {
    for (let seed = 1; seed <= 6; seed++) {
      const s = play({ seed: seed + k * 50, ...kind });
      s.players.forEach((p) => [p.cash, p.intrinsic, p.tank].forEach((v) => assert.ok(Number.isInteger(v), `${JSON.stringify(kind)} ${v}`)));
      assert.ok(s.drillLog.length > 0);
    }
  });
});

test('harder computer players win more often', () => {
  const wins = { easy: 0, hard: 0 };
  for (let seed = 1; seed <= 80; seed++) {
    const bots = seed % 2 ? ['easy', 'hard'] : ['hard', 'easy'];
    const s = play({ names: ['A', 'B'], bots, seed });
    wins[bots[s.winner.player]]++;
  }
  assert.ok(wins.hard > wins.easy * 1.3, JSON.stringify(wins));
});

test('computer players never look at what is hidden', () => {
  for (const style of ['classic', 'reality']) {
    const s = play({ style, seed: 11 }, (one) => one.turn === 4 && one.phase === 'field' && !one.drill);
    const other = structuredClone(s);
    // Change every secret. The next moves have to stay the same.
    other.sites.forEach(({ sheet }) => { if (sheet) Object.assign(sheet, { base: 0.99, luck: 0, depthLuck: 0.5, valueLuck: 2 }); });
    if (other.pools) other.pools = new Array(SIZE).fill(3);
    assert.deepEqual(botMove(other), botMove(s));
  }
});

test('a deal with a computer player: it names its price and sticks to it', () => {
  const s = game({ bots: [null, 'normal', 'hard'] });
  s.auction = { stage: 'none' };
  const parcel = s.owners.indexOf(1), least = dealLimit(s, 1, parcel);
  assert.match(botRefuses(s, 1, { from: 1, parcel, price: least - 1 }), /at least \$/);
  assert.equal(botRefuses(s, 1, { from: 1, parcel, price: least }), null);
  const mine = s.owners.indexOf(0), most = dealLimit(s, 1, mine);
  assert.ok(most <= s.players[1].cash);
  assert.notEqual(botRefuses(s, 1, { from: 0, parcel: mine, price: most + 1 }), null);
  let offers = 0;
  for (let k = 0; k < 200; k++) {
    const offer = botOffer(s);
    if (!offer) continue;
    offers++;
    assert.equal(g.dealProblem(s, offer.from, offer.to, offer.parcel, offer.price), null);
    assert.ok([offer.from, offer.to].includes(0), 'one side is always a person');
  }
  assert.ok(offers > 10);
});

test('online: the host adds computer players, and they play by themselves', () => {
  const room = new Room({ mode: 'timed', turns: 5, specialties: true });
  room.join('token-Ada', 'Ada');
  room.addBot('hard');
  room.addBot('normal');
  room.addBot('nonsense');
  room.removeBot(0); // that's a person
  room.removeBot(2);
  room.addBot('easy');
  room.choose(0, 'refiner');
  assert.deepEqual(room.seats.map((seat) => seat.bot ?? null), [null, 'hard', 'easy']);
  assert.match(room.join('token-x', room.seats[1].name), /already has that name/);
  room.start(3);
  assert.equal(room.s.players[0].specialty, 'refiner');
  const act = (type, more) => room.act(0, { type, step: room.step, ...more });
  for (let k = 0; room.s.phase !== 'over'; k++) {
    assert.ok(k < 5000, `stuck in ${room.s.phase}`);
    const { s } = room;
    if (room.delay() !== null) room.tick();
    else if (pageTurn(s)) act('ready');
    else if (s.phase === 'field') { assert.equal(s.current, 0); act('endGo'); }
    else if (s.phase === 'dry') act('dry', { i: g.dryChoices(s, s.dryQueue[0])[0] });
    else if (s.phase === 'news') act(s.news.choices ? 'answer' : 'pick', s.news.choices ? { k: 0 } : botMove(Object.assign(structuredClone(s), { players: s.players.map((p) => ({ ...p, bot: 'hard' })) })));
    else if (onMove(s) === 0) act('sell', { yes: true });
    else act('vote', { choice: 'start' });
  }
  const back = new Room(null, JSON.parse(JSON.stringify(room.save())));
  assert.deepEqual(back.seats.map((seat) => seat.online), [false, true, true]);
  assert.ok(!JSON.stringify(publicView(room.s)).includes('botLimits'));
});

test('chat: clean, limited, and kept short', () => {
  const room = new Room({ mode: 'timed', turns: 5 });
  room.join('token-Ada', 'Ada');
  assert.deepEqual(room.say(0, '  hi\n\u0000there \u202e 👩‍🚀 '), { id: 1, by: 0, name: 'Ada', text: 'hi there 👩‍🚀' });
  for (const bad of ['', '   ', null, 5, {}]) assert.equal(room.say(0, bad), null);
  assert.equal(room.say(4, 'who am I'), null);
  assert.equal([...room.say(0, '🎉'.repeat(500)).text].length, 200);
  for (let k = 0; k < 20; k++) room.say(0, 'spam');
  assert.equal(room.chat.length, 6);
});

test('daily challenge: the same start for everyone, another one tomorrow', () => {
  const a = g.newGame(dailyOptions('2026-12-26', 'Ada')), b = g.newGame(dailyOptions('2026-12-26', 'Ben'));
  assert.deepEqual([a.terrain, a.owners, a.auction, a.rng, a.id], [b.terrain, b.owners, b.auction, b.rng, b.id]);
  assert.notEqual(seedOf('2026-12-26'), seedOf('2026-12-27'));
  assert.notEqual(g.newGame(dailyOptions('2026-12-26', 'Ada', true)).id, a.id);
  assert.equal(new Set(dailyOptions('2026-12-26', 'prairie pat').names.map((n) => n.toLowerCase())).size, 4);
  for (const bad of ['', '2026-13-01', '2020-01-01', '9999-01-01', '<b>', '2026-12-26x']) assert.equal(cleanDate(bad), null);
  a.drillLog = [{ player: 0, result: 'dry' }, { player: 1, result: 'strike' }, { player: 0, result: 'gusher' }];
  assert.deepEqual(dailyResult(a), { score: 1_500_000, place: 1, of: 4, marks: '🟫⛲' });
});
