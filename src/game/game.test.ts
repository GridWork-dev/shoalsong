import { expect, test } from "bun:test";
import { arrange } from "../song/arrange";
import type { CreatureId, Depth } from "../song/types";
import {
  applyAction,
  type GameAction,
  type GameEvent,
  type GameState,
  homeOf,
  isFinished,
  loadGame,
  newGame,
  objectPhrase,
  openDepths,
  saveGame,
  visibleObjects,
  waitingForHome,
} from "./index";

const place = (state: GameState, creature: CreatureId, depth: Depth, index: number) =>
  applyAction(state, { type: "place", creature, spot: { depth, index } });

const mirror: GameAction = {
  type: "duet",
  object: "mirrorwick",
  singers: ["umbrelline", "postling"],
};
const moor: GameAction = {
  type: "duet",
  object: "moorling",
  singers: ["mirrorwick", "umbrelline"],
};
const clatter: GameAction = {
  type: "duet",
  object: "clatterkin",
  singers: ["postling", "moorling"],
};
const bellows: GameAction = {
  type: "duet",
  object: "bellowsby",
  singers: ["moorling", "umbrelline"],
};

function enterHarbor() {
  const { state } = applyAction(newGame(), mirror);
  return applyAction(state, { type: "view", view: "harbor" }).state;
}

function beforeEnding() {
  const mirrorHomed = place(enterHarbor(), "mirrorwick", "shore", 2).state;
  const moorAwake = applyAction(mirrorHomed, moor).state;
  const moorHomed = place(moorAwake, "moorling", "harbor", 0).state;
  const clatterAwake = applyAction(moorHomed, clatter).state;
  return applyAction(clatterAwake, bellows);
}

type Reason = Extract<GameEvent, { type: "rejected" }>["reason"];

function expectRejected(state: GameState, action: GameAction, reason: Reason) {
  const result = applyAction(state, action);
  expect(result.state).toBe(state);
  expect(result.events).toEqual([{ type: "rejected", reason }]);
}

test("a new game starts on the shore with four spots per depth and two housed singers", () => {
  const state = newGame();
  expect(state.arrangement).toEqual({
    shore: ["postling", "umbrelline", null, null],
    harbor: [null, null, null, null],
  });
  expect(state.awake).toEqual(["postling", "umbrelline"]);
  expect(state.view).toBe("shore");
  expect(openDepths(state)).toEqual(["shore"]);
  expect(visibleObjects(state)).toEqual([{ creature: "mirrorwick", depth: "shore" }]);
  expect(objectPhrase("postling")).toBeNull();
  expect(waitingForHome(state)).toEqual([]);
  expect(isFinished(state)).toBe(false);
  expectRejected(state, { type: "view", view: "harbor" }, "closed-depth");
  expectRejected(state, { type: "view", view: "shore" }, "same-view");
  expectRejected(state, moor, "object-not-visible");
  expectRejected(state, { type: "listen", object: "moorling" }, "object-not-visible");
});

test.each([
  ["mirrorwick", "shore", ["postling", "umbrelline"], newGame],
  ["moorling", "harbor", ["umbrelline", "mirrorwick"], enterHarbor],
] as const)(
  "listening to %s returns the opening bar in score order",
  (object, depth, singers, start) => {
    const state = start();
    const result = applyAction(state, { type: "listen", object });
    expect(result.state).toBe(state);
    const [event] = result.events;
    if (event?.type !== "hint") throw new Error("Expected a hint");
    const score = arrange({
      shore: [null, null, null, null],
      harbor: [null, null, null, null],
      [depth]: [...singers, null, null],
    });
    const beats = event.phrase.notes.map((note) => note.beat);
    expect(beats).toEqual([...beats].sort((a, b) => a - b));
    expect(beats.some((beat) => beat > 0)).toBe(true);
    for (const singer of singers)
      expect(event.phrase.notes.some((note) => note.creature === singer)).toBe(true);
    const phrase = { bpm: score.bpm, notes: score.notes.filter((note) => note.beat < 4) };
    expect(result.events).toEqual([{ type: "hint", object, phrase }]);
    expect(objectPhrase(object)).toEqual(phrase);
  },
);

test("the lesson wakes Mirrorwick and opens the harbor before it has a home", () => {
  const state = newGame();
  expectRejected(state, { ...mirror, singers: ["postling", "postling"] }, "same-singer");
  expectRejected(state, { ...mirror, singers: ["postling", "mirrorwick"] }, "singer-asleep");
  const result = applyAction(state, mirror);
  expect(result.state.attempts.mirrorwick).toEqual([["postling", "umbrelline"]]);
  expect(state.attempts).toEqual({});
  expect(state.awake).toHaveLength(2);
  expect(result.events).toEqual([
    { type: "awoke", creature: "mirrorwick" },
    { type: "answer", occasion: "shore-awake" },
    { type: "depth-opened", depth: "harbor" },
  ]);
  expect(openDepths(result.state)).toEqual(["shore", "harbor"]);
  expect(visibleObjects(result.state)).toEqual([]);
  expect(waitingForHome(result.state)).toEqual(["mirrorwick"]);
  expectRejected(result.state, mirror, "object-not-visible");
  expectRejected(result.state, moor, "object-not-visible");
  const far = applyAction(result.state, { type: "view", view: "far" });
  expect(far.events).toEqual([{ type: "view-changed", view: "far" }]);
  expect(visibleObjects(far.state)).toEqual([{ creature: "moorling", depth: "harbor" }]);
  expectRejected(far.state, moor, "singer-needs-home");
  expectRejected(far.state, clatter, "object-not-visible");
});

test("a failed duet leans toward a matching voice or neither, and tries each unordered pair once", () => {
  const state = place(enterHarbor(), "mirrorwick", "harbor", 3).state;
  const wrong = applyAction(state, { ...moor, singers: ["postling", "mirrorwick"] });
  expect(wrong.events).toEqual([{ type: "wrong-pair", object: "moorling", toward: "mirrorwick" }]);
  expect(wrong.state.arrangement).toBe(state.arrangement);
  expect(wrong.state.awake).toBe(state.awake);
  expect(wrong.state.attempts.moorling).toEqual([["postling", "mirrorwick"]]);
  const repeated = applyAction(wrong.state, { ...moor, singers: ["mirrorwick", "postling"] });
  expect(repeated.state).toBe(wrong.state);
  expect(repeated.events).toEqual(wrong.events);
  const solved = applyAction(repeated.state, moor);
  expect(solved.events).toEqual([{ type: "awoke", creature: "moorling" }]);
  expect(solved.state.attempts.moorling).toEqual([
    ["postling", "mirrorwick"],
    ["umbrelline", "mirrorwick"],
  ]);
  expect(visibleObjects(solved.state)).toEqual([{ creature: "clatterkin", depth: "harbor" }]);
  const neither = applyAction(solved.state, { ...clatter, singers: ["umbrelline", "mirrorwick"] });
  expect(neither.events).toEqual([{ type: "wrong-pair", object: "clatterkin", toward: null }]);
  const correct = applyAction(place(neither.state, "moorling", "harbor", 2).state, clatter);
  expect(correct.events).toEqual([{ type: "awoke", creature: "clatterkin" }]);
  expect(visibleObjects(correct.state)).toEqual([{ creature: "bellowsby", depth: "harbor" }]);
});

test("creatures need an empty first home and can move or swap within and across open depths", () => {
  const state = newGame();
  expectRejected(
    state,
    { type: "place", creature: "postling", spot: { depth: "harbor", index: 0 } },
    "closed-depth",
  );
  expectRejected(
    state,
    { type: "place", creature: "mirrorwick", spot: { depth: "shore", index: 3 } },
    "creature-asleep",
  );
  for (const index of [-1, 4, 0.5, NaN, Infinity]) {
    expectRejected(
      state,
      { type: "place", creature: "postling", spot: { depth: "shore", index } },
      "invalid-spot",
    );
  }
  expectRejected(
    state,
    { type: "place", creature: "postling", spot: { depth: "shore", index: 0 } },
    "same-spot",
  );
  const harbor = enterHarbor();
  expectRejected(
    harbor,
    { type: "place", creature: "mirrorwick", spot: { depth: "shore", index: 0 } },
    "spot-occupied",
  );
  Object.freeze(harbor.arrangement.shore);
  Object.freeze(harbor.arrangement.harbor);
  Object.freeze(harbor.arrangement);
  Object.freeze(harbor);
  const homed = place(harbor, "mirrorwick", "harbor", 3).state;
  const swapped = place(homed, "postling", "harbor", 3);
  expect(swapped.events).toEqual([
    {
      type: "placed",
      creature: "postling",
      spot: { depth: "harbor", index: 3 },
      swapped: "mirrorwick",
    },
  ]);
  expect(homeOf(swapped.state, "mirrorwick")).toEqual({ depth: "shore", index: 0 });
  const sameDepth = place(swapped.state, "umbrelline", "shore", -0);
  const [placement] = sameDepth.events;
  if (placement?.type !== "placed") throw new Error("Expected a placement");
  expect(Object.is(placement.spot.index, 0)).toBe(true);
  expect(sameDepth.state.arrangement.shore).toEqual(["umbrelline", "mirrorwick", null, null]);
  const moved = place(sameDepth.state, "mirrorwick", "shore", 3).state;
  expect(moved.arrangement.shore).toEqual(["umbrelline", null, null, "mirrorwick"]);
  expect(harbor.arrangement.harbor).toEqual([null, null, null, null]);
});

test("the last home triggers one ending and players can keep rearranging", () => {
  const lastWake = beforeEnding();
  expect(lastWake.events).toEqual([{ type: "awoke", creature: "bellowsby" }]);
  expect(lastWake.state.awake).toHaveLength(6);
  expect(waitingForHome(lastWake.state)).toEqual(["clatterkin", "bellowsby"]);
  expect(isFinished(lastWake.state)).toBe(false);
  const almostFinished = place(lastWake.state, "clatterkin", "harbor", 1);
  expect(almostFinished.events).toEqual([
    { type: "placed", creature: "clatterkin", spot: { depth: "harbor", index: 1 }, swapped: null },
  ]);
  expect(isFinished(almostFinished.state)).toBe(false);
  const finished = place(almostFinished.state, "bellowsby", "harbor", 2);
  expect(finished.events).toEqual([
    { type: "placed", creature: "bellowsby", spot: { depth: "harbor", index: 2 }, swapped: null },
    { type: "answer", occasion: "finished" },
  ]);
  expect(isFinished(finished.state)).toBe(true);
  const moved = place(finished.state, "bellowsby", "shore", 0);
  expect(moved.events).toHaveLength(1);
  expect(isFinished(moved.state)).toBe(true);
  expect(loadGame(saveGame(moved.state))).toEqual(moved.state);
});

test("every possible successful wake order reaches the ending", () => {
  const first = applyAction(newGame(), { type: "view", view: "far" }).state;

  function search(state: GameState): string[][] {
    if (isFinished(state)) return [[...state.awake]];
    const nextStates: GameState[] = [];
    for (const { creature, depth } of visibleObjects(state)) {
      const index = state.arrangement[depth].indexOf(null);
      expect(index).toBeGreaterThanOrEqual(0);
      for (const [firstIndex, firstSinger] of state.awake.entries()) {
        for (const secondSinger of state.awake.slice(firstIndex + 1)) {
          const result = applyAction(state, {
            type: "duet",
            object: creature,
            singers: [firstSinger, secondSinger],
          });
          if (result.events.some((event) => event.type === "awoke"))
            nextStates.push(place(result.state, creature, depth, index).state);
        }
      }
    }
    expect(nextStates.length).toBeGreaterThan(0);
    return nextStates.flatMap(search);
  }

  expect(search(first)).toEqual([
    ["postling", "umbrelline", "mirrorwick", "moorling", "clatterkin", "bellowsby"],
  ]);
});

test("saves round-trip the view, wait for a home, positions, and failed and successful duets", () => {
  const start = newGame();
  expect(loadGame(saveGame(start))).toEqual(start);
  const waiting = enterHarbor();
  expect(loadGame(saveGame(waiting))).toEqual(waiting);
  const homed = place(waiting, "mirrorwick", "shore", 2).state;
  const failed = applyAction(homed, { ...moor, singers: ["postling", "mirrorwick"] }).state;
  expect(loadGame(saveGame(failed))).toEqual(failed);
  const awake = applyAction(failed, moor).state;
  const saved = applyAction(awake, { type: "view", view: "far" }).state;
  expect(loadGame(saveGame(saved))).toEqual(saved);
});

test("save limits reject text over 4,096 characters and histories over 15 pairs", () => {
  const state = newGame();
  const text = saveGame(state).padEnd(4_096, " ");
  expect(loadGame(text)).toEqual(state);
  expect(loadGame(`${text} `)).toBeNull();
  const attempts = {
    mirrorwick: Array.from({ length: 16 }, () => ["postling", "umbrelline"] as const),
  };
  expect(loadGame(saveGame({ ...state, attempts }))).toBeNull();
});

test("saves reject damaged text, unknown versions and fields, and impossible states", () => {
  const start = { version: 1, ...newGame() };
  const unlocked = { version: 1, ...enterHarbor() };
  const inProgress = {
    version: 1,
    ...place(beforeEnding().state, "clatterkin", "harbor", 1).state,
  };
  expect(loadGame("{")).toBeNull();
  const unknownField = JSON.stringify(start).replace(
    '"attempts":{}',
    '"attempts":{"__proto__":[]}',
  );
  expect(loadGame(unknownField)).toBeNull();
  for (const invalid of [
    null,
    { ...start, version: 2 },
    { ...start, finished: true },
    { ...start, arrangement: { ...start.arrangement, glow: [] } },
    { ...start, view: "glow" },
    { ...start, view: "harbor" },
    {
      ...start,
      arrangement: {
        ...start.arrangement,
        harbor: ["postling", null, null, null],
        shore: [null, "umbrelline", null, null],
      },
    },
    {
      ...start,
      arrangement: { ...start.arrangement, shore: ["postling", "umbrelline", "postling", null] },
    },
    {
      ...start,
      arrangement: { ...start.arrangement, shore: ["postling", "umbrelline", "moorling", null] },
    },
    { ...start, arrangement: { ...start.arrangement, shore: ["postling", null, null, null] } },
    { ...start, arrangement: { ...start.arrangement, shore: ["postling", "umbrelline"] } },
    { ...start, awake: ["umbrelline", "postling"] },
    { ...unlocked, awake: [...unlocked.awake, "mirrorwick"] },
    { ...unlocked, attempts: {} },
    { ...start, attempts: unlocked.attempts },
    { ...start, attempts: { moorling: [["postling", "umbrelline"]] } },
    { ...start, attempts: { postling: [["postling", "umbrelline"]] } },
    { ...start, attempts: { tallow: [["postling", "umbrelline"]] } },
    { ...start, attempts: { mirrorwick: [] } },
    { ...unlocked, attempts: { mirrorwick: [["umbrelline", "postling"]] } },
    { ...unlocked, attempts: { mirrorwick: [["postling", "postling"]] } },
    {
      ...unlocked,
      attempts: {
        mirrorwick: [
          ["postling", "umbrelline"],
          ["postling", "umbrelline"],
        ],
      },
    },
    { ...unlocked, attempts: { ...unlocked.attempts, moorling: [["postling", "mirrorwick"]] } },
    {
      ...inProgress,
      awake: ["postling", "umbrelline", "mirrorwick", "moorling", "bellowsby", "clatterkin"],
    },
    {
      ...inProgress,
      attempts: { ...inProgress.attempts, moorling: [["postling", "mirrorwick"]] },
    },
    {
      ...inProgress,
      attempts: {
        ...inProgress.attempts,
        moorling: [
          ["postling", "clatterkin"],
          ["umbrelline", "mirrorwick"],
        ],
      },
    },
    {
      ...inProgress,
      attempts: {
        ...inProgress.attempts,
        moorling: [
          ["umbrelline", "mirrorwick"],
          ["postling", "mirrorwick"],
        ],
      },
    },
  ]) {
    expect(loadGame(JSON.stringify(invalid)), JSON.stringify(invalid)).toBeNull();
  }
});
