import { expect, test } from "bun:test";
import catalog from "../../content/sounds/sounds.json";
import { midi } from "../song/pitch";
import { sampleRate, synthesizeSound } from "./synth";

/** Estimate fundamental frequency via normalized autocorrelation around the expected pitch. */
function estimateHz(samples: Float32Array, expectedHz: number): number {
  const start = Math.min(Math.round(0.08 * sampleRate), Math.floor(samples.length / 4));
  const window = Math.min(Math.round(0.35 * sampleRate), samples.length - start);
  const minLag = Math.max(12, Math.floor((sampleRate / expectedHz) * 0.8));
  const maxLag = Math.min(Math.floor(window / 2), Math.ceil((sampleRate / expectedHz) * 1.25));

  let bestLag = minLag;
  let bestScore = -Infinity;
  const scores = new Map<number, number>();
  for (let lag = minLag; lag <= maxLag; lag++) {
    let dot = 0;
    let e1 = 0;
    let e2 = 0;
    const count = window - lag;
    for (let i = 0; i < count; i++) {
      const a = samples[start + i] ?? 0;
      const b = samples[start + i + lag] ?? 0;
      dot += a * b;
      e1 += a * a;
      e2 += b * b;
    }
    const score = e1 > 0 && e2 > 0 ? dot / Math.sqrt(e1 * e2) : -1;
    scores.set(lag, score);
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  // Parabolic interpolation around the best lag for sub-sample accuracy.
  const prev = scores.get(bestLag - 1) ?? bestScore;
  const next = scores.get(bestLag + 1) ?? bestScore;
  const denom = prev - 2 * bestScore + next;
  const offset = denom !== 0 ? (0.5 * (prev - next)) / denom : 0;
  return sampleRate / (bestLag + offset);
}

test("every catalog sound synthesizes deterministically with clean edges and headroom", () => {
  expect(catalog.sounds).toHaveLength(17);
  for (const entry of catalog.sounds) {
    const first = synthesizeSound(entry);
    const second = synthesizeSound(entry);
    expect(first).toEqual(second);
    expect(first.length).toBe(Math.round(entry.seconds * sampleRate));

    let peak = 0;
    let power = 0;
    for (let i = 0; i < first.length; i++) {
      const s = first[i] ?? 0;
      expect(Number.isFinite(s)).toBe(true);
      peak = Math.max(peak, Math.abs(s));
      power += s * s;
    }
    const rms = Math.sqrt(power / first.length);
    expect(peak, entry.id).toBeGreaterThan(0.05);
    expect(peak, entry.id).toBeLessThan(0.95);
    expect(rms, entry.id).toBeGreaterThan(0.005);
    expect(Math.abs(first[0] ?? 0), `${entry.id} start`).toBeLessThan(0.01);
    expect(Math.abs(first.at(-1) ?? 0), `${entry.id} end`).toBeLessThan(0.01);
  }
});

test("every pitched sound tracks its declared root within 10 cents", () => {
  for (const entry of catalog.sounds) {
    if (!entry.root) continue;
    const expectedHz = 440 * 2 ** ((midi(entry.root) - 69) / 12);
    const measuredHz = estimateHz(synthesizeSound(entry), expectedHz);
    const cents = Math.abs(1200 * Math.log2(measuredHz / expectedHz));
    expect(
      cents,
      `${entry.id} (${entry.root}: ${measuredHz.toFixed(2)} Hz vs ${expectedHz.toFixed(2)} Hz)`,
    ).toBeLessThan(10);
  }
});

test("unknown sound ids throw loudly", () => {
  expect(() => synthesizeSound({ id: "kraken-roar" })).toThrow("Unknown synthesized sound");
});
