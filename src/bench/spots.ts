import { defaultSong, songs } from "../song/songs";
import { type Arrangement, type CreatureId, creatures, depths, homes } from "../song/types";

/** One more than the three who live there, so there is always room to stand apart. */
export const spotsPerDepth = 4;

/** Every spot on the page in reading order: the shore row, then the harbor row. */
export type Spots = readonly (CreatureId | null)[];

export interface LinkState {
  spots: Spots;
  songId: string;
}

export const toArrangement = (spots: Spots): Arrangement => ({
  shore: spots.slice(0, spotsPerDepth),
  harbor: spots.slice(spotsPerDepth),
});

const row = (residents: readonly CreatureId[]): Spots =>
  Array.from({ length: spotsPerDepth }, (_, i) => residents[i] ?? null);

/** Everyone at home. */
export const atHome: Spots = depths.flatMap((depth) =>
  row(creatures.filter((creature) => homes[creature] === depth)),
);

export function swap(spots: Spots, a: number, b: number): Spots {
  const next = [...spots];
  next[a] = spots[b] ?? null;
  next[b] = spots[a] ?? null;
  return next;
}

/** A new order with one empty spot in each row. `random` gives numbers from 0 up to 1. */
export function shuffle(random: () => number): Spots {
  const mix = <T>(items: readonly T[]) =>
    items
      .map((item) => ({ item, key: random() }))
      .sort((a, b) => a.key - b.key)
      .map(({ item }) => item);
  const order = mix(creatures);
  return [...mix(row(order.slice(0, 3))), ...mix(row(order.slice(3)))];
}

/** "#song=original&shore=postling.umbrelline.mirrorwick.-&harbor=moorling.clatterkin.bellowsby.-" */
export function toHash(spots: Spots, songId = defaultSong.id): string {
  const arrangement = toArrangement(spots);
  const rows = depths.map((d) => `${d}=${arrangement[d].map((c) => c ?? "-").join(".")}`);
  return `#song=${songId}&${rows.join("&")}`;
}

/** Null unless the link names a known song (or omits it), every spot, and every creature once. */
export function fromHash(hash: string): LinkState | null {
  const params = new URLSearchParams(hash.slice(1));
  const rawSong = params.get("song");
  const songId = rawSong === null ? defaultSong.id : rawSong;
  if (!songs.some((choice) => choice.id === songId)) return null;
  const names = depths.flatMap((depth) => {
    const row = params.get(depth)?.split(".") ?? [];
    return row.length === spotsPerDepth ? row : [];
  });
  const spots = names.map((name) => creatures.find((creature) => creature === name) ?? null);
  const whole =
    names.length === depths.length * spotsPerDepth &&
    names.every((name, i) => name === "-" || spots[i]) &&
    creatures.every((creature) => spots.filter((c) => c === creature).length === 1);
  return whole ? { spots, songId } : null;
}
