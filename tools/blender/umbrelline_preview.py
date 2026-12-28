"""Load the exported Umbrelline into an empty scene, look for parts that touch, and render previews.

  Blender --background --factory-startup --python-exit-code 1 \\
    --python tools/blender/umbrelline_preview.py -- check|sheets [model.glb] [output folder]

`check` prints what is in the file and steps through every clip. It fails if two parts meet, the
cloth crosses itself or a part is inside out.
`sheets` writes the five views, eight steps from closed to open, the clips and the tiny dark view.
A fourth argument picks some of them: views,steps,closed,below,large,clips,tiny.
"""

import json
import sys
import tempfile
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[2]
ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
MODE = ARGS[0] if ARGS else "check"
if MODE not in ("check", "sheets"):
    sys.exit(f"Unknown mode {MODE}. Use check or sheets.")
MODEL = Path(ARGS[1]) if len(ARGS) > 1 else ROOT / "content/creatures/umbrelline/umbrelline.glb"
SHEETS = ("views", "steps", "closed", "below", "large", "clips", "tiny")
FOLDER = Path(ARGS[2]) if len(ARGS) > 2 else ROOT / "captures/umbrelline"

# Every pair that must stay apart. Fixed joints are left out: eyes in the body, pole in the handle and cap, cloth
# under the cap.
APART = [
    ("cloth", "ribs"), ("cloth", "body"), ("cloth", "eyes"), ("cloth", "pole"), ("cloth", "runner"), ("cloth", "handle"),
    ("ribs", "body"), ("ribs", "eyes"), ("ribs", "pole"), ("ribs", "runner"), ("ribs", "handle"), ("ribs", "tip"),
    ("body", "pole"), ("body", "runner"), ("body", "handle"), ("runner", "pole"), ("runner", "handle"),
]  # fmt: skip


def load():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(MODEL))
    things = {o.name: o for o in bpy.data.objects}
    clips = {a.name: a for a in bpy.data.actions}
    return things, clips


def owners():
    for thing in bpy.data.objects:
        yield thing
        if thing.type == "MESH" and thing.data.shape_keys:
            yield thing.data.shape_keys


def play(clip, beat, beats_per_minute=80):
    """Put the whole creature on one beat of one clip."""
    for owner in owners():
        data = owner.animation_data
        if not data:
            continue
        data.action = None
        for track in data.nla_tracks:
            track.is_solo = False
            track.mute = not any(strip.action and strip.action.name == clip for strip in track.strips)
    frame = beat * 60 / beats_per_minute * bpy.context.scene.render.fps
    bpy.context.scene.frame_set(int(frame), subframe=frame % 1)
    bpy.context.view_layer.update()


def triangles(thing):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    seen = thing.evaluated_get(depsgraph)
    mesh = seen.to_mesh()
    mesh.calc_loop_triangles()
    points = [seen.matrix_world @ v.co for v in mesh.vertices]
    # The file splits vertices along seams, so weld them by position to know which faces are neighbors.
    welded = {}
    ids = [welded.setdefault(tuple(round(c, 6) for c in p), len(welded)) for p in points]
    faces = [tuple(t.vertices) for t in mesh.loop_triangles]
    # Patches and stitches use the top quarter of the texture. They are pressed into the cloth on purpose.
    uv = mesh.uv_layers[0].uv
    sewn = [thing.name == "cloth" and uv[t.loops[0]].vector.y > 0.74 for t in mesh.loop_triangles]
    seen.to_mesh_clear()
    return points, faces, ids, sewn


def volume(thing):
    """Less than nothing when the faces of a part look inward."""
    points, faces, *_ = triangles(thing)
    return sum(points[a].dot(points[b].cross(points[c])) for a, b, c in faces) / 6


def check(things, clips):
    meshes = [o for o in things.values() if o.type == "MESH"]
    corners = [Vector(c) for o in meshes for c in o.bound_box]
    print(
        "FILE",
        json.dumps(
            {
                "triangles": {o.name: len(triangles(o)[1]) for o in meshes},
                "images": [(i.name, *i.size) for i in bpy.data.images if i.size[0]],
                "materials": sorted(m.name for m in bpy.data.materials),
                "clips": {n: list(a.frame_range) for n, a in clips.items()},
                "bounds": [[round(f(c[i] for c in corners), 3) for i in range(3)] for f in (min, max)],
            }
        ),
    )
    inside_out = [o.name for o in meshes if volume(o) <= 0]
    print("INSIDE OUT", inside_out or "none")
    bad = {}
    worst_self = (0, "")
    for clip, action in clips.items():
        last = action.frame_range[1] / bpy.context.scene.render.fps * 80 / 60
        for beat in np.arange(0, last + 0.01, 0.125 if clip in ("open", "close") else 0.25):
            play(clip, beat)
            shapes = {o.name: triangles(o) for o in meshes}
            trees = {n: BVHTree.FromPolygons(p, f, all_triangles=True) for n, (p, f, *_) in shapes.items()}
            for a, b in APART:
                hits = len(trees[a].overlap(trees[b]))
                if hits:
                    bad.setdefault(f"{clip}: {a} and {b}", []).append((float(beat), hits))
            _, faces, ids, sewn = shapes["cloth"]
            welded = [{ids[i] for i in f} for f in faces]
            pairs = trees["cloth"].overlap(trees["cloth"])
            crossing = sum(a < b and not (sewn[a] or sewn[b] or welded[a] & welded[b]) for a, b in pairs)
            worst_self = max(worst_self, (crossing, f"{clip} beat {beat}"))
            if "-v" in ARGS:
                print(clip, beat, "cloth crossings", crossing)
    for pair, where in bad.items():
        print("TOUCHING", pair, where)
    print("CLOTH AGAINST ITSELF, most crossing triangle pairs:", *worst_self)
    print("PARTS", "touch" if bad else "stay apart in every clip")
    return not bad and worst_self[0] == 0 and not inside_out


# ---------------------------------------------------------------- pictures


def studio(dark=False):
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.eevee.taa_render_samples = 32
    scene.view_settings.view_transform = "Standard"
    scene.render.image_settings.file_format = "PNG"
    world = scene.world or bpy.data.worlds.new("world")
    scene.world = world
    sky = (
        next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
        if world.node_tree and world.node_tree.nodes
        else None
    )
    if sky is None:
        sky = world.node_tree.nodes.new("ShaderNodeBackground")
        out = world.node_tree.nodes.new("ShaderNodeOutputWorld")
        world.node_tree.links.new(sky.outputs[0], out.inputs[0])
    sky.inputs[0].default_value = (0.003, 0.012, 0.022, 1) if dark else (0.21, 0.21, 0.21, 1)
    sky.inputs[1].default_value = 1
    for name, power, turn in (("key", 1.9, (50, 0, -28)), ("fill", 0.8, (65, 0, 50))):
        light = bpy.data.objects.new(name, bpy.data.lights.new(name, "SUN"))
        light.data.energy = 0.16 if dark else power
        light.data.color = (0.45, 0.75, 1) if dark else (1, 0.97, 0.93)
        light.data.angle = 0.3
        light.rotation_euler = np.radians(turn)
        scene.collection.objects.link(light)
    camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
    camera.data.lens = 90
    scene.collection.objects.link(camera)
    scene.camera = camera
    return camera


def shoot(camera, width, height, azimuth=0, rise=0, distance=2.65, aim=-0.06):
    """Render from an azimuth in degrees. 0 is her face and 90 is the side on the viewer's right."""
    scene = bpy.context.scene
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = (
        width,
        height,
        100,
    )
    a, e = np.radians(azimuth), np.radians(rise)
    target = Vector((0, 0, aim))
    camera.location = target + distance * Vector((np.sin(a) * np.cos(e), -np.cos(a) * np.cos(e), np.sin(e)))
    camera.rotation_euler = (target - camera.location).to_track_quat("-Z", "Y").to_euler()
    with tempfile.TemporaryDirectory() as folder:
        scene.render.filepath = str(Path(folder) / "shot.png")
        bpy.ops.render.render(write_still=True)
        image = bpy.data.images.load(scene.render.filepath)
        pixels = np.empty(width * height * 4, np.float32)
        image.pixels.foreach_get(pixels)
        bpy.data.images.remove(image)
    return pixels.reshape(height, width, 4)


def save(name, rows):
    sheet = np.concatenate([np.concatenate(row, 1) for row in reversed(rows)], 0)
    image = bpy.data.images.new(name, sheet.shape[1], sheet.shape[0], alpha=False)
    image.pixels.foreach_set(sheet.ravel())
    FOLDER.mkdir(parents=True, exist_ok=True)
    image.filepath_raw, image.file_format = str(FOLDER / f"{name}.png"), "PNG"
    image.save()
    bpy.data.images.remove(image)
    print("SAVED", FOLDER / f"{name}.png")


def sheets(wanted):
    unknown = set(wanted) - set(SHEETS)
    if unknown:
        sys.exit(f"Unknown sheets: {', '.join(sorted(unknown))}. Use {', '.join(SHEETS)}.")
    camera = studio()
    if "views" in wanted:
        views = []
        for azimuth in (0, -90, 180, 32):
            play("open", 4)
            views.append(shoot(camera, 560, 640, azimuth))
        play("open", 0)
        views.append(shoot(camera, 560, 640))
        save("five-views", [views])
    if "steps" in wanted:
        openness = lambda beat: [k.value for k in bpy.data.objects["cloth"].data.shape_keys.key_blocks[1:]]
        steps = []
        for beat in (0, 0.25, 0.5, 0.8, 1.15, 1.6, 2.05, 4):
            play("open", beat)
            steps.append(shoot(camera, 520, 560, 18))
            print("STEP", beat, [round(v, 2) for v in openness(beat)])
        save("opening-steps", [steps[:4], steps[4:]])
    if "closed" in wanted:
        play("open", 0)
        save("closed-around", [[shoot(camera, 300, 560, a) for a in range(0, 360, 45)]])
    if "below" in wanted:
        play("open", 4)
        save("open-below", [[shoot(camera, 620, 620, a, r) for a, r in ((20, -40), (20, 35), (200, -30))]])
    if "large" in wanted:
        play("open", 4)
        save("large", [[shoot(camera, 900, 1000, a, distance=2.3) for a in (0, 32)]])
    if "clips" in wanted:
        rows = []
        for clip, beats in (
            ("close", (0, 0.5, 1, 1.5, 2, 2.6)),
            ("rest", (0, 2, 3, 4.8, 6, 8)),
            ("listen", (0, 0.6, 1.4, 2.1, 2.8, 4)),
        ):
            row = []
            for beat in beats:
                play(clip, beat)
                row.append(shoot(camera, 300, 440))
            rows.append(row)
        save("clips", rows)
    if "tiny" in wanted:
        for light in [o for o in bpy.data.objects if o.type in ("LIGHT", "CAMERA")]:
            bpy.data.objects.remove(light)
        camera = studio(dark=True)
        shader = next(n for n in bpy.data.materials["body"].node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        tiny = []
        for glow in (0, 0.7):
            shader.inputs["Emission Color"].default_value = (1, 0.72, 0.3, 1)
            shader.inputs["Emission Strength"].default_value = glow
            for clip, beat, azimuth in (("open", 4, 0), ("open", 4, 32), ("open", 1.15, 18), ("open", 0, 0)):
                play(clip, beat)
                # She is 0.8 m tall and fills 96 pixels of a 128 pixel frame.
                tiny.append(shoot(camera, 128, 128, azimuth, distance=2.72))
        save("tiny-dark", [tiny[:4], tiny[4:]])
        big = lambda p: np.repeat(np.repeat(p, 4, 0), 4, 1)
        save("tiny-dark-4x", [[big(p) for p in tiny[:4]], [big(p) for p in tiny[4:]]])


things, clips = load()
if MODE == "sheets":
    sheets(ARGS[3].split(",") if len(ARGS) > 3 else SHEETS)
elif not check(things, clips):
    sys.exit(1)
