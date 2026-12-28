import { midi } from "../song/pitch";
import type { Note, Song } from "../song/types";

/** A note placed on the audio clock. Times are in seconds. */
export interface Cue {
  note: Note;
  start: number;
  end: number;
}

/** A note this late still starts at once. Any later and it would land off the beat, so it is skipped. */
export const grace = 0.05;

/**
 * Walks the endless loop once. Each call returns the notes that start between where the last call
 * stopped and `now + ahead`, so every note comes out exactly once however unevenly it is called.
 *
 * The song is passed in every time. A new arrangement is just a different song on the next call:
 * the loop keeps its place, and notes already handed out keep ringing. That works while the tempo and
 * the loop length stay the same, as they do for every arrangement of one song. A different song starts
 * its own walk from a new origin.
 */
export function createPlayhead(origin: number) {
  let done = origin;
  return (song: Song, now: number, ahead: number): Cue[] => {
    const from = Math.max(done, now - grace);
    const to = now + ahead;
    if (to <= done) return [];
    done = to;

    // Always counted from the origin, never added up, so the loop cannot drift.
    const second = 60 / song.bpm;
    const at = (loop: number, beat: number) => origin + (loop * song.loopBeats + beat) * second;
    const cues: Cue[] = [];
    // Start one loop early: rounding at the loop point must not lose a note. The test below decides.
    const first = Math.floor((from - origin) / (song.loopBeats * second)) - 1;
    for (let loop = Math.max(0, first); at(loop, 0) < to; loop++)
      for (const note of song.notes) {
        const start = at(loop, note.beat);
        if (start >= from && start < to)
          cues.push({ note, start, end: start + note.beats * second });
      }
    return cues;
  };
}

/** How fast to play a sound recorded at `root` so it gives the note's pitch. Noises have no root. */
export function playbackRate(note: Pick<Note, "pitch" | "cents">, root: string | undefined) {
  const semitones = note.pitch && root ? midi(note.pitch) - midi(root) : 0;
  return 2 ** ((semitones + note.cents / 100) / 12);
}
