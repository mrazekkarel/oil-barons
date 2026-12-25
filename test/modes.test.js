import test from 'node:test';
import assert from 'node:assert/strict';
import * as g from '../src/engine/game.js';
import { classicFactors, customFactors } from '../src/engine/modes.js';
import { SIZE } from '../src/engine/map.js';
import { TERRAIN, CITY, PLAINS, OCEAN } from '../src/engine/terrain.js';
import { game, toField, playTurn } from './helpers.js';

const factorKeys = ['oil', 'life', 'payoff', 'survey', 'drill'];

test('private deals move land and cash, and need cash in hand', () => {
  const s = game();
  s.auction = { stage: 'none' };
  const parcel = s.owners.indexOf(0), [a, b] = [s.players[0].cash, s.players[1].cash];
  assert.match(g.sellLand(s, 0, 0, parcel, 1000), /different/);
  assert.match(g.sellLand(s, 1, 2, parcel, 1000), /belongs/);
  assert.match(g.sellLand(s, 0, 1, parcel, b + 1), /cash/);
  assert.match(g.sellLand(s, 0, 1, parcel, NaN), /price/);
  assert.equal(s.owners[parcel], 0);
  assert.equal(g.sellLand(s, 0, 1, parcel, 400_000), null);
  assert.equal(s.owners[parcel], 1);
  assert.equal(s.players[0].cash, a + 400_000);
  assert.equal(s.players[1].cash, b - 400_000);
  s.auction = { stage: 'offer', parcel, seller: 1 };
  assert.match(g.sellLand(s, 1, 2, parcel, 1000), /auction/);
  s.auction = { stage: 'bidding' };
  assert.equal(g.dealsOpen(s), false);
  assert.equal(g.dealsOpen(game({ mode: 'solo', names: ['A', 'B'], turns: 9 })), false);
});

test('reality: oil is fixed under the board, and surveys point to it', () => {
  let on = [], off = [];
  for (let seed = 1; seed <= 30; seed++) {
    const s = game({ style: 'reality', seed });
    assert.equal(s.tax, 0.05);
    assert.equal(s.citiesOpen, true);
    assert.equal(s.swap, false);
    const oil = s.pools.filter((d) => d !== null).length;
    assert.ok(oil > 40 && oil < 420, `${oil} squares of oil`);
    toField(s);
    for (let i = seed % 9; i < SIZE; i += 9) {
      s.owners[s.parcel[i]] = s.current;
      s.players[s.current].cash = 1e9;
      const reading = g.survey(s, i);
      if (reading === null) continue;
      (s.pools[i] === null ? off : on).push(reading);
      g.startDrill(s, i, 25_000);
      if (s.drill.stage === 'protest') { s.drill = null; continue; }
      assert.equal(s.drill.stage, s.pools[i] === null ? 'dry' : 'strike');
      if (s.terrain[i] === OCEAN && s.drill.stage === 'strike') assert.ok(s.drill.depth > s.sites[i].sheet.seaFloor);
      s.drill = null;
    }
  }
  const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
  assert.ok(on.length > 100);
  assert.ok(Math.abs(mean(on) - 66) < 3, `on oil ${mean(on)}`);
  assert.ok(mean(off) < 20, `off oil ${mean(off)}`);
});

test('reality: wells fail in one strip, at most seven at a time', () => {
  let lost = 0;
  for (let seed = 1; seed <= 100; seed++) {
    const s = game({ style: 'reality', seed });
    for (let i = 0; i < SIZE; i++) s.sites[i] = { status: 'well', wells: 1, player: i % 3, survey: null, sheet: null };
    s.phase = 'report';
    g.leaveReport(s);
    assert.ok(s.dryLog.length <= 7 && !s.dryQueue.length);
    lost += s.dryLog.length;
  }
  assert.ok(lost > 250 && lost < 600, `${lost}`);
});

test('custom: each way to set up the land', () => {
  const make = (custom, more) => game({ style: 'custom', custom, ...more }).factors;
  assert.deepEqual(make({}), customFactors());
  const same = make({ terrain: 'equal', model: 7 });
  same.slice(1).forEach((f) => assert.deepEqual(f, classicFactors()[7]));
  const mixed = make({ terrain: 'scramble' });
  assert.notDeepEqual(mixed, customFactors());
  const sorted = (list) => list.slice(1).map((f) => JSON.stringify(f)).sort();
  assert.deepEqual(sorted(mixed), sorted(customFactors()));
  const own = customFactors().map((f) => f && { ...f, oil: 50, drill: 20, life: 500, payoff: 1000 });
  make({ terrain: 'own', factors: own, payoff: 'big' }).slice(1).forEach((f) => assert.deepEqual(f, { oil: 50, drill: 20, life: 500, payoff: 1000, survey: 11 }));
  const easy = make({ oil: 'easy', cost: 'low', life: 'long', payoff: 'big' }), hard = make({ oil: 'hard', cost: 'high', life: 'short', payoff: 'small' });
  customFactors().forEach((f, t) => {
    if (!t) return;
    assert.ok(easy[t].oil >= f.oil && hard[t].oil <= f.oil);
    assert.ok(easy[t].drill < f.drill + 1 && hard[t].drill > f.drill);
    assert.ok(easy[t].life >= f.life && hard[t].life <= f.life);
    assert.ok(easy[t].payoff > f.payoff && hard[t].payoff < f.payoff);
  });
});

test('custom: richer pools hold more oil', () => {
  const oil = (richness) => {
    let n = 0;
    for (let seed = 1; seed <= 20; seed++) n += game({ style: 'custom', custom: { pools: true, richness }, seed }).pools.filter((d) => d !== null).length;
    return n / 20;
  };
  const [low, mid, high] = [1, 5, 9].map(oil);
  assert.ok(low < mid && mid < high, `${low} ${mid} ${high}`);
});

test('options: land, cash, rivals, secrets and a map of your own', () => {
  const map = new Array(SIZE).fill(PLAINS).fill(CITY, 0, 100);
  const s = game({
    map, startParcels: 12, tax: 0.2, interest: 0.3, accuracy: 5, swap: false, president: 'Someone Else',
    cash: { kind: 'own', amounts: [1, 2_000_000, 0] }, rivals: [{ name: 'Mine', style: 'fierce' }, { style: 'timid' }],
  });
  assert.deepEqual(s.terrain, map);
  assert.deepEqual(s.players.map((p) => p.cash), [1, 2_000_000, 0]);
  assert.equal(s.owners.filter((o) => o === 1).length, 12);
  assert.equal(s.rivals[0].name, 'Mine');
  assert.equal(s.rivals[0].reluctance, 0.075);
  assert.ok(s.rivals[1].name.length > 3);
  assert.equal(s.president, 'Someone Else');
  assert.deepEqual([s.tax, s.interest, s.surveyError, s.swap], [0.2, 0.3, 0.05, false]);
  for (let seed = 1; seed <= 50; seed++) {
    const t = game({ secret: true, turnRange: 1, turns: undefined, seed });
    assert.ok(t.turnLimit >= 16 && t.turnLimit <= 25);
    const m = game({ mode: 'goal', goal: 10e6, turns: undefined, secret: true, seed });
    assert.ok(m.goal >= 7.5e6 && m.goal <= 12.5e6);
  }
  // Nothing but closed cities: nobody gets land, but the game still runs.
  const city = game({ map: new Array(SIZE).fill(CITY) });
  for (let k = 0; k < 5; k++) playTurn(city);
});

test('whole games finish in every mode without bad numbers', () => {
  const kinds = [{ style: 'reality' }, { style: 'gamble' }, { style: 'reality', quick: true },
    { style: 'custom', custom: { terrain: 'scramble', oil: 'easy', payoff: 'big' }, citiesOpen: true, land: 40 },
    { style: 'custom', custom: { pools: true, richness: 9, cost: 'high' }, land: 1 }];
  kinds.forEach((kind, k) => {
    for (let seed = 1; seed <= 12; seed++) {
      let s = game({ turns: 12, seed: seed + k * 100, ...kind });
      for (let n = 0; n < 60 && s.phase !== 'over'; n++) {
        playTurn(s);
        s = JSON.parse(JSON.stringify(s));
        s.players.forEach((p) => assert.ok(Number.isInteger(p.cash) && Number.isInteger(p.intrinsic), `${JSON.stringify(kind)} ${p.cash}`));
      }
      assert.equal(s.phase, 'over');
      s.factors.slice(1).forEach((f) => factorKeys.forEach((key) => assert.ok(Number.isInteger(f[key]))));
    }
  });
});

test('classic cities are a gamble, with a wide range of odds', () => {
  const s = game({ citiesOpen: true });
  const base = s.terrain.map((t, i) => (t === CITY ? g.siteSheet(s, i).base : null)).filter((v) => v !== null);
  assert.ok(Math.max(...base) > TERRAIN[CITY].oil / 100);
});
