import test from 'node:test';
import assert from 'node:assert/strict';
import { packet, split, join, secrets, seal, unseal, listen, call } from '../src/online/relay.js';

const bytes = (...list) => new Uint8Array(list);

test('MQTT packets survive being cut up and glued together', () => {
  const long = new Uint8Array(20_000).fill(7);
  const stream = join(packet(0x30, long), packet(0xd0), packet(0x20, bytes(0, 0)));
  let rest = new Uint8Array(0);
  const found = [];
  for (let at = 0; at < stream.length; at += 777) {
    const part = split(join(rest, stream.subarray(at, at + 777)));
    found.push(...part.packets.map(({ type, body }) => [type, body.length]));
    rest = part.rest;
  }
  assert.deepEqual([found, rest.length], [[[3, 20_000], [13, 0], [2, 2]], 0]);
  assert.throws(() => split(bytes(0x30, 255, 255, 255, 255, 255)));
});

test('only someone with the game code can read or write', async () => {
  const [ours, theirs] = [await secrets('ABCDEF'), await secrets('ABCDEG')];
  const sealed = await seal(ours.key, { from: 'host', kind: 'data' }, bytes(1, 2, 3));
  const { head, bytes: open } = await unseal(ours.key, sealed);
  assert.deepEqual([head, [...open]], [{ from: 'host', kind: 'data' }, [1, 2, 3]]);
  await assert.rejects(unseal(theirs.key, sealed));
  assert.notEqual(ours.place, theirs.place);
  assert.ok(!ours.place.includes('ABCDEF'));
});

/** A pretend MQTT server. "lose" can drop a message on its way. */
function fakeServer(t, lose = () => false) {
  const topics = new Map(), real = globalThis.WebSocket;
  globalThis.WebSocket = class {
    static OPEN = 1;
    readyState = 1;
    constructor() { setTimeout(() => this.onopen()); }
    reply(data) { setTimeout(() => this.readyState === 1 && this.onmessage({ data: data.slice().buffer })); }
    close() { this.readyState = 3; if (topics.get(this.topic) === this) topics.delete(this.topic); }
    send(data) {
      const [{ type, body }] = split(data).packets, name = (at) => new TextDecoder().decode(body.slice(at + 2, at + 2 + body[at] * 256 + body[at + 1]));
      if (type === 1) this.reply(packet(0x20, bytes(0, 0)));
      if (type === 8) { this.topic = name(2); topics.set(this.topic, this); this.reply(packet(0x90, bytes(0, 1, 0))); }
      if (type === 3 && !lose(name(0))) topics.get(name(0))?.reply(data);
    }
  };
  t.after(() => { globalThis.WebSocket = real; });
}
const later = (fn) => new Promise((resolve, reject) => { fn(resolve); setTimeout(() => reject(new Error('too slow')), 8000).unref(); });

test('a player and the host can talk by the detour, also with big messages, and in order', async (t) => {
  fakeServer(t);
  const big = Array.from({ length: 60_000 }, () => Math.random().toString(36)[3]).join('');
  const heard = [], codes = ['QWERTY', 'QWERTY'];
  let stopHost, stopPlayer;
  const answers = await later((done) => {
    const got = [];
    stopHost = listen(['ws://a'], codes[0], { onUp() {}, onLine: (line) => line.on('data', (m) => { heard.push(m); if (heard.length === 3) { line.send(big); line.send('last'); } }) });
    stopPlayer = call(['ws://a'], codes[1], (line) => { line.on('data', (m) => { got.push(m); if (got.length === 2) done(got); }); ['one', 'two', 'three'].forEach((m) => line.send(m)); });
  });
  assert.deepEqual(heard, ['one', 'two', 'three']);
  assert.ok(answers[0] === big && answers[1] === 'last');
  stopPlayer();
  stopHost();
});

test('a lost message closes the line, so that the player starts over instead of missing a move', async (t) => {
  let count = 0;
  fakeServer(t, (topic) => !topic.endsWith('/host') && ++count === 3); // the first is the answer to "open"
  let stopHost, stopPlayer;
  const got = [];
  await later((done) => {
    stopHost = listen(['ws://a'], 'ASDFGH', { onUp() {}, onLine: (line) => line.on('data', () => ['1', '2', '3'].forEach((m) => line.send(m))) });
    stopPlayer = call(['ws://a'], 'ASDFGH', (line) => { line.on('data', (m) => got.push(m)); line.on('close', done); line.send('go'); });
  });
  assert.deepEqual(got, ['1']);
  stopPlayer();
  stopHost();
});
