import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { arrange, arrangeScore, neighbors } from "./arrange";
import { midi } from "./pitch";
import { defaultSong, songs } from "./songs";
import { type Arrangement, type CreatureId, creatures, type Note } from "./types";

const everyone: Arrangement = {
  shore: ["postling", "umbrelline", "mirrorwick"],
  harbor: ["moorling", "clatterkin", "bellowsby"],
};

test("the loop is 8 bars at 80 bpm, exactly 24 seconds", () => {
  const song = arrange(everyone);
  expect((song.loopBeats * 60) / song.bpm).toBe(24);
});

test("every creature present sings, and only those present", () => {
  const singers = (a: Arrangement) => [...new Set(arrange(a).notes.map((n) => n.creature))].sort();
  expect(singers(everyone)).toHaveLength(6);
  expect(singers({ shore: [null, "postling", null], harbor: ["moorling"] })).toEqual([
    "moorling",
    "postling",
  ]);
});

test("an empty spot separates neighbors, and depths never touch", () => {
  expect(neighbors({ shore: ["postling", null, "umbrelline"], harbor: ["moorling"] })).toEqual([]);
  expect(neighbors(everyone)).toHaveLength(4);
});

/** True semitone rubs: one, thirteen or twenty-five semitones apart. Major sevenths over Bb are wanted. */
function rubs(notes: Note[], loop: number) {
  const pitched = notes.flatMap((n) => (n.pitch ? [{ ...n, midi: midi(n.pitch) }] : []));
  return pitched.flatMap((a, i) =>
    pitched.slice(i + 1).filter((b) => {
      const apart = Math.abs(a.midi - b.midi);
      const together = [-loop, 0, loop].some(
        (shift) => a.beat < b.beat + shift + b.beats && b.beat + shift < a.beat + a.beats,
      );
      return (apart === 1 || apart === 13 || apart === 25) && together;
    }),
  );
}

test("the check finds a rub, and the six parts together have none", () => {
  const note = { creature: "postling", sound: "x", beat: 31, beats: 2, cents: 0, gain: 1 } as const;
  expect(
    rubs(
      [
        { ...note, pitch: "E4" },
        { ...note, beat: 0, pitch: "F4" },
      ],
      32,
    ),
  ).toHaveLength(1);
  expect(rubs(arrange(everyone).notes, 32)).toEqual([]);
});

test("the checker catches a minor ninth but permits a major seventh", () => {
  const n = {
    creature: "moorling",
    sound: "x",
    beat: 8,
    beats: 1,
    cents: 0,
    gain: 1,
    pitch: "Bb2",
  } as const;
  expect(rubs([n, { ...n, pitch: "B3", cents: -20 }], 32)).toHaveLength(1);
  expect(rubs([n, { ...n, pitch: "B4" }], 32)).toHaveLength(1);
  expect(rubs([n, { ...n, pitch: "A3" }], 32)).toEqual([]);
});

for (const { id } of songs)
  test(`${id}: all pair and trio orders, including split depths and gaps, avoid semitone rubs`, () => {
    let checked = 0;
    function check(row: CreatureId[]) {
      for (let mask = 0; mask < 2 ** row.length; mask++) {
        const shore = row.map((id, i) => (mask & (1 << i) ? id : null));
        const harbor = row.map((id, i) => (shore[i] ? null : id));
        const song = arrange({ shore, harbor }, id);
        expect(rubs(song.notes, song.loopBeats), JSON.stringify({ shore, harbor })).toEqual([]);
        checked++;
      }
    }
    for (const a of creatures)
      for (const b of creatures) {
        if (a === b) continue;
        check([a, b]);
        for (const c of creatures) if (c !== a && c !== b) check([a, b, c]);
      }
    expect(checked).toBe(1080);
  });

test("the original matches the saved digest of all 1,080 arrangements, including note order", async () => {
  const cases: { arrangement: Arrangement; song: ReturnType<typeof arrange> }[] = [];
  let totalNotes = 0;
  function collect(row: CreatureId[]) {
    for (let mask = 0; mask < 2 ** row.length; mask++) {
      const shore = row.map((id, i) => (mask & (1 << i) ? id : null));
      const harbor = row.map((id, i) => (shore[i] ? null : id));
      const arrangement: Arrangement = { shore, harbor };
      const song = arrange(arrangement);
      expect(arrange(arrangement, "original")).toEqual(song);
      cases.push({ arrangement, song });
      totalNotes += song.notes.length;
    }
  }
  for (const a of creatures)
    for (const b of creatures) {
      if (a === b) continue;
      collect([a, b]);
      for (const c of creatures) if (c !== a && c !== b) collect([a, b, c]);
    }
  expect(cases).toHaveLength(1080);
  expect(totalNotes).toBe(92_108);
  const digest = createHash("sha256").update(JSON.stringify(cases)).digest("hex");
  const [expected] = (await Bun.file(`${import.meta.dir}/sha256sum.txt`).text())
    .trim()
    .split(/\s+/);
  expect(digest).toBe(expected ?? "");
});

test("an unknown song cannot silently play the original", () => {
  expect(() => arrange(everyone, "unknown")).toThrow("Unknown song");
});

test("the effects follow alternating six- and eight-beat chords", () => {
  const choice = structuredClone(defaultSong);
  const { score } = choice;
  score.loopBeats = 28;
  for (const events of [score.chords, score.reply, ...Object.values(score.parts)]) {
    for (const event of events) {
      // Shorten just the first chord of each 16-beat pair.
      const offset = event.beat % 16;
      const start = Math.floor(event.beat / 16) * 14;
      event.beat = start + (offset < 8 ? offset * 0.75 : offset - 2);
      if (offset < 8) event.beats *= 0.75;
    }
  }
  const pair = (left: CreatureId, right: CreatureId) =>
    arrangeScore({ shore: [left, right], harbor: [] }, choice).notes.filter(
      (n) => n.creature === left,
    );
  expect(pair("postling", "umbrelline")[0]?.beats).toBe(3);
  expect(pair("umbrelline", "postling").find((n) => n.from === "postling")?.beat).toBe(6);
  expect(pair("moorling", "bellowsby")[3]?.gain).toBe(score.parts.moorling[3]?.gain);
  expect(pair("clatterkin", "bellowsby")[16]?.beat).toBe(3.1875);
  expect(pair("postling", "moorling").find((n) => n.from === "moorling")?.beat).toBe(1.125);
  const copies = pair("mirrorwick", "bellowsby");
  expect(copies.find((n) => n.beat === 4)?.beats).toBe(2);
  expect(copies.find((n) => n.beat === 11)?.beats).toBe(3);
  const deep = arrangeScore({ shore: [], harbor: ["postling"] }, choice);
  expect(deep.loopBeats).toBe(28);
  expect(deep.notes.map((n) => n.beat)).toEqual([0, 0, 3, 4.5, 14, 14, 17, 18.5]);
});
