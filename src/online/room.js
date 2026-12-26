// An online game, as the host's browser keeps it: who sits where, who may do
// what, and the votes that turn a page. It knows nothing about the network or
// the screen. See "Online play" in docs/rules.md.
import * as g from '../engine/game.js';
import { MOVES, onMove, pageTurn } from '../engine/moves.js';
import { BOT_LEVELS, BOT_NAMES, auctionBeat, botMove, botOffer, botRefuses, isBot } from '../engine/bot.js';
import { SPECIALTIES } from '../engine/perks.js';

export const HOST = 0; // the host always has the first seat
export const HAND_TIME = 20_000; // how long the clock stops for someone who wants to bid
const BEAT = 600, CALL = 2000; // milliseconds between steps of an auction; calls are slow, so slow lines can still bid
const MAX_DEALS = 20;
const THINK = 900, LOOK = 3200; // how long a computer player takes to move, and longer when there is a drill to watch
export const CHAT_LENGTH = 200;
const CHAT_KEPT = 50, CHAT_BURST = 6, CHAT_SPAN = 10_000; // at most 6 messages from one player in 10 seconds

const index = (v, size) => Number.isInteger(v) && v >= 0 && v < size;
const cleanText = (text, most) => [...String(text ?? '').replace(/[\p{Cc}\p{Zl}\p{Zp}\s\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim()].slice(0, most).join('').trim();
export const cleanName = (name) => cleanText(String(name ?? '').replace(/\p{C}+/gu, ' '), 20);

// What makes one page of the game different from the next. Compared by identity.
const page = (s) => (s ? [s.phase, s.turn, s.current, s.auction, s.auction?.stage, s.drill, s.news, s.missed, s.dryQueue.length] : []);

export class Room {
  constructor(options, saved = null) {
    this.options = options; // for newGame, without the names
    this.seats = (saved?.seats ?? []).map((seat) => ({ ...seat, online: Boolean(seat.bot), away: false }));
    this.s = saved?.s ?? null;
    this.step = 1; // goes up with every page, so that a late click can't act on the next one
    this.clear();
    this.deals = [];
    this.dealId = 0;
    this.offered = 0; // the last turn in which a computer player could offer a deal
    this.chat = [];
    this.chatId = 0;
  }

  save() {
    return { options: this.options, seats: this.seats.map(({ name, token, bot, specialty }) => ({ name, token, bot, specialty })), s: this.s };
  }

  clear() {
    this.votes = {};
    this.hand = null;
  }

  /** Gives a browser its seat, new or old. Returns the seat, or a text that says why not. */
  join(token, wanted) {
    const name = cleanName(wanted);
    let seat = this.seats.find((one) => one.token === token);
    if (!seat) {
      const same = this.seats.find((one) => one.name.toLowerCase() === name.toLowerCase());
      if (this.s) {
        // Someone who comes back on another device gets their seat by name.
        if (!same || same.online || same === this.seats[HOST]) return 'This game has already started. To come back to it, use the same company name as before.';
        seat = same;
        seat.token = token;
      } else {
        if (same) return 'Someone in this game already has that name. Pick another one.';
        if (this.seats.length >= g.MAX_PLAYERS) return 'This game is full.';
        seat = { token, name: name || this.freeName() };
        this.seats.push(seat);
      }
    }
    Object.assign(seat, { online: true, away: false });
    return seat;
  }

  /** Before the start, the host can give free seats to the computer. */
  addBot(level) {
    if (this.s || this.seats.length >= g.MAX_PLAYERS || !BOT_LEVELS.includes(level)) return;
    const taken = this.seats.map((seat) => seat.name.toLowerCase());
    const name = BOT_NAMES.find((one) => !taken.includes(one.toLowerCase())) ?? this.freeName();
    this.seats.push({ token: `computer-${Math.random()}`, name, bot: level, online: true, away: false });
  }

  removeBot(p) {
    if (!this.s && this.seats[p]?.bot) this.seats.splice(p, 1);
  }

  /** Before the start, everyone picks a specialty for their own company. Anything unknown means a random one. */
  choose(by, specialty) {
    if (!this.s && this.seats[by] && !this.seats[by].bot) this.seats[by].specialty = Object.hasOwn(SPECIALTIES, specialty ?? '') ? specialty : null;
  }

  /** Someone says something. Returns the message for everyone, or null if there is nothing to pass on. */
  say(by, words) {
    const text = cleanText(typeof words === 'string' ? words : '', CHAT_LENGTH), seat = this.seats[by], now = Date.now();
    if (!seat || !text) return null;
    seat.said = (seat.said ?? []).filter((at) => now - at < CHAT_SPAN);
    if (seat.said.length >= CHAT_BURST) return null;
    seat.said.push(now);
    const line = { id: ++this.chatId, by, name: seat.name, text };
    this.chat = [...this.chat, line].slice(-CHAT_KEPT);
    return line;
  }

  freeName() {
    for (let k = this.seats.length + 1; ; k++) if (!this.seats.some((seat) => seat.name === `Company ${k}`)) return `Company ${k}`;
  }

  /** Before the start a lost player gives up the seat. After it, the seat waits for them. */
  leave(seat) {
    seat.online = false;
    const p = this.seats.indexOf(seat);
    if (!this.s) { if (p > HOST) this.seats.splice(p, 1); return; }
    if (this.hand?.player === p) this.hand = null;
    delete this.votes[p];
    this.count();
  }

  start(seed) {
    if (this.s || this.seats.length < 2) return;
    this.s = g.newGame({ ...this.options, names: this.seats.map((seat) => seat.name), bots: this.seats.map((seat) => seat.bot ?? null), specialtyPicks: this.seats.map((seat) => seat.specialty), seed });
    this.offered = 0;
    this.turned();
  }

  /** Back to the lobby after a game, with everyone who is still here. */
  again() {
    if (this.s?.phase !== 'over') return;
    this.s = null;
    this.seats = this.seats.filter((seat, p) => p === HOST || seat.online);
    this.turned();
  }

  absent(p) { return !this.seats[p].online || this.seats[p].away; }

  /** Everyone moves for themselves, and the host also for whoever is missing. */
  mayMove(by, p) { return by === p || (by === HOST && this.absent(p)); }

  turned() {
    this.step++;
    this.clear();
    this.deals = this.deals.filter((d) => this.s?.phase === 'auction' && this.s.owners[d.parcel] === d.from);
    if (this.s?.phase !== 'auction' || this.offered === this.s.turn) return;
    this.offered = this.s.turn;
    const offer = botOffer(this.s);
    if (offer) this.deals.push({ id: ++this.dealId, ...offer });
  }

  /** Runs a change to the game, and notices when that brings up a new page. */
  change(fn) {
    const before = page(this.s);
    const result = fn(this.s);
    const after = page(this.s);
    if (before.some((v, k) => v !== after[k])) this.turned();
    return result;
  }

  /** Acts on the votes once everyone who is here has voted. */
  count(now = false) {
    const { s } = this;
    if (!s) return;
    const voters = this.seats.map((_, p) => p).filter((p) => !this.absent(p) && !this.seats[p].bot);
    if (!now && !voters.every((p) => this.votes[p])) return;
    const turn = pageTurn(s);
    if (turn) return void this.change(turn);
    if (s.auction?.stage !== 'offer' || s.auction.seller !== null) return;
    const votes = Object.values(this.votes), skips = votes.filter((v) => v === 'skip').length;
    if (votes.length && skips * 2 > votes.length) this.change(g.leaveAuction);
    else if (s.swap) this.change(g.offerParcel);
  }

  /** Milliseconds until tick() should run, or null if nothing is waiting for the clock. */
  delay() {
    if (this.hand) return Math.max(0, this.hand.until - Date.now());
    if (this.s && isBot(this.s, onMove(this.s))) return this.s.phase === 'field' && this.s.drill ? LOOK : THINK;
    if (this.s?.phase !== 'auction' || this.s.auction?.stage !== 'bidding') return null;
    return this.s.auction.patience > 20 ? CALL : BEAT;
  }

  tick() {
    if (this.hand) { this.hand = null; return; }
    const { s } = this, cmd = s && botMove(s);
    if (cmd) this.change(() => MOVES[cmd.type](s, cmd));
    else if (s) this.change(auctionBeat);
  }

  /**
   * One move by the player in seat "by". Everything in cmd comes from another
   * computer, so nothing in it is trusted. Returns a text if it isn't allowed.
   */
  act(by, cmd) {
    const { s } = this, seat = this.seats[by];
    if (!seat || !s || typeof cmd !== 'object' || cmd === null) return null;
    seat.away = false;
    const make = Object.hasOwn(MOVES, cmd.type) ? MOVES[cmd.type] : null;
    if (make) {
      if (cmd.step !== this.step) return null; // the page has turned since
      const p = onMove(s);
      if (p === null || !this.mayMove(by, p)) return 'It isn\'t your move.';
      return this.change(() => make(s, cmd)) || null;
    }
    switch (cmd.type) {
      case 'ready':
        if (cmd.step !== this.step || !pageTurn(s)) return null;
        this.votes[by] = 'ready';
        this.count();
        return null;
      case 'vote':
        if (cmd.step !== this.step || s.phase !== 'auction' || s.auction?.stage !== 'offer' || s.auction.seller !== null) return null;
        if (cmd.choice === 'start') this.change(g.openAuction);
        else if (cmd.choice === 'skip' || (cmd.choice === 'other' && s.swap)) { this.votes[by] = cmd.choice; this.count(); }
        return null;
      case 'force':
        if (by === HOST && cmd.step === this.step && Object.keys(this.votes).length) this.count(true);
        return null;
      case 'away':
        if (by === HOST && index(cmd.seat, this.seats.length) && cmd.seat !== HOST && !this.seats[cmd.seat].bot) {
          this.seats[cmd.seat].away = true;
          if (this.hand?.player === cmd.seat) this.hand = null;
          delete this.votes[cmd.seat];
          this.count();
        }
        return null;
      case 'hand':
        if (s.auction?.stage !== 'bidding' || this.hand || by === s.auction.seller) return null;
        this.hand = { player: by, until: Date.now() + HAND_TIME };
        return null;
      case 'unhand':
        if (this.hand?.player === by) this.hand = null;
        return null;
      case 'bid': {
        if (this.hand?.player !== by) return 'Your time to bid ran out. Try again.';
        const problem = this.change(() => g.placeBid(s, by, typeof cmd.amount === 'number' ? Math.round(cmd.amount) : NaN));
        if (!problem) this.hand = null;
        return problem;
      }
      case 'deal': return this.propose(by, cmd);
      case 'answerDeal': return this.answerDeal(by, cmd);
      default: return null;
    }
  }

  /** A private land deal needs a yes from both sides. */
  propose(by, { from, to, parcel, price }) {
    const { s } = this, size = this.seats.length;
    if (!index(from, size) || !index(to, size) || !index(parcel, s.owners.length)) return 'Pick two companies and a parcel.';
    if (by !== from && by !== to) return 'You can only make deals for your own company.';
    const problem = g.dealProblem(s, from, to, parcel, price);
    if (problem) return problem;
    const other = by === from ? to : from;
    if (isBot(s, other)) return botRefuses(s, other, { from, parcel, price }) ?? g.sellLand(s, from, to, parcel, price);
    if (this.absent(other)) return 'That player isn\'t here right now.';
    this.deals = this.deals.filter((d) => d.by !== by || d.parcel !== parcel || d.to !== to || d.from !== from);
    if (this.deals.length >= MAX_DEALS) return 'Too many offers are open already.';
    this.deals.push({ id: ++this.dealId, by, from, to, parcel, price });
    return null;
  }

  /** The other side says yes or no, or whoever made the offer takes it back. */
  answerDeal(by, { id, yes }) {
    const deal = this.deals.find((d) => d.id === id);
    if (!deal || (by !== deal.from && by !== deal.to)) return 'That offer is gone.';
    if (yes === true) {
      if (by === deal.by) return null;
      const problem = g.sellLand(this.s, deal.from, deal.to, deal.parcel, deal.price);
      if (problem) return problem;
      this.deals = this.deals.filter((d) => d.parcel !== deal.parcel);
    } else this.deals = this.deals.filter((d) => d !== deal);
    return null;
  }

  /** What everyone may know about the table. */
  info() {
    return {
      step: this.step,
      seats: this.seats.map(({ name, online, away, bot, specialty }) => ({ name, online, away, bot: bot ?? null, specialty: specialty ?? null })),
      votes: Object.keys(this.votes).map(Number),
      hand: this.hand?.player ?? null,
      deals: this.deals,
      specialties: Boolean(this.options?.specialties),
    };
  }
}
