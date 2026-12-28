import { expect, test } from "bun:test";
import game from "../content/game/objects.json";
import original from "../content/song/parts.json";
import catalog from "../content/sounds/sounds.json";
import { defaultSong } from "../src/song/songs";
import { localLinks, parseGameObjects, parseScore, parseSounds, validateSongs } from "./records";

test("a creature plays only its own sounds, inside the loop", () => {
  const sounds = parseSounds({
    version: 1,
    sounds: [
      {
        id: "postling-voice",
        creature: "postling",
        seconds: 3,
        pitch: "A4",
        root: "A4",
        description: "Soft sustained vowel.",
      },
      {
        id: "clatterkin-spoon",
        creature: "clatterkin",
        seconds: 0.35,
        pitch: null,
        description: "Light spoon tap.",
      },
    ],
  });
  const n = { sound: "postling-voice", beat: 0, beats: 1, pitch: "A4", gain: 1 };
  const spoon = { ...n, sound: "clatterkin-spoon", pitch: null };
  const score = (postling: object) => ({
    version: 1,
    bpm: 80,
    loopBeats: 32,
    chords: [],
    reply: [{ beat: 8, beats: 2, pitch: "A4" }],
    parts: {
      postling: [postling],
      umbrelline: [spoon],
      mirrorwick: [spoon],
      moorling: [spoon],
      clatterkin: [spoon],
      bellowsby: [spoon],
    },
  });
  const late = { ...score(n), reply: [{ beat: 31, beats: 2, pitch: "A4" }] };
  expect(() => parseScore(late, sounds)).toThrow("reply extends past the loop");
  expect(() => parseScore(score({ ...n, beat: 32 }), sounds)).toThrow("past the loop");
  expect(() => parseScore(score(spoon), sounds)).toThrow("postling cannot play clatterkin-spoon");
  expect(() => parseScore(score({ ...n, pitch: null }), sounds)).toThrow("need a pitch");
  expect(() => parseScore(score({ ...n, pitch: "H4" }), sounds)).toThrow("Not a pitch");
});

test("a pitched sound records the note it really plays", () => {
  const voice = {
    id: "postling-voice",
    creature: "postling",
    seconds: 3,
    pitch: "A4",
    description: "Soft sustained vowel.",
  };
  expect(() => parseSounds({ version: 1, sounds: [voice] })).toThrow("needs a root");
});

test("only relative links are checked", () => {
  expect(localLinks("[a](b.md#c) [d](https://e.f) [g](#h)")).toEqual(["b.md"]);
});

const editedGameObject = (index: number, change: object) => ({
  ...game,
  objects: game.objects.map((object, i) => (i === index ? { ...object, ...change } : object)),
});

test("object records accept the staged prerequisites regardless of record order", () => {
  const objects = [...game.objects].reverse();
  expect<unknown>(parseGameObjects({ ...game, objects })).toEqual(objects);
});

test.each([
  ["unknown version", { ...game, version: 2 }, "version"],
  ["unknown root field", { ...game, extra: true }, "extra"],
  ["unknown object field", editedGameObject(0, { extra: true }), "extra"],
  ["unknown creature", editedGameObject(0, { creature: "tallow" }), "creature"],
  ["unknown depth", editedGameObject(0, { depth: "glow" }), "depth"],
  ["unknown prerequisite", editedGameObject(0, { foundAfter: "tallow" }), "foundAfter"],
  ["unknown singer", editedGameObject(0, { pair: { left: "tallow", right: "postling" } }), "left"],
  [
    "unknown pair field",
    editedGameObject(0, { pair: { left: "postling", right: "umbrelline", extra: true } }),
    "extra",
  ],
  ["missing object", { ...game, objects: game.objects.slice(1) }, "objects"],
  ["duplicate creature", editedGameObject(2, { creature: "moorling" }), "one object"],
  ["starting creature", editedGameObject(0, { creature: "postling" }), "one object"],
  ["wrong starting depth", editedGameObject(0, { depth: "harbor" }), "belongs on"],
  [
    "repeated singer",
    editedGameObject(0, { pair: { left: "postling", right: "postling" } }),
    "different singers",
  ],
  ["starter prerequisite", editedGameObject(1, { foundAfter: "postling" }), "starts awake"],
  [
    "two objects visible when harbor opens",
    editedGameObject(2, { foundAfter: null }),
    "one harbor object at a time",
  ],
  [
    "two objects visible after the same wake",
    editedGameObject(3, {
      foundAfter: "moorling",
      pair: { left: "clatterkin", right: "moorling" },
    }),
    "one harbor object at a time",
  ],
  ["cyclic discovery", editedGameObject(2, { foundAfter: "bellowsby" }), "stuck"],
  ["shore depends on harbor", editedGameObject(0, { foundAfter: "moorling" }), "stuck"],
  [
    "unavailable singer",
    editedGameObject(1, { pair: { left: "bellowsby", right: "umbrelline" } }),
    "stuck",
  ],
] as const)("object records reject %s", (_label, input, error) => {
  expect(() => parseGameObjects(input)).toThrow(error);
});

test("scores need a 16–32 second loop and contiguous chords with a pluck grid", () => {
  const sounds = parseSounds(catalog);
  const check = (change: object) => () => parseScore({ ...original, ...change }, sounds);
  expect(check({ bpm: 121 })).toThrow("16 to 32 seconds");
  expect(check({ bpm: 59 })).toThrow("16 to 32 seconds");
  expect(check({ bpm: 60 })).not.toThrow();
  expect(check({ bpm: 120 })).not.toThrow();
  expect(check({ chords: original.chords.slice(1) })).toThrow("contiguous");
  expect(check({ chords: original.chords.slice(0, -1) })).toThrow("cover the loop");
  const moorling = original.parts.moorling.filter((n) => n.beat >= 8);
  expect(check({ parts: { ...original.parts, moorling } })).toThrow("Moorling");
  const umbrelline = original.parts.umbrelline.filter((n) => !n.pitch);
  expect(check({ parts: { ...original.parts, umbrelline } })).toThrow("reply voice");
});

test("render folders require unique, safe song IDs and every score is checked", () => {
  const sounds = parseSounds(catalog);
  const check =
    (id: string, score = original) =>
    () =>
      validateSongs([defaultSong, { ...defaultSong, id, score }], sounds);
  expect(check("../bad")).toThrow("id");
  expect(check(defaultSong.id)).toThrow("Duplicate song");
  expect(check("other", { ...original, bpm: 1 })).toThrow("16 to 32 seconds");
  expect(check("other")).not.toThrow();
});

test("pitched echoes can be attenuated but cannot be muted or boosted", () => {
  const sounds = parseSounds(catalog);
  const check = (pitchedEchoGain: number) => () =>
    validateSongs([{ ...defaultSong, pitchedEchoGain }], sounds);
  expect(check(0)).toThrow("pitchedEchoGain");
  expect(check(1.1)).toThrow("pitchedEchoGain");
  expect(check(0.5)).not.toThrow();
});

test("parts and replies must be in time order, allowing simultaneous starts", () => {
  const sounds = parseSounds(catalog);
  const mirrorwick = original.parts.mirrorwick.toReversed();
  const reply = original.reply.toReversed();
  expect(() => parseScore(original, sounds)).not.toThrow();
  expect(() =>
    parseScore({ ...original, parts: { ...original.parts, mirrorwick } }, sounds),
  ).toThrow("mirrorwick: out of order");
  expect(() => parseScore({ ...original, reply }, sounds)).toThrow("reply: out of order");
});

test("only pitches that can drop an octave need room below them", () => {
  const sounds = parseSounds(catalog);
  const moorling = original.parts.moorling.map((n) => ({ ...n, pitch: "C0" }));
  const mirrorwick = original.parts.mirrorwick.map((n) => ({ ...n, pitch: "C0" }));
  const reply = original.reply.map((n) => ({ ...n, pitch: "Bb0" }));
  expect(() =>
    parseScore({ ...original, parts: { ...original.parts, moorling } }, sounds),
  ).not.toThrow();
  expect(() =>
    parseScore({ ...original, parts: { ...original.parts, mirrorwick } }, sounds),
  ).toThrow("mirrorwick: cannot lower");
  expect(() => parseScore({ ...original, reply }, sounds)).toThrow("reply: cannot lower");
});
