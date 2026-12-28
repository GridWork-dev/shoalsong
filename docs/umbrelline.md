# Umbrelline 3D model

Umbrelline is the only creature built in 3D so far. The exported model lives at [content/creatures/umbrelline/umbrelline.glb](../content/creatures/umbrelline/umbrelline.glb) and is generated procedurally—mesh, animation clips, and 1024×1024 painted JPEG texture—by [tools/blender/umbrelline.py](../tools/blender/umbrelline.py).

![Umbrelline 3D model rendered in open and closed poses](media/umbrelline-model.png)

## Origin and provenance

The geometry and painted texture in `umbrelline.glb` are produced purely in code by [tools/blender/umbrelline.py](../tools/blender/umbrelline.py) without loading external images. That script was authored to follow AI-generated reference drawings (created with OpenAI and Google image tools during concept exploration), which established the silhouette, stitched patches, canopy tear, hooked handle, eyes, and sea-glass color. Those AI reference drawings are not included in this repository.

## Budget and structure

- **Geometry:** 9,532 triangles (under a 10,000-triangle budget), 8 named parts under root node `umbrelline` (`cloth`, `ribs`, `tip`, `pole`, `runner`, `handle`, `body`, `eyes`), 5 materials (`body`, `cloth`, `eyes`, `metal`, `wood`).
- **Texture:** 1 embedded 1024×1024 JPEG texture painted by the generator script.
- **Scale and orientation:** Y up, facing `+Z`, 1 unit = 1 meter, origin at the middle of the pole (0.80 m tall, 0.67 m wide open, 0.19 m wide closed).
- **Glow hook:** `body` has its own translucent material with no baked emission so a future renderer can drive glow from the live audio state.

## Animation clips

Clips are timed to 80 bpm (0.75 seconds per beat):

| Clip     | Beats | Cycle            | Description                                                        |
| -------- | ----- | ---------------- | ------------------------------------------------------------------ |
| `open`   | 4     | Closed to open   | Five rhythmic pushes matching the chime hits, then opens and sways |
| `close`  | 4     | Open to closed   | Folds over two beats, squeezes eyes shut, and settles              |
| `rest`   | 8     | Closed to closed | Slow idle drift, two breaths, and a blink                          |
| `listen` | 4     | Closed to closed | Lifts hem and looks to either side                                 |

## Rebuilding and checking

Without Blender installed, the Bun test suite inspects the binary GLB directly for triangle budget, texture size, part/material names, beat durations, seamless clip joins, and malformed-file handling:

```sh
bun test ./tools/blender/umbrelline.test.ts
```

With Blender 5.3 installed, you can rebuild the GLB from scratch, check for part intersections or cloth self-intersections across every clip, and render preview sheets into `captures/umbrelline/`:

```sh
blender --background --factory-startup --python tools/blender/umbrelline.py
blender --background --factory-startup --python-exit-code 1 --python tools/blender/umbrelline_preview.py -- check
blender --background --factory-startup --python-exit-code 1 --python tools/blender/umbrelline_preview.py -- sheets
```

Note: Blender's glTF exporter writes JPEG comment/profile markers and `meshes[].extras.targetNames` into a rebuilt `.glb`, so a fresh rebuild will have a different SHA-256 than the metadata-stripped copy recorded in [ASSETS.json](../ASSETS.json).
