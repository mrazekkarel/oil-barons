// Who has the move, and the moves that belong to one company. Online play and
// the computer players both go through here.
import * as g from './game.js';
import * as n from './events.js';
import { SIZE } from './map.js';

const index = (v, size) => Number.isInteger(v) && v >= 0 && v < size;

/** Pages with nothing to decide. They turn once everyone has read them. */
export function pageTurn(s) {
  if (s.phase === 'auction' && ['none', 'sold'].includes(s.auction?.stage)) return g.leaveAuction;
  if (s.phase === 'report') return g.leaveReport;
  if (s.phase === 'dry' && !s.dryQueue.length) return g.leaveDry;
  if (s.phase === 'news' && !s.news.choices && !s.news.pick) return n.leaveNews;
  return null;
}

/** The one company that has to make the next move, or null if it is up to everyone. */
export function onMove(s) {
  if (s.phase === 'field') return s.current;
  if (s.phase === 'dry' && s.dryQueue.length) return s.dryQueue[0].player;
  if (s.phase === 'news' && (s.news.choices || s.news.pick)) return s.news.player;
  if (s.phase === 'auction' && s.auction?.stage === 'offer') return s.auction.seller;
  return null;
}

/** Moves for the company that onMove() names. They check what they are given, since it may come from another computer. */
export const MOVES = {
  sell: (s, { yes }) => {
    if (s.auction?.stage !== 'offer') return;
    if (yes === true) g.openAuction(s);
    else g.offerParcel(s);
  },
  open: (s, { i }) => { if (s.phase === 'field' && !s.drill && index(i, SIZE) && !g.blocked(s, i)) g.siteSheet(s, i); },
  survey: (s, { i }) => { if (index(i, SIZE)) g.survey(s, i); },
  drill: (s, { i, depth }) => { if (index(i, SIZE) && Number.isFinite(depth)) g.startDrill(s, i, depth); },
  deeper: (s, { depth }) => { if (Number.isFinite(depth)) g.drillDeeper(s, depth); },
  stop: (s) => g.stopDrill(s),
  endGo: (s) => g.endGo(s),
  dry: (s, { i }) => { if (index(i, SIZE)) g.chooseDry(s, i); },
  answer: (s, { k }) => { if (s.phase === 'news' && index(k, s.news.choices?.length ?? 0)) n.answerNews(s, k); },
  pick: (s, { i }) => { if (index(i, SIZE)) n.pickSquare(s, i); },
  buyGear: (s, { gear }) => g.buyGear(s, gear),
  store: (s, { share }) => g.setStore(s, share),
  sellOil: (s, { share }) => { g.sellOil(s, share); },
};
