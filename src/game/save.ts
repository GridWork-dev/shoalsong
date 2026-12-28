import { z } from "zod";
import { creatures } from "../song/types";
import { canonicalPair, type GameState, samePair } from "./game";
import { depthIsOpen, objectIsAvailable, objects, spotsPerDepth, startingCreatures } from "./world";

const creature = z.enum(creatures);
const row = z.array(creature.nullable()).length(spotsPerDepth);
const pair = z.tuple([creature, creature]);
const history = z.array(pair).min(1).max(15).optional();
const save = z.strictObject({
  version: z.literal(1),
  awake: z.array(creature).min(startingCreatures.length).max(creatures.length),
  arrangement: z.strictObject({ shore: row, harbor: row }),
  view: z.enum(["shore", "harbor", "far"]),
  attempts: z.strictObject(Object.fromEntries(objects.map(({ creature }) => [creature, history]))),
});

export function saveGame({ awake, arrangement, view, attempts }: GameState): string {
  return JSON.stringify({ version: 1, awake, arrangement, view, attempts });
}

export function loadGame(text: string): GameState | null {
  if (text.length > 4_096) return null;
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    return null;
  }

  const parsed = save.safeParse(input);
  if (!parsed.success) return null;
  const { awake, arrangement, view, attempts } = parsed.data;
  const occupants = [...arrangement.shore, ...arrangement.harbor].filter((slot) => slot !== null);
  if (new Set(awake).size !== awake.length || new Set(occupants).size !== occupants.length)
    return null;
  if (!startingCreatures.every((starter, i) => awake[i] === starter && occupants.includes(starter)))
    return null;
  if (occupants.some((occupant) => !awake.includes(occupant))) return null;
  if (!depthIsOpen("harbor", awake) && (view === "harbor" || arrangement.harbor.some(Boolean)))
    return null;
  for (const object of objects) {
    const wakeIndex = awake.indexOf(object.creature);
    const solved = wakeIndex >= 0;
    const tried = attempts[object.creature];
    if (!tried) {
      if (solved) return null;
      continue;
    }

    // Any singers for a solved object had to be ready before it woke.
    const available = solved ? awake.slice(0, wakeIndex) : awake;
    if (!objectIsAvailable(object, available)) return null;
    const wanted = [object.pair.left, object.pair.right] as const;
    const seen = new Set<string>();
    for (const [index, attempt] of tried.entries()) {
      const [left, right] = attempt;
      const key = attempt.join("/");
      if (left === right || left !== canonicalPair(attempt)[0] || seen.has(key)) return null;
      if (!attempt.every((singer) => available.includes(singer) && occupants.includes(singer)))
        return null;
      if (samePair(attempt, wanted) !== (solved && index === tried.length - 1)) return null;
      seen.add(key);
    }
  }

  return { awake, arrangement, view, attempts };
}
