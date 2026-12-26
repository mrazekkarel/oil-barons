// Records and achievements. They stay in this browser; nothing is sent anywhere.
import { netWorth, bidderName } from '../engine/game.js';
import { OCEAN, ARCTIC, CITY } from '../engine/terrain.js';
import { dailyResult, today } from '../daily.js';
import { h, money } from './dom.js';

const KEY = 'oil-game-records';
const empty = () => ({ games: 0, wins: 0, worth: null, gusher: null, wells: 0, got: {}, counted: [], daily: {} });

export const ACHIEVEMENTS = {
  first: ['First oil', 'Strike oil.'],
  gusher: ['Thar she blows', 'Drill a gusher.'],
  hunch: ['Just a hunch', 'Strike oil where the survey said 25% or less.'],
  deep: ['Rock bottom', 'Strike oil below 20,000 ft.'],
  sea: ['Sea legs', 'Strike oil in the ocean or the arctic ocean.'],
  city: ['Main Street', 'Strike oil in a city.'],
  streak: ['On a roll', 'Strike oil five times in a row.'],
  ten: ['Oil field', 'Have ten wells running at once.'],
  rich: ['Eight figures', 'Reach a net worth of $10 million.'],
  tycoon: ['Oil baron', 'Reach a net worth of $100 million.'],
  win: ['Top of the heap', 'Win a game.'],
  hard: ['Outsmarted', 'Win against a hard computer player.'],
  comeback: ['Back from the brink', 'Win after your net worth was below zero.'],
  online: ['Good neighbors', 'Finish an online game with friends.'],
  daily: ['Daily driller', 'Finish a daily challenge.'],
  week: ['Regular', 'Finish seven daily challenges.'],
};

export function readRecords() {
  try { return { ...empty(), ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return empty(); }
}
const write = (r) => { try { localStorage.setItem(KEY, JSON.stringify(r)); } catch { /* Then they last until the page closes. */ } };

let game = null, seen = 0; // the game we are watching, and how much of its drill log we have been through

/**
 * Looks at the game after each change. own lists the companies of whoever is at this screen;
 * personal is false when several people share it, and then wins aren't counted for anyone.
 * Returns the names of new achievements.
 */
export function watchGame(s, { own, personal, online }) {
  if (game !== s.id) { game = s.id; seen = s.phase === 'field' && s.drill ? s.drillLog.length - 1 : s.drillLog.length; }
  const r = readRecords(), fresh = [], date = today();
  let changed = false;
  const earn = (id) => { if (!r.got[id]) { r.got[id] = date; fresh.push(ACHIEVEMENTS[id][0]); changed = true; } };
  const beat = (key, value, name) => { if (value > (r[key]?.value ?? 0)) { r[key] = { value, name, date }; changed = true; } };

  for (; seen < s.drillLog.length; seen++) {
    const { player, result } = s.drillLog[seen], d = s.drill;
    if (!own.includes(player) || result === 'dry') continue;
    earn('first');
    if (result === 'gusher') earn('gusher');
    const run = s.drillLog.slice(0, seen + 1).filter((e) => e.player === player).slice(-5);
    if (run.length === 5 && run.every((e) => e.result !== 'dry')) earn('streak');
    if (d?.stage !== 'strike' || seen !== s.drillLog.length - 1) continue;
    if (result === 'gusher') beat('gusher', d.value, bidderName(s, player));
    if (s.sites[d.square].survey !== null && s.sites[d.square].survey <= 25) earn('hunch');
    if (d.depth > 20_000) earn('deep');
    if ([OCEAN, ARCTIC].includes(s.terrain[d.square])) earn('sea');
    if (s.terrain[d.square] === CITY) earn('city');
  }

  for (const p of own) {
    const wells = s.sites.reduce((sum, site) => sum + (site.status === 'well' && site.player === p ? site.wells : 0), 0);
    if (wells > r.wells) { r.wells = wells; changed = true; }
    if (wells >= 10) earn('ten');
    // Until the end only the turn results count, so that a passing windfall doesn't.
    const worth = netWorth(s.players[p]);
    if (s.phase !== 'report' && s.phase !== 'over') continue;
    if (worth >= 1e7) earn('rich');
    if (worth >= 1e8) earn('tycoon');
    beat('worth', worth, s.players[p].name);
  }

  if (s.phase === 'over' && !r.counted.includes(s.id)) {
    r.counted = [...r.counted, s.id].slice(-30);
    changed = true;
    r.games++;
    if (personal && own.includes(s.winner.player)) {
      r.wins++;
      earn('win');
      if (s.players.some((p) => p.bot === 'hard')) earn('hard');
      if (s.history.some((row) => row[s.winner.player] < 0)) earn('comeback');
    }
    if (online && s.players.filter((p) => !p.bot).length > 1) earn('online');
    if (s.daily && !r.daily[s.daily]) {
      r.daily[s.daily] = dailyResult(s);
      earn('daily');
      if (Object.keys(r.daily).length >= 7) earn('week');
    }
  }
  if (changed) write(r);
  return fresh;
}

export function showRecords() {
  const r = readRecords(), got = Object.keys(r.got).filter((id) => ACHIEVEMENTS[id]).length;
  const tile = (label, value, note) => h('div', {}, h('dt', {}, label), h('dd', { class: 'num' }, value), note && h('small', {}, note));
  const days = Object.entries(r.daily).sort(([a], [b]) => (a < b ? 1 : -1)).slice(0, 7);
  const dialog = h('dialog', { class: 'help wide', 'aria-labelledby': 'records-title' },
    h('h2', { id: 'records-title' }, 'Your records'),
    h('p', { class: 'muted' }, 'Kept in this browser only. Wins count when you play for yourself: online, solo or against the computer.'),
    h('dl', { class: 'tiles' },
      tile('Games finished', r.games), tile('Games won', r.wins),
      tile('Best net worth', r.worth ? money(r.worth.value) : 'None yet', r.worth && `${r.worth.name}, ${r.worth.date}`),
      tile('Biggest gusher', r.gusher ? money(r.gusher.value) : 'None yet', r.gusher && `${r.gusher.name}, ${r.gusher.date}`),
      tile('Most wells at once', r.wells)),
    days.length > 0 && [h('h3', {}, 'Daily challenges'), h('table', { class: 'sheet' }, h('tbody', {}, days.map(([date, d]) => h('tr', {}, h('th', { scope: 'row' }, date), h('td', {}, `${money(d.score)}, place ${d.place} of ${d.of}`)))))],
    h('h3', {}, `Achievements: ${got} of ${Object.keys(ACHIEVEMENTS).length}`),
    h('ul', { class: 'medals' }, Object.entries(ACHIEVEMENTS).map(([id, [name, how]]) => h('li', { class: r.got[id] ? 'got' : null },
      h('strong', {}, name), h('span', {}, how), h('small', {}, r.got[id] ? `Earned ${r.got[id]}` : 'Not yet')))),
    h('form', { method: 'dialog' }, h('button', { class: 'btn main', autofocus: true }, 'Close')));
  open(dialog);
}

/** Opens a dialog that goes away when it is closed or when someone clicks beside it. */
export function open(dialog) {
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  document.body.append(dialog);
  dialog.showModal();
  dialog.scrollTop = 0;
}

/** A short note at the top of the screen that leaves by itself. */
export function toast(title, text) {
  let stack = document.querySelector('.toasts');
  if (!stack) document.body.append(stack = h('div', { class: 'toasts', role: 'status' }));
  const note = h('p', {}, h('strong', {}, title), ` ${text}`);
  stack.append(note);
  setTimeout(() => note.remove(), 6000);
}
