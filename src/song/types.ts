/** The contract between the song rules (pure), the live player and the offline renderer. */

export const creatures = [
  "postling",
  "umbrelline",
  "mirrorwick",
  "moorling",
  "clatterkin",
  "bellowsby",
] as const;
export type CreatureId = (typeof creatures)[number];

/** Top to bottom. The first version has two. */
export const depths = ["shore", "harbor"] as const;
export type Depth = (typeof depths)[number];

export const homes: Record<CreatureId, Depth> = {
  postling: "shore",
  umbrelline: "shore",
  mirrorwick: "shore",
  moorling: "harbor",
  clatterkin: "harbor",
  bellowsby: "harbor",
};

/**
 * Who lives where. Each depth is a row of spots, and creatures in touching spots are neighbors.
 * `null` is an empty spot, and it separates the creatures on either side.
 */
export type Arrangement = Record<Depth, readonly (CreatureId | null)[]>;

/** One sound to play. Times are in beats from the start of the loop. */
export interface Note {
  creature: CreatureId;
  /** An id from content/sounds/sounds.json. */
  sound: string;
  /** 0 <= beat < loopBeats. */
  beat: number;
  /** How long it sounds. A note may ring past the end of the loop. */
  beats: number;
  /** Scientific pitch such as "Bb2", or null for an unpitched noise. */
  pitch: string | null;
  /** Deliberate detune on top of `pitch`. */
  cents: number;
  gain: number;
  /** The neighbor that changed or caused this note. Absent on a creature's own part. */
  from?: CreatureId;
}

export interface Song {
  bpm: number;
  loopBeats: number;
  /** Sorted by beat. */
  notes: Note[];
}
