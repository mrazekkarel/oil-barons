import assert from 'node:assert/strict';
import * as g from '../src/engine/game.js';
import * as n from '../src/engine/events.js';
import { rint } from '../src/engine/rng.js';

export const game = (more = {}) => g.newGame({ names: ['Ada', 'Ben', 'Cy'], mode: 'timed', turns: 15, seed: 7, ...more });

export function toField(s) {
  while (s.phase === 'auction') {
    if (s.auction.stage === 'offer') g.openAuction(s);
    if (s.auction.stage === 'bidding') g.auctionTick(s);
    else g.leaveAuction(s);
  }
}
export const openSquares = (s) => s.sites.map((_, i) => i).filter((i) => !g.blocked(s, i));

export function playTurn(s) {
  toField(s);
  while (s.phase === 'field') {
    const spots = openSquares(s);
    if (spots.length) {
      const i = spots[rint(s, spots.length)];
      g.survey(s, i);
      g.startDrill(s, i, g.siteSheet(s, i).maxDepth);
    }
    g.endGo(s);
  }
  g.leaveReport(s);
  while (s.phase === 'dry') {
    if (s.dryQueue.length) g.chooseDry(s, g.dryChoices(s, s.dryQueue[0])[0]);
    else g.leaveDry(s);
  }
  readNews(s);
}

export function readNews(s) {
  for (let k = 0; s.phase === 'news'; k++) {
    assert.ok(k < 200, 'the news never ends');
    const { news } = s;
    assert.ok(news.title && news.text.length && !/undefined|NaN|null/.test(JSON.stringify([news.title, news.text, news.choices ?? []])), JSON.stringify(news));
    if (news.choices) n.answerNews(s, rint(s, news.choices.length));
    else if (news.pick) assert.ok(n.pickSquare(s, s.sites.findIndex((_, i) => n.canSeep(s, news.player, i))));
    else n.leaveNews(s);
  }
}
