# Headless game rules

The folder [src/game/](../src/game) implements a pure, headless state machine and save format for the planned progression loop. It has unit tests ([src/game/game.test.ts](../src/game/game.test.ts)) and record validation ([tools/records.ts](../tools/records.ts)), but no interactive 3D world or game screen is wired up to it yet.

## How the implemented state machine works

- **Starting state:** `postling` and `umbrelline` start awake on the shore. Four silent objects wait to be woken: `mirrorwick` on the shore, then `moorling`, `clatterkin`, and `bellowsby` one by one in the harbor ([content/game/objects.json](../content/game/objects.json)).
- **Listening for a clue:** Calling `applyAction(state, { type: "listen", object })` returns the first bar (beats `< 4`) of that object's target duet arranged in its home depth.
- **Waking with a duet:** Calling `applyAction(state, { type: "duet", object, singers })` tests a pair of housed, awake creatures (in either order). A wrong pair costs nothing and reports which singer, if either, belongs to the target pair. The matching pair wakes the object; waking all shore objects opens the harbor.
- **Giving creatures a home:** Newly woken creatures wait until placed in an empty spot in an open depth via `{ type: "place", creature, spot }`. Housed creatures can move to empty spots or swap places freely across open depths. Placing the last creature marks the game finished while letting players keep rearranging.
- **Saves:** [src/game/save.ts](../src/game/save.ts) serializes and validates version-1 JSON snapshots (capped at 4,096 characters and 15 unique attempts per object), rejecting malformed or unreachable states.

## Planned direction left unbuilt

Before development was paused, the design shifted toward waking silent objects by physically moving the target pair next to each other in a row rather than picking two singers from a duet menu. That update was not yet carried into `src/game/`.
