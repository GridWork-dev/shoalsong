import { expect, test } from "bun:test";
import { arrange } from "./arrange";
import type { CreatureId, Depth } from "./types";

function part(creature: CreatureId, row: CreatureId[], depth: Depth = "shore") {
  return arrange({ shore: [], harbor: [], [depth]: row }).notes.filter(
    (n) => n.creature === creature,
  );
}

test("Postling gets both written replies in the other creature's voice, or spoon taps", () => {
  for (const id of ["umbrelline", "moorling", "clatterkin", "bellowsby", "mirrorwick"] as const) {
    const reply = part(id, ["postling", id]).filter((n) => n.from === "postling" && !n.cents);
    expect(reply.map((n) => [n.beat, n.beats])).toEqual([
      [8, 2],
      [10, 1],
      [11, 1],
      [12, 3],
      [24, 2],
      [26, 1],
      [27, 1],
      [28, 3],
    ]);
    expect(reply.every((n) => n.sound.startsWith(id))).toBe(true);
    if (id === "clatterkin") {
      expect(reply.every((n) => n.sound === "clatterkin-spoon" && n.pitch === null)).toBe(true);
    } else {
      expect(reply.map((n) => n.pitch)).toEqual(["A4", "G4", "F4", "D4", "G4", "C5", "G4", "E4"]);
    }
  }
});

test("Umbrelline lengthens short notes under the canopy and leaves long notes alone", () => {
  const voice = part("postling", ["postling", "umbrelline"]).filter((n) => n.pitch);
  expect(voice.slice(0, 4).map((n) => [n.beats, n.from])).toEqual([
    [4, "umbrelline"],
    [2, "umbrelline"],
    [1, undefined],
    [3, undefined],
  ]);
  expect(part("bellowsby", ["bellowsby", "umbrelline"])).toEqual(part("bellowsby", ["bellowsby"]));
});

test("Moorling merges successive chimes onto the nearest plucks but preserves simultaneous chords", () => {
  const chimes = part("umbrelline", ["moorling", "umbrelline"]).filter(
    (n) => n.pitch && n.beat < 8,
  );
  expect(chimes.map((n) => [n.beat, n.pitch, n.from])).toEqual([
    [0, "D5", "moorling"],
    [1.5, "C6", "moorling"],
  ]);
  expect(part("bellowsby", ["moorling", "bellowsby"])).toEqual(part("bellowsby", ["bellowsby"]));
  const voice = part("postling", ["moorling", "postling"]);
  expect(voice.find((n) => n.pitch === "G4")).toMatchObject({ beat: 1.5, from: "moorling" });
});

test("Clatterkin doubles once beside either loud neighbor and halves beside Moorling", () => {
  for (const id of ["umbrelline", "bellowsby"] as const) {
    const taps = part("clatterkin", ["clatterkin", id]);
    expect(taps).toHaveLength(128);
    expect(taps[0]).toMatchObject({ beat: 0.25, from: id });
  }
  expect(part("clatterkin", ["umbrelline", "clatterkin", "bellowsby"])).toHaveLength(128);
  const slow = part("clatterkin", ["bellowsby", "clatterkin", "moorling"]);
  expect(slow).toHaveLength(32);
  expect(slow.every((n) => [0, 1.5, 3].includes(n.beat % 4) && n.from)).toBe(true);
});

test("Bellowsby's breath swells to beat four and falls back over the next four", () => {
  const notes = part("moorling", ["moorling", "bellowsby"]);
  const gains = notes.slice(0, 7).map((n) => n.gain);
  expect(gains[0]).toBeLessThan(gains[2] ?? 0);
  expect(gains[2]).toBeLessThan(gains[3] ?? 0);
  expect(gains[3]).toBeGreaterThan(gains[5] ?? 0);
  expect(gains[0]).toEqual(gains[6]);
  expect(notes[0]?.from).toBe("bellowsby");
});

test("Mirrorwick takes the left voice one beat late, skips late starts and cuts at changes", () => {
  const copies = part("mirrorwick", ["moorling", "mirrorwick", "umbrelline"]);
  expect(copies).toHaveLength(20);
  expect(copies[0]).toMatchObject({
    beat: 1,
    pitch: "D3",
    cents: -20,
    from: "moorling",
    sound: "mirrorwick-glass",
  });
  expect(copies.every((n) => n.beat % 8 >= 1 && (n.beat % 8) + n.beats <= 8)).toBe(true);
  const chords = part("mirrorwick", ["mirrorwick", "bellowsby"]);
  expect(chords.find((n) => n.beat === 5)).toMatchObject({ beats: 3, cents: -20 });
  const taps = part("mirrorwick", ["mirrorwick", "clatterkin"]);
  expect(taps.every((n) => n.beat % 8 >= 1 && n.from === "clatterkin")).toBe(true);
  expect(taps[0]).toMatchObject({ beat: 1.5, pitch: "A4" });
});

test("depth doubles only the first half of each chord and drops an octave", () => {
  const voice = part("postling", ["postling"], "harbor").filter((n) => n.pitch);
  expect(voice.map((n) => [n.beat, n.beats, n.pitch])).toEqual([
    [0, 4, "A3"],
    [4, 2, "G3"],
    [6, 2, "F3"],
    [16, 4, "A3"],
    [20, 2, "C4"],
    [22, 2, "A3"],
  ]);
  expect(part("moorling", ["moorling"], "shore")).toEqual(part("moorling", ["moorling"], "harbor"));
});

test("a held glass note keeps the octave drop except where it meets the high pluck", () => {
  const solo = part("mirrorwick", ["mirrorwick"], "harbor");
  expect(solo.map((n) => n.pitch)).toEqual(["A3", "A3", "A3", "A3"]);
  const separated = arrange({ shore: ["moorling"], harbor: ["mirrorwick"] });
  expect(separated.notes.filter((n) => n.creature === "mirrorwick").map((n) => n.pitch)).toEqual([
    "A3",
    "A4",
    "A3",
    "A3",
  ]);
});

test("copies include the reply and keep the one-beat delay after the source snaps", () => {
  const answer = part("mirrorwick", ["postling", "umbrelline", "mirrorwick"]);
  expect(answer.find((n) => n.beat === 9 && n.pitch === "A4")).toMatchObject({
    from: "umbrelline",
    cents: -20,
  });
  const snapped = part("mirrorwick", ["mirrorwick", "postling", "moorling"]);
  expect(snapped.find((n) => n.pitch === "G4")).toMatchObject({ beat: 2.5, from: "postling" });
});

test("Saltglass Reel uses the written glass line for unpitched taps at each depth", () => {
  for (const depth of ["shore", "harbor"] as const) {
    const taps = arrange(
      { shore: [], harbor: [], [depth]: ["mirrorwick", "clatterkin"] },
      "saltglass-reel",
    ).notes.filter((n) => n.creature === "mirrorwick");
    expect(taps.find((n) => n.beat === 2)?.pitch).toBe(depth === "shore" ? "A4" : "A3");
  }
});

test("Saltglass Reel keeps glass echoes behind the voice", () => {
  const { notes } = arrange({ shore: ["postling", "mirrorwick"], harbor: [] }, "saltglass-reel");
  const copy = notes.find((n) => n.beat === 1 && n.creature === "mirrorwick");
  expect(copy?.gain).toBeCloseTo(0.76 * 0.55);
});
