// What the host sends to the players: the game without its secrets, and after
// the first time only what has changed.

const pickKeys = (from, keys) => (from ? Object.fromEntries(keys.map((key) => [key, from[key]])) : from);
const SHEET = ['survey', 'rig', 'perFoot', 'maxDepth', 'seaFloor'];
const AUCTION = ['stage', 'square', 'parcel', 'seller', 'price', 'opening', 'bidder', 'calls', 'log'];
const DRILL = ['square', 'from', 'depth', 'perFoot', 'spent', 'stage', 'find', 'fees', 'value', 'wells'];
const NEWS = ['id', 'title', 'text', 'player', 'squares', 'choices', 'pick', 'scene'];
// Everything not listed here or below stays with the host, so a new secret can't slip out by accident.
const OPEN = ['version', 'style', 'mode', 'quick', 'secret', 'turn', 'players', 'phase', 'current', 'report', 'dryQueue', 'dryLog', 'winner', 'history',
  'barrel', 'surveyExtra', 'drillExtra', 'banned', 'parks', 'embargo', 'skip', 'records', 'underInvestigation', 'president', 'terrain', 'parcel', 'owners',
  'swap', 'land', 'accuracyKnown', 'factorsKnown', 'tax', 'interest', 'citiesOpen',
  'id', 'daily', 'prices', 'drillLog', 'specialties', 'upgrades', 'trading', 'swing'];

/** The game as a player at the table would know it. */
export function publicView(s) {
  const hidden = s.secret && s.phase !== 'over';
  return {
    ...pickKeys(s, OPEN),
    players: s.players.map(({ surveys, ...player }) => player), // without a note that computer players keep for themselves
    goal: hidden && s.goal !== null ? true : s.goal,
    turnLimit: hidden ? null : s.turnLimit,
    missed: s.missed ?? [],
    bonusRound: Boolean(s.bonusRound),
    pools: Boolean(s.pools), // only whether there are any
    factors: s.factorsKnown ? s.factors : null,
    payoff: s.factorsKnown ? s.payoff : null,
    surveyError: s.accuracyKnown ? s.surveyError : null,
    rivals: s.rivals.map(({ name }) => ({ name })),
    auction: pickKeys(s.auction, AUCTION),
    drill: pickKeys(s.drill, DRILL),
    news: pickKeys(s.news, NEWS),
    sites: s.sites.map((site) => ({ ...site, sheet: pickKeys(site.sheet, SHEET) })),
  };
}

/** Remembers what was sent last, and works out what is new. */
export class Differ {
  constructor() { this.last = {}; this.sites = []; }

  /** Changes since the last call: { set: {key: value}, sites: {square: site} } */
  next(view) {
    const set = {}, sites = {};
    for (const [key, value] of Object.entries(view)) {
      if (key === 'sites') continue;
      const text = JSON.stringify(value) ?? 'null';
      if (text !== this.last[key]) { this.last[key] = text; set[key] = value ?? null; }
    }
    view.sites.forEach((site, i) => {
      const text = JSON.stringify(site);
      if (text !== this.sites[i]) { this.sites[i] = text; sites[i] = site; }
    });
    return { set, sites };
  }
}

/** Puts changes into a player's copy of the game. Returns the new copy, and leaves the old one as it was. */
export function applyPatch(old, { set, sites }) {
  const s = { ...old, ...set, sites: [...(old?.sites ?? [])] };
  for (const [i, site] of Object.entries(sites)) s.sites[i] = site;
  return s;
}
