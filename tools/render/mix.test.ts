import { expect, test } from "bun:test";
import catalog from "../../content/sounds/sounds.json";
import { synthesizeSound } from "../../src/audio/synth";
import { arrange } from "../../src/song/arrange";
import { songs } from "../../src/song/songs";
import { levels, mix, rate, recordings } from "./mix";
import { decode, encode } from "./wav";

const glass = arrange({ shore: ["mirrorwick"], harbor: [] });
const [note] = glass.notes;
if (!note) throw new Error("Missing glass part");

for (const { id, score } of songs)
  test(`${id}: six solos, two ensembles and every touching pair`, () => {
    const tracks = recordings(id);
    expect(
      tracks.every(({ song }) => song.bpm === score.bpm && song.loopBeats === score.loopBeats),
    ).toBe(true);
    expect(new Set(tracks.map((t) => t.name)).size).toBe(23);
    const counts = tracks.map(({ song }) => new Set(song.notes.map((n) => n.creature)).size);
    expect(counts.filter((n) => n === 1)).toHaveLength(6);
    expect(counts.filter((n) => n === 2)).toHaveLength(15);
    const neighbors = tracks.find((t) => t.name === "neighbors");
    expect(new Set(neighbors?.song.notes.map((n) => n.creature)).size).toBe(6);
    expect(neighbors?.song.notes.some((n) => n.from)).toBe(true);
    const all = tracks.find((t) => t.name === "all");
    expect(all?.song.notes.some((n) => n.from)).toBe(false);
    expect(all?.song.notes.length).toBe(
      tracks.filter((_, i) => counts[i] === 1).reduce((sum, t) => sum + t.song.notes.length, 0),
    );
  });

test("playback follows the measured root and deliberate detune, even for slowed noises", () => {
  expect(rate(note, "A5")).toBe(0.5);
  expect(rate({ ...note, cents: -20 }, "A4")).toBeCloseTo(0.988514, 5);
  expect(rate({ ...note, cents: -1200, pitch: null }, undefined)).toBe(0.5);
  expect(() => rate(note, undefined)).toThrow("Mismatched root");
});

test("a tail continues sample for sample across the seam in an exact 24-second WAV", () => {
  const entry = catalog.sounds.find((s) => s.id === note.sound);
  if (!entry) throw new Error(`Missing catalog entry for ${note.sound}`);
  const samples = synthesizeSound(entry);
  const bank = new Map([[note.sound, { samples, root: entry.root }]]);
  const render = (beat: number) => mix({ ...glass, notes: [{ ...note, beat }] }, bank);
  const late = render(31.75);
  const start = render(0);
  const split = 9000;
  expect(levels(late.subarray(0, split)).peak).toBeGreaterThan(0);
  expect(late.slice(-split)).toEqual(start.slice(0, split));
  expect(late.slice(0, split)).toEqual(start.slice(split, 2 * split));
  const file = encode(late, 1);
  expect(file.readUInt32LE(24)).toBe(48000);
  expect(file.readUInt16LE(22)).toBe(1);
  const output = decode(file);
  expect(output).toHaveLength(1_152_000);
  expect(levels(output).peak).toBeCloseTo(levels(late).peak, 4);
  expect(() => decode(file.subarray(0, -1))).toThrow("Truncated");
  file.writeUInt32LE(44100, 24);
  expect(() => decode(file)).toThrow("48 kHz");
});
