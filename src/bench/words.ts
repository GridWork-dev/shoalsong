import { arrange, neighbors } from "../song/arrange";
import { defaultSong } from "../song/songs";
import { type Arrangement, type CreatureId, depths, type Note } from "../song/types";

export const nameOf = (creature: CreatureId) =>
  creature.charAt(0).toUpperCase() + creature.slice(1);

const isSamePlace = (a: Note, b: Note) =>
  a.sound === b.sound && a.beat === b.beat && a.pitch === b.pitch;
const isUnchanged = (a: Note, b: Note) =>
  isSamePlace(a, b) && a.beats === b.beats && a.gain === b.gain && a.cents === b.cents;
const isClose = (a: number, b: number) => Math.abs(a - b) < 1e-9;
const totalBeats = (notes: readonly Note[]) => notes.reduce((sum, { beats }) => sum + beats, 0);

/**
 * Whether these notes are as loud as they were written, or all changed by the same amount. Each note
 * comes with the volumes it could have been written at, because a part can have accents.
 */
function isSteady(notes: readonly { gain: number; written: readonly number[] }[]) {
  const [first] = notes;
  return (
    !first ||
    first.written.some((base) =>
      notes.every(({ gain, written }) =>
        written.some((other) => isClose(gain * base, other * first.gain)),
      ),
    )
  );
}

/** Everything that can be read off one arrangement's notes. The rules themselves are never asked. */
function listen(arrangement: Arrangement, songId: string) {
  const { notes, loopBeats } = arrange(arrangement, songId);
  const by = (who: CreatureId) => notes.filter(({ creature }) => creature === who);

  /** A creature's own part, from the same depth with nobody beside it. */
  const parts = new Map<CreatureId, readonly Note[]>();
  const part = (who: CreatureId) => {
    const known = parts.get(who);
    if (known) return known;
    const depth = depths.find((d) => arrangement[d].includes(who)) ?? "shore";
    const alone = arrange({ shore: [], harbor: [], [depth]: [who] }, songId).notes;
    parts.set(who, alone);
    return alone;
  };
  const volumes = ({ creature, sound }: Note) =>
    part(creature).flatMap((n) => (n.sound === sound ? [n.gain] : []));

  /** The notes this one could be repeating: a beat earlier, at the same pitch or a noise. */
  const sourcesOf = (echo: Note) => {
    const beat = (echo.beat - 1 + loopBeats) % loopBeats;
    const at = notes.filter((n) => isClose(n.beat, beat) && n.creature === echo.from);
    const samePitch = at.filter((n) => n.pitch === echo.pitch);
    return samePitch.length ? samePitch : at.filter((n) => !n.pitch);
  };

  return {
    by,
    part,
    /** Whether a creature is singing when this note starts. Its noises don't count if it has a voice. */
    isOver(theirs: readonly Note[], { beat }: Note) {
      const voice = theirs.some(({ pitch }) => pitch) ? theirs.filter((n) => n.pitch) : theirs;
      return voice.some((n) =>
        [beat, beat + loopBeats].some((at) => n.beat <= at && at < n.beat + n.beats),
      );
    },
    /** One creature's notes, the neighbor it repeats, and whether its volume stays as written. */
    voice(who: CreatureId) {
      const own = by(who);
      // A repeat is a little out of tune, which is how it can be told from an answer.
      const echoes = own.flatMap((echo) => {
        const sources = echo.pitch && echo.cents ? sourcesOf(echo) : [];
        return sources.length ? [{ echo, sources }] : [];
      });
      const repeats = echoes[0]?.echo.from;
      const heard = (isPitched: boolean) =>
        echoes
          .filter(({ sources }) => Boolean(sources[0]?.pitch) === isPitched)
          .map(({ echo, sources }) => ({ gain: echo.gain, written: sources.flatMap(volumes) }));
      const rest = own.filter((note) => !echoes.some(({ echo }) => echo === note));
      return {
        own,
        rest,
        repeats: echoes.every(({ echo }) => echo.from === repeats) ? repeats : undefined,
        isSteady:
          isSteady(rest.map((note) => ({ gain: note.gain, written: volumes(note) }))) &&
          isSteady(heard(true)) &&
          isSteady(heard(false)),
      };
    },
  };
}
type Heard = ReturnType<typeof listen>;

/** What to listen for in `who` because `cause` is next to it, or null if nothing changes. */
function effect(who: CreatureId, cause: CreatureId, together: Heard, apart: Heard) {
  const now = together.voice(who);
  const then = apart.voice(who);
  if (
    now.own.length === then.own.length &&
    now.own.every((note) => then.own.some((old) => isUnchanged(old, note)))
  )
    return null;

  const theirs = together.by(cause);
  const isOnBeat = ({ beat }: Note) => theirs.some((n) => n.beat === beat);
  const fresh = now.rest.filter((note) => !then.rest.some((old) => isSamePlace(old, note)));
  const does: string[] = [];
  const name = nameOf(cause);
  const echoes = now.repeats === cause && then.repeats !== cause;

  /** The whole part once more in the same time, so every note of it is half as long. */
  const isTwiceAsFast = () => {
    const part = together.part(who);
    const count = (notes: readonly Note[], sound: string) =>
      notes.filter((n) => n.sound === sound).length;
    return (
      isClose(totalBeats(now.own), totalBeats(then.own)) &&
      part.every(
        ({ sound }) => count(now.own, sound) - count(then.own, sound) === count(part, sound),
      )
    );
  };
  /** Whether a note that stayed in place now lasts longer (1) or shorter (-1). */
  const lasts = (direction: number) => {
    const [after, before] = echoes ? [now.rest, then.rest] : [now.own, then.own];
    // Two notes can share a place, such as two taps echoed on one beat.
    const lengths = (notes: readonly Note[], place: Note) =>
      notes.filter((n) => isSamePlace(n, place)).map(({ beats }) => beats);
    return after.some((note) => {
      const old = lengths(before, note);
      return lengths(after, note).some((beats, i) => (beats - (old[i] ?? beats)) * direction > 0);
    });
  };

  if (echoes) does.push(`echoes ${name} one beat late`);

  if (!echoes && isTwiceAsFast()) does.push("plays twice as fast");
  else if (now.rest.length && now.rest.every(isOnBeat) && !then.rest.every(isOnBeat))
    does.push(
      echoes
        ? `plays the rest on ${name}'s beats`
        : now.repeats
          ? `moves some notes onto ${name}'s beats`
          : `plays ${now.own.length < then.own.length ? "less, and " : ""}only on ${name}'s beats`,
    );
  else if (fresh.length && fresh.every((n) => n.from === cause && !together.isOver(theirs, n)))
    does.push(`answers in ${echoes ? "the" : `${name}'s`} pauses`);
  else if (fresh.length)
    does.push(now.own.length > then.own.length ? "adds notes" : "changes some notes");
  else if (now.rest.length < then.rest.length && !echoes) does.push("plays less");
  else if (lasts(1)) does.push(echoes ? "holds the rest longer" : "holds notes longer");

  /** Every note that stayed in place is quieter, by the same amount. */
  const isSofter = () => {
    const kept = now.own.flatMap((note) =>
      then.own.filter((old) => isSamePlace(old, note)).map((old) => note.gain < old.gain),
    );
    return now.isSteady && kept.length > 0 && kept.every(Boolean);
  };
  if (!now.isSteady && then.isSteady) does.push("gets louder and softer");
  else if (!echoes && isSofter()) does.push("plays more softly");
  if (!does.length) does.push(lasts(-1) ? "cuts notes short" : "changes some notes");
  return `${nameOf(who)} ${does.join(" and ")}`;
}

/**
 * Each neighbor pair and what to listen for in it, in one song. A pair is compared with the same row
 * after the two have moved one spot apart, so whatever is said is something this pair does.
 */
export function describePairs(arrangement: Arrangement, songId = defaultSong.id) {
  const together = listen(arrangement, songId);
  return neighbors(arrangement).map(([left, right]) => {
    const split = (row: Arrangement["shore"]) => row.flatMap((c) => (c === left ? [c, null] : [c]));
    const apart = listen(
      { shore: split(arrangement.shore), harbor: split(arrangement.harbor) },
      songId,
    );
    const doing = [effect(left, right, together, apart), effect(right, left, together, apart)];
    const words = doing.filter((text) => text !== null).map((text) => `${text}.`);
    return { left, right, words: words.join(" ") || "Neither changes the other." };
  });
}
