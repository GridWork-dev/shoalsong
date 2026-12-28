import { z } from "zod";

/** Only the parts of a glTF file the creature checks read. */
const index = z.number().int().min(0);
const document = z.object({
  nodes: z.array(
    z.object({
      name: z.string(),
      mesh: index.optional(),
      translation: z.array(z.number()).optional(),
      rotation: z.array(z.number()).optional(),
      scale: z.array(z.number()).optional(),
    }),
  ),
  meshes: z.array(
    z.object({
      primitives: z.array(
        z.object({
          indices: index,
          mode: z.literal(4).default(4),
          targets: z.array(z.unknown()).default([]),
        }),
      ),
      weights: z.array(z.number()).optional(),
    }),
  ),
  materials: z.array(z.object({ name: z.string() })),
  images: z.array(z.object({ bufferView: index, mimeType: z.string() })),
  animations: z.array(
    z.object({
      name: z.string(),
      channels: z.array(
        z.object({
          sampler: index,
          target: z.object({
            node: index,
            path: z.enum(["translation", "rotation", "scale", "weights"]),
          }),
        }),
      ),
      samplers: z.array(z.object({ input: index, output: index })),
    }),
  ),
  accessors: z.array(
    z.object({
      bufferView: index.optional(),
      byteOffset: z.number().default(0),
      componentType: z.number(),
      count: z.number(),
      type: z.enum(["SCALAR", "VEC2", "VEC3", "VEC4", "MAT4"]),
    }),
  ),
  bufferViews: z.array(z.object({ byteOffset: z.number().default(0), byteLength: z.number() })),
});
type Document = z.infer<typeof document>;

/** Every moving value of one clip at its first or last moment, by "node path". */
export type Pose = Map<string, number[]>;
export type Glb = {
  bytes: number;
  triangles: number;
  parts: string[];
  materials: string[];
  images: { width: number; height: number }[];
  /** The pose while no clip plays. */
  still: Pose;
  clips: Map<string, { seconds: number; start: Pose; end: Pose }>;
};

const MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BINARY_CHUNK = 0x004e4942;
const FLOAT = 5126;

function at<T>(list: T[], i: number, what: string): T {
  const found = list[i];
  if (found === undefined) throw new Error(`The file points at a missing ${what} ${i}`);
  return found;
}

function chunks(file: Uint8Array): { json: unknown; binary: Uint8Array } {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (file.length < 20 || view.getUint32(0, true) !== MAGIC) throw new Error("Not a GLB file");
  if (view.getUint32(8, true) !== file.length) throw new Error("The GLB is cut short");
  let json: unknown;
  let binary = new Uint8Array();
  for (let offset = 12; offset < file.length; ) {
    if (offset + 8 > file.length) throw new Error("A chunk runs past the end of the GLB");
    const length = view.getUint32(offset, true);
    if (offset + 8 + length > file.length) throw new Error("A chunk runs past the end of the GLB");
    const data = file.subarray(offset + 8, offset + 8 + length);
    const type = view.getUint32(offset + 4, true);
    if (type === JSON_CHUNK) json = JSON.parse(new TextDecoder().decode(data));
    if (type === BINARY_CHUNK) binary = new Uint8Array(data);
    offset += 8 + length;
  }
  return { json, binary };
}

/** Width and height from the header of a PNG or JPEG. */
function imageSize(data: Uint8Array): { width: number; height: number } {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (view.getUint32(0) === 0x89504e47)
    return { width: view.getUint32(16), height: view.getUint32(20) };
  for (let i = 2; i + 9 < data.length; i += 2 + view.getUint16(i + 2)) {
    const marker = view.getUint16(i);
    // The frame headers are C0 to CF, without the tables C4, C8 and CC.
    if (marker >= 0xffc0 && marker <= 0xffcf && ![0xffc4, 0xffc8, 0xffcc].includes(marker))
      return { width: view.getUint16(i + 7), height: view.getUint16(i + 5) };
  }
  throw new Error("Unknown image format");
}

export function readGlb(file: Uint8Array): Glb {
  const { json, binary } = chunks(file);
  const doc = document.parse(json);
  const slice = (i: number) => {
    const { byteOffset, byteLength } = at(doc.bufferViews, i, "buffer view");
    return binary.subarray(byteOffset, byteOffset + byteLength);
  };
  const floats = (i: number): number[] => {
    const { bufferView, byteOffset, componentType, count, type } = at(doc.accessors, i, "accessor");
    if (componentType !== FLOAT || bufferView === undefined)
      throw new Error(`Accessor ${i} is not plain floats`);
    const data = slice(bufferView);
    const view = new DataView(
      data.buffer,
      data.byteOffset + byteOffset,
      data.byteLength - byteOffset,
    );
    const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
    return Array.from({ length: count * size }, (_, n) => view.getFloat32(n * 4, true));
  };

  let triangles = 0;
  for (const node of doc.nodes)
    if (node.mesh !== undefined)
      for (const primitive of at(doc.meshes, node.mesh, "mesh").primitives)
        triangles += at(doc.accessors, primitive.indices, "accessor").count / 3;

  const moving = new Set(
    doc.animations.flatMap((a) => a.channels.map((c) => `${c.target.node} ${c.target.path}`)),
  );
  const still = restingPose(doc, moving);
  const clips: Glb["clips"] = new Map();
  for (const { name, channels, samplers } of doc.animations) {
    if (clips.has(name)) throw new Error(`Two clips are called ${name}`);
    const start = new Map(still);
    const end = new Map(start);
    let seconds = 0;
    for (const { sampler, target } of channels) {
      const { input, output } = at(samplers, sampler, "sampler");
      const times = floats(input);
      const values = floats(output);
      if (times[0] !== 0) throw new Error(`${name} doesn't start at once`);
      const size = values.length / times.length;
      const key = `${at(doc.nodes, target.node, "node").name} ${target.path}`;
      start.set(key, values.slice(0, size));
      end.set(key, values.slice(-size));
      seconds = Math.max(seconds, times.at(-1) ?? 0);
    }
    clips.set(name, { seconds, start, end });
  }
  return {
    bytes: file.length,
    triangles,
    parts: doc.nodes.map((n) => n.name),
    materials: doc.materials.map((m) => m.name),
    images: doc.images.map((i) => imageSize(slice(i.bufferView))),
    still,
    clips,
  };
}

/** What a clip leaves alone keeps the value stored in the file. */
function restingPose(doc: Document, moving: Set<string>): Pose {
  const pose: Pose = new Map();
  doc.nodes.forEach((node, i) => {
    const mesh = node.mesh === undefined ? undefined : at(doc.meshes, node.mesh, "mesh");
    const values = {
      translation: node.translation ?? [0, 0, 0],
      rotation: node.rotation ?? [0, 0, 0, 1],
      scale: node.scale ?? [1, 1, 1],
      weights: mesh?.weights ?? mesh?.primitives[0]?.targets.map(() => 0) ?? [],
    };
    for (const [path, value] of Object.entries(values))
      if (moving.has(`${i} ${path}`)) pose.set(`${node.name} ${path}`, value);
  });
  return pose;
}

/** The value that differs most between two poses, or null when they join. */
export function jump(a: Pose, b: Pose, limit = 1e-3): string | null {
  let worst: string | null = null;
  let size = limit;
  for (const [key, from] of a) {
    const to = b.get(key) ?? [];
    from.forEach((value, i) => {
      const gap = Math.abs(value - (to[i] ?? Number.POSITIVE_INFINITY));
      if (gap > size) {
        size = gap;
        worst = `${key} jumps by ${gap.toFixed(3)}`;
      }
    });
  }
  return worst;
}
