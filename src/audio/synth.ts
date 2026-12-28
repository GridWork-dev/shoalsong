import { midi } from "../song/pitch";

export const sampleRate = 48_000;

export interface SoundSpec {
  readonly id: string;
  readonly root?: string | undefined;
}

const twoPi = 2 * Math.PI;

function hzOf(pitch: string): number {
  return 440 * 2 ** ((midi(pitch) - 69) / 12);
}

/** Deterministic PRNG in [-1, 1], seeded from the sound id. */
function makeNoise(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

function seedOf(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function removeDc(samples: Float32Array): void {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] ?? 0;
  const mean = sum / Math.max(1, samples.length);
  for (let i = 0; i < samples.length; i++) samples[i] = (samples[i] ?? 0) - mean;
}

function fadeEdges(samples: Float32Array, fadeInSec: number, fadeOutSec: number): void {
  const nIn = Math.min(samples.length, Math.max(1, Math.round(fadeInSec * sampleRate)));
  const nOut = Math.min(samples.length, Math.max(1, Math.round(fadeOutSec * sampleRate)));
  for (let i = 0; i < nIn; i++) {
    const g = 0.5 - 0.5 * Math.cos((Math.PI * i) / nIn);
    samples[i] = (samples[i] ?? 0) * g;
  }
  for (let i = 0; i < nOut; i++) {
    const idx = samples.length - 1 - i;
    const g = 0.5 - 0.5 * Math.cos((Math.PI * i) / nOut);
    samples[idx] = (samples[idx] ?? 0) * g;
  }
}

function scaleToRms(samples: Float32Array, targetRms: number, maxPeak = 0.85): void {
  let power = 0;
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i] ?? 0;
    power += v * v;
    peak = Math.max(peak, Math.abs(v));
  }
  const rms = Math.sqrt(power / Math.max(1, samples.length));
  if (rms <= 0 || peak <= 0) return;
  const gain = Math.min(targetRms / rms, maxPeak / peak);
  for (let i = 0; i < samples.length; i++) samples[i] = (samples[i] ?? 0) * gain;
}

function scaleToPeak(samples: Float32Array, targetPeak: number): void {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i] ?? 0));
  if (peak <= 0) return;
  const gain = targetPeak / peak;
  for (let i = 0; i < samples.length; i++) samples[i] = (samples[i] ?? 0) * gain;
}

type FilterType = "lowpass" | "highpass" | "bandpass";

function biquad(input: Float32Array, type: FilterType, freq: number, q: number): Float32Array {
  const w0 = (twoPi * Math.min(freq, sampleRate * 0.45)) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  const a0 = 1 + alpha;
  const a1 = -2 * cos;
  const a2 = 1 - alpha;
  if (type === "lowpass") {
    b0 = (1 - cos) / 2;
    b1 = 1 - cos;
    b2 = (1 - cos) / 2;
  } else if (type === "highpass") {
    b0 = (1 + cos) / 2;
    b1 = -(1 + cos);
    b2 = (1 + cos) / 2;
  } else {
    b0 = alpha;
    b1 = 0;
    b2 = -alpha;
  }
  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;

  const out = new Float32Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x0 = input[i] ?? 0;
    const y0 = nb0 * x0 + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

/** Add a damped sinusoidal mode starting at `onsetSec`. */
function addMode(
  out: Float32Array,
  onsetSec: number,
  freq: number,
  amp: number,
  decaySec: number,
  phase = 0,
): void {
  const start = Math.max(0, Math.round(onsetSec * sampleRate));
  const w = (twoPi * freq) / sampleRate;
  const step = Math.exp(-1 / (decaySec * sampleRate));
  let env = amp;
  for (let i = start; i < out.length; i++) {
    if (env < 1e-6) break;
    const n = i - start;
    out[i] = (out[i] ?? 0) + Math.sin(phase + w * n) * env;
    env *= step;
  }
}

/** Fractional-delay Karplus-Strong plucked string tuned accurately to `freq`. */
function synthPluck(
  seconds: number,
  freq: number,
  opts: {
    seed: number;
    decay: number;
    brightness: number;
    scrapeMs: number;
    scrapeGain: number;
    twangCents: number;
    targetRms: number;
  },
): Float32Array {
  const len = Math.round(seconds * sampleRate);
  const out = new Float32Array(len);
  const noise = makeNoise(opts.seed);

  // Account for the 0.5-sample phase delay of the 2-point loop lowpass filter.
  const exactPeriod = sampleRate / freq - 0.5;
  const delayLen = Math.max(8, Math.floor(exactPeriod));
  const ring = new Float32Array(delayLen + 2);

  // Warm noise burst with a slight soft pluck shaping.
  let prevNoise = 0;
  for (let i = 0; i < delayLen; i++) {
    const raw = noise();
    prevNoise = prevNoise * (1 - opts.brightness) + raw * opts.brightness;
    const pos = Math.sin((Math.PI * i) / delayLen);
    ring[i] = prevNoise * (0.4 + 0.6 * pos);
  }
  removeDc(ring);

  let write = 0;
  let lastFiltered = 0;
  const lpBlend = 0.5;
  const scrapeLen = Math.round((opts.scrapeMs / 1000) * sampleRate);

  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    // Brief pitch dip from initial string tension displacement on sharper plucks.
    const cents = opts.twangCents * Math.exp(-t / 0.025);
    const period = sampleRate / (freq * 2 ** (cents / 1200)) - 0.5;
    const dInt = Math.floor(period);
    const dFrac = period - dInt;
    const r0 = (write - dInt + ring.length * 4) % ring.length;
    const r1 = (r0 - 1 + ring.length) % ring.length;
    const sample = (ring[r0] ?? 0) * (1 - dFrac) + (ring[r1] ?? 0) * dFrac;

    // Gentle string damping filter inside the feedback loop.
    const next = (sample * (1 - lpBlend) + lastFiltered * lpBlend) * opts.decay;
    lastFiltered = sample;
    ring[write] = next;
    write = (write + 1) % ring.length;

    let v = sample;
    if (i < scrapeLen) {
      const env = Math.sin((Math.PI * i) / scrapeLen);
      v += noise() * env * opts.scrapeGain;
    }
    out[i] = v;
  }

  // Blend in a warm acoustic wooden body resonance.
  const body = biquad(out, "bandpass", freq * 1.15, 1.4);
  const warm = biquad(out, "lowpass", Math.min(3400, freq * 10), 0.7);
  for (let i = 0; i < len; i++) {
    out[i] = (warm[i] ?? 0) * 0.78 + (body[i] ?? 0) * 0.42;
  }
  removeDc(out);
  fadeEdges(out, 0.002, 0.08);
  scaleToRms(out, opts.targetRms, 0.65);
  return out;
}

function synthPostlingVoice(root: string): Float32Array {
  const seconds = 3.0;
  const len = Math.round(seconds * sampleRate);
  const baseHz = hzOf(root);
  const raw = new Float32Array(len);
  const breath = new Float32Array(len);
  const noise = makeNoise(seedOf("postling-voice"));

  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    // Very slight natural vocal shimmer (< 2.5 cents) so pitch stays dead true.
    const vibDepth = 0.0012 * Math.min(1, t / 0.45);
    const hz = baseHz * (1 + vibDepth * Math.sin(twoPi * 4.6 * t));
    phase += (twoPi * hz) / sampleRate;

    const harmonic =
      Math.sin(phase) * 1.0 +
      Math.sin(2 * phase) * 0.42 +
      Math.sin(3 * phase) * 0.16 +
      Math.sin(4 * phase) * 0.065 +
      Math.sin(5 * phase) * 0.025;
    const env =
      Math.min(1, t / 0.045) *
      (0.88 + 0.12 * Math.sin(Math.PI * Math.min(1, t / seconds))) *
      Math.min(1, (seconds - t) / 0.25);
    raw[i] = harmonic * env;
    breath[i] = noise() * env;
  }

  // Soft "oo" soprano formants + airy whisper breath.
  const f1 = biquad(raw, "bandpass", 340, 2.8);
  const f2 = biquad(raw, "bandpass", 820, 4.2);
  const f3 = biquad(raw, "bandpass", 2550, 5.5);
  const air = biquad(breath, "bandpass", 1900, 1.6);

  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    out[i] =
      (raw[i] ?? 0) * 0.34 +
      (f1[i] ?? 0) * 1.15 +
      (f2[i] ?? 0) * 0.55 +
      (f3[i] ?? 0) * 0.12 +
      (air[i] ?? 0) * 0.065;
  }
  removeDc(out);
  fadeEdges(out, 0.015, 0.18);
  scaleToRms(out, 0.145, 0.68);
  return out;
}

function synthPostlingLa(root: string): Float32Array {
  const seconds = 1.3;
  const len = Math.round(seconds * sampleRate);
  const baseHz = hzOf(root);
  const raw = new Float32Array(len);
  const breath = new Float32Array(len);
  const noise = makeNoise(seedOf("postling-la"));

  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    // Gentle "l-" articulation scoop in the first 45 ms into steady B4.
    const scoop = 1 - 0.014 * Math.exp(-t / 0.022);
    const vib = 1 + 0.0014 * Math.min(1, t / 0.3) * Math.sin(twoPi * 5.0 * t);
    phase += (twoPi * baseHz * scoop * vib) / sampleRate;

    const lDip = t < 0.05 ? 0.45 + (0.55 * t) / 0.05 : 1;
    const decay = Math.exp(-Math.max(0, t - 0.12) / 0.55);
    const attack = Math.min(1, t / 0.022);
    const harmonic =
      Math.sin(phase) * 1.0 +
      Math.sin(2 * phase) * 0.58 +
      Math.sin(3 * phase) * 0.32 +
      Math.sin(4 * phase) * 0.15 +
      Math.sin(5 * phase) * 0.07;
    raw[i] = harmonic * attack * lDip * decay;
    breath[i] = noise() * attack * (t < 0.06 ? 1.4 : 0.4) * decay;
  }

  // Bright open "ah" vowel formants.
  const f1 = biquad(raw, "bandpass", 730, 3.0);
  const f2 = biquad(raw, "bandpass", 1280, 4.0);
  const f3 = biquad(raw, "bandpass", 2750, 5.5);
  const air = biquad(breath, "bandpass", 2200, 1.8);

  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    out[i] =
      (raw[i] ?? 0) * 0.25 +
      (f1[i] ?? 0) * 1.05 +
      (f2[i] ?? 0) * 0.72 +
      (f3[i] ?? 0) * 0.22 +
      (air[i] ?? 0) * 0.07;
  }
  removeDc(out);
  fadeEdges(out, 0.008, 0.16);
  scaleToRms(out, 0.103, 0.58);
  return out;
}

function synthPostlingPaper(): Float32Array {
  const seconds = 1.5;
  const len = Math.round(seconds * sampleRate);
  const raw = new Float32Array(len);
  const noise = makeNoise(seedOf("postling-paper"));

  // Staggered thin-paper crinkle impulses across 1.3 seconds.
  const bursts = [
    [0.015, 0.04, 0.7],
    [0.09, 0.055, 0.9],
    [0.18, 0.035, 0.6],
    [0.29, 0.07, 1.0],
    [0.41, 0.045, 0.75],
    [0.52, 0.06, 0.85],
    [0.67, 0.08, 0.95],
    [0.82, 0.05, 0.65],
    [0.95, 0.065, 0.8],
    [1.11, 0.05, 0.55],
    [1.24, 0.04, 0.35],
  ] as const;

  for (const [onset, dur, amp] of bursts) {
    const start = Math.round(onset * sampleRate);
    const count = Math.round(dur * sampleRate);
    for (let j = 0; j < count && start + j < len; j++) {
      const u = j / count;
      const env = Math.sin(Math.PI * u) ** 1.6;
      // Add crisp micro-crackle spikes inside each fold.
      const spike = Math.abs(noise()) > 0.9 ? 2.4 : 0.7;
      raw[start + j] = (raw[start + j] ?? 0) + noise() * env * amp * spike;
    }
  }

  const crisp = biquad(biquad(raw, "highpass", 1700, 0.7), "lowpass", 7800, 0.8);
  // Subtle tiny glass bottle ring underneath.
  addMode(crisp, 0.08, 1980, 0.05, 0.35);
  addMode(crisp, 0.3, 3140, 0.03, 0.25);

  removeDc(crisp);
  fadeEdges(crisp, 0.004, 0.06);
  scaleToPeak(crisp, 0.52);
  return crisp;
}

function synthUmbrellineChime(root: string): Float32Array {
  const seconds = 4.0;
  const len = Math.round(seconds * sampleRate);
  const baseHz = hzOf(root);
  const out = new Float32Array(len);
  const noise = makeNoise(seedOf("umbrelline-chime"));

  // Struck aluminum chime bar partials: clear fundamental + gentle metallic bar overtones.
  addMode(out, 0, baseHz, 1.0, 1.55);
  addMode(out, 0, baseHz * 1.0011, 0.14, 1.25, 0.7);
  addMode(out, 0, baseHz * 2.0, 0.06, 0.55, 0.2);
  addMode(out, 0, baseHz * 2.756, 0.18, 0.28, 0.4);
  addMode(out, 0, baseHz * 5.404, 0.055, 0.08, 1.1);

  // Soft felt mallet transient (~5 ms).
  const click = new Float32Array(len);
  const clickLen = Math.round(0.007 * sampleRate);
  for (let i = 0; i < clickLen; i++) {
    click[i] = noise() * Math.sin((Math.PI * i) / clickLen);
  }
  const mallet = biquad(click, "bandpass", 2400, 1.2);
  for (let i = 0; i < len; i++) out[i] = (out[i] ?? 0) + (mallet[i] ?? 0) * 0.25;

  removeDc(out);
  fadeEdges(out, 0.002, 0.45);
  scaleToRms(out, 0.056, 0.38);
  return out;
}

function synthUmbrellineOpen(): Float32Array {
  const seconds = 1.5;
  const len = Math.round(seconds * sampleRate);
  const clothNoise = new Float32Array(len);
  const noise = makeNoise(seedOf("umbrelline-open"));

  // Stretched cloth opening snap (0.0 - 0.36s).
  const clothEnd = Math.round(0.36 * sampleRate);
  for (let i = 0; i < clothEnd; i++) {
    const t = i / sampleRate;
    const env =
      Math.sin((Math.PI * i) / clothEnd) * (0.45 + 0.85 * Math.exp(-(((t - 0.07) / 0.03) ** 2)));
    clothNoise[i] = noise() * env;
  }
  const cloth = biquad(clothNoise, "bandpass", 520, 0.9);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) out[i] = (cloth[i] ?? 0) * 0.9;
  addMode(out, 0.055, 195, 0.35, 0.045);

  // Five thin metal umbrella ribs flicking out one after another.
  const ribs = [
    [0.24, 2850, 0.26],
    [0.43, 3240, 0.29],
    [0.62, 3680, 0.24],
    [0.83, 3090, 0.28],
    [1.06, 4120, 0.22],
  ] as const;
  for (const [onset, hz, amp] of ribs) {
    addMode(out, onset, hz, amp, 0.065);
    addMode(out, onset, hz * 1.48, amp * 0.45, 0.035);
    const start = Math.round(onset * sampleRate);
    for (let j = 0; j < 180 && start + j < len; j++) {
      out[start + j] = (out[start + j] ?? 0) + noise() * amp * 0.45 * (1 - j / 180);
    }
  }

  removeDc(out);
  fadeEdges(out, 0.003, 0.08);
  scaleToPeak(out, 0.29);
  return out;
}

function synthMirrorwickGlass(root: string): Float32Array {
  const seconds = 6.0;
  const len = Math.round(seconds * sampleRate);
  const baseHz = hzOf(root);
  const out = new Float32Array(len);
  const frictionRaw = new Float32Array(len);
  const noise = makeNoise(seedOf("mirrorwick-glass"));

  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const attack = Math.min(1, t / 0.055);
    const shimmer = 1 + 0.045 * Math.sin(twoPi * 1.65 * t);
    const w = twoPi * baseHz * t;
    const tone =
      Math.sin(w) * 1.0 +
      Math.sin(2 * w) * 0.11 +
      Math.sin(3 * w) * 0.028 +
      Math.sin(twoPi * baseHz * 2.9985 * t) * 0.015;
    out[i] = tone * attack * shimmer;
    frictionRaw[i] = noise() * attack;
  }

  const friction = biquad(frictionRaw, "bandpass", baseHz * 2, 12);
  for (let i = 0; i < len; i++) out[i] = (out[i] ?? 0) + (friction[i] ?? 0) * 0.035;

  removeDc(out);
  fadeEdges(out, 0.02, 0.35);
  scaleToRms(out, 0.112, 0.48);
  return out;
}

function synthMirrorwickTap(root: string): Float32Array {
  const seconds = 1.8;
  const len = Math.round(seconds * sampleRate);
  const baseHz = hzOf(root);
  const out = new Float32Array(len);
  const noise = makeNoise(seedOf("mirrorwick-tap"));

  // Thin crystal goblet rim ping.
  addMode(out, 0, baseHz, 1.0, 0.48);
  addMode(out, 0, baseHz * 2.0, 0.24, 0.22, 0.3);
  addMode(out, 0, baseHz * 2.992, 0.12, 0.12, 0.9);
  addMode(out, 0, baseHz * 4.18, 0.05, 0.06, 1.4);

  const click = new Float32Array(len);
  const clickLen = Math.round(0.0025 * sampleRate);
  for (let i = 0; i < clickLen; i++) click[i] = noise() * (1 - i / clickLen);
  const ping = biquad(click, "bandpass", 5200, 2.0);
  for (let i = 0; i < len; i++) out[i] = (out[i] ?? 0) + (ping[i] ?? 0) * 0.3;

  removeDc(out);
  fadeEdges(out, 0.001, 0.22);
  scaleToRms(out, 0.048, 0.32);
  return out;
}

function synthClatterkinSpoon(): Float32Array {
  const seconds = 0.35;
  const len = Math.round(seconds * sampleRate);
  const out = new Float32Array(len);
  const noise = makeNoise(seedOf("clatterkin-spoon"));

  // Light bright tap of two silver teaspoons.
  addMode(out, 0, 2410, 0.9, 0.048);
  addMode(out, 0, 3760, 0.75, 0.036, 0.6);
  addMode(out, 0, 5240, 0.55, 0.025, 1.2);
  addMode(out, 0, 6910, 0.35, 0.016, 0.3);
  addMode(out, 0, 8820, 0.2, 0.01, 2.0);
  for (let i = 0; i < 120; i++) out[i] = (out[i] ?? 0) + noise() * 0.6 * (1 - i / 120);

  removeDc(out);
  fadeEdges(out, 0.0008, 0.03);
  scaleToPeak(out, 0.84);
  return out;
}

function synthClatterkinFork(): Float32Array {
  const seconds = 0.25;
  const len = Math.round(seconds * sampleRate);
  const out = new Float32Array(len);
  const noise = makeNoise(seedOf("clatterkin-fork"));

  // Springy stainless-steel fork tine plucked by a thumbnail.
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const wobble = 468 * (1 + 0.035 * Math.exp(-t / 0.025) * Math.sin(twoPi * 48 * t));
    phase += (twoPi * wobble) / sampleRate;
    const env = Math.exp(-t / 0.055);
    out[i] =
      (Math.sin(phase) * 0.9 + Math.sin(phase * 3.01) * 0.35 + Math.sin(phase * 6.12) * 0.14) * env;
  }
  for (let i = 0; i < 110; i++) out[i] = (out[i] ?? 0) + noise() * 0.35 * (1 - i / 110);

  removeDc(out);
  fadeEdges(out, 0.0008, 0.04);
  scaleToPeak(out, 0.65);
  return out;
}

function synthClatterkinDrawer(): Float32Array {
  const seconds = 0.4;
  const len = Math.round(seconds * sampleRate);
  const out = new Float32Array(len);
  const woodRaw = new Float32Array(len);
  const noise = makeNoise(seedOf("clatterkin-drawer"));

  // Low hollow wooden bump.
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const hz = 64 + 56 * Math.exp(-t / 0.028);
    phase += (twoPi * hz) / sampleRate;
    out[i] = Math.sin(phase) * Math.exp(-t / 0.055) * 0.95;
    woodRaw[i] = noise() * Math.exp(-t / 0.032);
  }
  const box = biquad(woodRaw, "bandpass", 240, 2.2);
  for (let i = 0; i < len; i++) out[i] = (out[i] ?? 0) + (box[i] ?? 0) * 0.8;

  // Faint metallic rattle of cutlery inside the drawer.
  for (const [onset, hz, amp] of [
    [0.045, 3150, 0.14],
    [0.092, 4280, 0.11],
    [0.148, 2890, 0.09],
    [0.205, 5120, 0.07],
  ] as const) {
    addMode(out, onset, hz, amp, 0.022);
    addMode(out, onset, hz * 1.42, amp * 0.5, 0.014);
  }

  removeDc(out);
  fadeEdges(out, 0.001, 0.045);
  scaleToPeak(out, 0.72);
  return out;
}

function synthClatterkinShake(): Float32Array {
  const seconds = 0.22;
  const len = Math.round(seconds * sampleRate);
  const out = new Float32Array(len);
  const noise = makeNoise(seedOf("clatterkin-shake"));

  // Crisp short cluster of loose silver teaspoons contacting over ~120 ms.
  const contacts = [
    [0.004, 2850, 0.55],
    [0.019, 4120, 0.72],
    [0.033, 3380, 0.85],
    [0.051, 5180, 0.9],
    [0.068, 2940, 0.75],
    [0.086, 4650, 0.65],
    [0.104, 3720, 0.5],
    [0.124, 5620, 0.35],
  ] as const;
  for (const [onset, hz, amp] of contacts) {
    addMode(out, onset, hz, amp, 0.018);
    addMode(out, onset, hz * 1.54, amp * 0.55, 0.012);
    const start = Math.round(onset * sampleRate);
    for (let j = 0; j < 70 && start + j < len; j++) {
      out[start + j] = (out[start + j] ?? 0) + noise() * amp * 0.3 * (1 - j / 70);
    }
  }

  removeDc(out);
  fadeEdges(out, 0.001, 0.035);
  scaleToPeak(out, 0.86);
  return out;
}

function synthClatterkinClack(): Float32Array {
  const seconds = 0.2;
  const len = Math.round(seconds * sampleRate);
  const out = new Float32Array(len);
  const clickRaw = new Float32Array(len);
  const noise = makeNoise(seedOf("clatterkin-clack"));

  // Warm hollow wooden knock of two broad wooden serving spoons.
  addMode(out, 0, 348, 1.0, 0.022);
  addMode(out, 0, 695, 0.52, 0.014, 0.4);
  addMode(out, 0, 1085, 0.24, 0.008, 1.1);
  for (let i = 0; i < 240; i++) clickRaw[i] = noise() * (1 - i / 240);
  const woody = biquad(clickRaw, "bandpass", 780, 1.1);
  for (let i = 0; i < len; i++) out[i] = (out[i] ?? 0) + (woody[i] ?? 0) * 0.55;

  removeDc(out);
  fadeEdges(out, 0.0008, 0.025);
  scaleToPeak(out, 0.86);
  return out;
}

function synthAccordion(root: string, seconds: number, shape: "in" | "out" | "puff"): Float32Array {
  const len = Math.round(seconds * sampleRate);
  const baseHz = hzOf(root);
  const raw = new Float32Array(len);
  const creakRaw = new Float32Array(len);
  const noise = makeNoise(seedOf(`bellowsby-${shape}`));

  // Vintage accordion free-reed pair with subtle musette detune (+3.2 cents).
  const detuneRatio = 2 ** (3.2 / 1200);
  const harmonics = [1.0, 0.72, 0.62, 0.44, 0.34, 0.24, 0.16, 0.1, 0.06] as const;

  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    let env: number;
    if (shape === "in") {
      // Soft start swelling steadily louder as the bellows open.
      const swell = 0.22 + 0.78 * Math.min(1, t / 2.7) ** 1.15;
      env = Math.min(1, t / 0.03) * swell;
    } else if (shape === "out") {
      // Full start sighing smoothly down as the bellows close.
      const sigh = 0.22 + 0.78 * Math.exp(-t / 2.5);
      env = Math.min(1, t / 0.02) * sigh;
    } else {
      // Short airy puff for Saltglass Reel.
      env = Math.min(1, t / 0.012) * Math.exp(-t / 0.22);
    }

    const w1 = twoPi * baseHz * t;
    const w2 = w1 * detuneRatio;
    let sum = 0;
    for (let h = 0; h < harmonics.length; h++) {
      const k = h + 1;
      const amp = harmonics[h] ?? 0;
      sum += (Math.sin(k * w1) + 0.45 * Math.sin(k * w2 + 0.4)) * amp;
    }
    raw[i] = sum * env;
    creakRaw[i] = noise() * env * (shape === "puff" ? Math.exp(-t / 0.06) : Math.exp(-t / 0.45));
  }

  // Warm wooden accordion reed-chamber coloration + gentle leather/air texture.
  const low = biquad(raw, "lowpass", 1850, 0.75);
  const formant = biquad(raw, "bandpass", 640, 1.5);
  const air = biquad(creakRaw, "bandpass", 920, 1.4);

  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = (low[i] ?? 0) * 0.72 + (formant[i] ?? 0) * 0.45 + (air[i] ?? 0) * 0.08;
  }
  removeDc(out);
  fadeEdges(out, shape === "puff" ? 0.008 : 0.018, shape === "puff" ? 0.14 : 0.28);
  scaleToRms(out, shape === "puff" ? 0.145 : 0.178, shape === "puff" ? 0.68 : 0.78);
  return out;
}

/** Synthesize one sound by catalog id at 48 kHz mono. Deterministic across runs. */
export function synthesizeSound({ id, root }: SoundSpec): Float32Array {
  const pitched = () => {
    if (!root) throw new Error(`${id} requires a root pitch`);
    return root;
  };
  switch (id) {
    case "umbrelline-open":
      return synthUmbrellineOpen();
    case "umbrelline-chime":
      return synthUmbrellineChime(pitched());
    case "postling-voice":
      return synthPostlingVoice(pitched());
    case "postling-paper":
      return synthPostlingPaper();
    case "postling-la":
      return synthPostlingLa(pitched());
    case "mirrorwick-glass":
      return synthMirrorwickGlass(pitched());
    case "mirrorwick-tap":
      return synthMirrorwickTap(pitched());
    case "moorling-pluck":
      return synthPluck(1.6, hzOf(pitched()), {
        seed: seedOf(id),
        decay: 0.9945,
        brightness: 0.42,
        scrapeMs: 14,
        scrapeGain: 0.18,
        twangCents: 6,
        targetRms: 0.088,
      });
    case "moorling-twang":
      return synthPluck(1.0, hzOf(pitched()), {
        seed: seedOf(id),
        decay: 0.9905,
        brightness: 0.68,
        scrapeMs: 10,
        scrapeGain: 0.24,
        twangCents: 18,
        targetRms: 0.101,
      });
    case "clatterkin-spoon":
      return synthClatterkinSpoon();
    case "clatterkin-fork":
      return synthClatterkinFork();
    case "clatterkin-drawer":
      return synthClatterkinDrawer();
    case "clatterkin-shake":
      return synthClatterkinShake();
    case "clatterkin-clack":
      return synthClatterkinClack();
    case "bellowsby-in":
      return synthAccordion(pitched(), 4.8, "in");
    case "bellowsby-out":
      return synthAccordion(pitched(), 5.5, "out");
    case "bellowsby-puff":
      return synthAccordion(pitched(), 0.75, "puff");
    default:
      throw new Error(`Unknown synthesized sound: ${id}`);
  }
}
