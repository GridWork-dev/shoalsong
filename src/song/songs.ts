import original from "../../content/song/parts.json";
import saltglassReel from "../../content/song/saltglass-reel.json";

import type { CreatureId, Note } from "./types";

type WrittenNote = Pick<Note, "sound" | "beat" | "beats" | "pitch" | "gain">;
export type Score = Omit<typeof original, "parts"> & { parts: Record<CreatureId, WrittenNote[]> };

export interface SongChoice {
  id: string;
  name: string;
  description: string;
  score: Score;
  pitchedEchoGain?: number;
  /** Restore a dropped octave only for the written overlap that needs it. */
  lift?: { pitch: string; against: string; to: string };
}

export const songs: readonly [SongChoice, ...SongChoice[]] = [
  {
    id: "original",
    name: "First Light",
    description:
      "A quiet voice sings with umbrella chimes over plucked rope and a breathing suitcase.",
    score: original,
    lift: { pitch: "A3", against: "Bb3", to: "A4" },
  },
  {
    id: "saltglass-reel",
    name: "Saltglass Reel",
    description:
      "A bright voice skips over wooden spoons, a springy rope and short puffs from the suitcase.",
    score: saltglassReel,
    pitchedEchoGain: 0.55,
  },
];

export const defaultSong = songs[0];

export function songById(id: string): SongChoice {
  const song = songs.find((s) => s.id === id);
  if (!song) throw new Error(`Unknown song: ${id}`);
  return song;
}
