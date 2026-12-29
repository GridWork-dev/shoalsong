import { afterAll, afterEach, beforeEach, expect, jest, mock, test } from "bun:test";
import library from "../../content/sounds/sounds.json";
import { arrange } from "../song/arrange";
import { defaultSong, songById, songs } from "../song/songs";
import type { Sound } from "./sounds";

/** Just enough of Web Audio to see what is connected, what was played and when it ended. */
class FakeParam {
  value = 0;
  targets: number[] = [];
  setValueAtTime = () => this;
  linearRampToValueAtTime = () => this;
  setTargetAtTime = (value: number) => {
    this.targets.push(value);
    return this;
  };
}
class FakeNode extends EventTarget {
  from = new Set<FakeNode>();
  to = new Set<FakeNode>();
  gain = new FakeParam();
  detune = new FakeParam();
  curve: Float32Array | null = null;
  type: string | undefined;
  constructor(
    readonly context: FakeContext,
    options?: { curve?: Float32Array | null; gain?: number; detune?: number; type?: string },
  ) {
    super();
    if (options?.curve) this.curve = options.curve;
    if (options?.gain !== undefined) this.gain.value = options.gain;
    if (options?.detune !== undefined) this.detune.value = options.detune;
    this.type = options?.type;
    context.nodes.push(this);
  }
  connect(next: FakeNode) {
    this.to.add(next);
    next.from.add(this);
    return next;
  }
  reaches(end: FakeNode): boolean {
    return (this as FakeNode) === end || [...this.to].some((next) => next.reaches(end));
  }
  disconnect() {
    for (const next of this.to) next.from.delete(this);
    this.to.clear();
  }
}
class FakeSource extends FakeNode {
  begins = Number.NaN;
  ends = Number.NaN;
  start(at: number) {
    this.begins = at;
    this.context.playing.add(this);
    this.context.starts.push(at);
  }
  stop(at: number) {
    this.ends = at;
  }
}
class FakeContext extends EventTarget {
  static made: FakeContext[] = [];
  state = "suspended";
  currentTime = 0;
  nodes: FakeNode[] = [];
  playing = new Set<FakeSource>();
  starts: number[] = [];
  destination = new FakeNode(this);
  constructor() {
    super();
    FakeContext.made.push(this);
  }
  become(state: string) {
    if (state === this.state) return;
    this.state = state;
    this.dispatchEvent(new Event("statechange"));
  }
  /** During a phone call. */
  busy = false;
  async resume() {
    if (this.state === "closed") throw new Error("Cannot resume a closed AudioContext");
    if (this.busy) throw new Error("Not allowed");
    this.become("running");
  }
  async suspend() {
    this.become("suspended");
  }
  /** Nodes that are still wired to something. */
  get wired() {
    return this.nodes.filter((node) => node.to.size).length;
  }
}

let load: () => Promise<ReadonlyMap<string, Sound>>;
let loadCalls = 0;
mock.module("./sounds", () => ({
  loadSounds: () => {
    loadCalls++;
    return load();
  },
}));
const all = new Map(
  library.sounds.map(({ id }) => [id, { buffer: { duration: 1 } as AudioBuffer, root: undefined }]),
);

const page = Object.assign(new EventTarget(), { hidden: false });
const mediaDevices = new EventTarget();
const names = ["document", "window", "AudioContext", "GainNode", "BiquadFilterNode"].concat(
  ["DynamicsCompressorNode", "WaveShaperNode", "AudioBufferSourceNode"],
  ["requestAnimationFrame", "cancelAnimationFrame"],
);
const real = names.map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
);
const realMediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: mediaDevices });
Object.assign(globalThis, {
  document: page,
  window: new EventTarget(),
  AudioContext: FakeContext,
  GainNode: FakeNode,
  BiquadFilterNode: FakeNode,
  DynamicsCompressorNode: FakeNode,
  WaveShaperNode: FakeNode,
  AudioBufferSourceNode: FakeSource,
  requestAnimationFrame: (tell: () => void) => setTimeout(tell, 16),
  cancelAnimationFrame: (id: number) => clearTimeout(id),
});
afterAll(() => {
  if (realMediaDevices) Object.defineProperty(navigator, "mediaDevices", realMediaDevices);
  else Reflect.deleteProperty(navigator, "mediaDevices");
  for (const [name, was] of real)
    if (was) Object.defineProperty(globalThis, name, was);
    else Reflect.deleteProperty(globalThis, name);
});
const { createMixer } = await import("./mixer");
const { createPlayer } = await import("./player");

beforeEach(() => {
  jest.useFakeTimers();
  FakeContext.made = [];
  loadCalls = 0;
  page.hidden = false;
  load = async () => all;
});
afterEach(() => {
  jest.useRealTimers();
});

const home = { shore: ["postling", "umbrelline"], harbor: [] } as const;
const song = arrange(home);
const second = 60 / song.bpm;
/** When the notes of the first `loops` loops start, if the first beat is at `origin`. */
const written = (origin: number, loops = 1) =>
  Array.from({ length: loops }, (_, loop) =>
    song.notes.map(({ beat }) => origin + (loop * song.loopBeats + beat) * second),
  ).flat();
const rounded = (times: readonly number[]) => times.map((t) => t.toFixed(4)).sort();

const context = () => {
  const [only, ...more] = FakeContext.made;
  if (!only || more.length) throw new Error(`${FakeContext.made.length} contexts`);
  return only;
};
/** Lets promises settle without any time passing. */
const settled = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
/** Time goes by for the timers and, while it runs, for the audio clock. */
async function pass(seconds: number, step = 0.025) {
  for (let t = 0; t < seconds; t += step) {
    const audio = context();
    if (audio.state === "running") audio.currentTime += step;
    for (const source of audio.playing)
      if (source.ends <= audio.currentTime) {
        audio.playing.delete(source);
        source.dispatchEvent(new Event("ended"));
      }
    jest.advanceTimersByTime(step * 1000);
    await settled();
  }
}
/** A load that finishes or fails when told to. */
function slowLoad() {
  const { promise, resolve, reject } = Promise.withResolvers<ReadonlyMap<string, Sound>>();
  load = () => promise;
  return { finish: () => resolve(all), fail: () => reject(new Error("offline")) };
}
function hide(hidden: boolean) {
  page.hidden = hidden;
  page.dispatchEvent(new Event("visibilitychange"));
}

test("creating a player does not synthesize voices synchronously; preload triggers loading", async () => {
  const player = createPlayer(home);
  expect(loadCalls).toBe(0);
  expect(player.loaded()).toBe(false);
  player.preload();
  await settled();
  expect(loadCalls).toBe(1);
  expect(player.loaded()).toBe(true);
});

test("the first beat is queued at once, however late the timer is", async () => {
  const player = createPlayer(home);
  await player.dive();
  expect(player.playing()).toBe(true);
  expect(context().starts).toContain(0.1);
});

test("two fast taps on Dive start one loop, and nothing is lost over two loops", async () => {
  const player = createPlayer(home);
  await Promise.all([player.dive(), player.dive()]);
  await pass(2 * song.loopBeats * second - 0.2);
  expect(rounded(context().starts)).toEqual(rounded(written(0.1, 2)));
});

test("pausing while the sounds load keeps it silent", async () => {
  const { finish } = slowLoad();
  const player = createPlayer(home);
  const dive = player.dive();
  player.pause();
  finish();
  await dive;
  await pass(1);
  expect(player.playing()).toBe(false);
  expect(context().starts).toEqual([]);
  expect(context().state).toBe("suspended");
  expect(jest.getTimerCount()).toBe(0);
});

test("a failed load says so, goes quiet and can be tried again", async () => {
  const { fail } = slowLoad();
  const player = createPlayer(home);
  const dive = player.dive();
  fail();
  await expect(dive).rejects.toThrow("offline");
  await pass(0.2);
  expect(context().state).toBe("suspended");

  load = async () => all;
  await player.dive();
  expect(player.playing()).toBe(true);
});

test("a page hidden while loading starts from the first beat when it is seen again", async () => {
  const { finish } = slowLoad();
  const player = createPlayer(home);
  const dive = player.dive();
  hide(true);
  finish();
  await dive;
  await pass(3);
  expect(context().starts).toEqual([]);
  hide(false);
  await pass(1);
  expect(context().starts[0]).toBeCloseTo(context().currentTime - 1 + 0.1, 1);
  expect(player.playing()).toBe(true);
});

test("a hidden page that is woken once a second plays every note", async () => {
  const player = createPlayer(home);
  await player.dive();
  hide(true);
  await pass(song.loopBeats * second - 2, 1);
  const due = written(0.1).filter((at) => at <= context().currentTime);
  expect(rounded(context().starts.filter((at) => at <= context().currentTime))).toEqual(
    rounded(due),
  );
});

test("a pause or a phone call keeps the loop's place", async () => {
  const player = createPlayer(home);
  await player.dive();
  await pass(2);
  player.pause();
  await pass(5);
  expect(jest.getTimerCount()).toBe(0);
  await player.dive();
  await pass(2);
  context().busy = true;
  context().become("interrupted");
  expect(player.playing()).toBe(false);
  await pass(5);
  context().busy = false;
  hide(false); // Back on the page after the call.
  await pass(song.loopBeats * second - 4.4);
  expect(rounded(context().starts)).toEqual(rounded(written(0.1)));
});

test("only the latest pause may stop the sound", async () => {
  const player = createPlayer(home);
  await player.dive();
  await pass(1);
  player.pause();
  await pass(0.09, 0.005);
  await player.dive();
  await pass(0.005, 0.005);
  player.pause();
  await pass(0.09, 0.005);
  expect(context().state).toBe("running"); // Still fading.
  await pass(0.02, 0.005);
  expect(context().state).toBe("suspended");
});

/** When this song's notes are due after a switch, up to the audio clock's time now. */
const dueSince = (origin: number, songId: string) => {
  const { bpm, loopBeats, notes } = arrange(home, songId);
  return [0, 1]
    .flatMap((loop) => notes.map((n) => origin + ((loop * loopBeats + n.beat) * 60) / bpm))
    .filter((at) => at < context().currentTime);
};
const heardSoFar = () => context().starts.filter((at) => at < context().currentTime);

test("another song starts from its top on a new mixer, and back again", async () => {
  const player = createPlayer(home);
  await player.dive();
  await pass(5);
  const others = songs.slice(1).map(({ id }) => id);
  expect(others.length).toBeGreaterThan(0);
  for (const id of [...others, defaultSong.id]) {
    const origin = context().currentTime + 0.1;
    const old = [...context().playing];
    context().starts = [];
    player.rearrange(home, id);
    expect(player.playing()).toBe(true);
    await pass(30);
    expect(rounded(heardSoFar())).toEqual(rounded(dueSince(origin, id)));
    expect(old.every((source) => !source.reaches(context().destination))).toBe(true);
    expect(context().destination.from.size).toBe(1);
  }
});

test("another song starts from its top even at the same tempo and length", async () => {
  const other = songById("saltglass-reel");
  const { bpm } = other.score;
  try {
    other.score.bpm = song.bpm;
    expect(arrange(home, other.id).loopBeats).toBe(song.loopBeats);
    const player = createPlayer(home);
    await player.dive();
    await pass(5);
    const origin = context().currentTime + 0.1;
    context().starts = [];
    player.rearrange(home, other.id);
    await pass(10);
    expect(rounded(heardSoFar())).toEqual(rounded(dueSince(origin, other.id)));
  } finally {
    other.score.bpm = bpm;
  }
});

test("a song chosen in silence waits for Dive, and then starts from its top", async () => {
  const player = createPlayer(home);
  const other = "saltglass-reel";
  const silences = [
    async () => {}, // Before the first Dive.
    async () => {
      await player.dive();
      await pass(3);
      player.pause();
      await pass(0.2);
    },
  ];
  for (const hush of silences) {
    player.rearrange(home, defaultSong.id);
    await hush();
    if (FakeContext.made.length) context().starts = [];
    player.rearrange(home, other);
    if (FakeContext.made.length) await pass(2);
    expect(player.playing()).toBe(false);
    expect(FakeContext.made.flatMap(({ starts }) => starts)).toEqual([]);
    await player.dive();
    const origin = context().currentTime + 0.1;
    await pass(6);
    expect(rounded(heardSoFar())).toEqual(rounded(dueSince(origin, other)));
    player.pause();
    await pass(0.2);
  }
});

test("creatures swap inside a song without naming it, and the song goes on", async () => {
  const player = createPlayer(home);
  const other = "saltglass-reel";
  player.rearrange(home, other);
  await player.dive();
  await pass(5);
  const next = { shore: ["umbrelline", "postling"], harbor: [] } as const;
  player.rearrange(next);
  player.rearrange(next, other); // Naming it changes nothing.
  await pass(5);
  const { bpm, notes } = arrange(next, other);
  const due = notes.map(({ beat }) => 0.1 + (beat * 60) / bpm);
  expect(rounded(heardSoFar())).toEqual(rounded(due.filter((at) => at < context().currentTime)));
});

test("an unknown song changes nothing", async () => {
  const player = createPlayer(home);
  await player.dive();
  await pass(5);
  expect(() => player.rearrange({ shore: [], harbor: [] }, "kraken")).toThrow("kraken");
  await pass(song.loopBeats * second - 5.3);
  expect(rounded(context().starts)).toEqual(rounded(written(0.1)));
});

test("another arrangement of the same song keeps the loop's place", async () => {
  const player = createPlayer(home);
  await player.dive();
  await pass(5);
  player.rearrange({ shore: ["umbrelline", "postling"], harbor: [] });
  await pass(song.loopBeats * second - 5.3);
  expect(rounded(context().starts)).toEqual(rounded(written(0.1)));
});

test("nothing that has finished stays connected", async () => {
  const player = createPlayer(home);
  await player.dive();
  const quiet = context().wired;
  await pass(10 * song.loopBeats * second);
  expect(context().starts.length).toBeGreaterThan(9 * song.notes.length);
  expect(context().wired).toBeLessThan(quiet + 40);
  expect(context().destination.from.size).toBe(1);
});

test("whoever watches is told about changes and nothing else", async () => {
  const player = createPlayer(home);
  const told: string[] = [];
  player.watch(() => told.push(`${player.playing()} ${[...player.sounding()].join()}`));
  await player.dive();
  await pass(3);
  player.pause();
  expect(told[0]).toBe("false ");
  expect(told.at(-1)).toBe("false ");
  expect(told).toContain("true postling,umbrelline");
  expect(told.every((line, i) => line !== told[i - 1])).toBe(true);
});

test("a closed AudioContext is replaced on the next Dive", async () => {
  const player = createPlayer(home);
  await player.dive();
  await pass(1);
  const first = FakeContext.made[0];
  if (!first) throw new Error("Expected an AudioContext");
  first.become("closed");
  expect(player.playing()).toBe(false);

  await player.dive();
  expect(FakeContext.made).toHaveLength(2);
  expect(player.playing()).toBe(true);
  expect(FakeContext.made[1]?.starts).toContain(0.1);
});

test("missing Web Audio throws a clear error without leaving playback wanted", async () => {
  const saved = globalThis.AudioContext;
  Reflect.deleteProperty(globalThis, "AudioContext");
  try {
    const player = createPlayer(home);
    await expect(player.dive()).rejects.toThrow("Web Audio is not supported");
    expect(player.playing()).toBe(false);
    expect(FakeContext.made).toHaveLength(0);
  } finally {
    Object.assign(globalThis, { AudioContext: saved });
  }
});

test("a devicechange event resumes an interrupted context", async () => {
  const player = createPlayer(home);
  await player.dive();
  await pass(1);
  context().busy = true;
  context().become("interrupted");
  expect(player.playing()).toBe(false);
  context().busy = false;
  mediaDevices.dispatchEvent(new Event("devicechange"));
  await settled();
  expect(player.playing()).toBe(true);
});

test("mixer controls mute, depth muffling, pause fade, and soft-clip ceiling", () => {
  const ctx = new FakeContext();
  const mixer = createMixer(ctx as unknown as BaseAudioContext);
  const shaper = ctx.nodes.find((node) => node.curve !== null);
  const curve = shaper?.curve;
  if (!curve) throw new Error("Expected a soft-clip WaveShaperNode");
  const at = (x: number) => curve[Math.round((x + 1) * 1024)] ?? Number.NaN;
  expect(at(0.5)).toBeCloseTo(0.5, 4);
  expect(at(-0.5)).toBeCloseTo(-0.5, 4);
  expect(at(1)).toBeGreaterThan(0.9);
  expect(at(1)).toBeLessThan(0.96);
  expect(at(-1)).toBeCloseTo(-at(1), 4);

  // Master is the first GainNode created in createMixer (after destination).
  const master = ctx.nodes.find((node) => node.gain.value > 0);
  if (!master) throw new Error("Expected a master GainNode");
  mixer.fade(false);
  expect(master.gain.targets.at(-1)).toBe(0);
  mixer.fade(true);
  expect(master.gain.targets.at(-1)).toBeGreaterThan(0);

  // Filters are the two lowpass BiquadFilterNodes (shore, then harbor).
  const [shoreFilter, harborFilter] = ctx.nodes.filter((node) => node.type === "lowpass");
  if (!shoreFilter || !harborFilter) throw new Error("Expected shore and harbor filters");
  mixer.listenFrom("shore");
  expect(shoreFilter.detune.targets.at(-1)).toBeGreaterThan(0);
  expect(harborFilter.detune.targets.at(-1)).toBe(0);
  mixer.listenFrom("harbor");
  expect(shoreFilter.detune.targets.at(-1)).toBe(0);
  expect(harborFilter.detune.targets.at(-1)).toBeGreaterThan(0);

  // Channels feed directly into each depth's filter: 1 heard creature, 5 muted per depth.
  const shoreChannels = [...shoreFilter.from];
  expect(shoreChannels).toHaveLength(6);
  mixer.hear(new Set(["postling"]));
  const targets = shoreChannels.map((ch) => ch.gain.targets.at(-1));
  expect(targets.filter((v) => v === 1)).toHaveLength(1);
  expect(targets.filter((v) => v === 0)).toHaveLength(5);
  expect(targets[0]).toBe(1);
});
