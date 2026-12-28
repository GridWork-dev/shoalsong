import { expect, test } from "bun:test";
import { arrange } from "../song/arrange";
import { creatures, type Note, type Song } from "../song/types";
import { type Cue, createPlayhead, grace, playbackRate } from "./schedule";

const note = (sound: string, beat: number, beats = 1): Note => ({
  creature: "postling",
  sound,
  beat,
  beats,
  pitch: null,
  cents: 0,
  gain: 1,
});
/** Notes on and right beside the loop point, two at once, and one that rings past the end. */
const tricky = (name: string, bpm = 80, loopBeats = 32): Song => ({
  bpm,
  loopBeats,
  notes: [0, 0, 0.1 + 0.2, 1 / 3, 15.999, loopBeats - 1, loopBeats - 0.000001].map((beat, i) =>
    note(`${name}${i}`, beat, 4),
  ),
});
const everyone = arrange({ shore: creatures.slice(0, 3), harbor: creatures.slice(3) });

const origin = 0.1;
const ahead = 0.15;
const label = (cue: Cue) => `${cue.note.sound} ${cue.note.pitch} @${cue.start.toFixed(6)}`;

/** What a listener should get: every note of every loop that starts before `end`. */
function expected(song: Song, end: number, start = 0) {
  const second = 60 / song.bpm;
  const loops = Math.ceil(end / (song.loopBeats * second)) + 1;
  return Array.from({ length: loops }, (_, loop) => loop)
    .flatMap((loop) =>
      song.notes.map((n) => ({
        note: n,
        start: origin + (loop * song.loopBeats + n.beat) * second,
        end: 0,
      })),
    )
    .filter((cue) => cue.start >= start && cue.start < end);
}

/** A page timer that is never on time: 4 to 90 ms apart, the same way on every run. */
function* unevenClock(until: number) {
  let now = 0;
  for (let i = 1; now < until; i++) {
    yield now;
    now += 0.004 + ((i * 7919) % 87) / 1000;
  }
}

for (const [name, song] of Object.entries({
  "tricky notes": tricky("a"),
  "another tempo and length": tricky("b", 97, 21),
  "the song": everyone,
}))
  test(`${name}: four loops on an uneven timer play every note once`, () => {
    const advance = createPlayhead(origin);
    const heard: Cue[] = [];
    let reached = 0;
    for (const now of unevenClock(96)) {
      heard.push(...advance(song, now, ahead));
      reached = now + ahead;
    }
    expect(heard.length).toBeGreaterThan(3 * song.notes.length);
    expect(heard.map(label).sort()).toEqual(expected(song, reached).map(label).sort());
  });

test("a new arrangement takes over at one moment, wherever it lands in the loop", () => {
  const [before, after] = [tricky("old"), tricky("new")];
  // Around the loop point, exactly on it, exactly on a note, and in the middle.
  for (const swapAt of [10, 23.9, 24.1 - ahead, 24.1, 24.2, origin + 31 * 0.75 - ahead]) {
    const advance = createPlayhead(origin);
    const heard: Cue[] = [];
    let handover = Number.NaN;
    let reached = 0;
    for (const now of [...unevenClock(60), swapAt].sort((a, b) => a - b)) {
      if (now >= swapAt && Number.isNaN(handover)) handover = reached;
      heard.push(...advance(now >= swapAt ? after : before, now, ahead));
      reached = now + ahead;
    }
    expect(handover - swapAt).toBeLessThan(60 / before.bpm);
    expect(heard.map(label).sort()).toEqual(
      [...expected(before, handover), ...expected(after, reached, handover)].map(label).sort(),
    );
  }
});

test("a thousand loops later the beat has not moved", () => {
  const advance = createPlayhead(origin);
  const first = advance(tricky("a"), origin + 24_000, ahead).find((cue) => cue.note.beat === 0);
  expect(first?.start).toBeCloseTo(origin + 24_000, 9);
});

test("after the page freezes, missed notes are skipped instead of bunching up", () => {
  const advance = createPlayhead(origin);
  advance(everyone, 0, ahead);
  const late = advance(everyone, 9, ahead);
  expect(late.length).toBeGreaterThan(0);
  expect(late.every((cue) => cue.start >= 9 - grace)).toBe(true);
});

test("a clock that stands still queues nothing twice", () => {
  const advance = createPlayhead(origin);
  expect(advance(everyone, 0, ahead).length).toBeGreaterThan(0);
  expect(advance(everyone, 0, ahead)).toEqual([]);
});

test("pitch comes from the voice's own note", () => {
  expect(playbackRate({ pitch: "A4", cents: 0 }, "A5")).toBeCloseTo(0.5, 12);
  expect(playbackRate({ pitch: "A5", cents: -20 }, "A4")).toBeCloseTo(2 * 2 ** (-20 / 1200), 12);
  expect(playbackRate({ pitch: null, cents: 0 }, undefined)).toBe(1);
  // A noise in the deep has no pitch to lower, only cents.
  expect(playbackRate({ pitch: null, cents: -1200 }, undefined)).toBeCloseTo(0.5, 12);
});
