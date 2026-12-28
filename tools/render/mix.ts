import { arrange } from "../../src/song/arrange";
import { midi } from "../../src/song/pitch";
import { defaultSong } from "../../src/song/songs";
import { creatures, type Note, type Song } from "../../src/song/types";
import { sampleRate } from "./wav";

interface Sample {
  samples: Float32Array;
  root: string | undefined;
}

export function recordings(songId = defaultSong.id) {
  const full = creatures.flatMap((id) => [id, null]);
  return [
    ...creatures.map((id) => ({ name: id, song: arrange({ shore: [id], harbor: [] }, songId) })),
    { name: "all", song: arrange({ shore: full, harbor: [] }, songId) },
    {
      name: "neighbors",
      song: arrange(
        {
          shore: ["postling", "umbrelline", "mirrorwick"],
          harbor: ["moorling", "clatterkin", "bellowsby"],
        },
        songId,
      ),
    },
    ...creatures.flatMap((left, i) =>
      creatures.slice(i + 1).map((right) => ({
        name: `${left}-${right}`,
        song: arrange({ shore: [left, right], harbor: [] }, songId),
      })),
    ),
  ];
}

export function rate(note: Note, root: Sample["root"]): number {
  if (Boolean(note.pitch) !== Boolean(root)) throw new Error(`Mismatched root for ${note.sound}`);
  const interval = note.pitch && root ? midi(note.pitch) - midi(root) : 0;
  return 2 ** ((interval + note.cents / 100) / 12);
}

export function mix(song: Song, bank: ReadonlyMap<string, Sample>): Float32Array {
  const frames = (sampleRate * 60) / song.bpm;
  const loop = new Float32Array(Math.round(song.loopBeats * frames));
  for (const note of song.notes) {
    const source = bank.get(note.sound);
    if (!source) throw new Error(`Missing sample for ${note.sound}`);
    const { samples, root } = source;
    const step = rate(note, root);
    const start = Math.round(note.beat * frames);
    const length = Math.min(Math.round(note.beats * frames), Math.ceil(samples.length / step));
    for (let i = 0; i < length; i++) {
      const position = i * step;
      const left = Math.floor(position);
      const a = samples[left] ?? 0;
      const b = samples[left + 1] ?? 0;
      const value = a + (b - a) * (position - left);
      // Fade the note edges, never the seam. A tail resumes at its next sample.
      const edge = Math.min(1, i / (0.002 * sampleRate), (length - 1 - i) / (0.01 * sampleRate));
      const index = (start + i) % loop.length;
      loop[index] = (loop[index] ?? 0) + value * edge * note.gain;
    }
  }
  return loop;
}

export function levels(samples: Float32Array) {
  let peak = 0;
  let sum = 0;
  for (const value of samples) {
    peak = Math.max(peak, Math.abs(value));
    sum += value * value;
  }
  return { peak, rms: Math.sqrt(sum / samples.length) };
}
