/**
 * The bench in the installed Chrome, headless and muted: `bun run test:browser`.
 * Not named *.test.ts, so `bun run check` leaves it out.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright-core";
import { build, createServer, type ViteDevServer } from "vite";
import type { createPlayer, QueuedNote } from "../audio/player";
import { arrange } from "../song/arrange";
import { songById } from "../song/songs";
import { atHome, toArrangement } from "./spots";

declare global {
  interface Window {
    bench: ReturnType<typeof createPlayer>;
    contexts: AudioContext[];
    seen: Set<QueuedNote>;
  }
}

let server: ViteDevServer;
let browser: Browser;
const beat = 60 / arrange(toArrangement(atHome)).bpm;

beforeAll(async () => {
  server = await createServer({
    server: { host: "127.0.0.1", port: 0, hmr: false },
    logLevel: "error",
  });
  await server.listen();
  browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--mute-audio"] });
  // A cold start of Chrome on a small CI machine can take longer than the default five seconds.
}, 60_000);
afterAll(async () => {
  await browser?.close();
  if (server?.httpServer && "closeAllConnections" in server.httpServer) {
    server.httpServer.closeAllConnections();
  }
  await server?.close();
}, 60_000);

/** Opens a page and collects everything that goes wrong on it. */
async function open(url: string) {
  const page = await browser.newPage({ viewport: { width: 360, height: 780 } });
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (line) => line.type() === "error" && problems.push(line.text()));
  page.on("response", (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
  await page.addInitScript(() => {
    window.contexts = [];
    window.AudioContext = class extends AudioContext {
      constructor() {
        super();
        window.contexts.push(this);
      }
    };
    // Every queued note, by identity, so a note queued twice counts twice.
    window.seen = new Set();
    setInterval(() => {
      for (const note of window.bench?.queued() ?? []) window.seen.add(note);
    }, 50);
  });
  await page.goto(url);
  return { page, problems };
}
const address = () => server.resolvedUrls?.local[0] ?? "";

const clock = (page: Page) => page.evaluate(() => window.contexts[0]?.currentTime ?? 0);
const clockReaches = (page: Page, time: number) =>
  page.waitForFunction((t) => (window.contexts[0]?.currentTime ?? 0) >= t, time);

test("the bench renders controls immediately before voice synthesis completes", async () => {
  const page = await browser.newPage({ viewport: { width: 360, height: 780 } });
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (line) => line.type() === "error" && problems.push(line.text()));
  await page.goto(address(), { waitUntil: "domcontentloaded" });
  const snapshot = await page.evaluate(() => ({
    spots: document.querySelectorAll(".spot").length,
    loadedAlready: window.bench?.loaded() ?? false,
  }));
  expect(snapshot.spots).toBe(8);
  expect(snapshot.loadedAlready).toBe(false);
  await page.waitForFunction(() => window.bench?.loaded() === true, undefined, { timeout: 15_000 });
  expect(problems).toEqual([]);
  await page.close();
}, 60_000);

test("one tap starts it, and a keyboard swap changes the song within a beat", async () => {
  const { page, problems } = await open(address());
  const spot = (name: string) => page.getByRole("button", { name });
  expect(await page.evaluate(() => window.contexts.length)).toBe(0);

  await page.getByRole("button", { name: "Dive" }).click();
  await page.getByRole("button", { name: "Pause" }).waitFor();
  await clockReaches(page, 1.5);

  await spot("Clatterkin, harbor spot 2").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  const before = await clock(page);
  await page.keyboard.press("Enter");
  const after = await clock(page);
  expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe(
    "Clatterkin, shore spot 2",
  );
  expect(page.url()).toEndWith(
    "#song=original&shore=postling.clatterkin.mirrorwick.-&harbor=moorling.umbrelline.bellowsby.-",
  );
  await clockReaches(page, after + 3 * beat);

  const notes = await page.evaluate(() =>
    [...window.seen].map(({ note, depth, start }) => ({ ...note, depth, start })),
  );
  const taps = notes.filter((n) => n.creature === "clatterkin");
  const moved = taps.filter((n) => n.depth === "shore").map((n) => n.start);
  expect(taps.filter((n) => n.start < before).every((n) => n.depth === "harbor")).toBe(true);
  // Up there it taps at least once a beat, and notes are queued 0.15 s before they sound.
  expect(Math.min(...moved)).toBeLessThan(after + beat + 0.15);
  expect(taps.filter((n) => n.start > after + beat).every((n) => n.depth === "shore")).toBe(true);
  const names = notes.map((n) => `${n.creature} ${n.sound} ${n.pitch} ${n.start}`);
  expect(new Set(names).size).toBe(names.length);
  await page.locator(".spot.lit", { hasText: "Clatterkin" }).waitFor();

  // Dragging it back brings back the first arrangement.
  const [from, to] = await Promise.all(
    ["Clatterkin, shore spot 2", "Umbrelline, harbor spot 2"].map((n) => spot(n).boundingBox()),
  );
  if (!from || !to) throw new Error("The spots are not on the page");
  await page.mouse.move(from.x + 20, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(to.x + 30, to.y + 30, { steps: 5 });
  await page.mouse.up();
  await spot("Clatterkin, harbor spot 2").waitFor();

  await page.getByRole("button", { name: "Pause" }).click();
  await page.waitForFunction(() => window.contexts[0]?.state === "suspended");
  expect(problems).toEqual([]);
  await page.close();
}, 60_000);

test("every control works, and what it does is said", async () => {
  const { page, problems } = await open(`${address()}#shore=postling&harbor=nobody`);
  const status = (words: string) =>
    page.waitForFunction(
      (start) => document.querySelector("#status")?.textContent?.startsWith(start),
      words,
    );
  const press = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await status("That link was not a whole arrangement");
  await press("Dive");
  await status("Playing.");

  const postling = page.locator(".spot", { hasText: "Postling" });
  await press("Mute Postling");
  await page.getByRole("button", { name: "Postling, shore spot 1, silent" }).waitFor();
  await press("Mute Postling");
  await press("Solo Umbrelline");
  await page.getByRole("button", { name: "Postling, shore spot 1, silent" }).waitFor();
  await clockReaches(page, (await clock(page)) + 3);
  expect(await page.evaluate(() => [...window.bench.sounding()])).not.toContain("postling");
  await press("Solo Umbrelline");

  await page.getByText("Harbor", { exact: true }).last().click();
  expect(await page.locator(".row.muffled").getAttribute("data-depth")).toBe("shore");

  await postling.focus();
  await page.keyboard.press("Enter");
  await status("Postling is picked up.");
  await page.keyboard.press("Escape");
  await status("Drag a creature");
  expect(await postling.getAttribute("aria-pressed")).toBe("false");
  expect(await postling.evaluate((spot) => spot === document.activeElement)).toBe(true);

  await press("Shuffle");
  await status("Shuffled.");
  expect(await page.locator(".spot.empty").count()).toBe(2);
  expect(page.url()).toContain("#song=original&shore=");
  await press("Pause");
  await status("Paused.");
  expect(problems).toEqual([]);
  await page.close();
}, 60_000);

test("the song switch updates the shared link, survives reload, and swaps stay in it", async () => {
  const row = "moorling.bellowsby.umbrelline.-";
  const { page, problems } = await open(
    `${address()}#shore=${row}&harbor=postling.clatterkin.mirrorwick.-`,
  );
  const other = songById("saltglass-reel");
  const words = page.locator("#pairs");
  expect(await words.getByText("Bellowsby plays only on Moorling's beats.").count()).toBe(0);
  await page.getByRole("button", { name: "Dive" }).click();
  await page.locator(".spot.lit").first().waitFor();

  await page.getByRole("radio", { name: "First Light" }).focus();
  await page.keyboard.press("ArrowRight");
  expect(await page.getByRole("radio", { name: other.name }).isChecked()).toBe(true);
  expect(page.url()).toContain(`#song=${other.id}&`);
  await words.getByText("Bellowsby plays only on Moorling's beats.").waitFor();
  await page.getByRole("button", { name: "Postling, harbor spot 1" }).click();
  await page.getByRole("button", { name: "Clatterkin, harbor spot 2" }).click();
  await page.waitForTimeout(500);
  const sounds = new Set(arrange(toArrangement(atHome), other.id).notes.map(({ sound }) => sound));
  const queued = await page.evaluate(() => window.bench.queued().map(({ note }) => note.sound));
  expect(queued.length).toBeGreaterThan(0);
  expect(queued.filter((sound) => !sounds.has(sound))).toEqual([]);

  // Reloading the shared link restores the selected song and arrangement.
  const sharedUrl = page.url();
  await page.reload();
  expect(page.url()).toBe(sharedUrl);
  expect(await page.getByRole("radio", { name: other.name }).isChecked()).toBe(true);
  await words.getByText("Bellowsby plays only on Moorling's beats.").waitFor();
  await page.getByRole("button", { name: "Dive" }).click();
  await page.locator(".spot.lit").first().waitFor();
  const afterReload = await page.evaluate(() =>
    window.bench.queued().map(({ note }) => note.sound),
  );
  expect(afterReload.length).toBeGreaterThan(0);
  expect(afterReload.filter((sound) => !sounds.has(sound))).toEqual([]);
  expect(problems).toEqual([]);
  await page.close();
}, 60_000);

test("hash changes on an open page report bad links and clear stale pickup status", async () => {
  const { page, problems } = await open(address());
  const status = () => page.locator("#status").textContent();

  // Bad link via hashchange reports the error honestly.
  await page.evaluate(() => {
    location.hash = "#song=unknown&shore=postling&harbor=nobody";
  });
  await page.waitForFunction(() =>
    document.querySelector("#status")?.textContent?.includes("not a whole arrangement"),
  );
  expect(await status()).toContain("stayed as it was");

  // Picking up a creature, then applying a good link clears pickup and updates status.
  await page.getByRole("button", { name: "Postling, shore spot 1" }).click();
  expect(await status()).toContain("Postling is picked up.");
  await page.evaluate(() => {
    location.hash =
      "#song=saltglass-reel&shore=umbrelline.postling.mirrorwick.-&harbor=moorling.clatterkin.bellowsby.-";
  });
  await page.waitForFunction(
    () => document.querySelector("#status")?.textContent === "Loaded arrangement from link.",
  );
  expect(await page.locator('.spot[aria-pressed="true"]').count()).toBe(0);
  expect(await page.getByRole("radio", { name: "Saltglass Reel" }).isChecked()).toBe(true);
  expect(problems).toEqual([]);
  await page.close();
}, 60_000);

for (const kind of ["mouse", "touch"] as const)
  test(`a ${kind} released anywhere lets go of the creature`, async () => {
    const { page, problems } = await open(address());
    const spot = page.getByRole("button", { name: "Postling, shore spot 1" });
    const box = await spot.boundingBox();
    if (!box) throw new Error("The spot is not on the page");
    const session = await page.context().newCDPSession(page);
    const finger = (type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0) =>
      session.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x, y }],
      });
    const down = (x: number, y: number) =>
      kind === "touch"
        ? finger("touchStart", x, y)
        : page.mouse.move(x, y).then(() => page.mouse.down());
    const to = (x: number, y: number) =>
      kind === "touch" ? finger("touchMove", x, y) : page.mouse.move(x, y);
    const up = () => (kind === "touch" ? finger("touchEnd") : page.mouse.up());

    // Down near the left edge, 3 pixels to the side and off the spot, up, and back without a press.
    const [edge, middle] = [box.x + 1, box.y + box.height / 2];
    await down(edge, middle);
    await to(edge - 3, middle);
    await up();
    if (kind === "mouse")
      for (const step of [10, 25, 40]) await page.mouse.move(box.x + step, middle);
    expect(await page.locator(".dragging").count()).toBe(0);
    expect(await spot.getAttribute("style")).toBeFalsy();
    // It counts as a tap or as nothing. Either way the next real tap works.
    if ((await spot.getAttribute("aria-pressed")) === "true") await page.keyboard.press("Escape");
    await down(box.x + 40, middle);
    await up();
    await page.locator('.spot[aria-pressed="true"]', { hasText: "Postling" }).waitFor();
    await page.keyboard.press("Escape");

    // A drag that ends off the spots puts the creature back, and the next one still works.
    await down(box.x + 40, middle);
    for (const y of [40, 20, 2]) await to(box.x + 60, y);
    await up();
    await spot.waitFor();
    expect(await page.locator(".dragging, .over").count()).toBe(0);
    const empty = await page.getByRole("button", { name: "Empty, shore spot 4" }).boundingBox();
    if (!empty) throw new Error("The empty spot is not on the page");
    await down(box.x + 40, middle);
    for (const share of [0.3, 0.7, 1])
      await to(box.x + 40 + (empty.x - box.x) * share, empty.y + empty.height / 2);
    await up();
    await page.getByRole("button", { name: "Postling, shore spot 4" }).waitFor();
    expect(problems).toEqual([]);
    await page.close();
  }, 60_000);

test("a second finger does not cut short an active touch drag", async () => {
  const { page, problems } = await open(address());
  const spot = page.getByRole("button", { name: "Postling, shore spot 1" });
  const empty = page.getByRole("button", { name: "Empty, shore spot 4" });
  const [from, to] = await Promise.all([spot.boundingBox(), empty.boundingBox()]);
  if (!from || !to) throw new Error("The spots are not on the page");

  const start = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  const target = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
  await spot.evaluate(
    (el, { start, target }) => {
      const fire = (type: string, pointerId: number, x: number, y: number) =>
        el.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerId,
            pointerType: "touch",
            button: 0,
            clientX: x,
            clientY: y,
          }),
        );
      fire("pointerdown", 1, start.x, start.y);
      fire("pointermove", 1, target.x, target.y);
      // A stray second pointer touches and lifts on the same spot while pointer 1 is still dragging.
      fire("pointerdown", 2, start.x + 4, start.y + 4);
      fire("pointerup", 2, start.x + 4, start.y + 4);
    },
    { start, target },
  );
  expect(await page.locator(".spot.dragging").count()).toBe(1);

  await spot.evaluate((el, target) => {
    el.dispatchEvent(
      new PointerEvent("pointerup", {
        bubbles: true,
        pointerId: 1,
        pointerType: "touch",
        button: 0,
        clientX: target.x,
        clientY: target.y,
      }),
    );
  }, target);
  await page.getByRole("button", { name: "Postling, shore spot 4" }).waitFor();
  expect(problems).toEqual([]);
  await page.close();
}, 60_000);

test("a browser that holds the sound back is said to", async () => {
  const { page } = await open(address());
  await page.evaluate(() => {
    AudioContext.prototype.resume = () => Promise.reject(new Error("Not allowed"));
    const { get } = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, "state") ?? {};
    Object.defineProperty(BaseAudioContext.prototype, "state", {
      configurable: true,
      get() {
        return get?.call(this) === "running" ? "interrupted" : get?.call(this);
      },
    });
  });
  await page.getByRole("button", { name: "Dive" }).click();
  await page.getByText("The browser is holding the sound back.").waitFor();
  await page.close();
}, 60_000);

test("a finished build sings from any folder", async () => {
  const built = await mkdtemp(join(tmpdir(), "shoalsong-"));
  const folder = "/some/folder/";
  await build({ build: { outDir: built, emptyOutDir: true }, logLevel: "error" });
  const host = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url);
      if (!pathname.startsWith(folder)) return new Response(null, { status: 404 });
      return new Response(Bun.file(join(built, pathname.slice(folder.length) || "index.html")));
    },
  });
  try {
    const { page, problems } = await open(`http://127.0.0.1:${host.port}${folder}`);
    await page.getByRole("button", { name: "Dive" }).click();
    await page.locator(".spot.lit").first().waitFor();
    expect(problems).toEqual([]);
    await page.close();
  } finally {
    await host.stop(true);
    await rm(built, { recursive: true });
  }
}, 60_000);

test("every pitched voice plays at the target pitch through the live mixer", async () => {
  const { page, problems } = await open(address());
  const results = await page.evaluate(async () => {
    const load = (path: string): Promise<unknown> => import(/* @vite-ignore */ path);
    const { createMixer } = (await load("/src/audio/mixer.ts")) as typeof import("../audio/mixer");
    const { loadSounds } = (await load("/src/audio/sounds.ts")) as typeof import("../audio/sounds");
    const { midi } = (await load("/src/song/pitch.ts")) as typeof import("../song/pitch");

    const sounds = await loadSounds();
    const sr = 48_000;
    const checks = [
      { id: "postling-voice", creature: "postling", pitch: "F4", cents: 0 },
      { id: "postling-la", creature: "postling", pitch: "E5", cents: 0 },
      { id: "umbrelline-chime", creature: "umbrelline", pitch: "D5", cents: 0 },
      { id: "mirrorwick-glass", creature: "mirrorwick", pitch: "A4", cents: -20 },
      { id: "mirrorwick-tap", creature: "mirrorwick", pitch: "G4", cents: 0 },
      { id: "moorling-pluck", creature: "moorling", pitch: "D3", cents: 0 },
      { id: "moorling-twang", creature: "moorling", pitch: "C3", cents: 0 },
      { id: "bellowsby-in", creature: "bellowsby", pitch: "D3", cents: 0 },
      { id: "bellowsby-out", creature: "bellowsby", pitch: "G3", cents: 0 },
      { id: "bellowsby-puff", creature: "bellowsby", pitch: "D4", cents: 0 },
    ] as const;

    const out: { id: string; targetHz: number; measuredHz: number; centsOff: number }[] = [];
    for (const item of checks) {
      const sound = sounds.get(item.id);
      if (!sound) throw new Error(`Missing sound ${item.id}`);
      const targetHz = 440 * 2 ** ((midi(item.pitch) - 69 + item.cents / 100) / 12);
      const ctx = new OfflineAudioContext(1, sr, sr);
      const mixer = createMixer(ctx);
      mixer.listenFrom("everything");
      mixer.play(
        {
          note: {
            creature: item.creature,
            sound: item.id,
            beat: 0,
            beats: 2,
            pitch: item.pitch,
            cents: item.cents,
            gain: 0.9,
          },
          start: 0.05,
          end: 0.9,
        },
        sound,
        "shore",
      );
      const samples = (await ctx.startRendering()).getChannelData(0);
      const start = Math.round(0.14 * sr);
      const window = Math.round(0.32 * sr);
      const minLag = Math.max(12, Math.floor((sr / targetHz) * 0.65));
      const maxLag = Math.min(Math.floor(window / 2), Math.ceil((sr / targetHz) * 1.45));
      let bestLag = minLag;
      let bestScore = -Infinity;
      const scores = new Map<number, number>();
      for (let lag = minLag; lag <= maxLag; lag++) {
        let dot = 0;
        let e1 = 0;
        let e2 = 0;
        for (let i = 0; i < window - lag; i++) {
          const a = samples[start + i] ?? 0;
          const b = samples[start + i + lag] ?? 0;
          dot += a * b;
          e1 += a * a;
          e2 += b * b;
        }
        const score = e1 > 0 && e2 > 0 ? dot / Math.sqrt(e1 * e2) : -1;
        scores.set(lag, score);
        if (score > bestScore) {
          bestScore = score;
          bestLag = lag;
        }
      }
      const prev = scores.get(bestLag - 1) ?? bestScore;
      const next = scores.get(bestLag + 1) ?? bestScore;
      const denom = prev - 2 * bestScore + next;
      const offset = denom !== 0 ? (0.5 * (prev - next)) / denom : 0;
      const measuredHz = sr / (bestLag + offset);
      const centsOff = Math.abs(1200 * Math.log2(measuredHz / targetHz));
      out.push({ id: item.id, targetHz, measuredHz, centsOff });
    }
    return out;
  });

  for (const row of results) {
    expect(
      row.centsOff,
      `${row.id}: ${row.measuredHz.toFixed(2)} Hz vs ${row.targetHz.toFixed(2)} Hz`,
    ).toBeLessThan(12);
  }
  expect(problems).toEqual([]);
  await page.close();
}, 60_000);

test("six creatures never clip, other depths are muffled, and no note clicks", async () => {
  const { page, problems } = await open(address());
  const measured = await page.evaluate(async () => {
    const load = (path: string): Promise<unknown> => import(/* @vite-ignore */ path);
    const { createMixer } = (await load("/src/audio/mixer.ts")) as typeof import("../audio/mixer");
    const { createPlayhead } = (await load(
      "/src/audio/schedule.ts",
    )) as typeof import("../audio/schedule");
    const { loadSounds } = (await load("/src/audio/sounds.ts")) as typeof import("../audio/sounds");
    const { arrange } = (await load("/src/song/arrange.ts")) as typeof import("../song/arrange");
    const { creatures, homes } = (await load(
      "/src/song/types.ts",
    )) as typeof import("../song/types");
    type Ear = import("../audio/mixer").Ear;
    type Creature = (typeof creatures)[number];

    const sounds = await loadSounds();
    const { songs } = (await load("/src/song/songs.ts")) as typeof import("../song/songs");
    const home = { shore: creatures.slice(0, 3), harbor: creatures.slice(3) };

    /** The real mixer into a silent buffer. `copies` plays every note that many times over. */
    async function render(
      who: readonly Creature[],
      ear: Ear,
      copies = 1,
      heard = creatures.slice(),
      songId = songs[0].id,
    ) {
      const song = arrange(home, songId);
      const loop = (song.loopBeats * 60) / song.bpm;
      const context = new OfflineAudioContext(1, 48000 * (loop + 2), 48000);
      const mixer = createMixer(context);
      mixer.listenFrom(ear);
      mixer.hear(new Set(heard));
      for (const cue of createPlayhead(0)(song, 0, loop)) {
        const sound = sounds.get(cue.note.sound);
        if (!sound) throw new Error(cue.note.sound);
        if (who.includes(cue.note.creature))
          for (let i = 0; i < copies; i++) mixer.play(cue, sound, homes[cue.note.creature]);
      }
      const samples = (await context.startRendering()).getChannelData(0);
      let peak = 0;
      let power = 0;
      for (const s of samples) {
        peak = Math.max(peak, Math.abs(s));
        power += s * s;
      }
      return { peak, loudness: Math.sqrt(power / samples.length) };
    }

    /** The biggest step between two samples when a flat, already loud sound starts and stops. */
    async function step(seconds: number) {
      const context = new OfflineAudioContext(1, 48000, 48000);
      const buffer = new AudioBuffer({ length: 12000, sampleRate: 48000 });
      buffer.getChannelData(0).fill(1);
      createMixer(context).play(
        {
          note: {
            creature: "postling",
            sound: "",
            beat: 0,
            beats: 1,
            pitch: null,
            cents: 0,
            gain: 1,
          },
          start: 0.1,
          end: 0.1 + seconds,
        },
        { buffer, root: undefined },
        "shore",
      );
      const samples = (await context.startRendering()).getChannelData(0);
      return samples.reduce((most, s, i) => Math.max(most, Math.abs(s - (samples[i - 1] ?? 0))), 0);
    }

    return {
      others: await Promise.all(
        songs
          .slice(1)
          .flatMap(({ id }) =>
            [1, 10].map((copies) => render(creatures, "everything", copies, creatures.slice(), id)),
          ),
      ),
      everything: await render(creatures, "everything"),
      shore: await render(creatures, "shore"),
      harbor: await render(creatures, "harbor"),
      tenfold: await render(creatures, "everything", 10),
      near: await render(["umbrelline"], "shore"),
      far: await render(["umbrelline"], "harbor"),
      muted: await render(["umbrelline"], "shore", 1, ["postling"]),
      cutShort: await step(0.1),
      runsOut: await step(0.8),
    };
  });
  process.stdout.write(`${JSON.stringify(measured, null, 1)}\n`);
  const { everything, shore, harbor, tenfold, others } = measured;
  expect(others.length).toBeGreaterThan(0);
  for (const mix of [everything, shore, harbor, tenfold, ...others]) {
    expect(mix.peak).toBeGreaterThan(0.1);
    expect(mix.peak).toBeLessThan(0.96);
  }
  expect(measured.far.loudness).toBeLessThan(measured.near.loudness / 2);
  expect(measured.far.loudness).toBeGreaterThan(measured.near.loudness / 50);
  expect(measured.muted.loudness).toBeLessThan(measured.near.loudness / 50);
  expect(measured.cutShort).toBeLessThan(0.01);
  expect(measured.runsOut).toBeLessThan(0.01);
  expect(problems).toEqual([]);
  await page.close();
}, 60_000);
