import test from 'node:test';
import assert from 'node:assert/strict';
import * as g from '../src/engine/game.js';
import * as n from '../src/engine/events.js';
import { SIZE } from '../src/engine/map.js';
import { rint } from '../src/engine/rng.js';
import { game, toField, openSquares, playTurn, readNews } from './helpers.js';

test('every event runs cleanly, whatever is chosen', () => {
  const games = Array.from({ length: 150 }, (_, k) => game({ seed: k + 1, turns: 30 })); // maps are slow to make, so share them
  for (const id of n.EVENT_NAMES) {
    for (let seed = 1; seed <= 150; seed++) {
      const s = structuredClone(games[seed - 1]);
      s.turn = (seed % 25) + 1;
      for (let k = 0; k < 60; k++) {
        const i = rint(s, SIZE);
        s.sites[i] = { status: 'well', wells: (k % 2) + 1, player: k % 3, survey: null, sheet: null };
      }
      n.runEvent(s, id);
      const turn = s.turn;
      readNews(s);
      assert.ok(s.turn === turn + 1 || s.phase === 'over');
      s.players.forEach((p) => assert.ok(Number.isInteger(p.cash) && Number.isInteger(p.intrinsic), `${id} ${p.cash}`));
      s.sites.forEach((site) => assert.ok(site.wells >= 0 && (site.status === 'well') === site.wells > 0));
      assert.ok(s.interest >= 0.01 && s.interest <= 0.75 && s.tax <= 0.8);
    }
  }
});

test('events come up as often as the rules say', () => {
  const share = (turn, ids) => {
    const s = game();
    s.turn = turn;
    let hits = 0;
    for (let k = 0; k < 20_000; k++) if (ids.includes(n.chooseEvent(s))) hits++;
    return hits / 20_000;
  };
  const near = (a, b) => assert.ok(Math.abs(a - b) < 0.015, `${a} is not ${b}`);
  near(share(2, ['congress']), 0.39);
  near(share(2, ['dilemma']), 0.092);
  near(share(8, ['congress', 'dilemma']), 0);
  near(share(8, ['maintenance']), 0.09);
  near(share(15, ['congress']), 0.26);
  near(share(15, ['lawsuit', 'investigation']), 0.63 * 0.3);
});

test('parks, bans and city closures stop drilling, and an embargo lifts them for one turn', () => {
  const s = game();
  toField(s);
  const i = openSquares(s)[0];
  s.parks[s.parcel[i]] = 'national park';
  assert.match(g.blocked(s, i), /national park/);
  s.embargo = true;
  assert.equal(g.blocked(s, i), null);
  s.banned = s.terrain[i];
  assert.match(g.blocked(s, i), /banned/);
  s.embargo = false;
  s.embargoNext = true;
  g.nextTurn(s);
  assert.equal(s.embargo, true);
  g.nextTurn(s);
  assert.equal(s.embargo, false);
});

test('a company that must miss a turn is passed over once', () => {
  const s = game();
  s.skip = [true, false, true];
  toField(s);
  assert.equal(s.current, 1);
  assert.deepEqual(s.missed, [0]);
  g.endGo(s);
  assert.deepEqual(s.skip, [false, false, false]);
  assert.ok(s.phase === 'report' || s.bonusRound);
});

test('surcharges and oil prices change what things cost and pay', () => {
  const s = game();
  toField(s);
  const i = openSquares(s)[0], cost = g.surveyCost(s, i), cash = s.players[0].cash;
  s.surveyExtra = 7000;
  g.survey(s, i);
  assert.equal(s.players[0].cash, cash - cost - 7000);
  const before = [...s.payoff];
  n.runEvent(s, 'glut');
  s.payoff.forEach((v, t) => { if (t) assert.ok(v < before[t] && v >= 10); });
});

test('games saved by the first version still load', () => {
  const s = game();
  for (const key of ['news', 'newsQueue', 'payoff', 'barrel', 'surveyExtra', 'drillExtra', 'banned', 'parks', 'embargo', 'embargoNext', 'skipDrilling', 'skip', 'records', 'underInvestigation', 'president', 'missed', 'style', 'factors', 'pools', 'swap', 'land', 'secret', 'surveyError', 'accuracyKnown', 'factorsKnown']) delete s[key];
  s.version = 1;
  const old = g.upgrade(JSON.parse(JSON.stringify(s)));
  for (let k = 0; k < 3; k++) playTurn(old);
  assert.ok(old.turn >= 3 || old.phase === 'over');
  assert.equal(g.upgrade({ version: 99 }), null);
});
