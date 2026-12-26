// The daily challenge: everyone in the world gets the same map, the same land
// and the same rivals on the same day (UTC), and one try that counts.
import { netWorth } from './engine/game.js';

const FIRST = '2026-12-26', TURNS = 12;
const RIVALS = [['Slick Saunders', 'easy'], ['Prairie Pat', 'normal'], ['Big Bore Betty', 'hard']];

export const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

/** A date from a shared link, if it is one that can be played. */
export function cleanDate(text) {
  const time = /^\d{4}-\d\d-\d\d$/.test(text) ? Date.parse(text) : NaN;
  return Number.isFinite(time) && today(time) === text && text >= FIRST && text <= today() ? text : null;
}

/** Turns the date into a seed, spread out so that days next to each other have nothing in common. */
export function seedOf(date) {
  let hash = 2166136261;
  for (const letter of `oil-barons ${date}`) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619) >>> 0;
  return hash;
}

/** Weekdays are Classic. At the weekend the oil hides in pools. */
export const styleOf = (date) => ([0, 6].includes(new Date(date).getUTCDay()) ? 'reality' : 'classic');

export function dailyOptions(date, name, practice = false) {
  const taken = RIVALS.map(([rival]) => rival.toLowerCase());
  return {
    names: [taken.includes(name.toLowerCase()) ? `${name} (you)`.slice(0, 20) : name, ...RIVALS.map(([rival]) => rival)], bots: [null, ...RIVALS.map(([, level]) => level)],
    mode: 'timed', turns: TURNS, style: styleOf(date), seed: seedOf(date), daily: date, id: `daily-${date}${practice ? `-${Math.random().toString(36).slice(2, 8)}` : ''}`,
  };
}

const MARKS = { strike: '🛢️', gusher: '⛲', dry: '🟫' };

/** What is worth keeping of a finished challenge. The person is always company 0. */
export function dailyResult(s) {
  const worth = s.players.map(netWorth), score = worth[0];
  return { score, place: worth.filter((v) => v > score).length + 1, of: worth.length, marks: s.drillLog.filter((d) => d.player === 0).map((d) => MARKS[d.result]).join('') };
}
