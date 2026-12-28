import content from "../../content/game/objects.json";
import type { CreatureId, Depth } from "../song/types";

export const startingCreatures = ["postling", "umbrelline"] as const;
export const spotsPerDepth = 4;

export interface SilentObject {
  readonly creature: CreatureId;
  readonly depth: Depth;
  readonly pair: { readonly left: CreatureId; readonly right: CreatureId };
  readonly foundAfter: CreatureId | null;
}

// The record gate validates every field before this data ships.
export const objects = content.objects as readonly SilentObject[];

export function depthIsOpen(
  depth: Depth,
  awake: readonly CreatureId[],
  records: readonly SilentObject[] = objects,
): boolean {
  switch (depth) {
    case "shore":
      return true;
    case "harbor":
      return records.every((object) => object.depth !== "shore" || awake.includes(object.creature));
  }
}

export function objectIsAvailable(
  object: SilentObject,
  awake: readonly CreatureId[],
  records: readonly SilentObject[] = objects,
): boolean {
  return (
    !awake.includes(object.creature) &&
    depthIsOpen(object.depth, awake, records) &&
    (object.foundAfter === null || awake.includes(object.foundAfter))
  );
}
