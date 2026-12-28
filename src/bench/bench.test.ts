import { expect, test } from "bun:test";
import { arrange } from "../song/arrange";
import { defaultSong, songs } from "../song/songs";
import { type CreatureId, creatures, type Depth, depths } from "../song/types";
import { atHome, fromHash, shuffle, spotsPerDepth, swap, toHash } from "./spots";
import { describePairs, nameOf } from "./words";

test("a link brings back the same arrangement and song", () => {
  const spots = swap(atHome, 0, 7);
  expect(spots[7]).toBe("postling");
  expect(spots[0]).toBeNull();
  expect(fromHash(toHash(spots))).toEqual({ spots, songId: defaultSong.id });
  expect(fromHash(toHash(spots, "saltglass-reel"))).toEqual({
    spots,
    songId: "saltglass-reel",
  });
  // Legacy links without `song=` default to First Light.
  const withoutSong = toHash(spots).replace(`song=${defaultSong.id}&`, "");
  expect(fromHash(withoutSong)).toEqual({ spots, songId: defaultSong.id });
});

test("a broken link is refused, not half used", () => {
  const good = toHash(atHome);
  for (const bad of [
    "",
    "#",
    good.replace("song=original", "song=unknown"),
    good.replace("moorling", "postling"),
    good.replace("moorling", "kraken"),
    good.replace("moorling", "-"),
    good.replace(".-&", "&"),
    good.split("&").slice(0, 2).join("&"),
  ])
    expect(fromHash(bad)).toBeNull();
});

test("a shuffle keeps everyone and leaves one empty spot in each row", () => {
  let seed = 1;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const spots = shuffle(random);
    expect(spots.filter((c) => c !== null).sort()).toEqual([...creatures].sort());
    expect(spots).toHaveLength(2 * spotsPerDepth);
    for (const row of [spots.slice(0, spotsPerDepth), spots.slice(spotsPerDepth)])
      expect(row.filter((c) => c === null)).toHaveLength(1);
    seen.add(toHash(spots));
  }
  expect(seen.size).toBeGreaterThan(150);
});

type Row = (CreatureId | null)[];
const rowsAt = (depth: Depth, row: Row) => ({ shore: [], harbor: [], [depth]: row });
/** What each neighbor does because of the other: every pair and row of three, depth and song. */
const cases = songs.flatMap((song) =>
  depths.flatMap((depth) =>
    creatures.flatMap((a) =>
      creatures.flatMap((b) =>
        [null, ...creatures].flatMap((c) => {
          const row: Row = [a, b, c];
          if (new Set(row).size < 3) return [];
          return describePairs(rowsAt(depth, row), song.id).flatMap(({ left, right, words }) =>
            [[left, right] as const, [right, left] as const].map(([who, cause]) => {
              const said =
                words.split(". ").find((part) => part.startsWith(`${nameOf(who)} `)) ?? "";
              const apart = row.flatMap((id) => (id === left ? [id, null] : [id]));
              return { song, depth, row, who, cause, apart, said };
            }),
          );
        }),
      ),
    ),
  ),
);
const sung = (songId: string, depth: Depth, row: Row, who: CreatureId) =>
  arrange(rowsAt(depth, row), songId).notes.filter(({ creature }) => creature === who);

test("a neighbor is named exactly when moving it away would change the notes", () => {
  const written = (...of: Parameters<typeof sung>) =>
    sung(...of)
      .map(({ sound, beat, beats, pitch, gain }) => `${sound} ${beat} ${beats} ${pitch} ${gain}`)
      .sort()
      .join();
  expect(cases).toHaveLength(1080 * songs.length);
  for (const { song, depth, row, who, apart, said } of cases)
    expect([song.id, depth, row, who, Boolean(said)]).toEqual([
      song.id,
      depth,
      row,
      who,
      written(song.id, depth, row, who) !== written(song.id, depth, apart, who),
    ]);
});

test("every phrase agrees with the song rules, and nothing is left vague", () => {
  // The rules as written in docs/song-rules.md, independent of how words.ts infers them.
  const isLoud = (id?: CreatureId | null) => id === "umbrelline" || id === "bellowsby";
  for (const { song, depth, row, who, cause, said } of cases) {
    const at = row.indexOf(who);
    const beside = [row[at - 1], row[at + 1]].filter((id) => id != null);
    const other = beside.find((id) => id !== cause);
    // Bellowsby breathes in and out over each chord. Notes that all fall on one moment of that
    // breath are softer by the same amount, so nothing swells.
    const breath = new Set(
      sung(song.id, depth, row, who).map(({ beat }) => {
        const chord = song.score.chords.findLast((c) => c.beat <= beat);
        const half = (chord?.beats ?? 0) / 2;
        return Math.abs(beat - (chord?.beat ?? 0) - half) / half;
      }),
    );
    const due = {
      "answers in": cause === "postling",
      "louder and softer": cause === "bellowsby" && breath.size > 1,
      "more softly": cause === "bellowsby" && breath.size === 1,
      echoes: who === "mirrorwick" && beside[0] === cause,
      "twice as fast":
        who === "clatterkin" && isLoud(cause) && !isLoud(other) && other !== "moorling",
    };
    for (const [phrase, is] of Object.entries(due))
      expect([song.id, depth, row, who, cause, phrase, said.includes(phrase)]).toEqual([
        song.id,
        depth,
        row,
        who,
        cause,
        phrase,
        is,
      ]);
    if (said.includes("beats")) expect(cause).toBe("moorling");
    if (said.includes("longer")) expect(cause).toBe("umbrelline");
    expect(said).not.toMatch(/adds notes|changes some|cuts notes/);
  }
});

test("the same pair is told by what it does in each song", () => {
  const says = (row: Row, pair = 0) =>
    ["original", "saltglass-reel"].map(
      (id) => describePairs(rowsAt("shore", row), id)[pair]?.words,
    );
  expect(says(["postling", "moorling"])).toEqual([
    "Postling plays only on Moorling's beats. Moorling answers in Postling's pauses.",
    "Postling plays less, and only on Moorling's beats. Moorling answers in Postling's pauses.",
  ]);
  expect(says(["umbrelline", "bellowsby"])).toEqual([
    "Umbrelline gets louder and softer.",
    "Umbrelline gets louder and softer. Bellowsby holds notes longer.",
  ]);
  expect(says(["mirrorwick", "umbrelline", "bellowsby"])).toEqual(
    says(["mirrorwick", "umbrelline"]),
  );
  // Two taps land on one beat here, and only the shorter one changes.
  expect(says(["moorling", "clatterkin", "mirrorwick", "umbrelline"], 2)).toEqual([
    "Mirrorwick holds notes longer.",
    "Mirrorwick holds notes longer.",
  ]);
});

test("edge-case rows with stacked neighbor effects", () => {
  const says = (depth: Depth, row: Row, first: number) =>
    describePairs(rowsAt(depth, row))[first]?.words;
  for (const depth of depths) {
    expect(says(depth, ["postling", "clatterkin", "umbrelline"], 1)).toBe(
      "Clatterkin plays twice as fast.",
    );
    expect(says(depth, ["bellowsby", "clatterkin", "postling"], 0)).toBe(
      "Clatterkin plays twice as fast and gets louder and softer.",
    );
    expect(says(depth, ["moorling", "mirrorwick", "postling"], 0)).toBe(
      "Mirrorwick echoes Moorling one beat late and plays the rest on Moorling's beats.",
    );
    expect(says(depth, ["bellowsby", "mirrorwick"], 0)).toBe(
      "Mirrorwick echoes Bellowsby one beat late and gets louder and softer.",
    );
    expect(says(depth, ["clatterkin", "mirrorwick", "moorling"], 1)).toBe(
      "Neither changes the other.",
    );
  }
});

test("pairs are listed for touching spots only", () => {
  const pairs = describePairs({ shore: ["postling", null, "umbrelline", "moorling"], harbor: [] });
  expect(pairs.map(({ left, right }) => [left, right])).toEqual([["umbrelline", "moorling"]]);
});
