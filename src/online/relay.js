// The detour for players whose networks won't let their browsers connect
// directly. Messages go through a public MQTT server, which needs no account.
// Anyone can listen in on such a server, so everything is encrypted with a key
// made from the game code. This file has a small MQTT client, just big enough.
const encoder = new TextEncoder(), decoder = new TextDecoder();
const CHUNK = 24_000; // bytes per packet; a whole game is a few of these at most
const MAX_PARTS = 40;
const KEEP_ALIVE = 30; // seconds
const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (v) => v.toString(16).padStart(2, '0')).join('');

export function join(...parts) {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// ------------------------------------------------------------------- MQTT

const text = (value) => { const b = encoder.encode(value); return join([b.length >> 8, b.length & 255], b); };

/** One MQTT packet: its type, the length in 7-bit groups, and the rest. */
export function packet(type, ...parts) {
  const body = join(...parts), size = [];
  let n = body.length;
  do { size.push((n % 128) | (n > 127 ? 128 : 0)); n = Math.floor(n / 128); } while (n);
  return join([type], size, body);
}

/** Takes whole packets off the front of what has arrived. Returns them and the leftover bytes. */
export function split(bytes) {
  const packets = [];
  for (;;) {
    let size = 0, k = 1;
    for (let scale = 1; ; scale *= 128, k++) {
      if (k > 4) throw new Error('Bad packet');
      if (k >= bytes.length) return { packets, rest: bytes };
      size += (bytes[k] & 127) * scale;
      if (bytes[k] < 128) break;
    }
    if (bytes.length < k + 1 + size) return { packets, rest: bytes };
    packets.push({ type: bytes[0] >> 4, flags: bytes[0] & 15, body: bytes.subarray(k + 1, k + 1 + size) });
    bytes = bytes.subarray(k + 1 + size);
  }
}

/** A line to one MQTT server that listens to one topic. Calls up() once it does, and down() once when it is over. */
function mqtt(url, topic, { up, down, got }) {
  const socket = new WebSocket(url, 'mqtt');
  let rest = new Uint8Array(0), over = false, beat = null;
  socket.binaryType = 'arraybuffer';
  const send = (bytes) => { if (socket.readyState === WebSocket.OPEN) socket.send(bytes); };
  const close = () => {
    if (over) return;
    over = true;
    clearInterval(beat);
    clearTimeout(slow);
    send(packet(0xe0));
    socket.close();
    down();
  };
  const slow = setTimeout(close, 12_000);
  socket.onopen = () => send(packet(0x10, text('MQTT'), [4, 2, 0, KEEP_ALIVE * 2], text(`oil-${randomId()}`)));
  socket.onclose = socket.onerror = close;
  socket.onmessage = ({ data }) => {
    if (over) return;
    try {
      const found = split(join(rest, new Uint8Array(data)));
      rest = found.rest;
      for (const { type, flags, body } of found.packets) {
        if (type === 2) { if (body[1]) return close(); send(packet(0x82, [0, 1], text(topic), [0])); }
        if (type === 9) {
          if (body[2] > 2) return close();
          clearTimeout(slow);
          beat = setInterval(() => send(packet(0xc0)), KEEP_ALIVE * 1000);
          up();
        }
        if (type === 3) { const size = body[0] * 256 + body[1]; got(body.slice(2 + size + (flags & 6 ? 2 : 0))); }
      }
    } catch { close(); }
  };
  return { publish: (to, bytes) => send(packet(0x30, text(to), bytes)), close };
}

// ------------------------------------------------------------- encryption

/** A key and a secret meeting place, both made from the game code. */
export async function secrets(code) {
  const base = await crypto.subtle.importKey('raw', encoder.encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode('oil-barons-remake relay 1'), iterations: 300_000 }, base, 384));
  const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { key, place: `oil-barons-remake/${Array.from(bits.slice(32), (v) => v.toString(16).padStart(2, '0')).join('')}` };
}

const through = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

/** Seals { from, kind, n, more } and some bytes. */
export async function seal(key, head, bytes = new Uint8Array(0)) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const open = join(text(JSON.stringify(head)), bytes);
  return join(iv, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, open)));
}

export async function unseal(key, sealed) {
  const open = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.slice(0, 12) }, key, sealed.slice(12)));
  const size = open[0] * 256 + open[1];
  return { head: JSON.parse(decoder.decode(open.slice(2, 2 + size))), bytes: open.slice(2 + size) };
}

// ------------------------------------------------------------------ lines

/** Works like a PeerJS connection, as far as net.js uses one: open, send, close and on. */
export class Line {
  constructor(id, post) {
    Object.assign(this, { id, post, open: true, sent: 0, heard: 0, parts: [], handlers: { data: [], close: [] }, work: Promise.resolve() });
  }

  on(event, fn) { this.handlers[event]?.push(fn); }

  emit(event, value) { this.handlers[event].forEach((fn) => fn(value)); }

  /** Packing takes a moment, so everything goes through one queue to stay in order. */
  send(message) {
    this.work = this.work.then(async () => {
      const bytes = await through(encoder.encode(message), new CompressionStream('deflate-raw'));
      for (let at = 0; at < bytes.length; at += CHUNK) await this.post({ kind: 'data', n: ++this.sent, more: at + CHUNK < bytes.length }, bytes.subarray(at, at + CHUNK));
    }).catch(() => this.end());
  }

  /** Takes in one part. If one went missing, only starting over helps. */
  async take({ n, more }, bytes) {
    if (!this.open) return;
    if (n !== ++this.heard || this.parts.length >= MAX_PARTS) return void this.close();
    this.parts.push(bytes);
    if (more) return;
    const whole = join(...this.parts);
    this.parts = [];
    this.emit('data', decoder.decode(await through(whole, new DecompressionStream('deflate-raw'))));
  }

  close() {
    if (!this.open) return;
    this.work = this.work.then(() => this.post({ kind: 'close' })).catch(() => {});
    this.end();
  }

  end() {
    if (!this.open) return;
    this.open = false;
    this.emit('close');
  }
}

/** Opens what arrives, one message at a time and in order. Whatever isn't sealed with our key is ignored. */
const reader = (key, handle) => {
  let work = Promise.resolve();
  return (sealed) => {
    work = work.then(async () => {
      let letter;
      try { letter = await unseal(key, sealed); } catch { return; }
      if (typeof letter.head?.from === 'string') await handle(letter.head, letter.bytes);
    }).catch(() => {});
  };
};

/** The host's side: waits at every server and hands each new line to onLine. */
export function listen(servers, code, { onLine, onUp }) {
  let closed = false;
  const stops = [];
  const ready = secrets(code);
  const wait = async (url) => {
    const { key, place } = await ready, lines = new Map();
    if (closed) return;
    const post = (to) => async (head, bytes) => server.publish(`${place}/${to}`, await seal(key, { from: 'host', ...head }, bytes));
    const server = mqtt(url, `${place}/host`, {
      up: onUp,
      down: () => { for (const line of [...lines.values()]) line.end(); if (!closed) setTimeout(() => wait(url), 5000); },
      got: reader(key, async (head, bytes) => {
        const { from, kind } = head, line = lines.get(from);
        if (kind === 'open' && !line) {
          const fresh = new Line(from, post(from));
          lines.set(from, fresh);
          fresh.on('close', () => lines.delete(from));
          onLine(fresh);
          await fresh.post({ kind: 'open' });
        } else if (kind === 'data') await (line ? line.take(head, bytes) : post(from)({ kind: 'close' }));
        else if (kind === 'close') line?.end();
      }),
    });
    stops.push(server.close);
  };
  servers.forEach((url) => wait(url).catch(() => {}));
  return () => { closed = true; stops.forEach((stop) => stop()); };
}

/** A player's side: looks for the host at every server. onLine gets every line that is found. */
export function call(servers, code, onLine) {
  let closed = false;
  const stops = [], ready = secrets(code);
  servers.forEach(async (url) => {
    const { key, place } = await ready.catch(() => ({}));
    if (closed || !key) return;
    const id = randomId();
    const post = async (head, bytes) => server.publish(`${place}/host`, await seal(key, { from: id, ...head }, bytes));
    let line = null, knock = null;
    const server = mqtt(url, `${place}/${id}`, {
      up: () => { post({ kind: 'open' }); knock = setInterval(() => (line ? clearInterval(knock) : post({ kind: 'open' })), 3000); },
      down: () => { clearInterval(knock); line?.end(); },
      got: reader(key, async (head, bytes) => {
        if (head.from !== 'host') return;
        if (head.kind === 'open' && !line) { line = new Line(id, post); onLine(line); }
        else if (head.kind === 'data') await line?.take(head, bytes);
        else if (head.kind === 'close') line?.end();
      }),
    });
    stops.push(() => { line?.close(); setTimeout(server.close, 300); });
  });
  return () => { closed = true; stops.forEach((stop) => stop()); };
}
