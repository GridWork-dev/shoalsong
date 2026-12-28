import { arrange } from "../song/arrange";
import {
  type Arrangement,
  type CreatureId,
  creatures,
  type Depth,
  depths,
  type Song,
} from "../song/types";
import {
  depthIsOpen,
  objectIsAvailable,
  objects,
  type SilentObject,
  spotsPerDepth,
  startingCreatures,
} from "./world";

export type View = Depth | "far";
export type Pair = readonly [CreatureId, CreatureId];

export interface Spot {
  readonly depth: Depth;
  /** Zero-based position within the row. */
  readonly index: number;
}

export interface GameState {
  readonly arrangement: Readonly<Arrangement>;
  /** Includes the two starters, in wake order. */
  readonly awake: readonly CreatureId[];
  readonly view: View;
  /** Unique pairs in first-attempt order, including the pair that woke the object. */
  readonly attempts: Readonly<Partial<Record<CreatureId, readonly Pair[]>>>;
}

export type GameAction =
  | { type: "view"; view: View }
  | { type: "listen"; object: CreatureId }
  | { type: "duet"; object: CreatureId; singers: Pair }
  | { type: "place"; creature: CreatureId; spot: Spot };

type Rejection =
  | "closed-depth"
  | "object-not-visible"
  | "same-singer"
  | "singer-asleep"
  | "singer-needs-home"
  | "creature-asleep"
  | "invalid-spot"
  | "spot-occupied"
  | "same-spot"
  | "same-view";

type Phrase = Pick<Song, "bpm" | "notes">;

export type GameEvent =
  | { type: "rejected"; reason: Rejection }
  | { type: "view-changed"; view: View }
  | { type: "hint"; object: CreatureId; phrase: Phrase }
  | { type: "wrong-pair"; object: CreatureId; toward: CreatureId | null }
  | { type: "awoke"; creature: CreatureId }
  | { type: "placed"; creature: CreatureId; spot: Spot; swapped: CreatureId | null }
  | { type: "depth-opened"; depth: Depth }
  | { type: "answer"; occasion: "shore-awake" | "finished" };

interface Transition {
  state: GameState;
  events: readonly GameEvent[];
}

function row(...occupants: CreatureId[]): (CreatureId | null)[] {
  return Array.from({ length: spotsPerDepth }, (_, index) => occupants[index] ?? null);
}

function phraseFor({ depth, pair: { left, right } }: SilentObject): Phrase {
  const { bpm, notes } = arrange({ shore: row(), harbor: row(), [depth]: row(left, right) });
  return { bpm, notes: notes.filter((note) => note.beat < 4) };
}

/** The first bar of the object's waking duet, available even after the object wakes. */
export function objectPhrase(creature: CreatureId): Phrase | null {
  const object = objects.find((entry) => entry.creature === creature);
  return object ? phraseFor(object) : null;
}

export function newGame(): GameState {
  return {
    arrangement: { shore: row(...startingCreatures), harbor: row() },
    awake: [...startingCreatures],
    view: "shore",
    attempts: {},
  };
}

export function openDepths(state: GameState): Depth[] {
  return depths.filter((depth) => depthIsOpen(depth, state.awake));
}

export function visibleObjects(state: GameState): { creature: CreatureId; depth: Depth }[] {
  return objects
    .filter(
      (object) =>
        (state.view === "far" || state.view === object.depth) &&
        objectIsAvailable(object, state.awake),
    )
    .map(({ creature, depth }) => ({ creature, depth }));
}

export function homeOf(state: GameState, creature: CreatureId): Spot | null {
  for (const depth of depths) {
    const index = state.arrangement[depth].indexOf(creature);
    if (index >= 0) return { depth, index };
  }
  return null;
}

export function waitingForHome(state: GameState): CreatureId[] {
  return state.awake.filter((creature) => !homeOf(state, creature));
}

export function isFinished(state: GameState): boolean {
  return state.awake.length === creatures.length && waitingForHome(state).length === 0;
}

export function canonicalPair([left, right]: Pair): Pair {
  return creatures.indexOf(left) < creatures.indexOf(right) ? [left, right] : [right, left];
}

export function samePair([left, right]: Pair, pair: Pair): boolean {
  return (left === pair[0] && right === pair[1]) || (left === pair[1] && right === pair[0]);
}

function rejected(state: GameState, reason: Rejection): Transition {
  return { state, events: [{ type: "rejected", reason }] };
}

function approachObject(
  state: GameState,
  action: Extract<GameAction, { type: "listen" | "duet" }>,
): Transition {
  const object = objects.find(({ creature }) => creature === action.object);
  if (
    !object ||
    (state.view !== "far" && state.view !== object.depth) ||
    !objectIsAvailable(object, state.awake)
  )
    return rejected(state, "object-not-visible");

  const {
    creature,
    pair: { left, right },
  } = object;
  const wanted: Pair = [left, right];
  if (action.type === "listen")
    return {
      state,
      events: [{ type: "hint", object: creature, phrase: phraseFor(object) }],
    };

  const [first, second] = action.singers;
  if (first === second) return rejected(state, "same-singer");
  if (!state.awake.includes(first) || !state.awake.includes(second))
    return rejected(state, "singer-asleep");
  if (!homeOf(state, first) || !homeOf(state, second)) return rejected(state, "singer-needs-home");
  const tried = state.attempts[creature] ?? [];
  const next = tried.some((pair) => samePair(action.singers, pair))
    ? state
    : {
        ...state,
        attempts: { ...state.attempts, [creature]: [...tried, canonicalPair(action.singers)] },
      };

  if (!samePair(action.singers, wanted)) {
    const toward = action.singers.find((singer) => wanted.includes(singer)) ?? null;
    return { state: next, events: [{ type: "wrong-pair", object: creature, toward }] };
  }

  const awake = [...state.awake, creature];
  const events: GameEvent[] = [{ type: "awoke", creature }];
  if (!depthIsOpen("harbor", state.awake) && depthIsOpen("harbor", awake)) {
    events.push(
      { type: "answer", occasion: "shore-awake" },
      { type: "depth-opened", depth: "harbor" },
    );
  }
  return { state: { ...next, awake }, events };
}

function place(state: GameState, creature: CreatureId, spot: Spot): Transition {
  const { depth } = spot;
  const index = spot.index === 0 ? 0 : spot.index;
  if (!state.awake.includes(creature)) return rejected(state, "creature-asleep");
  if (!depthIsOpen(depth, state.awake)) return rejected(state, "closed-depth");
  if (!Number.isInteger(index) || index < 0 || index >= spotsPerDepth)
    return rejected(state, "invalid-spot");

  const home = homeOf(state, creature);
  const occupant = state.arrangement[depth][index] ?? null;
  if (occupant === creature) return rejected(state, "same-spot");
  if (occupant && !home) return rejected(state, "spot-occupied");

  const arrangement = {
    shore: [...state.arrangement.shore],
    harbor: [...state.arrangement.harbor],
  };
  if (home) arrangement[home.depth][home.index] = occupant;
  arrangement[depth][index] = creature;
  const next = { ...state, arrangement };
  const events: GameEvent[] = [
    { type: "placed", creature, spot: { depth, index }, swapped: occupant },
  ];
  if (!home && isFinished(next)) events.push({ type: "answer", occasion: "finished" });
  return { state: next, events };
}

export function applyAction(state: GameState, action: GameAction): Transition {
  switch (action.type) {
    case "view":
      if (action.view !== "far" && !depthIsOpen(action.view, state.awake))
        return rejected(state, "closed-depth");
      if (action.view === state.view) return rejected(state, "same-view");
      return {
        state: { ...state, view: action.view },
        events: [{ type: "view-changed", view: action.view }],
      };
    case "listen":
    case "duet":
      return approachObject(state, action);
    case "place":
      return place(state, action.creature, action.spot);
  }
}
