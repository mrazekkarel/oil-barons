// Connects the browsers. The host's browser runs the game, and every other
// player has a line to it. PeerJS (in vendor/) sets up direct lines with the
// help of a small public server, which never sees the game. Where a direct line
// is impossible, relay.js provides one with a detour.
//
// hostGame() and joinGame() both return a session: { isHost, code, act, leave }.
// What happens is reported through the "on" functions:
//   update({ you, info, patch, summary })  something changed; patch is null in the lobby
//   chat(lines, fresh)                     messages from players; fresh is false for what was said before we came
//   problem(text)                          the last move wasn't allowed
//   status(text or null)                   trouble with the connection, or none
//   end(text)                              the session is over for good
import { MEETING_SERVER, RELAY_SERVERS } from '../config.js';
import { Room, HOST } from './room.js';
import { publicView, Differ } from './view.js';
import { listen, call, Line } from './relay.js';

const PREFIX = 'oil-barons-remake-';
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // no I, L or O, which look like other things
const PROTOCOL = 2; // goes up when old and new versions of the game can't play together
const PING = 4000, SILENCE = 16_000, PATIENCE = 25_000;
const DETOUR = 4000; // how long a direct line may take before we also try the detour
const MAX_MESSAGE = 4000; // characters; a player never has more to say than this

const randomCode = () => Array.from(crypto.getRandomValues(new Uint32Array(6)), (v) => LETTERS[v % LETTERS.length]).join('');
/** Understands a code typed any way, or a whole pasted link. */
export const cleanCode = (text) => text.replace(/^.*#join=/s, '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 6);
export const joinLink = (code) => `${window.location.origin}${window.location.pathname}#join=${code}`;
export const newToken = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), (v) => v.toString(36)).join('-');

let library = null;
function loadPeer() {
  library ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('../../vendor/peerjs.min.js', import.meta.url).href;
    script.onload = () => resolve(window.Peer);
    script.onerror = () => { library = null; script.remove(); reject(new Error('PeerJS did not load')); };
    document.head.append(script);
  });
  return library;
}

const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
const send = (conn, message) => { if (conn.open) conn.send(JSON.stringify(message)); };

// ------------------------------------------------------------------- host

/** Opens a room. Give it either the options for a new game, or what onSave got last time. */
export function hostGame({ options, name, saved, summary, on, onSave }) {
  const room = new Room(saved?.options ?? options, saved?.room);
  const me = saved ? room.join(room.seats[HOST].token, '') : room.join(newToken(), name);
  const lines = new Map(); // connection: { seat, heard }
  let code = saved?.code ?? randomCode(), peer = null, closed = false, timer = null, retry = null, clashes = 0, relay = null, reachable = false, differ = new Differ();
  const table = saved?.summary ?? summary;
  const session = { isHost: true, get code() { return code; }, act, leave,
    say: (text) => pass(room.say(HOST, text)),
    addBot: (level) => { room.addBot(level); sync(); },
    removeBot: (p) => { room.removeBot(p); sync(); },
    choose: (id) => { room.choose(HOST, id); sync(); },
    start: () => { room.start(); sync(); },
    again: () => { room.again(); differ = new Differ(); sync(); } };

  /** Tells everyone what is new, saves, and winds the clock for the next step. */
  function sync(fresh = null) {
    if (closed) return;
    const info = room.info(), view = room.s && publicView(room.s), patch = view && differ.next(view);
    const message = (seat, what) => ({ t: 'room', you: room.seats.indexOf(seat), info, patch: what, summary: table });
    for (const [conn, { seat }] of lines) if (seat) send(conn, message(seat, view && conn === fresh ? new Differ().next(view) : patch));
    on.update(JSON.parse(JSON.stringify(message(me, patch))));
    onSave({ code, summary: table, options: room.options, room: room.save() });
    clearTimeout(timer);
    const wait = room.delay();
    if (wait !== null) timer = setTimeout(() => { room.tick(); sync(); }, wait);
  }

  function act(cmd) {
    const problem = room.act(HOST, cmd);
    sync();
    if (problem) on.problem(problem);
  }

  /** Hands a chat message to everyone. It doesn't touch the game, so nothing else is sent along. */
  function pass(line) {
    if (closed || !line) return;
    for (const [conn, { seat }] of lines) if (seat) send(conn, { t: 'chat', lines: [line], fresh: true });
    on.chat([line], true);
  }

  function drop(conn) {
    const line = lines.get(conn);
    if (!line) return;
    lines.delete(conn);
    conn.close();
    if (line.seat) { room.leave(line.seat); sync(); }
  }

  function hear(conn, text) {
    const line = lines.get(conn);
    if (!line || typeof text !== 'string' || text.length > MAX_MESSAGE) return;
    line.heard = Date.now();
    const m = parse(text);
    if (m?.t === 'hello' && !line.seat) {
      const refuse = (why) => { send(conn, { t: 'no', why }); setTimeout(() => drop(conn), 1000); };
      if (m.v !== PROTOCOL) return refuse('You and the host have different versions of the game. Reload the page, both of you, and try again.');
      if (typeof m.token !== 'string' || m.token.length < 8) return refuse('That didn\'t work. Reload the page and try again.');
      if (m.token === me.token) return refuse('You are the host of this game.');
      const seat = room.join(m.token, m.name);
      if (typeof seat === 'string') return refuse(seat);
      line.seat = seat;
      // The same player on a new line: the old one is dead, or a forgotten tab.
      for (const [other, l] of lines) if (other !== conn && l.seat === seat) { send(other, { t: 'no', why: 'You opened this game somewhere else.' }); lines.delete(other); setTimeout(() => other.close(), 1000); }
      sync(conn);
      if (room.chat.length) send(conn, { t: 'chat', lines: room.chat, fresh: false });
    } else if (m?.t === 'say' && line.seat) pass(room.say(room.seats.indexOf(line.seat), m.text));
    else if (m?.t === 'choose' && line.seat) {
      room.choose(room.seats.indexOf(line.seat), m.id);
      sync();
    } else if (m?.t === 'act' && line.seat) {
      const problem = room.act(room.seats.indexOf(line.seat), m.cmd);
      sync();
      if (problem) send(conn, { t: 'problem', text: problem });
    } else if (m?.t === 'bye') drop(conn);
  }

  function welcome(conn) {
    if (closed) return conn.close();
    lines.set(conn, { seat: null, heard: Date.now() });
    conn.on('data', (text) => hear(conn, text));
    conn.on('close', () => drop(conn));
    conn.on('error', () => drop(conn));
  }

  /** From here on the code can't change any more. */
  function openRelay() {
    if (closed || relay) return;
    relay = listen(RELAY_SERVERS, code, { onLine: welcome, onUp: up });
  }

  /** Players can reach us, one way or the other. */
  function up() {
    if (closed) return;
    reachable = true;
    on.status(null);
    sync();
  }

  function open() {
    if (closed) return;
    peer = new window.Peer(PREFIX + code, MEETING_SERVER);
    peer.on('open', () => { clashes = 0; openRelay(); up(); });
    peer.on('connection', welcome);
    peer.on('error', (e) => {
      if (closed) return;
      if (e.type === 'browser-incompatible') return end('This browser can\'t play online.');
      if (e.type === 'unavailable-id') {
        if (!saved && !relay) code = randomCode();
        else if (!relay && ++clashes > 25) return end('This game is still open in another tab or window. Close it there first.');
      } else openRelay();
      // Anything else that matters also closes the line to the server, and then we try again.
      if (['network', 'server-error', 'socket-error', 'socket-closed', 'unavailable-id'].includes(e.type)) again();
    });
    peer.on('disconnected', again);
  }

  /** Without the server nobody can set up a direct line, but open lines and the detour go on. */
  function again() {
    if (closed || retry) return;
    if (!reachable) on.status('Connecting to the meeting server…');
    retry = setTimeout(() => {
      retry = null;
      if (closed || (peer.open && !peer.disconnected)) return;
      if (peer.destroyed || !peer.id) { peer.destroy(); open(); } else if (peer.disconnected) peer.reconnect();
    }, 3000);
  }

  const pulse = setInterval(() => {
    const now = Date.now();
    for (const [conn, { heard }] of [...lines]) if (now - heard > SILENCE) drop(conn); else send(conn, { t: 'ping' });
  }, PING);

  function leave() {
    if (closed) return;
    for (const conn of lines.keys()) send(conn, { t: 'pause' });
    closed = true;
    clearInterval(pulse);
    clearTimeout(timer);
    clearTimeout(retry);
    setTimeout(() => relay?.(), 300);
    window.removeEventListener('pagehide', leave);
    const old = peer;
    setTimeout(() => old?.destroy(), 300); // give the last message time to go out
  }
  function end(text) { leave(); on.end(text); }

  window.addEventListener('pagehide', leave);
  on.status('Connecting to the meeting server…');
  loadPeer().then(open, () => end('The online part of the game didn\'t load. Check your connection and try again.'));
  return session;
}

// ----------------------------------------------------------------- others

export function joinGame({ code, name, token, on }) {
  let peer = null, conn = null, closed = false, joined = false, timer = null, tries = 0, heard = 0;
  let detour = null, stopRelay = null, relayed = false; // relayed: the detour was what worked last time
  const session = { isHost: false, code, leave,
    act: (cmd) => { if (conn?.open) send(conn, { t: 'act', cmd }); },
    say: (text) => { if (conn?.open) send(conn, { t: 'say', text }); },
    choose: (id) => { if (conn?.open) send(conn, { t: 'choose', id }); } };

  function connect() {
    if (closed) return;
    const line = peer = new window.Peer(MEETING_SERVER);
    const current = (fn) => (...args) => { if (!closed && peer === line) fn(...args); };
    let why = 'Couldn\'t get through to the host. Ask the host to keep the game open on the screen, and try again. If that doesn\'t help, try another network, such as a phone\'s.';
    const giveUp = (wait) => { clearTimeout(timer); timer = setTimeout(current(() => fail(why)), wait); };
    const tryRelay = current(() => { clearTimeout(detour); stopRelay ??= call(RELAY_SERVERS, code, current(use)); });
    /** The first line that opens is the one we use. Only then do we say hello, so the host never sees us twice. */
    function use(found) {
      if (conn) return found.close();
      conn = found;
      clearTimeout(detour);
      relayed = conn instanceof Line;
      if (!relayed) { stopRelay?.(); stopRelay = null; }
      heard = Date.now();
      conn.on('data', current((text) => { if (conn === found) hear(text); }));
      conn.on('close', current(() => { if (conn === found) fail('The host closed the connection.'); }));
      return send(conn, { t: 'hello', v: PROTOCOL, name, token });
    }
    giveUp(PATIENCE);
    clearTimeout(detour);
    detour = setTimeout(tryRelay, relayed ? 0 : DETOUR);
    line.on('open', current(() => {
      if (conn) return;
      const direct = line.connect(PREFIX + code, { reliable: true });
      direct.on('open', current(() => use(direct)));
    }));
    line.on('error', current((e) => {
      if (conn) return;
      if (e.type === 'browser-incompatible') return end('This browser can\'t play online.');
      // The host may still be there by way of the detour, so give that a moment.
      why = e.type === 'peer-unavailable' ? `There is no open game with the code ${code}. Check the code, and that the host still has the game open.`
        : 'Can\'t reach the servers for online games. Check your connection and try again.';
      tryRelay();
      giveUp(e.type === 'peer-unavailable' ? 6000 : 12_000);
    }));
  }

  function hear(text) {
    heard = Date.now();
    const m = parse(text);
    if (m?.t === 'room') {
      clearTimeout(timer);
      if (tries || !joined) on.status(null);
      joined = true;
      tries = 0;
      on.update(m);
    } else if (m?.t === 'chat') on.chat(m.lines, m.fresh);
    else if (m?.t === 'no') end(m.why);
    else if (m?.t === 'problem') on.problem(m.text);
    else if (m?.t === 'pause') fail('');
  }

  /** The first try either works or doesn't. After that we keep trying, since the host may be back any moment. */
  function fail(why) {
    if (!joined) return end(why || 'The host closed the game.');
    on.status('Lost the host. Trying to reconnect…');
    hangUp();
    clearTimeout(timer);
    timer = setTimeout(connect, Math.min(10_000, 1500 + 1000 * tries++));
  }

  function hangUp() {
    const old = peer;
    peer = null;
    conn = null;
    clearTimeout(detour);
    stopRelay?.();
    stopRelay = null;
    old?.destroy();
  }

  const pulse = setInterval(() => {
    if (!conn?.open) return;
    if (Date.now() - heard > SILENCE) fail('');
    else send(conn, { t: 'ping' });
  }, PING);

  function leave() {
    if (closed) return;
    if (conn?.open) send(conn, { t: 'bye' });
    closed = true;
    clearInterval(pulse);
    clearTimeout(timer);
    clearTimeout(detour);
    window.removeEventListener('pagehide', leave);
    setTimeout(hangUp, 300);
  }
  function end(text) { leave(); on.end(text); }

  window.addEventListener('pagehide', leave);
  on.status('Connecting to the host…');
  loadPeer().then(connect, () => end('The online part of the game didn\'t load. Check your connection and try again.'));
  return session;
}
