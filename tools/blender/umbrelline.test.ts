import { expect, test } from "bun:test";
import { join } from "node:path";
import { type Glb, jump, type Pose, readGlb } from "./glb";

const path = join(import.meta.dir, "../../content/creatures/umbrelline/umbrelline.glb");
const file = new Uint8Array(await Bun.file(path).arrayBuffer());

const BEATS_PER_SECOND = 80 / 60;
const PARTS = ["cloth", "ribs", "tip", "pole", "handle", "runner", "body", "eyes", "umbrelline"];
const MATERIALS = ["body", "cloth", "eyes", "metal", "wood"];
const CLIPS = { open: 4, close: 4, rest: 8, listen: 4 };

interface Raw {
  animations: { name: string; samplers: { input: number }[] }[];
  accessors: { bufferView?: number; byteOffset?: number }[];
  bufferViews: { byteOffset?: number; byteLength: number }[];
}

/** The model's own JSON, and where its binary data starts. */
function opened(glb: Uint8Array): { doc: Raw; binary: number } {
  const length = new DataView(glb.buffer).getUint32(12, true);
  return {
    doc: JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + length))),
    binary: 20 + length + 8,
  };
}

/** The model with its JSON changed, padded so that every length still adds up. */
function edited(change: (doc: Raw) => void): Uint8Array {
  const { doc, binary } = opened(file);
  change(doc);
  const text = new TextEncoder().encode(JSON.stringify(doc));
  const json = new Uint8Array(Math.ceil(text.length / 4) * 4).fill(0x20);
  json.set(text);
  const glb = new Uint8Array(20 + json.length + file.length - (binary - 8));
  glb.set(file.subarray(0, 20));
  glb.set(json, 20);
  glb.set(file.subarray(binary - 8), 20 + json.length);
  const view = new DataView(glb.buffer);
  view.setUint32(8, glb.length, true);
  view.setUint32(12, json.length, true);
  return glb;
}

/** Everything wrong with a model, in words. */
function problems(glb: Glb): string[] {
  const found: string[] = [];
  if (glb.triangles > 10_000) found.push(`${glb.triangles} triangles, over 10000`);
  if (glb.triangles < 1_000) found.push(`only ${glb.triangles} triangles`);
  if (glb.images.length !== 1) found.push(`${glb.images.length} textures, not 1`);
  for (const { width, height } of glb.images)
    if (width !== 1024 || height !== 1024) found.push(`the texture is ${width} by ${height}`);
  if (glb.parts.toSorted().join() !== PARTS.toSorted().join())
    found.push(`parts are ${glb.parts.toSorted().join(", ")}`);
  if (glb.materials.toSorted().join() !== MATERIALS.join())
    found.push(`materials are ${glb.materials.toSorted().join(", ")}`);
  if ([...glb.clips.keys()].toSorted().join() !== Object.keys(CLIPS).toSorted().join())
    found.push(`clips are ${[...glb.clips.keys()].join(", ")}`);
  for (const [name, beats] of Object.entries(CLIPS)) {
    const seconds = glb.clips.get(name)?.seconds ?? 0;
    if (Math.abs(seconds * BEATS_PER_SECOND - beats) > 0.001)
      found.push(`${name} lasts ${(seconds * BEATS_PER_SECOND).toFixed(2)} beats, not ${beats}`);
  }
  // open ends where close starts, and every other end is the same closed pose.
  const joins = [
    ["open", "end", "close", "start"],
    ["close", "end", "open", "start"],
    ["close", "end", "rest", "start"],
    ["rest", "end", "rest", "start"],
    ["rest", "end", "listen", "start"],
    ["listen", "end", "rest", "start"],
  ] as const;
  for (const [from, end, to, start] of joins) {
    const a = glb.clips.get(from)?.[end];
    const b = glb.clips.get(to)?.[start];
    const gap = a && b ? jump(a, b) : "a clip is missing";
    if (gap) found.push(`${from} to ${to}: ${gap}`);
  }
  const rest = glb.clips.get("rest")?.start;
  const unclosed = rest ? jump(glb.still, rest) : "a clip is missing";
  if (unclosed) found.push(`without a clip she isn't closed: ${unclosed}`);
  // A clip that never moves the cloth would join perfectly too.
  const { open } = Object.fromEntries(glb.clips);
  const cloth = (pose?: Pose): Pose => new Map([["cloth", pose?.get("cloth weights") ?? []]]);
  if (!jump(cloth(open?.start), cloth(open?.end), 0.9)) found.push("open doesn't open");
  return found;
}

test("Umbrelline keeps to her budget, names and beats, and her clips join", () => {
  expect(problems(readGlb(file))).toEqual([]);
});

test("each rule catches a model that breaks it", () => {
  const wrong = (change: (glb: Glb) => void) => {
    const glb = readGlb(file);
    change(glb);
    return problems(glb).join("\n");
  };
  const clip = (glb: Glb, name: string) => {
    const found = glb.clips.get(name);
    if (!found) throw new Error(`No clip called ${name}`);
    return found;
  };
  expect(wrong((g) => (g.triangles = 10_001))).toContain("over 10000");
  expect(wrong((g) => (g.triangles = 0))).toContain("only 0 triangles");
  expect(wrong((g) => g.images.push({ width: 1024, height: 1024 }))).toContain("2 textures");
  expect(wrong((g) => (g.images = [{ width: 2048, height: 1024 }]))).toContain("2048 by 1024");
  expect(wrong((g) => g.parts.push("Cylinder.003"))).toContain("parts are");
  expect(wrong((g) => g.materials.push("Material"))).toContain("materials are");
  expect(wrong((g) => g.clips.delete("listen"))).toContain("clips are");
  expect(wrong((g) => (clip(g, "rest").seconds = 5))).toContain("rest lasts 6.67 beats");
  expect(wrong((g) => (clip(g, "close").end = clip(g, "close").start))).toContain("jumps by");
  expect(wrong((g) => (g.still = clip(g, "open").end))).toContain("isn't closed");
  const still = (g: Glb) =>
    clip(g, "open").end.set("cloth weights", clip(g, "open").start.get("cloth weights") ?? []);
  expect(wrong(still)).toContain("doesn't open");
});

test("a changed model is padded by bytes, whatever its names hold", () => {
  const renamed = edited((doc) => {
    for (const animation of doc.animations) animation.name += " é";
  });
  expect([...readGlb(renamed).clips.keys()].toSorted()).toEqual(
    Object.keys(CLIPS)
      .map((name) => `${name} é`)
      .toSorted(),
  );
});

test("a chunk or a movement that reads past its own data is refused", () => {
  const long = file.slice();
  const view = new DataView(long.buffer);
  const binary = 20 + view.getUint32(12, true);
  view.setUint32(binary, view.getUint32(binary, true) + 100, true);
  expect(() => readGlb(long)).toThrow("past the end");

  const json = edited((doc) => {
    const input = doc.animations[0]?.samplers[0]?.input ?? 0;
    const data = doc.bufferViews[doc.accessors[input]?.bufferView ?? 0];
    if (data) data.byteLength = 4;
  });
  expect(() => readGlb(json)).toThrow();
});

test("a movement that starts late is refused", () => {
  const late = file.slice();
  const { doc, binary } = opened(file);
  const listen = doc.animations.find(({ name }) => name === "listen");
  const input = doc.accessors[listen?.samplers[0]?.input ?? -1];
  const data = doc.bufferViews[input?.bufferView ?? -1];
  if (!input || !data) throw new Error("listen has no times");
  const first = binary + (data.byteOffset ?? 0) + (input.byteOffset ?? 0);
  new DataView(late.buffer).setFloat32(first, 0.01, true);
  expect(() => readGlb(late)).toThrow("doesn't start at once");
});

test("a broken download is refused", () => {
  expect(() => readGlb(file.slice(0, -100))).toThrow("cut short");
  expect(() => readGlb(new TextEncoder().encode("<html>nothing here</html>"))).toThrow("Not a GLB");
});
