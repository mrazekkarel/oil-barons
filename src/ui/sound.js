// Every sound is made on the spot from simple tones and noise. There are no audio files.
const KEY = 'oil-game-sound';
let ctx = null, out = null, hiss = null, on = true;
try { on = localStorage.getItem(KEY) !== 'off'; } catch { /* Storage can be blocked. */ }

export const soundOn = () => on;
export function setSound(value) {
  on = value;
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* As above. */ }
  if (out) out.gain.value = on ? 0.35 : 0;
}

/** Browsers only allow sound after a click or key press, so this is called from one. */
export function wakeSound() {
  const Context = window.AudioContext;
  if (!Context) return;
  if (!ctx) {
    ctx = new Context();
    out = ctx.createGain();
    out.gain.value = on ? 0.35 : 0;
    out.connect(ctx.destination);
    hiss = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = hiss.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
}

/** Rises quickly to the given loudness, then fades out. */
function fade(level, at, length) {
  const g = ctx.createGain(), t = ctx.currentTime + at;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(level, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + length);
  g.connect(out);
  return g;
}

function tone(freq, at, length, { type = 'triangle', level = 0.5, to = freq } = {}) {
  const o = ctx.createOscillator(), t = ctx.currentTime + at;
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.frequency.exponentialRampToValueAtTime(to, t + length);
  o.connect(fade(level, at, length));
  o.start(t);
  o.stop(t + length + 0.05);
}

function noise(at, length, { filter = 'lowpass', from = 800, to = from, level = 0.5 } = {}) {
  const n = ctx.createBufferSource(), f = ctx.createBiquadFilter(), t = ctx.currentTime + at;
  n.buffer = hiss;
  n.loop = true;
  f.type = filter;
  f.frequency.setValueAtTime(from, t);
  f.frequency.exponentialRampToValueAtTime(to, t + length);
  n.connect(f).connect(fade(level, at, length));
  n.start(t);
  n.stop(t + length + 0.05);
}

const knock = (at, level = 0.8) => { noise(at, 0.07, { from: 1400, level }); tone(190, at, 0.13, { level, to: 90 }); };
const tune = (notes, step, more) => notes.forEach((f, k) => f && tone(f, k * step, step * 2.2, more));

const CUES = {
  bid: () => tone(620, 0, 0.12, { to: 830, level: 0.35 }),
  going: () => knock(0, 0.45),
  sold: () => { knock(0); knock(0.22); },
  survey: () => { tone(1250, 0, 0.18, { type: 'sine', level: 0.3 }); tone(1250, 0.26, 0.3, { type: 'sine', level: 0.14 }); },
  strike: () => { noise(0, 1.1, { from: 300, to: 2400, level: 0.6 }); tune([262, 330, 392, 523], 0.1); },
  gusher: () => { noise(0, 1.8, { from: 250, to: 3800, level: 0.8 }); tune([262, 330, 392, 523, 659, 784, 1047], 0.1); },
  dry: () => { tone(196, 0, 0.35, { to: 175 }); tone(147, 0.3, 0.6, { to: 110 }); },
  nothing: () => tone(220, 0, 0.25, { level: 0.35 }),
  stopped: () => { for (let k = 0; k < 4; k++) tone(330, k * 0.16, 0.14, { type: 'square', level: 0.14, to: 300 }); },
  report: () => { [988, 1319, 1568].forEach((f, k) => tone(f, k * 0.07, 0.22, { type: 'sine', level: 0.3 })); },
  paper: () => { noise(0, 0.16, { filter: 'highpass', from: 1800, to: 4200, level: 0.22 }); noise(0.14, 0.2, { filter: 'highpass', from: 3800, to: 1600, level: 0.16 }); },
  alarm: () => { for (let k = 0; k < 3; k++) tone(520, k * 0.3, 0.28, { type: 'sawtooth', level: 0.16, to: 780 }); },
  chat: () => { tone(880, 0, 0.09, { type: 'sine', level: 0.2 }); tone(1175, 0.08, 0.12, { type: 'sine', level: 0.2 }); },
  medal: () => tune([784, 988, 1319], 0.09, { type: 'sine', level: 0.35 }),
  win: () => tune([392, 523, 659, 784, 0, 659, 784, 1047], 0.13),
  lose: () => tune([392, 370, 349, 330], 0.2),
};

export function play(name) {
  if (ctx && on) CUES[name]?.();
}

/** The rumble of a drill, for as long as the picture of it runs. */
export function drillSound(seconds) {
  if (!ctx || !on) return;
  noise(0, seconds, { from: 420, to: 160, level: 0.45 });
  for (let t = 0; t < seconds - 0.1; t += 0.11) tone(70, t, 0.09, { type: 'square', level: 0.13, to: 55 });
}
