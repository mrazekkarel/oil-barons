import { GAME_TITLE } from '../config.js';
import { MAX_PLAYERS } from '../engine/game.js';
import { COLORS } from './board.js';
import { h } from './dom.js';

const MODES = [
  ['timed', 'Set number of turns', 'Highest net worth at the end wins.'],
  ['goal', 'Race to a goal', 'First to reach a net worth wins.'],
  ['solo', 'Solo', 'Run two companies yourself against a target.'],
];
const GOALS = [[10e6, '$10 million'], [25e6, '$25 million'], [50e6, '$50 million'], [100e6, '$100 million'], [1e9, '$1 billion']];

export function showSetup(root, { saved, onStart, onResume }) {
  const names = ['', ''];
  let mode = 'timed';
  const nameList = h('div', { class: 'names' });
  const settings = h('div');
  const error = h('p', { class: 'bad wide', role: 'alert' });
  const values = { turns: 15, goal: 25e6, skill: 3 };

  const drawNames = () => {
    const solo = mode === 'solo';
    const shown = solo ? names.slice(0, 2) : names;
    nameList.replaceChildren(...shown.map((name, i) => h('div', {},
      h('span', { class: 'badge', style: { '--c': COLORS[i] } }, i + 1),
      h('input', { type: 'text', maxlength: 20, value: name, placeholder: `Company ${i + 1}`, 'aria-label': `Name of company ${i + 1}`, autocomplete: 'off', oninput: (e) => { names[i] = e.target.value; } }),
      !solo && names.length > 2 && h('button', { type: 'button', class: 'x', 'aria-label': `Remove company ${i + 1}`, onclick: () => { names.splice(i, 1); drawNames(); } }, '×'))),
    !solo && names.length < MAX_PLAYERS && h('button', { type: 'button', class: 'btn', onclick: () => { names.push(''); drawNames(); nameList.querySelector('div:last-of-type input').focus(); } }, 'Add a company') || '');
  };
  const number = (key, label, min, max) => h('label', { class: 'field' }, h('span', {}, label),
    h('input', { type: 'number', min, max, required: true, value: values[key], oninput: (e) => { values[key] = Number(e.target.value); } }));
  const drawSettings = () => settings.replaceChildren(...{
    timed: () => [number('turns', 'Turns', 5, 300)],
    goal: () => [h('label', { class: 'field' }, h('span', {}, 'Net worth to reach'),
      h('select', { onchange: (e) => { values.goal = Number(e.target.value); } }, GOALS.map(([v, text]) => h('option', { value: v, selected: v === values.goal }, text))))],
    solo: () => [number('turns', 'Turns', 6, 300), number('skill', 'Difficulty, 1 to 9', 1, 9)],
  }[mode]());

  const check = (name, label, hint) => h('label', { class: 'choice' }, h('input', { type: 'checkbox', name }), h('span', {}, label, h('small', {}, hint)));
  const form = h('form', {
    onsubmit: (e) => {
      e.preventDefault();
      const list = (mode === 'solo' ? names.slice(0, 2) : names).map((n, i) => n.trim() || `Company ${i + 1}`);
      if (new Set(list.map((n) => n.toLowerCase())).size < list.length) { error.textContent = 'Give each company a different name.'; return; }
      const data = new FormData(form);
      onStart({
        names: list, mode, quick: data.has('quick'), citiesOpen: data.has('cities'),
        turns: mode === 'goal' ? undefined : values.turns, goal: mode === 'goal' ? values.goal : undefined, skill: values.skill,
      });
    },
  },
  h('fieldset', {}, h('legend', {}, 'Companies'), nameList),
  h('fieldset', { class: 'tall' }, h('legend', {}, 'How to win'),
    MODES.map(([value, label, hint]) => h('label', { class: 'choice' },
      h('input', { type: 'radio', name: 'mode', value, checked: value === mode, onchange: () => { mode = value; drawNames(); drawSettings(); } }),
      h('span', {}, label, h('small', {}, hint)))), settings),
  h('fieldset', {}, h('legend', {}, 'Options'),
    check('quick', 'Quick game', 'No news, fewer auctions, and wells never run dry.'),
    check('cities', 'Cities open to drilling', 'Expensive and risky, with the biggest payouts.')),
  error,
  h('button', { class: 'btn main wide' }, 'Start game'));

  drawNames();
  drawSettings();
  root.replaceChildren(h('main', { class: 'setup' },
    saved && h('div', { class: 'resume' }, h('p', {}, `Saved game: turn ${saved.turn}, ${saved.players.map((p) => p.name).join(', ')}. Starting a new game replaces it.`), h('button', { type: 'button', class: 'btn', onclick: onResume }, 'Resume')) || '',
    h('header', {}, h('h1', {}, GAME_TITLE), h('p', {}, 'Buy land, test the ground and drill for oil. For 1 to 8 players around one screen.')),
    form));
}
