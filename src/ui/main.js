import { GAME_TITLE, PAPER_TITLE } from '../config.js';
import * as g from '../engine/game.js';
import * as n from '../engine/events.js';
import { closed } from '../engine/core.js';
import { W, H, at, xy } from '../engine/map.js';
import { TERRAIN, CITY, ICE } from '../engine/terrain.js';
import { Board, COLORS, LAND } from './board.js';
import { h, money, shortMoney, feet, plural } from './dom.js';
import { showSetup } from './setup.js';
import { animateDrill } from './drill-view.js';
import { play, drillSound, soundOn, setSound, wakeSound } from './sound.js';
import { netWorthChart } from './chart.js';
import { showHelp } from './help.js';

const SAVE = 'oil-game-save';
const app = document.getElementById('app');
const live = document.getElementById('live');
document.title = GAME_TITLE;

let s = null; // the game
let ui = null; // the page parts
let view = {}; // what is open on screen but not part of the game
let timer = null;

const say = (text) => { live.textContent = text; };
const place = (i) => { const [x, y] = xy(i); return `${x + 1}, ${y + 1}`; };
const badge = (p) => (g.isRival(p)
  ? h('span', { class: 'badge rival', 'aria-hidden': 'true' }, '•')
  : h('span', { class: 'badge', style: { '--c': COLORS[p] } }, p + 1));
const who = (p) => h('p', { class: 'who' }, badge(p), h('span', {}, g.bidderName(s, p)));
const button = (label, onclick, main = false, more = {}) => h('button', { type: 'button', class: main ? 'btn main' : 'btn', onclick, ...more }, label);
const percent = (v) => `${Math.round(v * 100)}%`;
const row = (label, value, cls) => h('tr', { class: cls }, h('th', { scope: 'row' }, label), h('td', {}, value));

function save() {
  try {
    if (s.phase === 'over') localStorage.removeItem(SAVE);
    else localStorage.setItem(SAVE, JSON.stringify(s));
  } catch { /* Storage can be blocked. The game still works without it. */ }
}

function load() {
  try {
    return g.upgrade(JSON.parse(localStorage.getItem(SAVE)));
  } catch { return null; }
}

function setup() {
  clearTimeout(timer);
  s = null;
  ui?.watch.disconnect();
  ui = null;
  const saved = load();
  showSetup(app, {
    saved,
    onStart: (options) => start(g.newGame(options)),
    onResume: () => start(saved),
  });
}

function soundButton() {
  const b = h('button', { type: 'button', onclick: () => { setSound(!soundOn()); label(); play('bid'); } });
  const label = () => { b.textContent = soundOn() ? 'Sound on' : 'Sound off'; };
  label();
  return b;
}

/** Plays what belongs to the latest change in the game, and nothing if it only got redrawn. */
function cue() {
  const a = s.auction, d = s.drill, { news } = s;
  const now = [s.phase, s.turn, a?.stage, a?.log?.length, a?.calls, view.fresh ? 'drilling' : d && `${d.stage} ${d.depth}`, news?.title];
  const was = view.heard ?? now;
  view.heard = now;
  const changed = now.map((v, k) => v !== was[k]);
  if (!changed.includes(true) || view.fresh) return;
  if (changed[0] && s.phase === 'report') play('report');
  else if (s.phase === 'over') play(s.winner.player === null ? 'lose' : 'win');
  else if (s.phase === 'news') play(news.id === 'accident' || news.id === 'slick' || news.id === 'trial' ? 'alarm' : 'paper');
  else if (s.phase === 'auction' && a?.stage === 'sold' && changed[2]) play('sold');
  else if (s.phase === 'auction' && changed[3] && a?.log?.length) play('bid');
  else if (s.phase === 'auction' && changed[4] && a?.calls) play('going');
  else if (d && changed[5]) play({ protest: 'stopped', waiting: 'nothing', dry: 'dry', strike: d.wells > 1 ? 'gusher' : 'strike' }[d.stage]);
}

function start(state) {
  wakeSound();
  s = state;
  view = { select: null };
  const canvas = h('canvas', { tabindex: '0', role: 'application', 'aria-label': 'Game board. Use the arrow keys to move and Enter to choose a square.' });
  const board = new Board(canvas);
  ui = {
    board, canvas,
    tip: h('div', { class: 'tip', hidden: true }),
    turn: h('span', { class: 'num' }), target: h('span', { class: 'num' }), oil: h('span', { class: 'num' }),
    map: h('div', { class: 'map' }), panel: h('section', { class: 'panel', 'aria-label': 'Your move', tabindex: '-1' }),
    strip: h('div', { class: 'strip', style: { '--n': s.players.length } }),
  };
  ui.map.append(canvas, ui.tip);
  app.replaceChildren(h('main', { class: 'game' },
    h('header', { class: 'bar' }, h('h1', {}, GAME_TITLE), ui.turn, ui.target, ui.oil, 
      h('div', { class: 'tools' }, h('button', { type: 'button', onclick: showHelp }, 'Help'), soundButton(), h('button', { type: 'button', onclick: setup }, 'Leave game'))),
    ui.map, ui.panel, ui.strip));
  canvas.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') hover(board.squareAt(e)); });
  canvas.addEventListener('pointerleave', () => hover(null));
  canvas.addEventListener('click', (e) => { const i = board.squareAt(e); if (i !== null) choose(i); });
  canvas.addEventListener('keydown', moveCursor);
  ui.watch = new ResizeObserver(fit);
  ui.watch.observe(ui.map);
  fit();
  render();
}

function fit() {
  const narrow = window.matchMedia('(max-width: 860px)').matches;
  const width = ui.map.clientWidth - (narrow ? 12 : 26), height = narrow ? 1e4 : ui.map.clientHeight - 26;
  if (width === ui.width && height === ui.height) return;
  Object.assign(ui, { width, height });
  ui.board.resize(s, width, height);
}

// ------------------------------------------------------------------ board

function describe(i) {
  const site = s.sites[i], owner = s.owners[s.parcel[i]];
  const lines = [`${TERRAIN[s.terrain[i]].name} (${place(i)})`];
  lines.push(owner === null ? 'Unowned land' : `Land: ${g.bidderName(s, owner)}`);
  if (site.status === 'surveyed') lines.push(`Survey: ${site.survey}% chance of oil`);
  if (site.status === 'well') lines.push(`${site.wells > 1 ? 'Gusher' : 'Well'}: ${s.players[site.player].name}`);
  if (site.status === 'dry') lines.push('Dry hole');
  if (site.status === 'depleted') lines.push('No longer running');
  if (['new', 'surveyed'].includes(site.status) && closed(s, i)) lines.push(closed(s, i));
  return lines;
}

function hover(i) {
  if (i === ui.board.cursor) return;
  ui.board.cursor = i;
  ui.board.draw(s);
  ui.canvas.style.cursor = i !== null && clickable(i) ? 'pointer' : 'default';
  ui.tip.hidden = i === null;
  if (i === null) return;
  ui.tip.replaceChildren(...describe(i).map((line) => h('div', {}, line)));
  const [x, y] = xy(i), u = ui.board.cell;
  const left = ui.canvas.offsetLeft + (x + 1.6) * u, top = ui.canvas.offsetTop + (y + 1.6) * u;
  const w = ui.tip.offsetWidth, tall = ui.tip.offsetHeight;
  ui.tip.style.left = `${left + w > ui.map.clientWidth ? left - w - 2.2 * u : left}px`;
  ui.tip.style.top = `${top + tall > ui.map.clientHeight ? top - tall - 2.2 * u : top}px`;
}

function clickable(i) {
  if (s.phase === 'field') return !s.drill && !g.blocked(s, i);
  if (view.deal) return s.owners[s.parcel[i]] === view.deal.from;
  if (s.phase === 'news') return s.news.pick !== null && n.canSeep(s, s.news.player, i);
  return s.phase === 'dry' && s.dryQueue.length > 0 && g.dryChoices(s, s.dryQueue[0]).includes(i);
}

function choose(i) {
  if (view.deal) {
    if (!clickable(i)) return;
    view.deal.parcel = s.parcel[i];
    render();
    return;
  }
  if (s.phase === 'field' && !s.drill) {
    view.select = i;
    if (!g.blocked(s, i)) g.siteSheet(s, i);
    render();
  } else if (s.phase === 'dry' && g.chooseDry(s, i)) render();
  else if (s.phase === 'news' && n.pickSquare(s, i)) render();
}

function moveCursor(e) {
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (step) {
    e.preventDefault();
    const [x, y] = xy(ui.board.cursor ?? view.select ?? at(W / 2, H / 2));
    const i = at(Math.min(W - 1, Math.max(0, x + step[0])), Math.min(H - 1, Math.max(0, y + step[1])));
    hover(i);
    say(describe(i).join('. '));
  } else if ((e.key === 'Enter' || e.key === ' ') && ui.board.cursor !== null) {
    e.preventDefault();
    choose(ui.board.cursor);
  }
}

// ----------------------------------------------------------------- render

function drawStrip() {
  ui.strip.replaceChildren(...s.players.map((p, i) => h('div', { class: s.phase === 'field' && s.current === i ? 'on' : null, style: { '--c': COLORS[i] } },
    h('div', { class: 'who' }, badge(i), h('span', {}, p.name)),
    h('dl', {},
      h('div', {}, h('dt', {}, 'Cash'), h('dd', { class: `num ${p.cash < 0 ? 'bad' : ''}` }, shortMoney(p.cash))),
      h('div', {}, h('dt', {}, 'Worth'), h('dd', { class: 'num' }, shortMoney(g.netWorth(p))))))));
}

function render() {
  clearTimeout(timer);
  save();
  ui.turn.textContent = s.turnLimit && !s.secret ? `Turn ${s.turn} of ${s.turnLimit}` : `Turn ${s.turn}`;
  ui.target.textContent = s.secret && s.phase !== 'over' ? (s.goal ? 'Secret goal' : 'Secret last turn') : s.goal ? `Goal ${shortMoney(s.goal)}` : 'Highest net worth wins';
  ui.oil.textContent = `Oil ${money(s.barrel)} a barrel`;
  if (!view.fresh) drawStrip(); // while the drill runs, the cash would give the result away

  const b = ui.board;
  b.focus = s.phase === 'auction' && s.auction?.parcel !== undefined ? s.auction.parcel : null;
  b.selected = s.phase === 'field' ? s.drill?.square ?? view.select : null;
  b.marked = s.phase === 'dry' && s.dryQueue.length ? g.dryChoices(s, s.dryQueue[0]) : null;
  if (s.phase === 'news' && s.news.pick) b.marked = s.sites.map((_, i) => i).filter((i) => n.canSeep(s, s.news.player, i));
  b.glow = s.phase === 'news' ? s.news.squares : null;
  if (view.deal) Object.assign(b, { focus: view.deal.parcel, marked: null });
  b.draw(s);

  cue();
  const screens = { auction: auctionScreen, field: fieldScreen, report: reportScreen, dry: dryScreen, news: newsScreen, over: overScreen };
  ui.panel.classList.toggle('paper', s.phase === 'news');
  show(view.deal ? dealScreen() : screens[s.phase]());
}

function show(parts) {
  const hadFocus = ui.panel.contains(document.activeElement) || document.activeElement === document.body;
  ui.panel.replaceChildren(...parts.flat(Infinity).filter(Boolean));
  if (hadFocus) (ui.panel.querySelector('[autofocus]') ?? ui.panel.querySelector('.btn.main') ?? ui.panel).focus({ preventScroll: true });
}

const then = (action) => () => { action(); render(); };

// ---------------------------------------------------------------- auction

function auctionScreen() {
  const a = s.auction;
  if (a.stage === 'none') {
    return [h('h2', {}, 'No land for sale'), h('p', {}, 'Nothing is up for auction this turn.'), button('Go to drilling', then(() => g.leaveAuction(s)), true), dealButton()];
  }
  if (a.stage === 'offer') {
    return [h('h2', {}, 'Land auction'), ...parcelInfo(a),
      a.seller !== null
        ? [who(a.seller), h('p', {}, `This land belongs to ${s.players[a.seller].name}. Do you want to sell it?`),
          h('div', { class: 'row' }, button('Sell it', then(() => g.openAuction(s)), true), button('Keep it', then(() => g.offerParcel(s))))]
        : button('Start the bidding', then(() => g.openAuction(s)), true),
      h('div', { class: 'row' }, a.seller === null && s.swap && button('Offer a different one', then(() => g.offerParcel(s))),
        button('Skip the auction', then(() => g.leaveAuction(s)))), dealButton()];
  }
  if (a.stage === 'sold') {
    const sold = a.bidder !== null;
    say(sold ? `Sold to ${g.bidderName(s, a.bidder)} for ${money(a.price)}` : 'Not sold');
    return [h('h2', {}, sold ? 'Sold!' : 'No bids'),
      sold ? [who(a.bidder), h('p', { class: 'big' }, money(a.price))] : h('p', {}, 'Nobody wanted this one.'),
      button('Go to drilling', then(() => g.leaveAuction(s)), true), dealButton()];
  }
  return bidding();
}

function parcelInfo(a) {
  const squares = g.parcelSquares(s, a.parcel), count = new Map();
  squares.forEach((i) => count.set(s.terrain[i], (count.get(s.terrain[i]) ?? 0) + 1));
  const wells = g.wellsNear(s, a.square);
  const near = wells.beside + wells.diagonal + wells.second + wells.third;
  return [h('p', {}, `${plural(squares.length, 'square')} around ${place(a.square)}: `,
    [...count].sort((x, y) => y[1] - x[1]).map(([t, n]) => `${n} ${TERRAIN[t].name.toLowerCase()}`).join(', '), '.'),
  near > 0 && h('p', { class: 'note' }, nearNote(near))];
}

function bidding() {
  const a = s.auction;
  if (view.bidder !== undefined && view.bidder !== null) return bidForm(view.bidder);
  timer = setTimeout(then(() => g.auctionTick(s)), a.patience > 20 ? 1100 : 600);
  const call = ['', 'Going once…', 'Going twice…'][a.calls];
  return [h('h2', {}, call || 'Bidding is open'),
    h('div', {}, h('p', { class: 'muted' }, a.bidder === null ? 'Opening price' : 'Highest bid'), h('p', { class: 'big' }, money(a.price))),
    a.bidder !== null && who(a.bidder),
    h('p', {}, call ? 'The rival companies are done. Last chance to bid!' : 'Press your number, or your name, to bid. The clock stops while you decide.'),
    h('div', { class: 'bidders' }, s.players.map((p, i) => h('button', { type: 'button', style: { '--c': COLORS[i] }, disabled: i === a.seller, onclick: () => raiseHand(i) }, badge(i), h('span', {}, p.name)))),
    h('ul', { class: 'bids' }, a.log.slice(-5).reverse().map((bid) => h('li', {}, h('span', {}, g.bidderName(s, bid.bidder)), h('span', { class: 'num' }, money(bid.price)))))];
}

function raiseHand(p) {
  if (s?.auction?.stage !== 'bidding' || p === s.auction.seller || view.bidder != null) return;
  view.bidder = p;
  render();
}

function bidForm(p) {
  const a = s.auction, error = h('p', { class: 'bad', role: 'alert' });
  const suggested = Math.ceil((a.price * 1.12 + 1000) / 1000);
  const input = h('input', { type: 'text', inputmode: 'numeric', autofocus: true, 'aria-label': 'Your bid in thousands of dollars', value: Math.min(suggested, Math.floor((a.price + g.MAX_RAISE) / 1000)).toLocaleString('en-US') });
  const amount = () => Number(input.value.replace(/[\s,$]/g, '') || NaN) * 1000;
  const total = h('p', { class: 'num muted' });
  const update = () => { total.textContent = Number.isFinite(amount()) ? `= ${money(amount())}` : ''; };
  input.addEventListener('input', update);
  update();
  const add = (n) => button(`+${shortMoney(n).replace('.00', '').replace('.0', '')}`, () => {
    input.value = Math.floor(((Number.isFinite(amount()) ? amount() : a.price) + n) / 1000).toLocaleString('en-US');
    update();
  });
  const close = () => { view.bidder = null; };
  const form = h('form', {
    style: { display: 'grid', gap: '12px' },
    onsubmit: (e) => {
      e.preventDefault();
      const problem = g.placeBid(s, p, Math.round(amount()));
      if (problem) { error.textContent = problem; return; }
      close();
      render();
    },
  }, h('label', { class: 'field' }, h('span', {}, 'Your bid, in thousands'), input), total,
  h('div', { class: 'row' }, add(10_000), add(50_000), add(250_000)),
  error,
  h('div', { class: 'row' }, h('button', { class: 'btn main' }, 'Place bid'), button('Never mind', then(close))));
  const cash = s.players[p].cash;
  queueMicrotask(() => { input.focus(); input.select(); });
  return [who(p), h('h2', {}, `Beat ${money(a.price)}`), h('p', {}, `You have ${money(cash)}. `, 'You may bid more than that and go into debt.'), form];
}

document.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.ctrlKey || e.metaKey || e.altKey) return;
  const p = Number(e.key) - 1;
  if (s && Number.isInteger(p) && p >= 0 && p < s.players.length && s.auction?.stage === 'bidding') {
    e.preventDefault(); // keep the digit out of the bid box
    raiseHand(p);
  }
});

// ------------------------------------------------------------- land deals

const landOf = (p) => s.owners.flatMap((owner, parcel) => (owner === p ? [parcel] : []));

function dealButton() {
  const sellers = s.players.map((_, p) => p).filter((p) => landOf(p).length);
  if (!g.dealsOpen(s) || !sellers.length) return null;
  return button('Sell land to each other', then(() => { view.deal = { from: sellers[0], to: sellers[0] ? 0 : 1, parcel: null, price: '' }; }));
}

function dealScreen() {
  const d = view.deal, mine = landOf(d.from), error = h('p', { class: 'bad', role: 'alert' });
  if (!mine.includes(d.parcel)) [d.parcel] = mine;
  ui.board.focus = d.parcel;
  ui.board.draw(s);
  const options = (list, chosen, name) => list.map((v) => h('option', { value: v, selected: v === chosen }, name(v)));
  const everyone = s.players.map((_, p) => p);
  const pickOne = (label, list, key, name) => h('label', { class: 'field' }, h('span', {}, label),
    h('select', { onchange: (e) => { d[key] = list[e.target.selectedIndex]; if (key === 'from' && d.to === d.from) d.to = d.from ? 0 : 1; render(); } }, options(list, d[key], name)));
  const price = h('input', { type: 'text', inputmode: 'numeric', value: d.price, autocomplete: 'off', oninput: (e) => { d.price = e.target.value; } });
  const around = (parcel) => { const squares = g.parcelSquares(s, parcel); return `${plural(squares.length, 'square')} at ${place(squares[0])}`; };
  const wells = g.parcelSquares(s, d.parcel).filter((i) => s.sites[i].status === 'well').length;
  return [h('h2', {}, 'Private land deal'),
    h('form', {
      class: 'stack',
      onsubmit: (e) => {
        e.preventDefault();
        const amount = Number(d.price.replace(/[\s,$]/g, '') || NaN), { from, to } = d;
        const problem = g.sellLand(s, from, to, d.parcel, amount);
        if (problem) { error.textContent = problem; return; }
        view.deal = null;
        say(`${s.players[to].name} bought land from ${s.players[from].name} for ${money(amount)}`);
        render();
      },
    },
    pickOne('Seller', everyone.filter((p) => landOf(p).length), 'from', (p) => s.players[p].name),
    pickOne('Land, or choose it on the map', mine, 'parcel', around),
    wells > 0 && h('p', { class: 'note' }, 'Wells on this land stay with the company that drilled them.'),
    pickOne('Buyer', everyone.filter((p) => p !== d.from), 'to', (p) => s.players[p].name),
    h('p', {}, `${s.players[d.to].name} has ${money(s.players[d.to].cash)}. You can't go into debt for a private deal.`),
    h('label', { class: 'field' }, h('span', {}, 'Agreed price, in dollars'), price), error,
    h('div', { class: 'row' }, h('button', { class: 'btn main' }, 'Make the deal'), button('Cancel', then(() => { view.deal = null; }))))];
}

// --------------------------------------------------------------- drilling

const endGo = then(() => { view = { select: null, heard: view.heard }; g.endGo(s); });

function fieldScreen() {
  if (s.drill) return drillScreen();
  const p = s.current, i = view.select;
  const head = [who(p), missedNote(), s.bonusRound && h('p', { class: 'note warn' }, 'Demand for oil has jumped. Everyone gets another go this turn.')];
  if (i === null || i === undefined) {
    const work = g.hasWork(s, p);
    return [...head, h('h2', {}, work ? 'Pick a square to drill' : 'Nowhere to drill'),
      h('p', {}, work ? 'Choose any square on your land, outlined in your color. You can survey as many as you like, but drilling a well ends your go.'
        : 'You have no unused land. Try to win some at the next auction.'),
      button('End go without drilling', endGo, !work), conditions(), legend()];
  }
  const reason = g.blocked(s, i), name = TERRAIN[s.terrain[i]].name;
  if (reason) return [...head, h('h2', {}, name), h('p', {}, reason), button('End go without drilling', endGo), conditions(), legend()];

  const sheet = g.siteSheet(s, i), site = s.sites[i], wells = g.wellsNear(s, i);
  const surveyCost = g.surveyCost(s, i), rigCost = g.rigCost(s, i);
  const near = wells.beside + wells.diagonal + wells.second + wells.third;
  const cost = h('span', { class: 'num' });
  const label = h('span', { class: 'num' });
  const drillButton = button('Drill', () => {
    g.startDrill(s, i, Number(depth.value));
    view.fresh = true;
    render();
  }, site.status === 'surveyed');
  const depth = h('input', { type: 'range', min: 1000, max: sheet.maxDepth, step: 500, value: view.depth ?? sheet.maxDepth, 'aria-label': 'Drilling depth in feet' });
  const update = () => {
    const d = Number(depth.value);
    label.textContent = feet(d);
    cost.textContent = money(rigCost + d * sheet.perFoot);
  };
  depth.addEventListener('input', update);
  update();
  return [...head,
    h('div', {}, h('h2', {}, name), h('p', { class: 'muted' }, `Square ${place(i)}`)),
    site.status === 'surveyed' && h('div', {}, h('p', { class: 'muted' }, 'Survey says'), h('p', { class: 'big' }, `${site.survey}%`), h('p', {}, surveyNote())),
    near > 0 && h('p', { class: 'note' }, nearNote(near)),
    h('table', { class: 'sheet' }, h('tbody', {},
      site.status === 'new' && row('Survey', money(surveyCost)),
      row('Rig and crew', money(rigCost)),
      row('Each foot drilled', money(sheet.perFoot)),
      sheet.seaFloor > 0 && row('Sea floor at', feet(sheet.seaFloor)),
      row('Deepest allowed', feet(sheet.maxDepth)))),
    s.terrain[i] === ICE && !s.pools && h('p', { class: 'note' }, 'Under the ice, oil is always deeper than 19,000 ft.'),
    s.terrain[i] === CITY && h('p', { class: 'note warn' }, 'Clearing a city block adds up to $1 million, and protests can stop the job with no refund.'),
    h('div', {}, h('p', {}, 'Drill to ', label), depth),
    h('table', { class: 'sheet' }, h('tbody', {}, row('Cost to drill', cost, 'total'))),
    h('div', { class: 'row' },
      site.status === 'new' && button(`Survey first (${shortMoney(surveyCost)})`, then(() => { view.depth = Number(depth.value); say(`${g.survey(s, i)}% chance of oil`); play('survey'); }), true),
      drillButton),
    button('End go without drilling', endGo)];
}

function drillScreen() {
  const d = s.drill, i = d.square, player = s.players[s.current], sheet = s.sites[i].sheet;
  if (d.stage === 'protest') {
    return [who(s.current), h('h2', {}, 'Protesters stopped the job'), h('p', {}, `The city won't let you drill here. Cost so far: ${money(d.spent)}, with no refund.`), button('Finish', endGo, true)];
  }
  const canvas = h('canvas', { class: 'drill', role: 'img', 'aria-label': `Drill at ${feet(d.depth)}` });
  if (view.fresh) {
    view.fresh = false;
    queueMicrotask(() => animateDrill(canvas, { terrain: s.terrain[i], sheet, from: d.from, to: d.depth, strike: d.stage === 'strike', gusher: d.wells > 1, onDrill: drillSound, done: render }));
    // Cash and board already include the result, so hide it until the bit arrives.
    ui.board.draw({ ...s, sites: s.sites.map((site, k) => (k === i ? { status: 'surveyed', survey: '…' } : site)) });
    return [who(s.current), h('h2', {}, 'Drilling…'), canvas];
  }
  queueMicrotask(() => animateDrill(canvas, { terrain: s.terrain[i], sheet, from: d.depth, to: d.depth, strike: d.stage === 'strike', gusher: d.wells > 1, still: true }));
  if (d.stage === 'strike') {
    say(`Oil at ${feet(d.depth)}`);
    return [who(s.current), h('h2', {}, d.wells > 1 ? 'It\'s a gusher!' : 'You struck oil!'), canvas,
      h('p', {}, `Oil at ${feet(d.depth)}. `, d.wells > 1 ? 'A gusher pays as much as two wells every turn.' : 'This well pays royalties every turn.'),
      h('table', { class: 'sheet' }, h('tbody', {}, row('Drilling', money(d.spent)), row('Licenses and fittings', money(d.fees)), row('Added to company value', h('span', { class: 'good' }, money(d.value)), 'total'))),
      button('Finish', endGo, true)];
  }
  if (d.stage === 'dry') {
    say('Dry hole');
    return [who(s.current), h('h2', {}, 'Dry hole'), canvas, h('p', {}, `At ${feet(d.depth)} you hit ${d.find}. No oil here.`),
      h('table', { class: 'sheet' }, h('tbody', {}, row('Drilling', money(d.spent), 'total'))), button('Finish', endGo, true)];
  }
  const label = h('span', { class: 'num' }), cost = h('span', { class: 'num' });
  const depth = h('input', { type: 'range', min: Math.min(sheet.maxDepth, d.depth + 500), max: sheet.maxDepth, step: 500, value: sheet.maxDepth, 'aria-label': 'New depth in feet' });
  const update = () => { label.textContent = feet(Number(depth.value)); cost.textContent = money((Number(depth.value) - d.depth) * d.perFoot); };
  depth.addEventListener('input', update);
  update();
  say(`No oil at ${feet(d.depth)}`);
  return [who(s.current), h('h2', {}, 'Nothing yet'), canvas,
    h('p', {}, `At ${feet(d.depth)} you hit ${d.find}. Going deeper now costs ${money(d.perFoot)} a foot.`),
    h('div', {}, h('p', {}, 'Go down to ', label), depth),
    h('table', { class: 'sheet' }, h('tbody', {}, row('Your cash', money(player.cash)), row('Extra cost', cost, 'total'))),
    h('div', { class: 'row' }, button('Drill deeper', then(() => { g.drillDeeper(s, Number(depth.value)); view.fresh = true; }), true), button('Give up', then(() => g.stopDrill(s))))];
}

const nearNote = (near) => (s.pools ? `${plural(near, 'active well')} close by. A pool may reach this far.` : `${plural(near, 'active well')} close by, which makes oil more likely.`);

function surveyNote() {
  if (!s.accuracyKnown) return 'chance of oil, but nobody knows how far off surveys can be';
  return s.pools ? 'chance of oil. High readings are good signs, but surveys can be wrong.' : `chance of oil, give or take ${Math.round(s.surveyError * 100)} points`;
}

/** What players may know about the land in this game. */
function landNote() {
  if (!s.factorsKnown) return 'Nobody knows which land is good in this game. You have to find out.';
  if (s.pools) return 'The oil lies in long pools that were there before the game began, and never move. Every kind of land pays about the same, but costs differ.';
  if (s.style === 'custom') return 'This game uses its own settings for each kind of land:';
  return 'Warm, easy land is cheap to drill and often has oil, but pays little. Sea, swamp and cities cost more and pay more. Oil is likelier next to other wells.';
}

function factorTable() {
  if (s.style !== 'custom' || !s.factorsKnown || s.pools) return null;
  return h('table', { class: 'sheet factors' }, h('thead', {}, h('tr', {}, ['Terrain', 'Oil', 'Cost', 'Life', 'Pay'].map((t) => h('th', {}, t)))),
    h('tbody', {}, s.factors.map((f, t) => f && h('tr', {}, h('th', { scope: 'row' }, TERRAIN[t].name), [f.oil, f.drill, f.life, s.payoff[t]].map((v) => h('td', {}, v))))));
}

/** Tells the table who the news made miss this turn. */
const missedNote = () => s.missed.length > 0 && h('p', { class: 'note' }, `${s.missed.map((p) => s.players[p].name).join(', ')} had to miss a go.`);

/** Everything the news has changed, so nobody has to remember it. */
function conditions() {
  const parks = Object.keys(s.parks).length;
  return [
    s.embargo && h('p', { class: 'note warn' }, 'Oil embargo: this turn you may also drill in cities, parks and reservations you own.'),
    s.banned && h('p', { class: 'note' }, `Drilling is banned on this terrain: ${TERRAIN[s.banned].name.toLowerCase()}.`),
    h('table', { class: 'sheet' }, h('tbody', {},
      row('Interest on debt', percent(s.interest)),
      row('Tax on royalties', percent(s.tax)),
      s.surveyExtra > 0 && row('Extra per survey', money(s.surveyExtra)),
      s.drillExtra > 0 && row('Extra per rig', money(s.drillExtra)),
      parks > 0 && row('Parks and reservations', `${parks}, striped on the map`))),
  ];
}

function legend() {
  return h('details', { class: 'push', open: window.innerHeight > 760 }, h('summary', {}, 'Map key'),
    h('div', { class: 'key' }, LAND.map((color, t) => t > 0 && h('span', {}, h('i', { style: { background: color } }), TERRAIN[t].name))),
    h('p', { class: 'muted', style: { 'margin-top': '10px' } }, landNote()), factorTable());
}

// ------------------------------------------------------- end of the turn

function reportScreen() {
  const order = s.players.map((_, p) => p).sort((a, b) => g.netWorth(s.players[b]) - g.netWorth(s.players[a]));
  return [h('h2', {}, `Turn ${s.turn} results`), missedNote(),
    order.map((p) => {
      const r = s.report[p];
      return h('details', { class: 'standing', open: s.players.length <= 2 },
        h('summary', {}, h('span', { class: 'who', style: { display: 'inline-flex', width: 'calc(100% - 20px)' } }, h('span', {}, badge(p), s.players[p].name), h('span', { class: 'num' }, shortMoney(r.net)))),
        h('table', { class: 'sheet' }, h('tbody', {},
          r.lines.map((line) => row(`${plural(line.wells, 'well')}, ${TERRAIN[line.terrain].name.toLowerCase()}`, money(line.amount))),
          !r.lines.length && row('Royalties', money(0)),
          r.tax > 0 && row('Tax', money(-r.tax)),
          r.interest > 0 && row('Interest on debt', money(-r.interest)),
          r.earned > 0 && row('Land sold', money(r.earned)),
          r.spent > 0 && row('Spent this turn', money(-r.spent)),
          row('Cash', h('span', { class: r.cash < 0 ? 'bad' : null }, money(r.cash)), 'total'))),
        s.records[p] && h('p', { class: 'note' }, `On record for ${n.MARKS[s.records[p]]}.${s.underInvestigation === p ? ' Under investigation.' : ''}`));
    }),
    button(s.winner ? 'See who won' : 'Next', then(() => g.leaveReport(s)), true)];
}

function dryScreen() {
  const next = s.dryQueue[0];
  const log = s.dryLog.map((e) => h('p', {}, `${s.players[e.player].name}: a ${TERRAIN[e.terrain].name.toLowerCase()} well at ${place(e.square)} ran dry.`));
  if (next) {
    const choices = g.dryChoices(s, next);
    return [h('h2', {}, 'A well is running dry'), log, who(next.player),
      h('p', {}, `One of your ${TERRAIN[next.terrain].name.toLowerCase()} wells has failed. Choose which one to close, here or on the board.`),
      h('div', { class: 'row' }, choices.map((i) => button(`${place(i)}${s.sites[i].wells > 1 ? ' (gusher)' : ''}`, () => choose(i))))];
  }
  return [h('h2', {}, 'Wells run dry'), log, button('Next', then(() => g.leaveDry(s)), true)];
}

function newsScreen() {
  const { news } = s;
  say([news.title, ...news.text].join('. '));
  return [h('div', { class: 'masthead' }, h('span', {}, PAPER_TITLE), h('span', { class: 'num' }, `Turn ${s.turn}`)),
    h('h2', {}, news.title),
    news.player !== null && who(news.player),
    news.text.map((line) => h('p', {}, line)),
    news.choices && h('div', { class: 'answers' }, news.choices.map((c, k) => h('button', { type: 'button', class: 'btn', onclick: then(() => n.answerNews(s, k)) }, c.label, h('small', {}, c.hint)))),
    !news.choices && !news.pick && button(s.winner ? 'See who won' : 'Turn the page', then(() => n.leaveNews(s)), true)];
}

function overScreen() {
  const order = s.players.map((_, p) => p).sort((a, b) => g.netWorth(s.players[b]) - g.netWorth(s.players[a]));
  const win = s.winner.player;
  const title = s.winner.seized ? 'Congress owns it all now' : win === null ? 'Out of time' : `${s.players[win].name} wins`;
  say(title);
  return [h('h2', { style: { 'font-size': '40px' } }, title),
    s.winner.seized && h('p', {}, `The industry was seized, so the game ends here. ${s.players[win].name} was ahead and wins.`),
    h('p', {}, win === null ? `Neither company reached ${money(s.goal)}.` : `Net worth: ${money(g.netWorth(s.players[win]))} after ${plural(s.turn, 'turn')}.`),
    h('table', { class: 'sheet' }, h('tbody', {}, order.map((p) => row(h('span', { class: 'who' }, badge(p), s.players[p].name), money(g.netWorth(s.players[p])))))),
    button('New game', setup, true),
    s.history.length > 1 && h('div', {}, h('h3', {}, 'Net worth by turn'), netWorthChart(s.history, s.players.map((p) => p.name)))];
}

setup();
