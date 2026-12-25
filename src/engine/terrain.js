// Terrain numbers and Classic factors. See "Terrain" in docs/rules.md.
// payoff is in $ thousands; life is out of 1000.
const row = (name, oil, life, payoff, survey, drill) => ({ name, oil, life, payoff, survey, drill });

export const DESERT = 1, PLAINS = 2, BRUSH = 3, ICE = 4, LAKE = 5, COAST = 6, FOREST = 7,
  MOUNTAIN = 8, JUNGLE = 9, SWAMP = 10, OCEAN = 11, ARCTIC = 12, CITY = 13;

export const TERRAIN = [
  null,
  row('Desert', 91, 780, 375, 1, 3),
  row('Plains', 84, 795, 475, 2, 4),
  row('Brushland', 77, 810, 575, 3, 5),
  row('Ice pack', 65, 840, 700, 5, 7),
  row('Lake', 60, 860, 850, 7, 10),
  row('Coast', 55, 870, 1000, 9, 14),
  row('Forest', 51, 890, 1150, 11, 19),
  row('Mountains', 47, 920, 1300, 14, 24),
  row('Jungle', 43, 930, 1450, 17, 29),
  row('Swamp', 39, 945, 1600, 21, 47),
  row('Ocean', 35, 965, 1800, 26, 115),
  row('Arctic ocean', 31, 975, 2000, 32, 133),
  row('City', 20, 750, 4500, 40, 150),
];
