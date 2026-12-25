import { GAME_TITLE } from '../config.js';
import { MAX_PLAYERS, START_CASH } from '../engine/game.js';
import { TERRAIN } from '../engine/terrain.js';
import { customFactors, LIMITS, TURN_RANGES } from '../engine/modes.js';
import { COLORS } from './board.js';
import { h, shortMoney } from './dom.js';
import { showHelp } from './help.js';
import { showMapEditor } from './map-editor.js';

const LAST = 'oil-game-setup';
const STYLES = [
  ['classic', 'Classic', 'Oil turns up more often on easy land and next to other wells.'],
  ['reality', 'Reality', 'Pools of oil are hidden under the map before you start. Find them.'],
  ['custom', 'Custom', 'Change what each kind of land costs, hides and pays.'],
  ['gamble', 'Gamble', 'The computer sets everything at random and tells nobody.'],
];
const MODES = [
  ['timed', 'Set number of turns', 'Highest net worth at the end wins.'],
  ['goal', 'Race to a goal', 'First to reach a net worth wins.'],
  ['solo', 'Solo', 'Run two companies yourself against a target.'],
];
const GOALS = [2e6, 5e6, 10e6, 25e6, 50e6, 100e6, 1e9, 1e12].map((v) => [v, `$${v >= 1e12 ? '1 trillion' : v >= 1e9 ? '1 billion' : `${v / 1e6} million`}`]);
const BID_STYLES = [['', 'Unknown'], ['fierce', 'Fierce'], ['keen', 'Keen'], ['eager', 'Eager'], ['steady', 'Steady'], ['shy', 'Shy'], ['timid', 'Timid']];
const COLUMNS = [['oil', 'Oil'], ['drill', 'Cost'], ['life', 'Life'], ['payoff', 'Pay']];

const usual = (style) => ({ cities: style === 'reality', swap: style !== 'reality', tax: style === 'reality' ? 5 : 0 });
const table = () => customFactors().map((f) => f && { oil: f.oil, drill: f.drill, life: f.life, payoff: f.payoff });
const fresh = () => ({
  names: ['', ''], cash: [], mode: 'timed', style: 'classic', turns: 15, goal: 25e6, skill: 3, quick: false, secret: false, turnRange: 1,
  ...usual('classic'), land: 8, parcels: 4, accuracy: '', cashKind: 'usual', interest: 10, president: '',
  rivals: Array.from({ length: 5 }, () => ({ name: '', style: '' })),
  pools: false, richness: 5, terrain: 'normal', model: 1, oil: 'normal', cost: 'normal', life: 'normal', payoff: 'normal', factors: table(), map: null,
});

function lastSetup() {
  try { return { ...fresh(), ...JSON.parse(localStorage.getItem(LAST)) }; } catch { return fresh(); }
}

/** Turns what the form holds into options for newGame. */
function toOptions(v) {
  const names = (v.mode === 'solo' ? v.names.slice(0, 2) : v.names).map((n, i) => n.trim() || `Company ${i + 1}`);
  const timed = v.mode === 'timed', free = v.style !== 'gamble';
  return {
    names, mode: v.mode, style: v.style, quick: v.quick, skill: v.skill,
    turns: v.mode === 'goal' ? undefined : v.turns, goal: v.mode === 'goal' ? v.goal : undefined,
    secret: v.secret, turnRange: v.turnRange,
    startParcels: v.parcels, rivals: v.rivals.map((r) => ({ name: r.name.trim(), style: r.style })), president: v.president.trim(), map: v.map ?? undefined,
    ...(free && {
      citiesOpen: v.cities, swap: v.swap, land: v.land, tax: v.tax / 100, interest: v.interest / 100,
      accuracy: v.accuracy === '' ? undefined : v.accuracy === 'random' ? 'random' : Number(v.accuracy),
    }),
    cash: timed && free ? { kind: v.cashKind, amounts: names.map((_, i) => v.cash[i] ?? START_CASH) } : undefined,
    custom: v.style === 'custom' ? { pools: v.pools, richness: v.richness, terrain: v.terrain, model: v.model, factors: v.factors, oil: v.oil, cost: v.cost, life: v.life, payoff: v.payoff } : undefined,
  };
}

export function showSetup(root, { saved, onStart, onResume, openMore = false, draft = null }) {
  const v = draft ?? lastSetup();
  let more = openMore;
  const error = h('p', { class: 'bad wide', role: 'alert' });
  const form = h('form', {
    onsubmit: (e) => {
      e.preventDefault();
      const options = toOptions(v);
      if (new Set(options.names.map((n) => n.toLowerCase())).size < options.names.length) { error.textContent = 'Give each company a different name.'; return; }
      try { localStorage.setItem(LAST, JSON.stringify(v)); } catch { /* The game works without it. */ }
      onStart(options);
    },
  });

  // Small form parts that write straight into v. "redraw" is for settings that show or hide others.
  const field = (label, control, hint) => h('label', { class: 'field' }, h('span', {}, label), control, hint && h('small', {}, hint));
  const number = (label, key, min, max, hint) => field(label, h('input', { type: 'number', min, max, required: true, value: v[key], oninput: (e) => { v[key] = Number(e.target.value); } }), hint);
  const choose = (value, list, set, more2 = {}) => h('select', { onchange: (e) => set(list[e.target.selectedIndex][0]), ...more2 }, list.map(([k, text]) => h('option', { selected: k === value }, text)));
  const select = (label, key, list, redraw = false, hint) => field(label, choose(v[key], list, (value) => { v[key] = value; if (redraw) draw(key); }, { 'data-key': key }), hint);
  const check = (key, label, hint, redraw = false) => h('label', { class: 'choice' },
    h('input', { type: 'checkbox', checked: v[key], 'data-key': key, onchange: (e) => { v[key] = e.target.checked; if (redraw) draw(key); } }), h('span', {}, label, h('small', {}, hint)));
  const radios = (key, list, after) => list.map(([value, label, hint]) => h('label', { class: 'choice' },
    h('input', { type: 'radio', name: key, checked: value === v[key], 'data-key': `${key}-${value}`, onchange: () => { v[key] = value; after?.(value); draw(`${key}-${value}`); } }),
    h('span', {}, label, h('small', {}, hint))));

  function companies() {
    const solo = v.mode === 'solo', own = v.mode === 'timed' && v.style !== 'gamble' && v.cashKind === 'own';
    const names = solo ? v.names.slice(0, 2) : v.names;
    return h('fieldset', {}, h('legend', {}, 'Companies'), h('div', { class: 'names' },
      names.map((name, i) => h('div', {},
        h('span', { class: 'badge', style: { '--c': COLORS[i] } }, i + 1),
        h('input', { type: 'text', maxlength: 20, value: name, placeholder: `Company ${i + 1}`, 'aria-label': `Name of company ${i + 1}`, autocomplete: 'off', oninput: (e) => { v.names[i] = e.target.value; } }),
        own && h('input', { type: 'number', class: 'cash', min: 0, max: 25_000_000, required: true, value: v.cash[i] ?? START_CASH, 'aria-label': `Starting cash of company ${i + 1}`, oninput: (e) => { v.cash[i] = Math.floor(Number(e.target.value)); } }),
        !solo && names.length > 2 && h('button', { type: 'button', class: 'x', 'aria-label': `Remove company ${i + 1}`, onclick: () => { v.names.splice(i, 1); v.cash.splice(i, 1); draw(); } }, '×'))),
      !solo && names.length < MAX_PLAYERS && h('button', { type: 'button', class: 'btn', onclick: () => { v.names.push(''); draw(); form.querySelector('.names div:last-of-type input').focus(); } }, 'Add a company')));
  }

  function winning() {
    const secretTurns = v.mode === 'timed' && v.secret;
    return h('fieldset', {}, h('legend', {}, 'How to win'), radios('mode', MODES),
      v.mode === 'goal' && select('Net worth to reach', 'goal', GOALS),
      v.mode === 'solo' && [number('Turns', 'turns', 6, 300), number('Difficulty, 1 to 9', 'skill', 1, 9)],
      v.mode === 'timed' && (secretTurns ? select('Length of the game', 'turnRange', TURN_RANGES.map(([a, b], i) => [i, `${a} to ${b} turns`])) : number('Turns', 'turns', 5, 300)),
      v.mode !== 'solo' && check('secret', v.mode === 'goal' ? 'Keep the goal secret' : 'Keep the last turn secret', v.mode === 'goal' ? 'It will be up to 25% higher or lower than you choose.' : 'You only choose roughly how long the game is.', true));
  }

  function customLand() {
    const level = (label, key, list) => select(label, key, list);
    return h('fieldset', { class: 'wide custom' }, h('legend', {}, 'Custom land'),
      h('div', { class: 'columns' },
        h('div', {}, check('pools', 'Hide pools under the map', 'As in Reality. All land then pays the same.', true),
          v.pools ? number('How much oil, 1 to 9', 'richness', 1, 9, '1 is very scarce.')
            : select('What each terrain is like', 'terrain', [['normal', 'As in Classic'], ['scramble', 'Shuffled, and secret'], ['equal', 'All the same'], ['own', 'I\'ll set each one']], true),
          !v.pools && v.terrain === 'equal' && select('Make all land like', 'model', TERRAIN.map((t, i) => [i, t?.name]).slice(1))),
        (v.pools || v.terrain !== 'own') && h('div', { class: 'pairs' },
          !v.pools && level('Finding oil', 'oil', [['easy', 'Easier'], ['normal', 'Normal'], ['hard', 'Harder']]),
          level('Costs', 'cost', [['low', 'Lower'], ['normal', 'Normal'], ['high', 'Higher']]),
          level('Wells last', 'life', [['long', 'Longer'], ['normal', 'Normal'], ['short', 'Shorter']]),
          level('Payoff', 'payoff', [['big', 'Bigger'], ['normal', 'Normal'], ['small', 'Smaller']]))),
      !v.pools && v.terrain === 'own' && h('div', { class: 'scroll' }, h('table', { class: 'factors' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Terrain'), COLUMNS.map(([key, label]) => h('th', {}, label, h('small', {}, `${LIMITS[key][0]} to ${LIMITS[key][1].toLocaleString('en-US')}`))))),
        h('tbody', {}, TERRAIN.map((t, i) => t && h('tr', {}, h('th', { scope: 'row' }, t.name),
          COLUMNS.map(([key, label]) => h('td', {}, h('input', { type: 'number', min: LIMITS[key][0], max: LIMITS[key][1], step: 1, required: true, value: v.factors[i][key], 'aria-label': `${t.name}: ${label}`, oninput: (e) => { v.factors[i][key] = Number(e.target.value); } }))))))),
      h('button', { type: 'button', class: 'btn', onclick: () => { v.factors = table(); draw(); } }, 'Put back the Classic numbers')));
  }

  function options() {
    const free = v.style !== 'gamble';
    const panel = h('details', { class: 'wide more', open: more, ontoggle: (e) => { more = e.target.open; } }, h('summary', {}, 'More options'),
      h('div', { class: 'columns' },
        h('div', {},
          h('h3', {}, 'Land'),
          free && check('cities', 'Cities open to drilling', 'Expensive and risky.'),
          free && check('swap', 'Choose what is auctioned', 'You may turn down a parcel and ask for a different one.'),
          free && number('Land for sale, 1 to 40', 'land', 1, 40, '8 is normal. Higher numbers bring more auctions.'),
          number('Parcels each company starts with', 'parcels', 1, 12),
          h('div', { class: 'field' }, h('span', {}, 'Map'), h('div', { class: 'row' },
            h('button', { type: 'button', class: 'btn', onclick: () => showMapEditor(root, { map: v.map, onDone: (map) => { v.map = map; showSetup(root, { saved, onStart, onResume, openMore: true, draft: v }); } }) }, v.map ? 'Change my map' : 'Draw my own map'),
            v.map && h('button', { type: 'button', class: 'btn', onclick: () => { v.map = null; draw(); } }, 'Use a new random map')), h('small', {}, v.map ? 'Your own map will be used.' : 'A new map is made for every game.'))),
        h('div', {},
          h('h3', {}, 'Money and surveys'),
          free && v.mode === 'timed' && select('Starting cash', 'cashKind', [['usual', `${shortMoney(START_CASH)} each`], ['own', 'I\'ll set it for each company'], ['random', 'Random, the same for all'], ['uneven', 'Random, different for each']], true),
          free && number('Interest on debt, in %', 'interest', 5, 35),
          free && number('Tax on royalties, in %', 'tax', 0, 45),
          free && select('Survey error', 'accuracy', [['', 'Normal for this game'], ...[5, 10, 15, 20, 25, 30, 35, 40, 45].map((n) => [String(n), `Up to ${n} points off`]), ['random', 'Unknown']]),
          field('Name of the first President', h('input', { type: 'text', maxlength: 24, value: v.president, placeholder: 'Random', autocomplete: 'off', oninput: (e) => { v.president = e.target.value; } }))),
        h('div', {},
          h('h3', {}, 'Rival bidders'),
          v.rivals.map((r, i) => h('div', { class: 'rival' },
            h('input', { type: 'text', maxlength: 24, value: r.name, placeholder: `Rival ${i + 1}`, 'aria-label': `Name of rival ${i + 1}`, autocomplete: 'off', oninput: (e) => { r.name = e.target.value; } }),
            choose(r.style, BID_STYLES, (value) => { r.style = value; }, { 'aria-label': `How keenly rival ${i + 1} bids` }))))),
      h('button', { type: 'button', class: 'btn', onclick: () => { const { names } = v; Object.assign(v, fresh(), { names }); draw(); } }, 'Reset everything but the names'));
    // A closed panel would hide a wrong number, and the browser could not point to it.
    panel.addEventListener('invalid', () => { panel.open = true; }, true);
    return panel;
  }

  function draw(focus) {
    error.textContent = '';
    form.replaceChildren(...[
      companies(),
      winning(),
      h('fieldset', { class: 'wide' }, h('legend', {}, 'Kind of game'), h('div', { class: 'styles' }, radios('style', STYLES, (style) => Object.assign(v, usual(style)))),
        check('quick', 'Quick game', 'No news, fewer auctions, and wells never run dry.')),
      v.style === 'custom' && customLand(),
      options(),
      error,
      h('button', { class: 'btn main wide' }, 'Start game')].filter(Boolean));
    if (focus) form.querySelector(`[data-key="${focus}"]`)?.focus();
  }

  draw();
  root.replaceChildren(h('main', { class: 'setup' },
    saved && h('div', { class: 'resume' }, h('p', {}, `Saved game: turn ${saved.turn}, ${saved.players.map((p) => p.name).join(', ')}. Starting a new game replaces it.`), h('button', { type: 'button', class: 'btn', onclick: onResume }, 'Resume')) || '',
    h('header', {}, h('h1', {}, GAME_TITLE), h('p', {}, 'Buy land, test the ground and drill for oil. For 1 to 8 players around one screen.'), h('button', { type: 'button', class: 'btn', onclick: showHelp }, 'How to play')),
    form));
}
