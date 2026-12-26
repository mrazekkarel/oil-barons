import { GAME_TITLE, PAPER_TITLE } from '../config.js';
import * as g from '../engine/game.js';
import * as n from '../engine/events.js';
import { closed } from '../engine/core.js';
import { MOVES, onMove } from '../engine/moves.js';
import { auctionBeat, botMove, botOffer, botRefuses, isBot } from '../engine/bot.js';
import { GEAR, SPECIALTIES, errorShare, gearPrice } from '../engine/perks.js';
import { W, H, at, xy } from '../engine/map.js';
import { TERRAIN, CITY, ICE } from '../engine/terrain.js';
import { Board, COLORS, LAND } from './board.js';
import { h, money, shortMoney, feet, plural } from './dom.js';
import { showSetup } from './setup.js';
import { animateDrill } from './drill-view.js';
import { play, drillSound, soundOn, setSound, wakeSound } from './sound.js';
import { netWorthChart } from './chart.js';
import { showHelp } from './help.js';
import { showLobby } from './lobby.js';
import { mapView } from './map-view.js';
import { Scenery } from './scenery.js';
import { showStats } from './stats.js';
import { openChat, EMOJI } from './chat.js';
import { showRecords, readRecords, toast, watchGame } from './records.js';
import { cleanDate, dailyOptions, dailyResult, today } from '../daily.js';
import { hostGame, joinGame, newToken, cleanCode } from '../online/net.js';
import { applyPatch } from '../online/view.js';

const SAVE = 'oil-game-save', DAILY = 'oil-game-daily'; // a daily challenge doesn't take the place of a normal game
const app = document.getElementById('app');
const live = document.getElementById('live');
document.title = GAME_TITLE;

let s = null; // the game
let ui = null; // the page parts
let view = {}; // what is open on screen but not part of the game
let timer = null;
let net = null; // the online game: its session, and the latest news about the table. Null when everyone is at this screen.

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
  if (net) return; // the host's session saves online games
  const key = s.daily ? DAILY : SAVE;
  try {
    if (s.phase === 'over') localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(s));
  } catch { /* Storage can be blocked. The game still works without it. */ }
}

function load(key = SAVE) {
  try {
    return g.upgrade(JSON.parse(localStorage.getItem(key)));
  } catch { return null; }
}

function closeTable() {
  clearTimeout(timer);
  s = null;
  view = {};
  ui?.watch.disconnect();
  ui = null;
}

/** asked is the date of a challenge that a link leads to. */
function setup(notice = '', invite = null, asked = null) {
  closeTable();
  const saved = load(), going = load(DAILY), date = cleanDate(asked ?? '') ?? today();
  showSetup(app, {
    daily: {
      date: going?.daily ?? date, going: Boolean(going), result: going ? null : readRecords().daily[date],
      go: (name) => start(going ?? g.newGame(dailyOptions(date, name, Boolean(readRecords().daily[date])))),
    },
    saved, invite, notice, online: openGames(),
    onStart: (options) => start(g.newGame(options)),
    onResume: () => start(saved),
    onHost: (options, name, summary) => host({ options, name, summary }),
    onJoin: (code, name) => join({ code, name, token: newToken() }),
  });
}

// ----------------------------------------------------------- online games
// This browser remembers the game it hosts and the one it joined, so both can
// be picked up again. SEAT is only for this tab: with it, a reload goes
// straight back to the table.

const HOSTED = 'oil-game-hosted', JOINED = 'oil-game-joined', SEAT = 'oil-game-seat';
const keep = (store, key, value) => {
  try {
    if (value === null) window[store].removeItem(key);
    else window[store].setItem(key, JSON.stringify(value));
  } catch { /* As in save(). */ }
};
const recall = (store, key) => { try { return JSON.parse(window[store].getItem(key)); } catch { return null; } };

function hostedGame() {
  const saved = recall('localStorage', HOSTED);
  return saved?.room?.s && saved.room.s.phase !== 'over' && g.upgrade(saved.room.s) ? saved : null;
}

function openGames() {
  const mine = hostedGame(), joined = recall('localStorage', JOINED), list = [];
  if (mine) list.push({ text: `Online game you host: turn ${mine.room.s.turn}, ${mine.room.seats.map((seat) => seat.name).join(', ')}. Hosting a new one replaces it.`, label: 'Open it again', go: () => host({ saved: mine }) });
  if (joined?.code) list.push({ text: `You were playing online as ${joined.name}, in game ${joined.code}.`, label: 'Go back to it', go: () => join(joined) });
  return list;
}

function hangUp() {
  net?.chat.close();
  net = null;
  keep('sessionStorage', SEAT, null);
}

function connect(open, seat) {
  wakeSound();
  closeTable();
  keep('sessionStorage', SEAT, seat);
  net?.chat.close();
  const mine = net = { status: null, room: null, queue: [], session: null, chat: openChat({ say: (text) => mine.session.say(text), bubble }) };
  // A session can still have something to say after we have left it.
  const only = (fn) => (value) => { if (net === mine) fn(value); };
  mine.session = open({
    update: only(receive),
    problem: only(problem),
    chat: (lines, fresh) => { if (net === mine) mine.chat.add(lines, fresh); },
    status: only((text) => { net.status = text; if (ui) showStatus(); else lobby(); }),
    end: only((text) => { hangUp(); setup(text); }),
  });
  lobby();
}

const host = ({ options, name, summary, saved }) => connect((on) => hostGame({ options, name, summary, saved, on, onSave: (data) => keep('localStorage', HOSTED, data) }), { host: true });
const join = ({ code, name, token }) => connect((on) => joinGame({ code, name, token, on }), { code, name, token });

function leaveOnline() {
  const { session } = net;
  hangUp();
  if (session.isHost && !hostedGame()) keep('localStorage', HOSTED, null);
  session.leave();
  setup();
}

/** The Leave game button. A host who leaves stops the game for everyone, so ask first. */
function leaveGame() {
  if (!net) return setup();
  if (!net.session.isHost || s?.phase === 'over') return leaveOnline();
  const dialog = h('dialog', { class: 'help', 'aria-labelledby': 'leave-title' }, h('h2', { id: 'leave-title' }, 'Stop the game for everyone?'),
    h('p', {}, 'You are the host, so the others can\'t go on without you. The game is saved, and you can open it again from the first page.'),
    h('form', { method: 'dialog', class: 'row' }, h('button', { class: 'btn main', value: 'stay', autofocus: true }, 'Keep playing'), h('button', { class: 'btn', value: 'leave' }, 'Stop and leave')));
  dialog.addEventListener('close', () => { dialog.remove(); if (dialog.returnValue === 'leave' && net) leaveOnline(); });
  document.body.append(dialog);
  return dialog.showModal();
}

function lobby() {
  if (net.session) showLobby(app, { session: net.session, room: net.room, status: net.status, onLeave: leaveOnline });
}

function showStatus() {
  ui.lost.hidden = !net?.status;
  ui.lost.textContent = net?.status ?? '';
}

/** Takes in what the host sent. While the drill runs it waits, so as not to give the result away. */
function receive(message) {
  if (view.animating) return void net.queue.push(message);
  const old = s, was = net.room;
  net.room = message;
  if (window.location.hash) window.history.replaceState(null, '', window.location.pathname + window.location.search);
  if (!message.patch) {
    if (ui) closeTable();
    return lobby();
  }
  s = applyPatch(old, message.patch);
  if (!net.session.isHost) {
    const { code } = net.session, { name, token } = recall('sessionStorage', SEAT) ?? {};
    if (token) keep('localStorage', JOINED, s.phase === 'over' ? null : { code, name, token });
  }
  if (!ui) return start(s);
  const d = s.drill;
  if (s.phase !== old.phase || s.turn !== old.turn || s.current !== old.current || (old.drill && !d)) Object.assign(view, { select: null, depth: undefined });
  if (d && d.stage !== 'protest' && (d.square !== old.drill?.square || d.depth !== old.drill.depth) && !document.hidden) view.fresh = true;
  const i = view.select;
  if (i !== null && old.sites[i].status === 'new' && s.sites[i].status === 'surveyed') { say(`${s.sites[i].survey}% chance of oil`); play('survey'); }
  if (!g.dealsOpen(s) || (view.deal && !landOf(view.deal.from).length)) view.deal = null;
  // What another company looks at stays marked, so everyone can follow.
  const { you } = message, typing = view.deal || (was.info.hand === you && message.info.hand === you);
  return render(!typing); // don't wipe a form that someone is filling in
}

/** The drill has reached the bottom. Shows the result, and whatever came in meanwhile. */
function landed(token) {
  if (view.animating !== token) return;
  view.animating = null;
  const waiting = net?.queue.splice(0) ?? [];
  if (!waiting.length) render();
  waiting.forEach(receive);
}

function problem(text) {
  const line = ui?.panel.querySelector('[role=alert]');
  if (line) line.textContent = text;
  else if (ui) ui.panel.prepend(h('p', { class: 'note warn', role: 'alert' }, text));
  say(text);
}

const act = (type, more = {}) => net.session.act({ type, step: net.room.info.step, ...more });
const me = () => net.room.you;
const absent = (p) => { const seat = net.room.info.seats[p]; return !seat.online || seat.away; };
/** May this screen move for a company? The host also moves for whoever is missing. */
const mine = (p) => !isBot(s, p) && (!net || p === me() || (net.session.isHost && absent(p)));
const people = () => s.players.map((_, p) => p).filter((p) => !isBot(s, p));
const names = (list) => list.map((p) => s.players[p].name).join(', ');

/** Shows the buttons to whoever has the move, and tells the others who they are waiting for. */
function mover(p, ...controls) {
  if (mine(p)) return [net && p !== me() && h('p', { class: 'note' }, `${s.players[p].name} isn't here, so you play for them.`), controls];
  const name = s.players[p].name;
  if (isBot(s, p)) return h('div', { class: 'wait' }, h('p', {}, `${name} is playing.`), !net && button('Skip ahead', skipBots));
  return h('div', { class: 'wait' }, h('p', {}, absent(p) ? `${name} isn't here. The host plays for them.` : `Waiting for ${name}.`),
    net.session.isHost && button(`Play for ${name}`, () => act('away', { seat: p })));
}

/** A button that turns the page. Online, the page turns when everyone has pressed it. */
function turnButton(label, action) {
  if (!net) return button(label, then(action), true);
  const { votes } = net.room.info, left = s.players.map((_, p) => p).filter((p) => !absent(p) && !isBot(s, p) && !votes.includes(p));
  if (!votes.includes(me())) return [button(label, () => act('ready'), true), votes.length > 0 && h('p', { class: 'muted' }, `Ready: ${names(votes)}.`)];
  return h('div', { class: 'wait' }, h('p', {}, `Waiting for ${names(left)}.`), net.session.isHost && button('Go on without waiting', () => act('force')));
}

// ------------------------------------------------------- computer players
// On one screen they move from here, one step at a time so that people can
// follow. Online, the host's room does it.

/** One step of the computer player that has to move. Returns false if a person has to. */
function botStep() {
  const cmd = botMove(s);
  if (!cmd) return false;
  MOVES[cmd.type](s, cmd);
  if (cmd.type === 'survey') { view.select = cmd.i; play('survey'); }
  if (cmd.type === 'endGo') view = { select: null, heard: view.heard };
  view.fresh = ['drill', 'deeper'].includes(cmd.type) && s.drill?.stage !== 'protest';
  return true;
}

/** Winds the clock for the next step, if there is one. */
function wakeBots() {
  if (net || view.fresh || view.animating || view.deal || !isBot(s, onMove(s))) return;
  timer = setTimeout(() => { botStep(); render(); }, s.drill ? 1300 : s.phase === 'field' ? 650 : 1100);
}

/** Plays on without the pictures until a person has to do something. */
function skipBots() {
  view.animating = null;
  for (let k = 0; k < 1000 && botStep(); k++);
  view.fresh = false;
  render();
}

/** Keeps an eye out for records and achievements. */
function watchRecords() {
  const own = net ? [me()] : people();
  watchGame(s, { own, personal: Boolean(net) || s.mode === 'solo' || own.length === 1, online: Boolean(net) }).forEach((name) => {
    toast('Achievement:', name);
    play('medal');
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
    lost: h('p', { class: 'lost', role: 'status', hidden: true }),
    map: h('div', { class: 'map' }), panel: h('section', { class: 'panel', 'aria-label': 'Your move', tabindex: '-1' }),
    strip: h('div', { class: 'strip', style: { '--n': s.players.length } }),
  };
  const layer = h('canvas', { class: 'scenery', 'aria-hidden': 'true' });
  ui.scenery = new Scenery(board, layer);
  ui.map.append(mapView(board, [layer, ui.tip], { game: shown, usable: clickable, onTap: choose, onMove: () => { ui.scenery.update(scene()); placeTip(); } }));
  app.replaceChildren(h('main', { class: 'game' },
    h('header', { class: 'bar' }, h('h1', {}, GAME_TITLE), ui.turn, ui.target, ui.oil, net && h('span', { class: 'num' }, `Game ${net.session.code}`), s.daily && h('span', { class: 'num' }, `Daily ${s.daily}`),
      h('div', { class: 'tools' }, h('button', { type: 'button', onclick: () => showStats(s, view.animating || view.fresh ? s.drill.square : null) }, 'Charts'),
        h('button', { type: 'button', onclick: showHelp }, 'Help'), soundButton(), h('button', { type: 'button', onclick: leaveGame, 'aria-label': 'Leave game' }, 'Leave'))),
    ui.lost, ui.map, ui.panel, ui.strip));
  showStatus();
  canvas.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') hover(board.squareAt(e)); });
  canvas.addEventListener('pointerleave', () => hover(null));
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
  ui.board.resize(shown(), width, height);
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

/** The game as the board may show it: while a drill runs, without its result. */
function shown() {
  const hide = view.animating || view.fresh ? s.drill?.square : undefined;
  return hide === undefined ? s : { ...s, sites: s.sites.map((site, k) => (k === hide ? { status: 'surveyed', survey: '…' } : site)) };
}

/** What the news puts on the map, if anything. */
const scene = () => (s.phase === 'news' && s.news.scene && s.news.squares.length ? { kind: s.news.scene, squares: s.news.squares } : null);

function paint() {
  ui.board.draw(shown());
  ui.scenery.update(scene());
}

function hover(i) {
  if (i === ui.board.cursor) return;
  ui.board.cursor = i;
  paint();
  ui.canvas.style.cursor = i !== null && clickable(i) ? 'pointer' : 'default';
  ui.tip.hidden = i === null;
  if (i === null) return;
  ui.tip.replaceChildren(...describe(i).map((line) => h('div', {}, line)));
  placeTip();
}

function placeTip() {
  const { board, tip, canvas } = ui, u = board.cell;
  if (board.cursor === null || tip.hidden) return;
  const [x, y] = xy(board.cursor), left = (x + 1.6) * u - board.left, top = (y + 1.6) * u - board.top, w = tip.offsetWidth, tall = tip.offsetHeight;
  tip.style.left = `${Math.max(0, left + w > canvas.clientWidth ? left - w - 2.2 * u : left)}px`;
  tip.style.top = `${Math.max(0, top + tall > canvas.clientHeight ? top - tall - 2.2 * u : top)}px`;
}

function clickable(i) {
  if (view.animating) return false;
  if (view.deal) return s.owners[s.parcel[i]] === view.deal.from;
  if (s.phase === 'field') return mine(s.current) && !s.drill && !g.blocked(s, i);
  if (s.phase === 'news') return s.news.pick !== null && mine(s.news.player) && n.canSeep(s, s.news.player, i);
  return s.phase === 'dry' && s.dryQueue.length > 0 && mine(s.dryQueue[0].player) && g.dryChoices(s, s.dryQueue[0]).includes(i);
}

function choose(i) {
  if (view.deal) {
    if (!clickable(i)) return;
    view.deal.parcel = s.parcel[i];
    render();
    return;
  }
  if (s.phase === 'field' && !s.drill) {
    if (!mine(s.current)) return;
    if (view.select !== i) view.depth = undefined;
    view.select = i;
    if (!g.blocked(s, i)) {
      if (!net) g.siteSheet(s, i);
      else if (!s.sites[i].sheet) act('open', { i });
    }
    render();
  } else if (net) {
    if (clickable(i)) act(s.phase === 'dry' ? 'dry' : 'pick', { i });
  } else if (s.phase === 'dry' && g.chooseDry(s, i)) render();
  else if (s.phase === 'news' && n.pickSquare(s, i)) render();
}

function moveCursor(e) {
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (step) {
    e.preventDefault();
    const [x, y] = xy(ui.board.cursor ?? view.select ?? at(W / 2, H / 2));
    const i = at(Math.min(W - 1, Math.max(0, x + step[0])), Math.min(H - 1, Math.max(0, y + step[1])));
    ui.board.reveal(shown(), i);
    hover(i);
    say(describe(i).join('. '));
  } else if ((e.key === 'Enter' || e.key === ' ') && ui.board.cursor !== null) {
    e.preventDefault();
    choose(ui.board.cursor);
  }
}

// ----------------------------------------------------------------- render

function drawStrip() {
  const bubbles = [...ui.strip.querySelectorAll('.bubble')].map((el) => [el, Number(el.parentElement.dataset.seat)]);
  ui.strip.replaceChildren(...s.players.map((p, i) => h('div', { 'data-seat': i, class: [s.phase === 'field' && s.current === i && 'on', net && absent(i) && 'gone'].filter(Boolean).join(' '), style: { '--c': COLORS[i] } },
    h('div', { class: 'who' }, badge(i), h('span', {}, p.name, net && i === me() && ' (you)', net && absent(i) && ' (away)', p.bot && h('small', {}, ` ${p.bot}`, h('span', { class: 'wide-only' }, ' computer')))),
    p.specialty && h('p', { class: 'perk', title: SPECIALTIES[p.specialty].hint }, SPECIALTIES[p.specialty].name),
    h('dl', {},
      h('div', {}, h('dt', {}, 'Cash'), h('dd', { class: `num ${p.cash < 0 ? 'bad' : ''}` }, shortMoney(p.cash))),
      h('div', {}, h('dt', {}, 'Worth'), h('dd', { class: 'num' }, shortMoney(g.netWorth(p)))),
      s.trading && h('div', {}, h('dt', {}, 'Tank'), h('dd', { class: 'num' }, shortMoney(g.tankValue(s, i))))))));
  bubbles.forEach(([el, i]) => ui.strip.children[i]?.append(el));
}

/** Shows what a player just said next to their name. */
function bubble({ by, text }) {
  const home = s && ui?.strip.children[by];
  if (!home) return;
  home.querySelector('.bubble')?.remove();
  const el = h('p', { class: EMOJI.includes(text) ? 'bubble face' : 'bubble', 'aria-hidden': 'true' }, text);
  home.append(el);
  setTimeout(() => el.remove(), 5000);
}

function render(panel = true) {
  clearTimeout(timer);
  save();
  ui.turn.textContent = s.turnLimit && !s.secret ? `Turn ${s.turn} of ${s.turnLimit}` : `Turn ${s.turn}`;
  ui.target.textContent = s.secret && s.phase !== 'over' ? (s.goal ? 'Secret goal' : 'Secret last turn') : s.goal ? `Goal ${shortMoney(s.goal)}` : 'Highest net worth wins';
  ui.oil.textContent = `Oil ${money(g.oilPrice(s))} a barrel`;
  if (!view.fresh) drawStrip(); // while the drill runs, the cash would give the result away

  const b = ui.board;
  b.focus = s.phase === 'auction' && s.auction?.parcel !== undefined ? s.auction.parcel : null;
  b.selected = s.phase === 'field' ? s.drill?.square ?? view.select : null;
  b.marked = s.phase === 'dry' && s.dryQueue.length ? g.dryChoices(s, s.dryQueue[0]) : null;
  if (s.phase === 'news' && s.news.pick) b.marked = s.sites.map((_, i) => i).filter((i) => n.canSeep(s, s.news.player, i));
  b.glow = s.phase === 'news' ? s.news.squares : null;
  if (view.deal) Object.assign(b, { focus: view.deal.parcel, marked: null });
  // Zoomed in, move along to whatever comes up.
  const spot = s.phase === 'auction' ? s.auction?.square : s.phase === 'news' ? s.news.squares[0] : s.phase === 'field' ? s.drill?.square : undefined;
  if (spot !== undefined && spot !== view.spot) b.reveal(shown(), spot);
  view.spot = spot;
  paint();
  if (!view.fresh) watchRecords();
  if (!net && g.dealsOpen(s) && s.offered !== s.turn) Object.assign(s, { offered: s.turn, offer: botOffer(s) });

  cue();
  const screens = { auction: auctionScreen, field: fieldScreen, report: reportScreen, dry: dryScreen, news: newsScreen, over: overScreen };
  if (!panel) return;
  ui.panel.classList.toggle('paper', s.phase === 'news');
  show(view.deal ? dealScreen() : screens[s.phase]());
  wakeBots();
}

function show(parts) {
  const hadFocus = ui.panel.contains(document.activeElement) || document.activeElement === document.body;
  ui.panel.replaceChildren(...parts.flat(Infinity).filter(Boolean));
  if (hadFocus) (ui.panel.querySelector('[autofocus]') ?? ui.panel.querySelector('.btn.main') ?? ui.panel).focus({ preventScroll: true });
}

/** A handler for a button. Online, "move" is sent to the host instead, and the screen changes when the answer comes. */
const then = (action, move) => () => {
  if (net && move) return act(...move);
  action();
  return render();
};

// ---------------------------------------------------------------- auction

function auctionScreen() {
  const a = s.auction;
  if (a.stage === 'none') {
    return [h('h2', {}, 'No land for sale'), h('p', {}, 'Nothing is up for auction this turn.'), turnButton('Go to drilling', () => g.leaveAuction(s)), dealButton()];
  }
  if (a.stage === 'offer') {
    return [h('h2', {}, 'Land auction'), ...parcelInfo(a),
      a.seller !== null
        ? [who(a.seller), h('p', {}, `This land belongs to ${s.players[a.seller].name}. Do you want to sell it?`),
          mover(a.seller, h('div', { class: 'row' }, button('Sell it', then(() => g.openAuction(s), ['sell', { yes: true }]), true), button('Keep it', then(() => g.offerParcel(s), ['sell', { yes: false }]))))]
        : button('Start the bidding', then(() => g.openAuction(s), ['vote', { choice: 'start' }]), true),
      (a.seller === null || (!net && mine(a.seller))) && h('div', { class: 'row' }, a.seller === null && s.swap && button('Offer a different one', then(() => g.offerParcel(s), ['vote', { choice: 'other' }])),
        button('Skip the auction', then(() => g.leaveAuction(s), ['vote', { choice: 'skip' }]))),
      net && a.seller === null && offerVotes(), dealButton()];
  }
  if (a.stage === 'sold') {
    const sold = a.bidder !== null;
    say(sold ? `Sold to ${g.bidderName(s, a.bidder)} for ${money(a.price)}` : 'Not sold');
    return [h('h2', {}, sold ? 'Sold!' : 'No bids'),
      sold ? [who(a.bidder), h('p', { class: 'big' }, money(a.price))] : h('p', {}, 'Nobody wanted this one.'),
      turnButton('Go to drilling', () => g.leaveAuction(s)), dealButton()];
  }
  return bidding();
}

function offerVotes() {
  const { votes } = net.room.info;
  return [h('p', { class: 'muted' }, 'Bidding starts as soon as one of you wants it. ', s.swap ? 'For anything else, you all have to vote.' : 'To skip it, you all have to agree.'),
    votes.length > 0 && h('p', {}, `Voted: ${names(votes)}.`),
    votes.includes(me()) && net.session.isHost && button('Count the votes now', () => act('force'))];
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
  const hand = net ? net.room.info.hand : view.bidder ?? null;
  if (hand !== null && (!net || hand === me())) return bidForm(hand);
  if (!net) timer = setTimeout(then(() => auctionBeat(s)), a.patience > 20 ? 1100 : 600);
  const call = ['', 'Going once…', 'Going twice…'][a.calls], others = net && hand !== null, bidder = net ? me() : people().length === 1 ? people()[0] : null;
  return [h('h2', {}, call || 'Bidding is open'),
    h('div', {}, h('p', { class: 'muted' }, a.bidder === null ? 'Opening price' : 'Highest bid'), h('p', { class: 'big' }, money(a.price))),
    a.bidder !== null && who(a.bidder),
    h('p', {}, others ? `${s.players[hand].name} is thinking about a bid. The clock has stopped.` : call ? 'The rival companies are done. Last chance to bid!'
      : `Press ${bidder !== null ? 'the button' : 'your number, or your name,'} to bid. The clock stops while you decide.`),
    bidder !== null ? button(bidder === a.seller ? 'You can\'t bid on your own land' : 'Make a bid', () => raiseHand(bidder), true, { disabled: others || bidder === a.seller })
      : h('div', { class: 'bidders' }, people().map((i) => h('button', { type: 'button', style: { '--c': COLORS[i] }, disabled: i === a.seller, onclick: () => raiseHand(i) }, badge(i), h('span', {}, s.players[i].name)))),
    h('ul', { class: 'bids' }, a.log.slice(-5).reverse().map((bid) => h('li', {}, h('span', {}, g.bidderName(s, bid.bidder)), h('span', { class: 'num' }, money(bid.price)))))];
}

function raiseHand(p) {
  if (s?.auction?.stage !== 'bidding' || isBot(s, p) || p === s.auction.seller || view.bidder != null) return;
  if (net) return void (p === me() && act('hand'));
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
      if (net) return void act('bid', { amount: Number.isFinite(amount()) ? Math.round(amount()) : 0 });
      const wrong = g.placeBid(s, p, Math.round(amount()));
      if (wrong) { error.textContent = wrong; return; }
      close();
      render();
    },
  }, h('label', { class: 'field' }, h('span', {}, 'Your bid, in thousands'), input), total,
  h('div', { class: 'row' }, add(10_000), add(50_000), add(250_000)),
  error,
  h('div', { class: 'row' }, h('button', { class: 'btn main' }, 'Place bid'), button('Never mind', then(close, ['unhand']))));
  const cash = s.players[p].cash;
  queueMicrotask(() => { input.focus(); input.select(); });
  return [who(p), h('h2', {}, `Beat ${money(a.price)}`), h('p', {}, `You have ${money(cash)}. `, 'You may bid more than that and go into debt.', s.players[p].specialty === 'land' && ' Your land agents take 20% off what you pay.', net && ' The others wait 20 seconds at most.'), form];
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
  if (net) {
    const from = landOf(me()).length ? me() : sellers[0];
    return [openDeals(), button('Offer someone a land deal', then(() => { view.deal = { from, to: from === me() ? (me() ? 0 : 1) : me(), parcel: null, price: '' }; }))];
  }
  const from = sellers.find((p) => !isBot(s, p)) ?? sellers[0];
  const to = isBot(s, from) ? people()[0] : from ? 0 : 1;
  return [openDeals(), button(people().length === 1 ? 'Offer a land deal' : 'Sell land to each other', then(() => { view.deal = { from, to, parcel: null, price: '' }; }))];
}

/** Offers that wait for an answer: online those you made or got, and on one screen what a computer player wants. */
function openDeals() {
  const list = net ? net.room.info.deals.filter((d) => d.from === me() || d.to === me()) : s.offer && s.owners[s.offer.parcel] === s.offer.from ? [s.offer] : [];
  return list.map((d) => {
    const you = net ? me() : d.by === d.from ? d.to : d.from, selling = d.from === you, other = s.players[selling ? d.to : d.from].name, squares = g.parcelSquares(s, d.parcel);
    const what = `${plural(squares.length, 'square')} at ${place(squares[0])} for ${money(d.price)}`;
    const answer = (yes) => () => {
      if (net) return act('answerDeal', { id: d.id, yes });
      const wrong = yes ? g.sellLand(s, d.from, d.to, d.parcel, d.price) : null;
      if (!wrong) s.offer = null;
      render();
      return wrong && problem(wrong);
    };
    if (d.by === you) return h('div', { class: 'deal' }, h('p', {}, `You offered to ${selling ? 'sell' : 'buy'} ${what}. Waiting for ${other}.`), button('Take it back', answer(false)));
    return h('div', { class: 'deal' }, !net && people().length > 1 && who(you), h('p', {}, `${other} wants to ${selling ? 'buy' : 'sell you'} ${what}.`),
      h('div', { class: 'row' }, button(selling ? 'Sell it' : 'Buy it', answer(true)), button('No, thanks', answer(false)),
        button('Show on the map', () => { ui.board.focus = d.parcel; ui.board.reveal(s, squares[0]); paint(); })));
  });
}

/** Online you can only trade for yourself, and two computer players don't need your help: one side is always you. */
function keepMeIn(d, changed) {
  const you = net ? [me()] : people();
  if (you.includes(d.from) || you.includes(d.to)) return;
  [d[changed === 'from' ? 'to' : 'from']] = you;
}

function dealScreen() {
  const d = view.deal, mine = landOf(d.from), error = h('p', { class: 'bad', role: 'alert' });
  if (!mine.includes(d.parcel)) [d.parcel] = mine;
  ui.board.focus = d.parcel;
  paint();
  const options = (list, chosen, name) => list.map((v) => h('option', { value: v, selected: v === chosen }, name(v)));
  const everyone = s.players.map((_, p) => p);
  const pickOne = (label, list, key, name) => h('label', { class: 'field' }, h('span', {}, label),
    h('select', { onchange: (e) => { d[key] = list[e.target.selectedIndex]; if (key === 'from' && d.to === d.from) d.to = d.from ? 0 : 1; if (key !== 'parcel') keepMeIn(d, key); render(); } }, options(list, d[key], name)));
  const price = h('input', { type: 'text', inputmode: 'numeric', value: d.price, autocomplete: 'off', oninput: (e) => { d.price = e.target.value; } });
  const around = (parcel) => { const squares = g.parcelSquares(s, parcel); return `${plural(squares.length, 'square')} at ${place(squares[0])}`; };
  const wells = g.parcelSquares(s, d.parcel).filter((i) => s.sites[i].status === 'well').length;
  return [h('h2', {}, 'Private land deal'),
    h('form', {
      class: 'stack',
      onsubmit: (e) => {
        e.preventDefault();
        const amount = Number(d.price.replace(/[\s,$]/g, '') || NaN), { from, to } = d;
        const bot = !net && [from, to].find((p) => isBot(s, p));
        const wrong = g.dealProblem(s, from, to, d.parcel, amount) ?? (net ? null : (bot > 0 || bot === 0) && botRefuses(s, bot, { from, parcel: d.parcel, price: amount })) ?? null;
        if (wrong) { error.textContent = wrong; return; }
        if (!net) g.sellLand(s, from, to, d.parcel, amount);
        view.deal = null;
        if (net) { act('deal', { from, to, parcel: d.parcel, price: amount }); render(); return; }
        say(`${s.players[to].name} bought land from ${s.players[from].name} for ${money(amount)}`);
        render();
      },
    },
    pickOne('Seller', everyone.filter((p) => landOf(p).length), 'from', (p) => s.players[p].name),
    pickOne('Land, or choose it on the map', mine, 'parcel', around),
    wells > 0 && h('p', { class: 'note' }, 'Wells on this land stay with the company that drilled them.'),
    pickOne('Buyer', everyone.filter((p) => p !== d.from && (net ? p === me() || landOf(me()).length > 0 : !isBot(s, p) || people().some((q) => landOf(q).length))), 'to', (p) => s.players[p].name),
    h('p', {}, `${s.players[d.to].name} has ${money(s.players[d.to].cash)}. You can't go into debt for a private deal.`),
    (isBot(s, d.from) || isBot(s, d.to)) && h('p', { class: 'muted' }, 'A computer player answers at once, and says what it would settle for.'),
    h('label', { class: 'field' }, h('span', {}, 'Agreed price, in dollars'), price), error,
    h('div', { class: 'row' }, h('button', { class: 'btn main' }, net ? 'Send the offer' : 'Make the deal'), button('Cancel', then(() => { view.deal = null; }))))];
}

// --------------------------------------------------------------- drilling

const endGo = then(() => { view = { select: null, heard: view.heard }; g.endGo(s); }, ['endGo']);

function fieldScreen() {
  if (s.drill) return drillScreen();
  const p = s.current, i = view.select;
  const head = [who(p), missedNote(), s.bonusRound && h('p', { class: 'note warn' }, 'Demand for oil has jumped. Everyone gets another go this turn.')];
  if (!mine(p)) return [...head, h('h2', {}, 'Looking for oil'), i !== null && i !== undefined && s.sites[i].status === 'surveyed' && h('p', {}, `Survey at ${place(i)}: ${s.sites[i].survey}% chance of oil.`), mover(p), conditions(), legend()];
  if (net && p !== me()) head.push(mover(p));
  if (i === null || i === undefined) {
    const work = g.hasWork(s, p);
    return [...head, h('h2', {}, work ? 'Pick a square to drill' : 'Nowhere to drill'),
      h('p', {}, work ? 'Choose any square on your land, outlined in your color. You can survey as many as you like, but drilling a well ends your go.'
        : 'You have no unused land. Try to win some at the next auction.'),
      button('End go without drilling', endGo, !work), oilTank(p), equipment(p), conditions(), legend()];
  }
  const reason = g.blocked(s, i), name = TERRAIN[s.terrain[i]].name;
  if (reason) return [...head, h('h2', {}, name), h('p', {}, reason), button('End go without drilling', endGo), conditions(), legend()];

  if (net && !s.sites[i].sheet) return [...head, h('h2', {}, name), h('p', {}, 'Asking what it costs…')];
  const sheet = g.siteSheet(s, i), site = s.sites[i], wells = g.wellsNear(s, i);
  const surveyCost = g.surveyCost(s, i), rigCost = g.rigCost(s, i);
  const near = wells.beside + wells.diagonal + wells.second + wells.third;
  const cost = h('span', { class: 'num' });
  const label = h('span', { class: 'num' });
  const drillButton = button('Drill', () => {
    if (net) return void act('drill', { i, depth: Number(depth.value) });
    g.startDrill(s, i, Number(depth.value));
    view.fresh = s.drill.stage !== 'protest';
    render();
  }, site.status === 'surveyed');
  const depth = h('input', { type: 'range', min: 1000, max: sheet.maxDepth, step: 500, value: view.depth ?? sheet.maxDepth, 'aria-label': 'Drilling depth in feet' });
  const update = () => {
    const d = Number(depth.value);
    if (view.depth !== undefined || d !== sheet.maxDepth) view.depth = d;
    label.textContent = feet(d);
    cost.textContent = money(rigCost + d * g.footCost(s, i));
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
      row('Each foot drilled', money(g.footCost(s, i))),
      sheet.seaFloor > 0 && row('Sea floor at', feet(sheet.seaFloor)),
      row('Deepest allowed', feet(sheet.maxDepth)))),
    s.terrain[i] === ICE && !s.pools && h('p', { class: 'note' }, 'Under the ice, oil is always deeper than 19,000 ft.'),
    s.terrain[i] === CITY && h('p', { class: 'note warn' }, 'Clearing a city block adds up to $1 million, and protests can stop the job with no refund.'),
    h('div', {}, h('p', {}, 'Drill to ', label), depth),
    h('table', { class: 'sheet' }, h('tbody', {}, row('Cost to drill', cost, 'total'))),
    h('div', { class: 'row' },
      site.status === 'new' && button(`Survey first (${shortMoney(surveyCost)})`, then(() => { view.depth = Number(depth.value); say(`${g.survey(s, i)}% chance of oil`); play('survey'); }, ['survey', { i }]), true),
      drillButton),
    button('End go without drilling', endGo)];
}

function drillScreen() {
  const d = s.drill, i = d.square, player = s.players[s.current], sheet = s.sites[i].sheet;
  if (d.stage === 'protest') {
    return [who(s.current), h('h2', {}, 'Protesters stopped the job'), h('p', {}, `The city won't let you drill here. Cost so far: ${money(d.spent)}, with no refund.`), mover(s.current, button('Finish', endGo, true))];
  }
  const canvas = h('canvas', { class: 'drill', role: 'img', 'aria-label': `Drill at ${feet(d.depth)}` });
  if (view.fresh) {
    view.fresh = false;
    const token = view.animating = {};
    if (net) setTimeout(() => landed(token), 6000); // in case the browser stops drawing, as it does in a hidden tab
    queueMicrotask(() => animateDrill(canvas, { terrain: s.terrain[i], sheet, from: d.from, to: d.depth, strike: d.stage === 'strike', gusher: d.wells > 1, onDrill: drillSound, pace: isBot(s, s.current) ? 0.4 : 1, done: () => landed(token) }));
    paint(); // the board leaves out the result until the bit arrives
    return [who(s.current), h('h2', {}, 'Drilling…'), canvas, !net && isBot(s, s.current) && button('Skip ahead', skipBots)];
  }
  queueMicrotask(() => animateDrill(canvas, { terrain: s.terrain[i], sheet, from: d.depth, to: d.depth, strike: d.stage === 'strike', gusher: d.wells > 1, still: true }));
  if (d.stage === 'strike') {
    say(`Oil at ${feet(d.depth)}`);
    return [who(s.current), h('h2', {}, d.wells > 1 ? 'It\'s a gusher!' : 'You struck oil!'), canvas,
      h('p', {}, `Oil at ${feet(d.depth)}. `, d.wells > 1 ? 'A gusher pays as much as two wells every turn.' : 'This well pays royalties every turn.'),
      h('table', { class: 'sheet' }, h('tbody', {}, row('Drilling', money(d.spent)), row('Licenses and fittings', money(d.fees)), row('Added to company value', h('span', { class: 'good' }, money(d.value)), 'total'))),
      mover(s.current, button('Finish', endGo, true))];
  }
  if (d.stage === 'dry') {
    say('Dry hole');
    return [who(s.current), h('h2', {}, 'Dry hole'), canvas, h('p', {}, `At ${feet(d.depth)} you hit ${d.find}. No oil here.`),
      h('table', { class: 'sheet' }, h('tbody', {}, row('Drilling', money(d.spent), 'total'))), mover(s.current, button('Finish', endGo, true))];
  }
  const label = h('span', { class: 'num' }), cost = h('span', { class: 'num' });
  const depth = h('input', { type: 'range', min: Math.min(sheet.maxDepth, d.depth + 500), max: sheet.maxDepth, step: 500, value: sheet.maxDepth, 'aria-label': 'New depth in feet' });
  const update = () => { label.textContent = feet(Number(depth.value)); cost.textContent = money((Number(depth.value) - d.depth) * d.perFoot); };
  depth.addEventListener('input', update);
  update();
  say(`No oil at ${feet(d.depth)}`);
  return [who(s.current), h('h2', {}, 'Nothing yet'), canvas,
    h('p', {}, `At ${feet(d.depth)} you hit ${d.find}. Going deeper now costs ${money(d.perFoot)} a foot.`),
    mover(s.current,
    h('div', {}, h('p', {}, 'Go down to ', label), depth),
    h('table', { class: 'sheet' }, h('tbody', {}, row('Your cash', money(player.cash)), row('Extra cost', cost, 'total'))),
    h('div', { class: 'row' }, button('Drill deeper', () => {
      if (net) return void act('deeper', { depth: Number(depth.value) });
      g.drillDeeper(s, Number(depth.value));
      view.fresh = true;
      render();
    }, true), button('Give up', then(() => g.stopDrill(s), ['stop']))))];
}

/** Oil trading: what is in the tank, and where the next oil goes. */
function oilTank(p) {
  if (!s.trading) return null;
  const { tank, store } = s.players[p], value = g.tankValue(s, p), swing = Math.round((s.swing - 1) * 100);
  const sell = (label, share) => button(label, then(() => { g.sellOil(s, share); play('bid'); }, ['sellOil', { share }]));
  return h('section', { class: 'extra' }, h('h3', {}, 'Oil tank'),
    h('p', {}, swing ? `Today's price is ${Math.abs(swing)}% ${swing > 0 ? 'above' : 'below'} normal.` : 'Today\'s price is normal.'),
    h('p', {}, tank ? `${tank.toLocaleString('en-US')} barrels, worth ${money(value)} before tax.` : 'Your tank is empty.'),
    tank > 0 && h('div', { class: 'row' }, sell('Sell half', 0.5), sell('Sell all', 1)),
    h('label', { class: 'field' }, h('span', {}, 'This turn\'s oil'), h('select', { onchange: (e) => {
      const share = [0, 0.5, 1][e.target.selectedIndex];
      if (net) act('store', { share }); else { g.setStore(s, share); render(); }
    } }, [[0, 'Sell it all'], [0.5, 'Store half, sell half'], [1, 'Store it all']].map(([v, text]) => h('option', { selected: v === store }, text))),
    h('small', {}, '3% of what you store is lost every turn.')));
}

/** Equipment for sale, in games that have it. */
function equipment(p) {
  if (!s.upgrades) return null;
  const player = s.players[p];
  return h('section', { class: 'extra' }, h('h3', {}, 'Equipment'), Object.entries(GEAR).map(([gear, { name, hint, prices }]) => {
    const price = gearPrice(player, gear), level = player.gear[gear] ?? 0;
    return h('div', { class: 'gear' }, h('div', {}, h('strong', {}, name), h('small', {}, `Level ${level} of ${prices.length}. ${hint}`)),
      price === null ? h('span', { class: 'muted' }, 'Best there is') : button(shortMoney(price), then(() => { g.buyGear(s, gear); play('sold'); }, ['buyGear', { gear }]), false, { disabled: price > player.cash, 'aria-label': `Buy ${name}, level ${level + 1}, for ${money(price)}` }));
  }));
}

const nearNote = (near) => (s.pools ? `${plural(near, 'active well')} close by. A pool may reach this far.` : `${plural(near, 'active well')} close by, which makes oil more likely.`);

function surveyNote() {
  if (!s.accuracyKnown) return 'chance of oil, but nobody knows how far off surveys can be';
  return s.pools ? 'chance of oil. High readings are good signs, but surveys can be wrong.' : `chance of oil, give or take ${Math.round(s.surveyError * errorShare(s.players[s.current]) * 100)} points`;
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
          r.stored > 0 && row('Put in the tank', money(-r.stored)),
          r.tax > 0 && row('Tax', money(-r.tax)),
          r.interest > 0 && row('Interest on debt', money(-r.interest)),
          r.earned > 0 && row('Other income', money(r.earned)),
          r.spent > 0 && row('Spent this turn', money(-r.spent)),
          row('Cash', h('span', { class: r.cash < 0 ? 'bad' : null }, money(r.cash)), 'total'))),
        s.records[p] && h('p', { class: 'note' }, `On record for ${n.MARKS[s.records[p]]}.${s.underInvestigation === p ? ' Under investigation.' : ''}`));
    }),
    turnButton(s.winner ? 'See who won' : 'Next', () => g.leaveReport(s))];
}

function dryScreen() {
  const next = s.dryQueue[0];
  const log = s.dryLog.map((e) => h('p', {}, `${s.players[e.player].name}: a ${TERRAIN[e.terrain].name.toLowerCase()} well at ${place(e.square)} ran dry.`));
  if (next) {
    const choices = g.dryChoices(s, next);
    return [h('h2', {}, 'A well is running dry'), log, who(next.player),
      h('p', {}, `One of ${mine(next.player) ? 'your' : 'their'} ${TERRAIN[next.terrain].name.toLowerCase()} wells has failed.${mine(next.player) ? ' Choose which one to close, here or on the board.' : ''}`),
      mover(next.player, h('div', { class: 'row' }, choices.map((i) => button(`${place(i)}${s.sites[i].wells > 1 ? ' (gusher)' : ''}`, () => choose(i)))))];
  }
  return [h('h2', {}, 'Wells run dry'), log, turnButton('Next', () => g.leaveDry(s))];
}

function newsScreen() {
  const { news } = s;
  say([news.title, ...news.text].join('. '));
  return [h('div', { class: 'masthead' }, h('span', {}, PAPER_TITLE), h('span', { class: 'num' }, `Turn ${s.turn}`)),
    h('h2', {}, news.title),
    news.player !== null && who(news.player),
    news.text.map((line) => h('p', {}, line)),
    news.choices && !mine(news.player) && h('ul', { class: 'options' }, news.choices.map((c) => h('li', {}, c.label))),
    news.choices && mover(news.player, h('div', { class: 'answers' }, news.choices.map((c, k) => h('button', { type: 'button', class: 'btn', onclick: then(() => n.answerNews(s, k), ['answer', { k }]) }, c.label, h('small', {}, c.hint))))),
    news.pick && mover(news.player),
    !news.choices && !news.pick && turnButton(s.winner ? 'See who won' : 'Turn the page', () => n.leaveNews(s))];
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
    s.daily && dailyEnd(),
    !net ? button('New game', () => setup(), !s.daily)
      : net.session.isHost ? button('Play again with everyone', () => net.session.again(), true)
        : h('p', { class: 'note' }, 'Stay here if you want to play again. The host can open a new game for everyone.'),
    button('Your records', showRecords),
    s.history.length > 1 && h('div', {}, h('h3', {}, 'Net worth by turn'), netWorthChart(s.history, s.players.map((p) => p.name)))];
}

/** The end of a daily challenge: the score that counts, and a text to send to friends. */
function dailyEnd() {
  const result = dailyResult(s), counts = readRecords().daily[s.daily], practice = !s.id.endsWith(s.daily);
  const link = `${window.location.origin}${window.location.pathname}#daily=${s.daily}`;
  const text = `${GAME_TITLE} daily ${s.daily}\n${money(result.score)}, place ${result.place} of ${result.of}\n${result.marks || 'No wells drilled'}\n${link}`;
  const done = h('p', { class: 'muted', role: 'status' });
  const share = async () => {
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) return void await navigator.share({ text });
      await navigator.clipboard.writeText(text);
      done.textContent = 'Copied. Paste it to a friend.';
    } catch (e) { if (e.name !== 'AbortError') done.textContent = 'Couldn\'t copy. Select the text and copy it yourself.'; }
  };
  if (practice) return h('p', { class: 'note' }, `This was practice. Your score that counts is ${money(counts?.score ?? 0)}.`);
  return h('div', { class: 'deal' }, h('h3', {}, 'Your daily score'), h('p', { class: 'link pre' }, text), button('Share your score', share, true), done);
}

/** A reload goes back to the online game this tab was in, and an invitation link to the page for joining. */
function begin() {
  const seat = recall('sessionStorage', SEAT), code = window.location.hash.startsWith('#join=') ? cleanCode(window.location.hash) : null;
  if (seat?.code && (!code || code === seat.code)) return join(seat);
  const saved = seat?.host && !code ? recall('localStorage', HOSTED) : null;
  if (saved?.room && (!saved.room.s || g.upgrade(saved.room.s))) return host({ saved });
  return setup('', code, window.location.hash.startsWith('#daily=') ? window.location.hash.slice(7) : null);
}

window.addEventListener('hashchange', () => { if (!net && !s) begin(); });
begin();
