/**
 * Music for the demo video, made from scratch in code so there are no
 * licensing questions. There are three styles:
 *
 *   lofi   a slow lo-fi hip-hop beat with jazzy electric piano and vinyl crackle
 *   house  a soft chill house groove with warm chords and a bouncy bass
 *   piano  warm piano chords and a melody over a gentle brushed beat
 *
 * writeMusic() writes a stereo WAV file. Each style also has an ffmpeg filter
 * that the media script adds for the final sound.
 */
import { writeFileSync } from 'node:fs';

const RATE = 48_000;

export type Style = 'lofi' | 'house' | 'piano';
export const STYLES: Record<Style, { name: string; filter: string }> = {
  lofi: { name: 'Lo-fi hip-hop', filter: 'lowpass=f=7500,aecho=0.8:0.5:60|140:0.12|0.07' },
  house: { name: 'Chill house', filter: 'lowpass=f=12000,aecho=0.8:0.5:90:0.1' },
  piano: { name: 'Warm piano', filter: 'lowpass=f=9000,aecho=0.8:0.6:80|170|330:0.18|0.12|0.07' },
};

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

class Mix {
  readonly l: Float32Array;
  readonly r: Float32Array;
  private seed = 11;
  constructor(readonly seconds: number) {
    const n = Math.ceil(seconds * RATE);
    this.l = new Float32Array(n);
    this.r = new Float32Array(n);
  }
  random() {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }
  /** Adds a sound made sample by sample. `f(t)` gets seconds since the start of the sound. */
  add(at: number, dur: number, f: (t: number) => number, gain: number, pan = 0) {
    const from = Math.floor(at * RATE);
    const len = Math.floor(dur * RATE);
    for (let j = 0; j < len; j++) {
      const i = from + j;
      if (i < 0 || i >= this.l.length) continue;
      const v = f(j / RATE) * gain;
      this.l[i] += v * (1 - pan);
      this.r[i] += v * (1 + pan);
    }
  }
  /** Adds filtered noise: a high pass at `hp` and a low pass at `lp`, shaped by `env(t)`. */
  noise(at: number, dur: number, hp: number, lp: number, env: (t: number) => number, gain: number, pan = 0) {
    const ah = 1 - Math.exp((-2 * Math.PI * hp) / RATE);
    const al = 1 - Math.exp((-2 * Math.PI * lp) / RATE);
    let low = 0;
    let band = 0;
    this.add(at, dur, (t) => {
      const x = this.random() * 2 - 1;
      low += ah * (x - low);
      band += al * (x - low - band);
      return band * env(t);
    }, gain, pan);
  }
  wav(path: string) {
    const n = this.l.length;
    const data = Buffer.alloc(n * 4);
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(this.l[i]), Math.abs(this.r[i]));
    const scale = peak > 0 ? 0.9 / peak : 1;
    for (let i = 0; i < n; i++) {
      data.writeInt16LE(Math.round(Math.tanh(this.l[i] * scale * 1.2) * 0.85 * 32767), i * 4);
      data.writeInt16LE(Math.round(Math.tanh(this.r[i] * scale * 1.2) * 0.85 * 32767), i * 4 + 2);
    }
    const head = Buffer.alloc(44);
    head.write('RIFF', 0);
    head.writeUInt32LE(36 + data.length, 4);
    head.write('WAVEfmt ', 8);
    head.writeUInt32LE(16, 16);
    head.writeUInt16LE(1, 20);
    head.writeUInt16LE(2, 22);
    head.writeUInt32LE(RATE, 24);
    head.writeUInt32LE(RATE * 4, 28);
    head.writeUInt16LE(4, 32);
    head.writeUInt16LE(16, 34);
    head.write('data', 36);
    head.writeUInt32LE(data.length, 40);
    writeFileSync(path, Buffer.concat([head, data]));
  }
}

/* ---------------- instruments */

function kick(m: Mix, at: number, gain: number, decay = 0.38) {
  m.add(at, decay * 2.5, (t) => Math.sin(2 * Math.PI * (48 * t + (75 * 0.035) * (1 - Math.exp(-t / 0.035)))) * Math.exp(-t / decay) * Math.min(1, t / 0.002), gain);
  m.noise(at, 0.01, 800, 4000, (t) => Math.exp(-t / 0.002), gain * 0.25);
}
function snare(m: Mix, at: number, gain: number, soft = false) {
  m.noise(at, 0.35, soft ? 600 : 900, soft ? 3500 : 6000, (t) => Math.exp(-t / (soft ? 0.16 : 0.11)), gain);
  m.add(at, 0.2, (t) => Math.sin(2 * Math.PI * 185 * t) * Math.exp(-t / 0.05), gain * 0.45);
}
function clap(m: Mix, at: number, gain: number) {
  for (const d of [0, 0.011, 0.022]) m.noise(at + d, 0.25, 900, 3200, (t) => Math.exp(-t / (d === 0.022 ? 0.12 : 0.01)), gain);
}
function hat(m: Mix, at: number, gain: number, open = false, pan = 0.15) {
  m.noise(at, open ? 0.3 : 0.08, 7000, 14000, (t) => Math.exp(-t / (open ? 0.09 : 0.022)), gain, pan);
}
function shaker(m: Mix, at: number, gain: number, pan = -0.2) {
  m.noise(at, 0.12, 5000, 11000, (t) => Math.min(1, t / 0.015) * Math.exp(-t / 0.04), gain, pan);
}
/** A soft electric piano: a sine with a bell-like overtone that fades fast, and a slow tremolo. */
function epiano(m: Mix, at: number, note: number, dur: number, gain: number, pan = 0) {
  const f = hz(note);
  m.add(at, dur + 0.6, (t) => {
    const env = Math.min(1, t / 0.006) * Math.exp(-t / 2.4) * (t > dur ? Math.exp(-(t - dur) / 0.18) : 1);
    const trem = 1 + 0.12 * Math.sin(2 * Math.PI * 4.6 * t);
    return (Math.sin(2 * Math.PI * f * t) + 0.18 * Math.sin(2 * Math.PI * 2 * f * t) + 0.12 * Math.sin(2 * Math.PI * 4.01 * f * t) * Math.exp(-t / 0.12)) * env * trem;
  }, gain, pan);
}
/** A warm piano: a few overtones that fade at different speeds, with a soft hammer at the start. */
function piano(m: Mix, at: number, note: number, dur: number, gain: number, pan = 0) {
  const f = hz(note);
  const parts = [1, 0.5, 0.28, 0.14, 0.07];
  m.add(at, dur + 1.2, (t) => {
    let v = 0;
    parts.forEach((a, k) => {
      const h = k + 1;
      v += a * Math.sin(2 * Math.PI * f * h * (1 + 0.0004 * h * h) * t) * Math.exp(-t / (2.6 / h));
    });
    const env = Math.min(1, t / 0.003) * (t > dur ? Math.exp(-(t - dur) / 0.35) : 1);
    return v * env;
  }, gain, pan);
}
/** A pad built from a few harmonics, slow to start and slow to fade. `duck` lowers it right after each kick. */
function pad(m: Mix, at: number, note: number, dur: number, gain: number, pan = 0, duck?: (abs: number) => number) {
  const f = hz(note);
  m.add(at, dur + 0.8, (t) => {
    let v = 0;
    for (let h = 1; h <= 6; h++) for (const c of [-6, 6]) v += Math.sin(2 * Math.PI * f * h * 2 ** (c / 1200) * t + h) / (h * 1.6);
    const env = Math.min(1, t / 0.5) * (t > dur ? Math.exp(-(t - dur) / 0.4) : 1);
    return v * env * 0.35 * (duck ? duck(at + t) : 1);
  }, gain, pan);
}
function bass(m: Mix, at: number, note: number, dur: number, gain: number, duck?: (abs: number) => number) {
  const f = hz(note);
  m.add(at, dur + 0.1, (t) => {
    const env = Math.min(1, t / 0.008) * Math.exp(-t / 1.4) * (t > dur ? Math.exp(-(t - dur) / 0.05) : 1);
    return Math.tanh(1.6 * (Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(2 * Math.PI * 2 * f * t))) * env * (duck ? duck(at + t) : 1);
  }, gain);
}
function pluck(m: Mix, at: number, note: number, gain: number, pan = 0) {
  const f = hz(note);
  m.add(at, 0.6, (t) => (Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(2 * Math.PI * 2 * f * t) * Math.exp(-t / 0.05)) * Math.min(1, t / 0.003) * Math.exp(-t / 0.16), gain, pan);
}
function crackle(m: Mix, seconds: number) {
  for (let t = 0; t < seconds; t += 0.01) {
    if (m.random() < 0.22) {
      const amp = 0.02 + m.random() * 0.06;
      m.noise(t + m.random() * 0.01, 0.004, 1500, 9000, (x) => Math.exp(-x / 0.0008), amp, m.random() - 0.5);
    }
  }
  m.noise(0, seconds, 40, 900, () => 1, 0.006);
}

/* ---------------- songs */

function lofi(m: Mix) {
  const beat = 60 / 80;
  const bar = beat * 4;
  const step = beat / 4;
  const swing = (s: number) => s * step + (s % 2 ? step * 0.18 : 0);
  // Dm9, G13, Cmaj9, A7 with soft voicings and the bass note under each.
  const chords = [
    { bass: 38, notes: [53, 57, 60, 64] },
    { bass: 43, notes: [53, 59, 64, 69] },
    { bass: 36, notes: [52, 55, 59, 62] },
    { bass: 45, notes: [55, 61, 64, 67] },
  ];
  const melody = [76, 74, 72, 69, 72, 74, 71, 67];
  for (let b = 0; b * bar < m.seconds; b++) {
    const t0 = b * bar;
    const c = chords[b % chords.length];
    // Drums: boom bap, swung.
    for (const s of [0, 7, 10]) kick(m, t0 + swing(s), s === 7 ? 0.35 : 0.55);
    for (const s of [4, 12]) snare(m, t0 + swing(s), 0.22, true);
    for (let s = 0; s < 16; s += 2) hat(m, t0 + swing(s) + (s % 4 === 2 ? step * 0.12 : 0), s % 4 === 0 ? 0.07 : 0.045);
    // Keys: a slow strum on beat one, a softer hit on the "and" of two.
    c.notes.forEach((n, k) => epiano(m, t0 + k * 0.018, n, beat * 1.4, 0.13, (k - 1.5) * 0.15));
    c.notes.forEach((n, k) => epiano(m, t0 + swing(6) + k * 0.012, n, beat * 1.6, 0.08, (k - 1.5) * 0.15));
    // Bass on one and on the "and" of three.
    bass(m, t0, c.bass, beat * 1.3, 0.3);
    bass(m, t0 + swing(10), c.bass + (b % 2 ? 7 : 0), beat * 0.9, 0.22);
    // A small melody every other bar.
    if (b % 2 === 1) for (let k = 0; k < 4; k++) epiano(m, t0 + swing(8 + k * 2), melody[(b + k) % melody.length], beat * 0.5, 0.07, 0.2);
  }
  crackle(m, m.seconds);
}

function house(m: Mix) {
  const beat = 60 / 112;
  const bar = beat * 4;
  const step = beat / 4;
  const kicks: number[] = [];
  for (let t = 0; t < m.seconds + 1; t += beat) kicks.push(t);
  // Everything except the drums dips right after each kick, then comes back up.
  const duck = (abs: number) => {
    const since = abs - kicks[Math.max(0, Math.floor(abs / beat))];
    return 1 - 0.55 * Math.exp(-Math.max(0, since) / 0.11);
  };
  // Am9, Fmaj9, Cmaj9, G6.
  const chords = [
    { bass: 45, notes: [55, 59, 60, 64] },
    { bass: 41, notes: [57, 60, 64, 67] },
    { bass: 48, notes: [55, 59, 62, 64] },
    { bass: 43, notes: [55, 59, 62, 64] },
  ];
  for (let b = 0; b * bar < m.seconds; b++) {
    const t0 = b * bar;
    const c = chords[b % chords.length];
    for (let k = 0; k < 4; k++) kick(m, t0 + k * beat, 0.5, 0.26);
    for (const k of [1, 3]) clap(m, t0 + k * beat, 0.13);
    for (let s = 0; s < 16; s++) {
      if (s % 4 === 2) hat(m, t0 + s * step, 0.07, true, 0.2);
      else if (s % 2 === 1) hat(m, t0 + s * step, 0.025, false, -0.15);
    }
    c.notes.forEach((n, k) => pad(m, t0, n, bar, 0.07, (k - 1.5) * 0.2, duck));
    for (const s of [2, 6, 10, 14]) bass(m, t0 + s * step, c.bass, step * 1.6, 0.26, duck);
    const arp = [0, 2, 3, 1, 2, 3, 1, 3];
    arp.forEach((p, k) => pluck(m, t0 + (k * 2 + 1) * step, c.notes[p] + 12, 0.07 * (k % 2 ? 0.7 : 1), k % 2 ? 0.3 : -0.3));
  }
}

function pianoSong(m: Mix) {
  const beat = 60 / 72;
  const bar = beat * 4;
  // Cmaj7, Em7, Am7, Fmaj7.
  const chords = [
    { bass: 36, notes: [55, 59, 64, 67], top: [76, 74, 72, 71] },
    { bass: 40, notes: [55, 59, 62, 67], top: [71, 72, 74, 71] },
    { bass: 45, notes: [57, 60, 64, 67], top: [72, 71, 69, 67] },
    { bass: 41, notes: [57, 60, 64, 69], top: [69, 71, 72, 74] },
  ];
  for (let b = 0; b * bar < m.seconds; b++) {
    const t0 = b * bar;
    const c = chords[b % chords.length];
    // Left hand: the bass note, then the chord broken upwards.
    piano(m, t0, c.bass, bar, 0.2, -0.1);
    piano(m, t0 + beat * 2, c.bass + 12, beat * 2, 0.1, -0.1);
    c.notes.forEach((n, k) => piano(m, t0 + k * beat * 0.5, n, bar - k * beat * 0.5, 0.075, (k - 1.5) * 0.12));
    // Right hand: a simple melody, one note per beat, resting on some bars.
    if (b % 4 !== 3) c.top.forEach((n, k) => piano(m, t0 + k * beat + (k === 3 ? beat * 0.5 : 0), n, beat * 0.9, 0.09, 0.15));
    // A gentle beat: soft kick, brushed snare and a shaker.
    if (b >= 1) {
      kick(m, t0, 0.32, 0.3);
      kick(m, t0 + beat * 2.5, 0.22, 0.3);
      for (const k of [1, 3]) snare(m, t0 + k * beat, 0.08, true);
      for (let k = 0; k < 8; k++) shaker(m, t0 + k * beat * 0.5, k % 2 ? 0.03 : 0.045);
    }
  }
}

export function writeMusic(path: string, seconds: number, style: Style = 'lofi'): void {
  const m = new Mix(seconds);
  if (style === 'lofi') lofi(m);
  else if (style === 'house') house(m);
  else pianoSong(m);
  m.wav(path);
}
