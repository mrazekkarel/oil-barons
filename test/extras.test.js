import test from 'node:test';
import assert from 'node:assert/strict';
import * as g from '../src/engine/game.js';
import { SPECIALTIES, GEAR } from '../src/engine/perks.js';
import { OCEAN, PLAINS } from '../src/engine/terrain.js';
import { at } from '../src/engine/map.js';
import { game, toField, openSquares, playTurn } from './helpers.js';

const well = (s, i, player, t = PLAINS) => { s.terrain[i] = t; s.sites[i] = { status: 'well', wells: 1, player, survey: null, sheet: null }; };
const endField = (s) => { while (s.phase === 'field') g.endGo(s); };

test('with the extras off, nothing about the old rules changes', () => {
  const s = game();
  toField(s);
  const i = openSquares(s)[0], { survey, rig, perFoot } = g.siteSheet(s, i);
  assert.deepEqual([g.surveyCost(s, i), g.rigCost(s, i), g.footCost(s, i)], [survey, rig, perFoot]);
  assert.match(g.buyGear(s, 'pumps'), /only/);
  g.setStore(s, 1);
  assert.equal(s.players[0].store, 0);
  assert.equal(g.sellOil(s), 0);
  for (let k = 0; k < 5; k++) playTurn(s);
  assert.equal(s.swing, 1);
  assert.ok(s.players.every((p) => p.specialty === null && p.tank === 0));
});

test('specialties: picked, or dealt without repeats', () => {
  const s = game({ specialties: true, specialtyPicks: ['offshore', 'nonsense', null] });
  assert.equal(s.players[0].specialty, 'offshore');
  assert.equal(new Set(s.players.map((p) => p.specialty)).size, 3);
  s.players.forEach((p) => assert.ok(SPECIALTIES[p.specialty]));
  const full = game({ names: [...'ABCDEFGH'], specialties: true });
  assert.ok(full.players.every((p) => SPECIALTIES[p.specialty]));
  toField(s);
  const i = openSquares(s)[0];
  s.terrain[i] = OCEAN;
  assert.equal(g.rigCost(s, i), Math.round(g.siteSheet(s, i).rig * 0.6));
});

test('refiners and pumps raise what wells pay, and every well keeps its own count', () => {
  const total = (change) => {
    const s = game({ specialties: true, specialtyPicks: ['land', 'land', 'land'], upgrades: true });
    toField(s);
    for (let k = 0; k < 6; k++) well(s, at(5 + k * 3, 20), 0);
    change(s.players[0]);
    s.rng = 5;
    endField(s);
    const earned = s.sites.reduce((sum, site) => sum + (site.player === 0 ? site.earned ?? 0 : 0), 0);
    assert.ok(Math.abs(earned - s.report[0].royalties) <= 6000, `${earned} ${s.report[0].royalties}`);
    return s.report[0].royalties;
  };
  const plain = total(() => {});
  assert.ok(Math.abs(total((p) => { p.specialty = 'refiner'; }) / plain - 1.1) < 0.01);
  assert.ok(Math.abs(total((p) => { p.gear = { pumps: 3 }; }) / plain - 1.24) < 0.01);
});

test('equipment costs cash you have, in three levels', () => {
  const s = game({ upgrades: true });
  toField(s);
  const cash = s.players[0].cash;
  assert.equal(g.buyGear(s, 'drill'), null);
  assert.equal(s.players[0].cash, cash - GEAR.drill.prices[0]);
  s.players[0].cash = 100;
  assert.match(g.buyGear(s, 'drill'), /cash/);
  s.players[0].cash = 1e9;
  g.buyGear(s, 'drill');
  g.buyGear(s, 'drill');
  assert.match(g.buyGear(s, 'drill'), /better/);
  for (const bad of ['__proto__', 'constructor', null, 4]) assert.equal(typeof g.buyGear(s, bad), 'string');
  assert.equal(s.players[0].gear.drill, 3);
});

test('oil trading: stored oil earns nothing until it is sold, and the last turn sells it', () => {
  const s = game({ trading: true, turns: 5, tax: 0.1 });
  toField(s);
  for (let k = 0; k < 4; k++) well(s, at(5 + k * 3, 20), 0);
  g.setStore(s, 1);
  g.setStore(s, 7);
  assert.equal(s.players[0].store, 1);
  endField(s);
  const { royalties, stored } = s.report[0];
  assert.ok(stored > 0 && royalties < 100, `${stored} ${royalties}`);
  const value = g.tankValue(s, 0);
  assert.ok(Math.abs(value - stored) < 100);
  Object.assign(s, { phase: 'field', current: 0, drill: null });
  for (const bad of [NaN, -1, 2, '1']) assert.equal(g.sellOil(s, bad), 0);
  const cash = s.players[0].cash, got = g.sellOil(s, 0.5);
  assert.ok(Math.abs(got - value * 0.45) < 100);
  assert.equal(s.players[0].cash, cash + got);
  s.turn = 5;
  endField(s);
  assert.equal(s.players[0].tank, 0);
  assert.ok(s.winner);
});

test('the oil price swings with trading, but stays in bounds', () => {
  const s = game({ trading: true, turns: 200 }), seen = [];
  for (let k = 0; k < 60 && s.phase !== 'over'; k++) { playTurn(s); seen.push(s.swing); }
  assert.ok(Math.min(...seen) >= 0.5 && Math.max(...seen) <= 1.8);
  assert.ok(new Set(seen).size > 10);
  assert.equal(s.prices.length, s.history.length);
});

test('games saved before the extras still load', () => {
  const s = game();
  playTurn(s);
  for (const key of ['id', 'daily', 'prices', 'drillLog', 'specialties', 'upgrades', 'trading', 'swing']) delete s[key];
  s.players.forEach((p) => { for (const key of ['bot', 'specialty', 'gear', 'tank', 'store']) delete p[key]; });
  s.version = 3;
  const old = g.upgrade(JSON.parse(JSON.stringify(s)));
  for (let k = 0; k < 3; k++) playTurn(old);
  assert.equal(old.prices.length, old.history.length);
});
