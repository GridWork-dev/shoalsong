import { defaultSong, type Score, type SongChoice, songById } from "./songs";
import { type Arrangement, type CreatureId, depths, homes, type Note, type Song } from "./types";

/** Touching pairs, left to right, in each depth. */
export function neighbors(arrangement: Arrangement): [CreatureId, CreatureId][] {
  return depths.flatMap((depth) =>
    arrangement[depth].flatMap((left, spot): [CreatureId, CreatureId][] => {
      const right = arrangement[depth][spot + 1];
      return left && right ? [[left, right]] : [];
    }),
  );
}

function chordAt(score: Score, beat: number) {
  const chord = score.chords.find((c) => c.beat <= beat && beat < c.beat + c.beats);
  if (!chord) throw new Error(`No chord at beat ${beat}`);
  return { start: chord.beat, end: chord.beat + chord.beats, length: chord.beats };
}

const octaveDown = (pitch: string) => pitch.replace(/\d$/, (octave) => String(Number(octave) - 1));

function lower(notes: Note[], score: Score): Note[] {
  return notes.flatMap((n) => {
    const { start, end, length } = chordAt(score, n.beat);
    const offset = n.beat - start;
    if (offset >= length / 2) return [];
    const beat = n.beat + offset;
    const stretched = { ...n, beat, beats: Math.min(n.beats * 2, end - beat) };
    return [
      {
        ...stretched,
        pitch: n.pitch ? octaveDown(n.pitch) : null,
        cents: n.pitch ? 0 : -1200,
      },
    ];
  });
}

function taps(notes: Note[], adjacent: CreatureId[], score: Score): Note[] {
  if (adjacent.includes("moorling")) {
    const skip = new Set<string>();
    return notes.flatMap((n) => {
      if (skip.delete(n.sound)) return [];
      skip.add(n.sound);
      return [{ ...n, from: "moorling" }];
    });
  }
  const from = adjacent.find((id) => id === "umbrelline" || id === "bellowsby");
  if (!from) return notes;
  return notes.flatMap((n) => {
    const { start, length } = chordAt(score, n.beat);
    const beat = n.beat - (n.beat - start) / 2;
    const fast = { ...n, beat, beats: n.beats / 2, from };
    return [fast, { ...fast, beat: beat + length / 2 }];
  });
}

function answer(creature: CreatureId, score: Score): Note[] {
  const source = score.parts[creature].find((n) =>
    creature === "clatterkin" ? !n.pitch : n.pitch,
  );
  if (!source) throw new Error(`Missing reply voice for ${creature}`);
  return score.reply.map((n) => ({
    ...source,
    ...n,
    creature,
    pitch: source.pitch ? n.pitch : null,
    cents: 0,
    from: "postling",
  }));
}

function nearest<T extends { beat: number }>(notes: T[], beat: number): T {
  return notes.reduce((a, b) => {
    const difference = Math.abs(b.beat - beat) - Math.abs(a.beat - beat);
    return difference < 0 || (difference === 0 && b.beat < a.beat) ? b : a;
  });
}

function snap(notes: Note[], score: Score): Note[] {
  // Keep the closest attack of each sound. Simultaneous notes of a chord stay together.
  const groups = new Map<string, { beat: number; group: Note[] }>();
  for (const n of notes) {
    const { start, end } = chordAt(score, n.beat);
    const grid = score.parts.moorling.filter((p) => p.beat >= start && p.beat < end);
    const beat = nearest(grid, n.beat).beat;
    const key = `${n.sound}/${beat}`;
    const entry = groups.get(key) ?? { beat, group: [] };
    entry.group.push(n);
    groups.set(key, entry);
  }
  return [...groups.values()].flatMap(({ beat, group }) => {
    const { end } = chordAt(score, beat);
    const closest = nearest(group, beat);
    const kept = group.filter((n) => n.beat === closest.beat);
    if (kept.length === group.length && closest.beat === beat) return kept;
    return kept.map((n) => ({
      ...n,
      beat,
      beats: Math.min(n.beats, end - beat),
      from: n.from ?? "moorling",
    }));
  });
}

function mirror(notes: Note[], deep: boolean, { score, pitchedEchoGain = 1 }: SongChoice): Note[] {
  const glass = score.parts.mirrorwick.find((n) => n.pitch);
  if (!glass?.pitch) throw new Error("Missing Mirrorwick voice");
  const glassPitch = glass.pitch;
  return notes.flatMap((n) => {
    if (!n.pitch && n.creature !== "clatterkin") return [];
    const { end } = chordAt(score, n.beat);
    if (end - n.beat <= 1) return [];
    const beat = n.beat + 1;
    // The drawer supplies rhythm. Take the pitch from the glass part at the echo.
    let pitch = n.pitch;
    if (!pitch) {
      const tap =
        score.parts.mirrorwick.findLast((g) => g.pitch && g.beat <= beat)?.pitch ?? glassPitch;
      pitch = deep ? octaveDown(tap) : tap;
    }
    return [
      {
        creature: "mirrorwick",
        sound: glass.sound,
        beat,
        beats: Math.min(n.beats, end - beat),
        pitch,
        cents: -20,
        gain: n.pitch ? n.gain * pitchedEchoGain : n.gain,
        from: n.creature,
      },
    ];
  });
}

function dynamics(n: Note, adjacent: CreatureId[], score: Score): Note {
  const note = { ...n };
  const { start, length } = chordAt(score, note.beat);
  const offset = note.beat - start;
  const middle = length / 2;
  if (adjacent.includes("umbrelline") && note.pitch && offset + note.beats < middle) {
    note.beats = middle - offset;
    note.from ??= "umbrelline";
  }
  if (adjacent.includes("bellowsby") && offset !== middle) {
    note.gain *= 1 - Math.abs(middle - offset) / length;
    note.from ??= "bellowsby";
  }
  return note;
}

export function arrange(arrangement: Arrangement, songId = defaultSong.id): Song {
  return arrangeScore(arrangement, songById(songId));
}

/** Build each voice once, then make delayed copies from those voices without feedback. */
export function arrangeScore(arrangement: Arrangement, choice: SongChoice): Song {
  const { score, lift } = choice;
  const voices = depths.flatMap((depth) =>
    arrangement[depth].flatMap((creature, i) => {
      if (!creature) return [];
      const row = arrangement[depth];
      const adjacent = [row[i - 1], row[i + 1]].filter((id) => id != null);
      const deep = depth === "harbor" && homes[creature] === "shore";
      let notes: Note[] = score.parts[creature].map((n) => ({ ...n, creature, cents: 0 }));
      if (creature === "clatterkin") notes = taps(notes, adjacent, score);
      if (creature === "mirrorwick" && adjacent.length) notes = [];
      if (adjacent.includes("postling")) notes.push(...answer(creature, score));
      if (deep) notes = lower(notes, score);
      if (adjacent.includes("moorling")) notes = snap(notes, score);
      return [{ creature, deep, adjacent, notes }];
    }),
  );

  const notes = voices.flatMap((voice) => {
    const source =
      voice.creature === "mirrorwick" && voices.find((v) => v.creature === voice.adjacent[0]);
    const part = source
      ? voice.notes.concat(mirror(source.notes, voice.deep, choice))
      : voice.notes;
    return part.map((n) => dynamics(n, voice.adjacent, score));
  });
  if (lift) {
    const others = notes.filter((n) => n.pitch === lift.against);
    for (const n of notes) {
      if (
        n.pitch === lift.pitch &&
        others.some((b) =>
          [-score.loopBeats, 0, score.loopBeats].some(
            (shift) => n.beat < b.beat + shift + b.beats && b.beat + shift < n.beat + n.beats,
          ),
        )
      )
        n.pitch = lift.to;
    }
  }
  notes.sort((a, b) => a.beat - b.beat);
  return { bpm: score.bpm, loopBeats: score.loopBeats, notes };
}
