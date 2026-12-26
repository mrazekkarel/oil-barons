// Two optional extras that the original game didn't have: company specialties,
// and equipment to buy. Both only bend numbers that the rules already use, and
// with both switched off every function here changes nothing.
import { LAKE, COAST, OCEAN, ARCTIC } from './terrain.js';
import { rint } from './rng.js';

export const SPECIALTIES = {
  offshore: { name: 'Offshore crew', hint: 'Drilling on lakes, coasts and at sea costs 40% less.' },
  survey: { name: 'Sharp surveyors', hint: 'Surveys cost half as much and are twice as exact.' },
  wildcat: { name: 'Lucky wildcatters', hint: 'Gushers come up three times as often.' },
  land: { name: 'Land agents', hint: 'You pay 20% less for land you win at auction.' },
  engineer: { name: 'Careful engineers', hint: 'Wells run dry half as often. Upkeep and repairs cost half.' },
  refiner: { name: 'Fine refiners', hint: 'Your wells pay 10% more.' },
};

/** Equipment comes in three levels, and each level costs more. */
export const GEAR = {
  drill: { name: 'Drill bits', hint: 'Drilling costs 12% less per level.', prices: [400_000, 1_000_000, 2_500_000] },
  survey: { name: 'Survey kit', hint: 'Surveys are 25% more exact per level.', prices: [250_000, 600_000, 1_500_000] },
  pumps: { name: 'Pumps', hint: 'Your wells pay 8% more per level.', prices: [750_000, 2_000_000, 5_000_000] },
  safety: { name: 'Safety gear', hint: 'Wells run dry less often, and upkeep and repairs cost less: 25% per level.', prices: [300_000, 800_000, 2_000_000] },
};

export const is = (player, specialty) => player?.specialty === specialty;
const level = (player, gear) => player?.gear?.[gear] ?? 0;
const WATER = [LAKE, COAST, OCEAN, ARCTIC];

/** What a player pays, as a share of the normal price or risk. */
export const drillShare = (player, terrain) => (is(player, 'offshore') && WATER.includes(terrain) ? 0.6 : 1) * (1 - 0.12 * level(player, 'drill'));
export const surveyShare = (player) => (is(player, 'survey') ? 0.5 : 1);
export const errorShare = (player) => (is(player, 'survey') ? 0.5 : 1) * 0.75 ** level(player, 'survey');
export const upkeepShare = (player) => (is(player, 'engineer') ? 0.5 : 1) * (1 - 0.25 * level(player, 'safety'));
export const incomeShare = (player) => (is(player, 'refiner') ? 1.1 : 1) * (1 + 0.08 * level(player, 'pumps'));
export const landShare = (player) => (is(player, 'land') ? 0.8 : 1);
export const gusherOdds = (player) => (is(player, 'wildcat') ? 0.18 : 0.06);

/** Price of the next level, or null at the top. */
export const gearPrice = (player, gear) => GEAR[gear]?.prices[level(player, gear)] ?? null;

/** Gives every company a specialty: the one it picked, or one that is still free. */
export function dealSpecialties(s, picks = []) {
  const all = Object.keys(SPECIALTIES);
  s.players.forEach((player, p) => { player.specialty = Object.hasOwn(SPECIALTIES, picks[p] ?? '') ? picks[p] : null; });
  for (const player of s.players) {
    if (player.specialty) continue;
    const free = all.filter((id) => !s.players.some((other) => other.specialty === id)), list = free.length ? free : all;
    player.specialty = list[rint(s, list.length)];
  }
}
