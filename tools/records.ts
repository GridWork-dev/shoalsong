import { z } from "zod";
import { objectIsAvailable, type SilentObject, startingCreatures } from "../src/game/world";
import { midi } from "../src/song/pitch";
import type { SongChoice } from "../src/song/songs";
import { type CreatureId, creatures, depths, homes } from "../src/song/types";

const text = z.string().trim().min(1);
const pitch = z.string().refine((p) => {
  try {
    return midi(p) > 0;
  } catch {
    return false;
  }
}, "Not a pitch");

const sound = z.strictObject({
  id: z.string().regex(/^[a-z]+-[a-z]+$/),
  creature: z.enum(creatures),
  seconds: z.number().min(0.1).max(30),
  /** The target pitch, or null for an unpitched noise. */
  pitch: pitch.nullable(),
  /** The note the synthesized sound plays at normal speed. The player transposes from here. */
  root: pitch.optional(),
  description: text,
});
export type Sound = z.infer<typeof sound>;

export function parseSounds(input: unknown): Sound[] {
  const { sounds } = z.strictObject({ version: z.literal(1), sounds: z.array(sound) }).parse(input);
  const loose = sounds.find((s) => Boolean(s.pitch) !== Boolean(s.root));
  if (loose) throw new Error(`${loose.id}: a pitched sound needs a root, and a noise has none`);
  if (new Set(sounds.map((s) => s.id)).size !== sounds.length) throw new Error("Duplicate sound");
  return sounds;
}

const note = z.strictObject({
  sound: text,
  beat: z.number().min(0),
  beats: z.number().positive(),
  pitch: pitch.nullable(),
  gain: z.number().positive().max(1),
});
const score = z.strictObject({
  version: z.literal(1),
  bpm: z.number().positive(),
  loopBeats: z.number().int().positive(),
  chords: z.array(
    z.strictObject({
      name: text,
      beat: z.number().nonnegative(),
      beats: z.number().positive(),
      tones: z.array(text),
    }),
  ),
  reply: z.array(note.pick({ beat: true, beats: true }).extend({ pitch })).min(1),
  parts: z.record(z.enum(creatures), z.array(note).min(1)),
});

function checkLine(
  name: string,
  notes: { beat: number; pitch: string | null }[],
  canLower: boolean,
) {
  let previous = -1;
  for (const { beat, pitch } of notes) {
    if (beat < previous) throw new Error(`${name}: out of order at beat ${beat}`);
    if (canLower && pitch?.endsWith("0"))
      throw new Error(`${name}: cannot lower ${pitch} an octave`);
    previous = beat;
  }
}

/** Every note starts inside the loop and plays one of its own creature's sounds. */
export function parseScore(input: unknown, sounds: Sound[]) {
  const parsed = score.parse(input);
  if (parsed.reply.some((n) => n.beat + n.beats > parsed.loopBeats))
    throw new Error("Postling reply extends past the loop");
  checkLine("reply", parsed.reply, true);
  for (const creature of creatures) {
    checkLine(creature, parsed.parts[creature], homes[creature] === "shore");
    for (const n of parsed.parts[creature]) {
      if (n.beat >= parsed.loopBeats)
        throw new Error(`${creature}: beat ${n.beat} is past the loop`);
      const source = sounds.find((s) => s.id === n.sound);
      if (source?.creature !== creature) throw new Error(`${creature} cannot play ${n.sound}`);
      if (Boolean(source.pitch) !== Boolean(n.pitch))
        throw new Error(`${n.sound}: pitched sounds need a pitch, noises must not have one`);
    }
  }
  const seconds = (parsed.loopBeats * 60) / parsed.bpm;
  if (seconds < 16 || seconds > 32) throw new Error("Expected a loop of 16 to 32 seconds");
  let start = 0;
  for (const chord of parsed.chords) {
    if (chord.beat !== start) throw new Error("Chords must be contiguous from beat zero");
    const end = start + chord.beats;
    if (!parsed.parts.moorling.some((n) => n.beat >= start && n.beat < end))
      throw new Error(`Missing Moorling grid at beat ${start}`);
    start = end;
  }
  if (start !== parsed.loopBeats) throw new Error("Chords must cover the loop");
  for (const creature of creatures) {
    if (!parsed.parts[creature].some((n) => (creature === "clatterkin" ? !n.pitch : n.pitch)))
      throw new Error(`Missing reply voice for ${creature}`);
  }
  return parsed;
}

const songInfo = z.strictObject({
  id: z
    .string()
    .max(64)
    .regex(/^[a-z][a-z0-9-]*$/),
  name: text.max(64),
  description: text.max(240),
  pitchedEchoGain: z.number().positive().max(1).optional(),
  lift: z.strictObject({ pitch, against: pitch, to: pitch }).optional(),
});

export function validateSongs(songs: readonly SongChoice[], sounds: Sound[]) {
  const ids = new Set<string>();
  for (const { score, ...info } of songs) {
    songInfo.parse(info);
    if (ids.has(info.id)) throw new Error(`Duplicate song: ${info.id}`);
    ids.add(info.id);
    parseScore(score, sounds);
  }
}

const gameCreature = z.enum(creatures);
const silentObject = z.strictObject({
  creature: gameCreature,
  depth: z.enum(depths),
  pair: z.strictObject({ left: gameCreature, right: gameCreature }),
  foundAfter: gameCreature.nullable(),
});
const gameObjects = z.strictObject({
  version: z.literal(1),
  objects: z.array(silentObject).length(creatures.length - startingCreatures.length),
});

export function parseGameObjects(input: unknown): SilentObject[] {
  const { objects } = gameObjects.parse(input);
  const expected = creatures.filter(
    (creature) => !startingCreatures.some((starter) => starter === creature),
  );
  if (!expected.every((creature) => objects.some((object) => object.creature === creature)))
    throw new Error("Expected one object for each creature that starts asleep");

  for (const { creature, depth, pair, foundAfter } of objects) {
    if (depth !== homes[creature]) throw new Error(`${creature} belongs on ${homes[creature]}`);
    if (pair.left === pair.right) throw new Error(`${creature} needs two different singers`);
    if (startingCreatures.some((starter) => starter === foundAfter))
      throw new Error(`${creature}: prerequisite ${foundAfter} starts awake`);
  }

  // There is room to home everyone at every step: four shore spots for the
  // two starters and Mirrorwick, then eight spots for all six creatures.
  function checkOrders(awake: readonly CreatureId[]): void {
    if (awake.length === creatures.length) return;
    const available = objects.filter((object) => objectIsAvailable(object, awake, objects));
    if (available.filter(({ depth }) => depth === "harbor").length > 1)
      throw new Error(`Expected one harbor object at a time with ${awake.join(", ")} awake`);
    const choices = available.filter(
      ({ pair }) => awake.includes(pair.left) && awake.includes(pair.right),
    );
    if (!choices.length) throw new Error(`Game is stuck with ${awake.join(", ")} awake`);
    for (const { creature } of choices) checkOrders([...awake, creature]);
  }
  checkOrders(startingCreatures);
  return objects;
}

/** Relative Markdown links, without anchors. */
export function localLinks(markdown: string): string[] {
  return [...markdown.matchAll(/\]\(([^)\s]+)\)/g)]
    .map((m) => (m[1] ?? "").split("#")[0] ?? "")
    .filter((href) => href && !/^[a-z]+:/i.test(href));
}
