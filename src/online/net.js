// Connects the browsers. The host's browser runs the game, and every other
// player has a direct line to it. PeerJS (in vendor/) sets up those lines with
// the help of a small public server, which never sees the game.
//
// hostGame() and joinGame() both return a session: { isHost, code, act, leave }.
// What happens is reported through the "on" functions:
//   update({ you, info, patch, summary })  something changed; patch is null in the lobby
//   problem(text)                          the last move wasn't allowed
//   status(text or null)                   trouble with the connection, or none
//   end(text)                              the session is over for good
import { MEETING_SERVER } from '../config.js';
import { Room, HOST } from './room.js';
import { publicView, Differ } from './view.js';

const PREFIX = 'oil-barons-remake-';
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // no I, L or O, which look like other things
const PROTOCOL = 1; // goes up when old and new versions of the game can't play together
const PING = 4000, SILENCE = 16_000, PATIENCE = 15_000;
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
  let code = saved?.code ?? randomCode(), peer = null, closed = false, timer = null, retry = null, clashes = 0, differ = new Differ();
  const table = saved?.summary ?? summary;
  const session = { isHost: true, get code() { return code; }, act, leave, start: () => { room.start(); sync(); }, again: () => { room.again(); differ = new Differ(); sync(); } };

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
    } else if (m?.t === 'act' && line.seat) {
      const problem = room.act(room.seats.indexOf(line.seat), m.cmd);
      sync();
      if (problem) send(conn, { t: 'problem', text: problem });
    } else if (m?.t === 'bye') drop(conn);
  }

  function open() {
    if (closed) return;
    peer = new window.Peer(PREFIX + code, MEETING_SERVER);
    peer.on('open', () => { clashes = 0; on.status(null); sync(); });
    peer.on('connection', (conn) => {
      lines.set(conn, { seat: null, heard: Date.now() });
      conn.on('data', (text) => hear(conn, text));
      conn.on('close', () => drop(conn));
      conn.on('error', () => drop(conn));
    });
    peer.on('error', (e) => {
      if (closed) return;
      if (e.type === 'browser-incompatible') return end('This browser can\'t play online.');
      if (e.type === 'unavailable-id') {
        if (!saved && !lines.size && !room.s) code = randomCode();
        else if (++clashes > 25) return end('This game is still open in another tab or window. Close it there first.');
      }
      // Anything else that matters also closes the line to the server, and then we try again.
      if (['network', 'server-error', 'socket-error', 'socket-closed', 'unavailable-id'].includes(e.type)) again();
    });
    peer.on('disconnected', again);
  }

  /** New players can't find us without the server, but running games go on. */
  function again() {
    if (closed || retry) return;
    on.status(lines.size ? 'Lost the meeting server. The game goes on, but nobody new can join until it is back.' : 'Connecting to the meeting server…');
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
  const session = { isHost: false, code, act: (cmd) => { if (conn?.open) send(conn, { t: 'act', cmd }); }, leave };

  function connect() {
    if (closed) return;
    const line = peer = new window.Peer(MEETING_SERVER);
    const current = (fn) => (...args) => { if (!closed && peer === line) fn(...args); };
    clearTimeout(timer);
    timer = setTimeout(current(() => fail('Couldn\'t get through to the host. Some networks, often at work or school, block direct connections. Another network, such as a phone\'s, may work.')), PATIENCE);
    line.on('open', current(() => {
      if (conn) return;
      conn = line.connect(PREFIX + code, { reliable: true });
      conn.on('open', current(() => { heard = Date.now(); send(conn, { t: 'hello', v: PROTOCOL, name, token }); }));
      conn.on('data', current((text) => hear(text)));
      conn.on('close', current(() => fail('The host closed the connection.')));
    }));
    line.on('error', current((e) => {
      if (e.type === 'browser-incompatible') return end('This browser can\'t play online.');
      if (e.type === 'peer-unavailable') return fail(`There is no open game with the code ${code}. Check the code, and that the host still has the game open.`);
      if (!conn?.open) fail('Can\'t reach the meeting server. Check your connection and try again.');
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
    } else if (m?.t === 'no') end(m.why);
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
    window.removeEventListener('pagehide', leave);
    const old = peer;
    setTimeout(() => old?.destroy(), 300);
  }
  function end(text) { leave(); on.end(text); }

  window.addEventListener('pagehide', leave);
  on.status('Connecting to the host…');
  loadPeer().then(connect, () => end('The online part of the game didn\'t load. Check your connection and try again.'));
  return session;
}
