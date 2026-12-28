"""Build Umbrelline from nothing and export the GLB. Always headless:

  Blender --background --factory-startup --python tools/blender/umbrelline.py [-- out.glb]

Lengths are in millimeters and angles in degrees. Height 0 is the middle of the pole.
An azimuth of 0 is the front and positive runs to the right of someone facing her.
A cloth position is (azimuth, slope), where slope is the distance down the cloth from the tip.
"""

import sys
from pathlib import Path

import bpy
import numpy as np
from bpy_extras import anim_utils

# ---------------------------------------------------------------- sizes

POLE_RADIUS, POLE_HALF = 19, 279
RIBS = 8

# Distance down a rib, then the slope of the rib there. 90 is flat and 0 hangs straight down.
RIB_OPEN = [(0, 80), (30, 75), (115, 60), (180, 50), (220, 43), (316, 32), (400, 20), (450, 11), (560, 5)]
RIB_CLOSED = [
    (0, 33), (34, 33), (52, 7), (120, 4), (215, 4), (285, 5), (310, 10), (350, 10), (385, 6), (450, 4), (560, 3),
]  # fmt: skip
CLOTH_TOP_RADIUS = 21
CLOTH_THICKNESS = 7
CLOTH_PRESSED = 0.7  # share of the thickness left when closed
TIP_THIN = 0.9  # and how much of that is gone at the tip of a fold
RIM = {"front": 420, "side": 452, "back": 508}  # cloth length under each side
SCALLOP = 29  # how far the edge climbs between two ribs
TAUT = 0.055  # how much an open panel flattens between ribs
# When closed. Added to the ribs, it makes one even wrap with no waist and no skirt.
FOLD_DEPTH = [(0, 0), (35, 4), (105, 17), (185, 29), (250, 27), (320, 22), (400, 13), (560, 11)]
# When closed, the cloth is wrung around the pole and its edge pulled level, a little higher over her eyes.
WRING = [(0, 0), (160, 0), (450, -46), (560, -64)]  # distance down the cloth, degrees
# Cloth length over her eyes and everywhere else, and the half width of the raised part in degrees.
CLOSED_RIM = {"front": 412, "around": 448, "width": 44}
FOLD_WRAP_MAX = 42  # how far a closed fold wraps around, in degrees
FOLD_FULL_WRAP = 40  # a fold shallower than this wraps less
FOLD_SHRINK = [(0, 1), (0.25, 0.86), (0.5, 0.62), (0.75, 0.42), (1, 0)]  # openness, share of the fold kept
WRAP_WITH_OPENNESS = [(0, 1), (0.25, 0.62), (0.5, 0.26), (0.75, 0.05), (1, 0)]
EDGE_WAVE, EDGE_DRIFT, RAGGED = 8, 3, 2.5  # out and in, up and down, and from thread to thread
# Cuts in the edge: azimuth and depth.
NICKS = {
    -11.25: 11, 33.75: 17, 78.75: 12, 101.25: 16, -71.25: 13, 146.25: 22, -116.25: 15, -157.5: 20, 172.5: 13,
}  # fmt: skip
TEAR = {"azimuth": -37.5, "row": 9, "lean": 0.55}  # the one big hole, left of her face

PATCHES = {
    "blue": {
        "azimuth": -28.5,
        "slope": 210,
        "width": 92,
        "height": 104,
        "turn": -7,
        "stitches": (3, 4, 3, 4),
    },
    "red": {"azimuth": 55.5, "slope": 326, "width": 90, "height": 88, "turn": 9, "stitches": (3, 3, 3, 3)},
}
PATCH_HEIGHT, STITCH_LENGTH, STITCH_WIDTH, STITCH_HEIGHT = 4, 21, 6.4, 8.5
RELIEF_CLOSED = 0.5  # patches and stitches press flat in a tight fold

RIB_RADIUS, BROKEN_RIB_RADIUS, RIB_GAP = 6, 6.5, 3
RIB_START, RIB_END_BEFORE_RIM = 44, 22
# Two ribs are snapped wire that broke off the hub and slipped down. They are never a pair: one is folded back up
# outside the edge, and the other hangs lower, further back, and still holds a rag of cloth. Each keeps its bends, only
# slides, and goes all the way up inside the wrap when she closes, so neither can gesture.
# `start` is where the wire begins when open, `slip` how far it slides up, and `leaves` how far above the edge it comes
# free. Each piece after that is a length and its turn from the line of the cloth.
BROKEN_RIBS = {
    2: {
        "start": 215,
        "slip": 170,
        "leaves": 6,
        "pieces": ((38, 4), (22, 84), (46, 172), (20, 112), (34, 164)),
    },
    5: {"start": 215, "slip": 170, "leaves": 14, "pieces": ((46, 2), (32, 66), (74, -8))},
}
WIRE_SLIDES = [
    (0, 1),
    (0.12, 1),
    (0.28, 0.72),
    (0.5, 0.4),
    (0.75, 0),
    (1, 0),
]  # openness, share of the slip left
WIRE_BEND = 9  # the length of wire one bend takes up
WORN_BY_RIB = 28  # how much of the edge a broken rib has rubbed away
# The rag: which rib, how far past the edge it starts, how long its knot is, and how wide it is. Then how far each of
# its columns hangs.
RAG = {"rib": 5, "from": 24, "knot": 20, "width": 26, "hangs": (26, 40, 32, 70, 18)}

# Body outline from the bottom hole to the top hole: radius, height.
BODY_OPEN = [
    (33, -137), (62, -136), (106, -129), (137, -112), (152, -84), (153, -50), (145, -6), (130, 36),
    (103, 72), (62, 93), (20.6, 98),
]  # fmt: skip
BODY_CLOSED = [
    (33, -183), (43, -181), (51, -174), (56, -160), (57, -142), (54, -112), (48, -70), (38, -10),
    (30, 40), (24, 64), (20.6, 72),
]  # fmt: skip
BODY_HOLE = 20.6
# The hollow underneath, as wide as the first point above. The runner hides in it when she is closed.
BODY_HOLLOW, RUNNER_TUCKED = 38, 33
BODY_CLEARANCE = 3.5
# Openness, share of the way up. She waits for the cloth to lift, so it never crosses her eyes.
BODY_RISES = [(0, 0), (0.12, 0.05), (0.28, 0.16), (0.5, 0.36), (0.75, 0.68), (1, 1)]
EYES = {
    "azimuth": 21.5,
    "open_height": -36,
    "closed_height": -146,
    "open": (10.5, 16),
    "closed": (7, 10.5),
    "bulge": 4,
}

RUNNER = [
    (19.8, 0), (30, 0), (31.5, -3), (31.5, -8), (26, -11), (26, -26), (28.5, -28), (28.5, -31), (19.8, -31),
]  # fmt: skip
TIP = [
    (20, 277), (27, 277), (29, 280), (29, 290), (27, 293), (21.5, 294), (21.5, 326), (19, 334), (12, 339),
    (0, 340),
]  # fmt: skip
HANDLE = {"top": -279, "straight_to": -386, "bend": 50, "hook_up": 22, "radius": 26, "turn": 25}

# ---------------------------------------------------------------- colors, as sRGB

COLORS = {
    "cloth": "#cb9440", "cloth_dark": "#a8712a", "cloth_faded": "#d9b477", "cloth_worn": "#e6d6b4", "seam": "#7a4f1b",
    "blue": "#62747f", "blue_worn": "#8b9ca6", "red": "#a04c48", "red_worn": "#bd8176",
    "stitch": "#d9c79e", "stitch_dark": "#a08a63",
    "metal": "#6b655f", "metal_light": "#89837b", "wire": "#aaa499", "rust": "#7f4c2f", "rust_dark": "#51331f",
    "wood": "#b06b39", "wood_dark": "#85502c", "wood_chip": "#cdb393",
    "body": "#e4d097", "body_cloud": "#f0e6c4", "body_deep": "#cbb06c",
    "eye": "#231f1d", "eye_light": "#5d5650",
}  # fmt: skip
MATERIALS = {
    "cloth": (0.95, 0),
    "metal": (0.62, 0.25),
    "wood": (0.7, 0),
    "body": (0.55, 0),
    "eyes": (0.35, 0),
}
BODY_OPACITY = 0.92  # cloudy enough to hide the ribs, clear enough to hint at the pole
TEXTURE = 1024
JPEG_QUALITY = 92
# Where each surface sits in the texture: left, bottom, width, height.
ATLAS = {
    "cloth": (0, 0, 1024, 512), "lining": (512, 512, 512, 128), "body": (0, 512, 512, 256),
    "wood": (512, 640, 512, 192), "metal": (512, 832, 384, 192), "blue": (0, 768, 256, 256), "red": (256, 768, 256, 256),
    "stitch": (896, 832, 64, 96), "wire": (960, 832, 64, 96), "eye": (896, 928, 128, 96),
}  # fmt: skip

# ---------------------------------------------------------------- mesh detail

COLUMNS_PER_PANEL, ROWS = 12, 14
BODY_SIDES, HANDLE_SIDES, POLE_SIDES, RIB_SIDES = 24, 12, 14, 5
# The shapes stored in the file. The pose slides in a straight line from one to the next.
POSES = {"closed": 0, "fold_12": 0.12, "fold_28": 0.28, "fold_50": 0.5, "fold_75": 0.75, "open": 1}

# ---------------------------------------------------------------- movement, in beats

BEATS_PER_MINUTE, FRAMES_PER_BEAT = 80, 24
CLIPS = {"open": 4, "close": 4, "rest": 8, "listen": 4}

MM = 0.001
SLOPE_MAX = 560
COLUMNS = RIBS * COLUMNS_PER_PANEL
PANEL = 2 * np.pi / RIBS
RANDOM = np.random.default_rng(8)
OUT = Path(__file__).resolve().parents[2] / "content/creatures/umbrelline/umbrelline.glb"


# ================================================================ the moving shape

_slopes = np.arange(0, SLOPE_MAX + 1, 2.0)


def table(points, x):
    return np.interp(x, *np.transpose(points))


def soft(values, width=9):
    padded = np.pad(values, width, mode="edge")
    return np.convolve(padded, np.ones(2 * width + 1) / (2 * width + 1), mode="valid")


def rib_line(t):
    """Radius and height down a whole rib. Its length never changes, only its slope."""
    slope = np.radians(soft((1 - t) * table(RIB_CLOSED, _slopes) + t * table(RIB_OPEN, _slopes)))
    step = _slopes[1]
    run = lambda v: np.concatenate([[0], np.cumsum((v[1:] + v[:-1]) / 2 * step)])
    return CLOTH_TOP_RADIUS + run(np.sin(slope)), POLE_HALF - run(np.cos(slope)), slope


_open_radius = rib_line(1)[0]


def folds(t):
    """How deep each fold is and how far it wraps, so a panel keeps most of its width as it folds."""
    radius = rib_line(t)[0]
    half = np.pi / RIBS
    width = half * _open_radius * 0.97
    closed_radius, closed_depth = rib_line(0)[0], table(FOLD_DEPTH, _slopes)
    wrap = np.sqrt(np.maximum(width**2 - closed_depth**2, 0)) / (closed_radius + closed_depth / 2)
    wrap = soft(np.minimum(wrap, np.radians(FOLD_WRAP_MAX))) * table(WRAP_WITH_OPENNESS, t)
    low, high = np.zeros_like(width), np.full_like(width, 200.0)
    for _ in range(40):
        depth = (low + high) / 2
        middle = radius + depth / 2
        path = np.hypot(depth, middle * (half + wrap)) + np.hypot(depth, middle * (half - wrap))
        low, high = np.where(path < 2 * width, depth, low), np.where(path < 2 * width, high, depth)
    depth = np.minimum(depth, closed_depth + 160 * t)
    depth = soft(depth) * table(FOLD_SHRINK, t) * np.minimum(_slopes / 60, 1)
    return depth, wrap * np.clip(depth / FOLD_FULL_WRAP, 0, 1)  # a shallow fold has no room to wrap


_jitter = RANDOM.uniform(-1, 1, (2, RIBS))


def surface(azimuth, slope, t):
    """The outer face of the cloth. Each height is a wavy ring sheared around the pole, so it can't cut itself."""
    radius, height, _ = rib_line(t)
    depth, wrap = folds(t)
    slope = slope * (1 + (closed_rim(azimuth) / rim(azimuth) - 1) * table(WRAP_WITH_OPENNESS, t))
    at = lambda v: np.interp(slope, _slopes, v)
    panel = np.floor(azimuth / PANEL + 1e-9).astype(int) % RIBS
    u = azimuth / PANEL - np.floor(azimuth / PANEL + 1e-9)
    fold = np.sin(np.pi * u) ** 2
    out = at(radius) + at(depth) * fold * (1 + 0.1 * _jitter[0][panel])
    out = out - TAUT * t**2 * at(radius) * np.abs(np.sin(np.pi * u))
    wave = np.sin(3 * azimuth + 1) + np.sin(5 * azimuth + 4) + np.sin(9 * azimuth + 2)
    out = out + EDGE_WAVE / 2 * t * wave * np.abs(np.sin(np.pi * u)) * np.clip(slope / 440, 0, 1.1) ** 5
    turn = azimuth + at(wrap) * fold * (1 + 0.06 * _jitter[1][panel])
    turn = turn + np.radians(at(table(WRING, _slopes))) * table(WRAP_WITH_OPENNESS, t)
    return np.stack([out * np.sin(turn), -out * np.cos(turn), at(height)], -1)


def ring_normals(points, azimuth, slope, t):
    """Outward directions that split the angle between the two neighbors in the ring, so a sharp fold stays inside itself."""
    rings = points.reshape(ROWS, COLUMNS, 3)
    unit = lambda v: v / np.linalg.norm(v, axis=-1, keepdims=True)
    ahead = unit(np.roll(rings, -1, 1) - rings)
    down = surface(azimuth, slope + 1.5, t) - surface(azimuth, slope - 1.5, t)
    return unit(np.cross(down, (ahead + np.roll(ahead, 1, 1)).reshape(-1, 3)))


def rim(azimuth):
    """Cloth length at an azimuth, before the ragged edge."""
    middle = (RIM["front"] + RIM["back"]) / 4 + RIM["side"] / 2
    hood = (
        middle
        + (RIM["front"] - RIM["back"]) / 2 * np.cos(azimuth)
        + (middle - RIM["side"]) * np.cos(2 * azimuth)
    )
    drift = np.sin(2 * azimuth + 0.6) + np.sin(5 * azimuth + 2.2) + 0.7 * np.sin(11 * azimuth + 5)
    worn = sum(np.exp(-((np.sin((azimuth - rib * PANEL) / 2) * 2 / 0.13) ** 2)) for rib in BROKEN_RIBS)
    return hood - SCALLOP * np.sin(azimuth / PANEL * np.pi) ** 2 + EDGE_DRIFT * drift - WORN_BY_RIB * worn


def closed_rim(azimuth):
    """Cloth length at an azimuth when closed. The raised part is where that azimuth ends up, not where it starts."""
    end = CLOSED_RIM["around"]
    wrapped = np.interp(end, _slopes, folds(0)[1]) * np.sin(azimuth / PANEL * np.pi) ** 2
    turn = azimuth + wrapped + np.radians(table(WRING, end))
    beside = np.degrees(np.abs((turn + np.pi) % (2 * np.pi) - np.pi)) / CLOSED_RIM["width"]
    return end + (CLOSED_RIM["front"] - end) * np.exp(-(beside**2))


# ================================================================ geometry


class Mesh:
    """Faces and texture positions stay put. `at(t)` gives the vertices for an openness."""

    def __init__(self, at, faces, uvs, surface_name, crease=40):
        self.at, self.faces, self.uvs = at, faces, uvs
        self.surface_name, self.crease = surface_name, crease


def atlas(name, u, v):
    left, bottom, width, height = ATLAS[name]
    pad = 4
    return (
        (left + pad + np.clip(u, 0, 1) * (width - 2 * pad)) / TEXTURE,
        (bottom + pad + np.clip(v, 0, 1) * (height - 2 * pad)) / TEXTURE,
    )


def join(meshes, surface_name, crease=40):
    starts = np.cumsum([0] + [len(m.at(1)) for m in meshes])
    faces = [tuple(int(i + s) for i in f) for m, s in zip(meshes, starts) for f in m.faces]
    uvs = [uv for m in meshes for uv in m.uvs]
    return Mesh(lambda t: np.concatenate([m.at(t) for m in meshes]), faces, uvs, surface_name, crease)


def cloth_grid():
    """Where every cloth vertex sits, which triangles are there, and the outline of the tear."""
    azimuth = np.arange(COLUMNS) * 2 * np.pi / COLUMNS
    share = np.linspace(0, 1, ROWS) ** 0.92
    slope = 4 + (rim(azimuth) - 4) * share[:, None]
    ragged = RANDOM.uniform(-RAGGED, RAGGED, COLUMNS)
    azimuths = np.repeat(azimuth[None], ROWS, 0)
    for where, depth in NICKS.items():
        col = round(where / 360 * COLUMNS)
        ragged[col % COLUMNS] = -depth
        for side in (-1, 1):  # pull the neighbors close, so the nick is a cut and not a dent
            ragged[(col + side) % COLUMNS] = 2
            azimuths[-1, (col + side) % COLUMNS] -= side * 0.55 * 2 * np.pi / COLUMNS
    slope[-1] += ragged

    # The tear: a leaning diamond, two columns wide and three rows high.
    middle, top = round(TEAR["azimuth"] / 360 * COLUMNS), TEAR["row"]
    left, right = (middle - 1) % COLUMNS, (middle + 1) % COLUMNS
    middle %= COLUMNS
    column = 2 * np.pi / COLUMNS
    azimuths[top, middle] += TEAR["lean"] * column
    azimuths[top + 3, middle] -= TEAR["lean"] * column
    azimuths[top + 1, left] += 0.25 * column
    azimuths[top + 2, right] -= 0.15 * column

    index = lambda row, col: row * COLUMNS + col % COLUMNS
    triangles = []
    for row in range(ROWS - 1):
        for col in range(COLUMNS):
            a, b, c, d = index(row, col), index(row + 1, col), index(row + 1, col + 1), index(row, col + 1)
            torn = top <= row < top + 3 and col in (left, middle)
            if not torn:
                triangles += [(a, b, c), (a, c, d)]
            elif row == top:
                triangles.append((a, b, d) if col == left else (a, c, d))
            elif row == top + 2:
                triangles.append((a, b, c) if col == left else (b, c, d))
    corners = [
        (top, middle),
        (top + 1, right),
        (top + 2, right),
        (top + 3, middle),
        (top + 2, left),
        (top + 1, left),
    ]
    tear = np.array([(azimuths[c], slope[c]) for c in corners])
    return azimuths, slope, triangles, tear


def cloth(azimuths, slope, triangles):
    count = ROWS * COLUMNS
    flat_a, flat_s = azimuths.ravel(), slope.ravel()

    # Texture positions follow the cloth. The seam of the texture is at the back.
    turn_of = lambda a: (a / (2 * np.pi) + 0.5) % 1.0

    def corner_uvs(face, name):
        turns = np.array([turn_of(flat_a[i % count]) for i in face])
        if turns.max() - turns.min() > 0.5:
            turns = np.where(turns < 0.5, turns + 1, turns)
        return [atlas(name, u, 1 - flat_s[i % count] / SLOPE_MAX) for u, i in zip(turns, face)]

    faces = list(triangles)
    uvs = [corner_uvs(f, "cloth") for f in triangles]
    for a, b, c in triangles:
        faces.append((a + count, c + count, b + count))
        uvs.append(corner_uvs(faces[-1], "lining"))
    edges = {(f[i], f[(i + 1) % 3]) for f in triangles for i in range(3)}
    for a, b in sorted(edges):
        if (b, a) in edges or (a < COLUMNS and b < COLUMNS):
            continue
        faces += [(b, a, a + count), (b, a + count, b + count)]
        uvs += [corner_uvs(f, "cloth") for f in faces[-2:]]

    fold = np.sin(flat_a / PANEL * np.pi) ** 2
    spots, spot_faces, spot_uvs = sewn_on(np.array(triangles), flat_a, flat_s)
    faces += [tuple(i + 2 * count for i in f) for f in spot_faces]
    uvs += spot_uvs
    corners = np.array([s[0] for s in spots])
    shares = np.array([s[1] for s in spots])
    lift = np.array([s[2] for s in spots])

    left_over = rag()
    first = 2 * count + len(spots)
    faces += [tuple(i + first for i in f) for f in left_over.faces]
    uvs += left_over.uvs

    def at(t):
        outer = surface(flat_a, flat_s, t)
        normal = ring_normals(outer, flat_a, flat_s, t)
        # The cloth thins toward the tip of each wrapped fold and under the cap, where there is no room for it.
        folded = np.clip(2.2 * table(WRAP_WITH_OPENNESS, t), 0, 1)
        thickness = (
            CLOTH_THICKNESS * (CLOTH_PRESSED + (1 - CLOTH_PRESSED) * t) * (1 - TIP_THIN * fold * folded)
        )
        thickness *= np.clip(flat_s / 45, 0.12, 1)
        inner = outer - normal * thickness[:, None]
        base = np.einsum("nij,ni->nj", outer[corners], shares)
        up = np.einsum("nij,ni->nj", normal[corners], shares)
        up /= np.linalg.norm(up, axis=1, keepdims=True)
        relief = np.where(lift > 0, lift * (RELIEF_CLOSED + (1 - RELIEF_CLOSED) * t), lift)
        return np.concatenate([outer, inner, base + up * relief[:, None], left_over.at(t)])

    return Mesh(at, faces, uvs, "cloth", crease=50)


def sewn_on(triangles, azimuths, slopes):
    """Patches and stitches. Every vertex is three cloth vertices, three shares and a lift, so it moves with the cloth."""
    wrapped = (azimuths + np.pi) % (2 * np.pi) - np.pi
    corners = np.stack([wrapped[triangles], slopes[triangles]], -1)
    usable = np.ptp(corners[:, :, 0], axis=1) < 1
    spots, faces, uvs = [], [], []

    def shares_in(points, triangle):
        a, b, c = triangle
        frame = np.linalg.inv(np.stack([b - a, c - a], 1))
        vw = (np.asarray(points) - a) @ frame.T
        return np.concatenate([1 - vw.sum(1, keepdims=True), vw], 1)

    def locate(point):
        for i in np.nonzero(usable)[0]:
            low, high = corners[i].min(0) - 1e-6, corners[i].max(0) + 1e-6
            if (point >= low).all() and (point <= high).all():
                share = shares_in([point], corners[i])[0]
                if share.min() > -1e-6:
                    return triangles[i], share
        raise ValueError(f"no cloth under {point}")

    def cut(polygon, a, b):
        """Keep the part of a polygon on the left of the line from a to b."""
        side = lambda p: (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
        kept = []
        for i, p in enumerate(polygon):
            q = polygon[(i + 1) % len(polygon)]
            sp, sq = side(p), side(q)
            if sp >= 0:
                kept.append(p)
            if sp * sq < 0:
                kept.append(p + (q - p) * (sp / (sp - sq)))
        return kept

    for name, patch in PATCHES.items():
        angle, w, h = np.radians(patch["turn"]), patch["width"] / 2, patch["height"] / 2

        def place(a, b):
            """Millimeters right and up on the patch to a cloth position."""
            x, y = a * np.cos(angle) - b * np.sin(angle), a * np.sin(angle) + b * np.cos(angle)
            s = patch["slope"] - y
            return np.array([np.radians(patch["azimuth"]) + x / np.interp(s, _slopes, _open_radius), s])

        c = 7  # cut corners
        ring = [
            (-w + c, -h),
            (w - c, -h),
            (w, -h + c),
            (w, h - c),
            (w - c, h),
            (-w + c, h),
            (-w, h - c),
            (-w, -h + c),
        ]
        ring = [(a + e, b + f) for (a, b), (e, f) in zip(ring, RANDOM.uniform(-2, 2, (8, 2)))]
        outline = [place(a, b) for a, b in ring]
        if sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(outline, outline[1:] + outline[:1])) < 0:
            outline.reverse()
        low, high = np.min(outline, 0), np.max(outline, 0)
        known = {}

        def vertex(point, i, lift):
            key = (round(point[0] * 1e5), round(point[1] * 1e2), lift)
            if key not in known:
                known[key] = len(spots)
                spots.append((triangles[i], shares_in([point], corners[i])[0], lift))
            return known[key]

        def uv(point):
            u, v = (point - low) / (high - low)
            return atlas(name, u, 1 - v)

        top_edges = {}
        for i in np.nonzero(usable)[0]:
            polygon = [p for p in corners[i]]
            for a, b in zip(outline, outline[1:] + outline[:1]):
                polygon = cut(polygon, a, b) if polygon else polygon
            clean = []
            for p in polygon:
                if not clean or np.abs((p - clean[-1]) * [200, 1]).max() > 0.05:
                    clean.append(p)
            if len(clean) > 2 and np.abs((clean[0] - clean[-1]) * [200, 1]).max() <= 0.05:
                clean.pop()
            if len(clean) < 3:
                continue
            ids = [vertex(p, i, PATCH_HEIGHT) for p in clean]
            if len(set(ids)) < len(ids):
                continue
            for k in range(1, len(ids) - 1):
                faces.append((ids[0], ids[k], ids[k + 1]))
                uvs.append([uv(clean[0]), uv(clean[k]), uv(clean[k + 1])])
            for k, p in enumerate(clean):
                q = clean[(k + 1) % len(clean)]
                top_edges[(ids[k], ids[(k + 1) % len(ids)])] = (p, q, i)
        for (a, b), (p, q, i) in top_edges.items():
            if (b, a) in top_edges:
                continue
            under_p, under_q = vertex(p, i, -1), vertex(q, i, -1)
            faces += [(b, a, under_p), (b, under_p, under_q)]
            uvs += [[uv(q), uv(p), uv(p)], [uv(q), uv(p), uv(q)]]

        # Stitches straddle the outline: bottom, right, top, left.
        sides = [((-w, -h), (w, -h)), ((w, -h), (w, h)), ((w, h), (-w, h)), ((-w, h), (-w, -h))]
        for (start, end), number in zip(sides, patch["stitches"]):
            start, end = np.array(start), np.array(end)
            along = (end - start) / np.linalg.norm(end - start)
            inward = np.array([-along[1], along[0]])
            for k in range(number):
                middle = start + (end - start) * ((k + 0.5) / number) + along * RANDOM.uniform(-3, 3)
                lean = inward + along * RANDOM.uniform(-0.25, 0.25)
                first = len(spots)
                for reach, height, width in (
                    (-0.5, -1.5, 0.55),
                    (-0.2, 0.8, 1),
                    (0.22, 1, 1),
                    (0.5, 0.25, 0.55),
                ):
                    for across, up in ((-0.5, 0.3), (-0.24, 1), (0.24, 1), (0.5, 0.3)):
                        x, y = middle + lean * reach * STITCH_LENGTH + along * across * width * STITCH_WIDTH
                        corner, share = locate(place(x, y))
                        spots.append((corner, share, height if height < 0 else height * up * STITCH_HEIGHT))
                for r in range(3):
                    for q in range(3):
                        a, b = first + r * 4 + q, first + (r + 1) * 4 + q
                        faces.append((a, a + 1, b + 1, b))
                        uvs.append(
                            [
                                atlas("stitch", *p)
                                for p in (
                                    (r / 3, q / 3),
                                    (r / 3, (q + 1) / 3),
                                    ((r + 1) / 3, (q + 1) / 3),
                                    ((r + 1) / 3, q / 3),
                                )
                            ]
                        )
    return spots, faces, uvs


def tube(rings, sides, name, start=0.0, scale=1.0, capped=True):
    """`rings(t)` gives centers, two cross directions and radii. A fan closes each end, unless something runs through."""
    around = np.arange(sides) * 2 * np.pi / sides

    def at(t):
        centers, side, up, radii = rings(t)
        points = centers[:, None] + radii[:, None, None] * (
            np.cos(around)[None, :, None] * side[:, None] + np.sin(around)[None, :, None] * up[:, None]
        )
        points = points.reshape(-1, 3)
        return np.concatenate([points, centers[:1], centers[-1:]]) if capped else points

    centers = rings(1)[0]
    travel = (
        np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(centers, axis=0), axis=1))]) * scale + start
    )
    count = len(centers)
    faces, uvs = [], []
    for r in range(count - 1):
        for k in range(sides):
            n = (k + 1) % sides
            faces.append((r * sides + k, (r + 1) * sides + k, (r + 1) * sides + n, r * sides + n))
            uvs.append(
                [
                    atlas(name, u, v)
                    for u, v in (
                        (travel[r], k / sides),
                        (travel[r + 1], k / sides),
                        (travel[r + 1], (k + 1) / sides),
                        (travel[r], (k + 1) / sides),
                    )
                ]
            )
    for k in range(sides if capped else 0):
        n = (k + 1) % sides
        last = (count - 1) * sides
        faces += [(count * sides, k, n), (count * sides + 1, last + n, last + k)]
        uvs += [
            [atlas(name, travel[0], v) for v in (0.5, k / sides, (k + 1) / sides)],
            [atlas(name, travel[-1], v) for v in (0.5, (k + 1) / sides, k / sides)],
        ]
    return Mesh(at, faces, uvs, name)


def around_pole(r, z, azimuth):
    return np.stack([r * np.sin(azimuth), -r * np.cos(azimuth), z], -1)


def edge_beside(rib, t):
    """How far down the lowest cloth edge next to a rib is. The edge turns past the ribs as the cloth is wrung."""
    azimuth = np.linspace(0, 2 * np.pi, 1440, endpoint=False)
    x, y, z = surface(azimuth, rim(azimuth), t).T
    away = np.abs((np.arctan2(x, -y) - rib * PANEL + np.pi) % (2 * np.pi) - np.pi)
    return np.interp(-z[away < np.radians(7)].min(), -rib_line(t)[1], _slopes)


def wire(rib, t):
    """A broken rib, millimeter by millimeter: distance along it, radius, height and slope. Then where each piece ends."""
    broken = BROKEN_RIBS[rib]
    leaves = edge_beside(rib, t) - broken["leaves"]
    ends = (
        edge_beside(rib, 1)
        - broken["leaves"]
        - broken["start"]
        + np.cumsum([length for length, _ in broken["pieces"]])
    )
    along = np.arange(0, ends[-1] + 1, 1.0)
    down = along + broken["start"] - broken["slip"] * table(WIRE_SLIDES, t)
    radius, height, slope = rib_line(t)
    angle = np.interp(down, _slopes, slope)
    inside = CLOTH_THICKNESS + RIB_GAP + BROKEN_RIB_RADIUS
    r = np.interp(down, _slopes, radius) - inside * np.cos(angle)
    z = np.interp(down, _slopes, height) - inside * np.sin(angle)
    free = down > leaves
    if free.any():
        lengths, turns = np.transpose(broken["pieces"])
        # It feeds out along its own bent path, so on the way it never cuts through the edge.
        piece = np.searchsorted(np.cumsum(lengths)[:-1], down[free] - leaves)
        angle[free] = np.interp(leaves, _slopes, slope) + np.radians(turns)[piece]
        angle = soft(angle, WIRE_BEND // 2)
        first = np.argmax(free)
        r[free] = r[first - 1] + np.cumsum(np.sin(angle[free]))
        z[free] = z[first - 1] - np.cumsum(np.cos(angle[free]))
    return along, r, z, angle, ends


def ribs():
    parts = []
    for rib in range(RIBS):
        azimuth, broken = rib * PANEL, rib in BROKEN_RIBS
        thick = BROKEN_RIB_RADIUS if broken else RIB_RADIUS
        if broken:
            along, *_, ends = wire(rib, 1)
            free = ends[0] - BROKEN_RIBS[rib]["pieces"][0][0]
            bends = [b + step for b in (free, *ends[:-1]) for step in (-6, -2, 2, 6)]
            between = [np.linspace(a, b, 4)[1:3] for a, b in zip((free, *ends[:-1]), ends) if b - a > 40]
            stops = np.sort(
                [*np.linspace(0, free - 14, 8), *bends, *np.concatenate(between), along[-1] - 6, along[-1]]
            )
            sizes = np.array([0.6, *[1] * (len(stops) - 2), 0.45])  # snapped to a point
        else:
            end = min(rim(azimuth) - RIB_END_BEFORE_RIM, closed_rim(azimuth) - RIB_END_BEFORE_RIM / 2)
            stops = np.linspace(0, end - RIB_START, 10)
            sizes = np.array([0.6, *[1] * 9])

        def rings(t, rib=rib, azimuth=azimuth, broken=broken, stops=stops, sizes=sizes, thick=thick):
            if broken:
                along, r, z, angle, _ = wire(rib, t)
                r, z, angle = (np.interp(stops, along, v) for v in (r, z, angle))
            else:
                radius, height, slope = rib_line(t)
                angle = np.interp(stops + RIB_START, _slopes, slope)
                inside = CLOTH_THICKNESS + RIB_GAP + thick
                r = np.interp(stops + RIB_START, _slopes, radius) - inside * np.cos(angle)
                z = np.interp(stops + RIB_START, _slopes, height) - inside * np.sin(angle)
            outward = around_pole(1, 0, azimuth)
            sideways = around_pole(1, 0, azimuth + np.pi / 2)
            normal = np.cos(angle)[:, None] * outward + np.sin(angle)[:, None] * np.array([0, 0, 1.0])
            return around_pole(r, z, azimuth), normal, np.repeat(sideways[None], len(r), 0), thick * sizes

        surface_name = "wire" if broken else "metal"
        parts.append(tube(rings, RIB_SIDES, surface_name, start=0.07 * rib, scale=1 / 1100))
    return join(parts, "metal")


def rag():
    """The last of a torn panel, knotted around the wire. It hangs beside the wire and never touches it."""
    rib, columns, rows = RAG["rib"], len(RAG["hangs"]), 4
    _, _, _, _, ends = wire(rib, 1)
    top = ends[0] - BROKEN_RIBS[rib]["pieces"][0][0] + RAG["from"]
    knot = BROKEN_RIB_RADIUS + 2.5

    def at_wire(t, distance):
        along, r, z, angle, _ = wire(rib, t)
        # When open the rag hangs straight down past the first bend. Inside the wrap it lies along the wire.
        follows = along[-1] + (ends[0] - along[-1]) * min(1, 3 * t)
        near = np.minimum(distance, follows)
        return (
            np.interp(near, along, r),
            np.interp(near, along, z) - (distance - near),
            np.interp(near, along, angle),
        )

    def knot_rings(t):
        r, z, angle = at_wire(t, top + np.array([0, 0.3, 0.7, 1]) * RAG["knot"])
        normal = np.cos(angle)[:, None] * around_pole(1, 0, rib * PANEL) + np.sin(angle)[:, None] * np.array(
            [0, 0, 1.0]
        )
        sideways = np.repeat(around_pole(1, 0, rib * PANEL + np.pi / 2)[None], 4, 0)
        return (
            around_pole(r, z, rib * PANEL),
            normal,
            sideways,
            (knot - 1.3 * (1 - t)) * np.array([1, 0.98, 1, 1 + 0.1 * t]),
        )

    def flag(t):
        width = np.linspace(0, RAG["width"] * (0.62 + 0.38 * t), columns)
        hangs = np.array(RAG["hangs"]) * (0.45 + 0.55 * t)  # bunched up inside the wrap
        faces = []
        for side in (1.4, -1.4):
            for row in range(rows):
                r, z, _ = at_wire(t, top + 2 + hangs * row / (rows - 1))
                r = r + side + 2.5 * t * np.sin(width / 9 + row)  # a little curl
                faces.append(
                    around_pole(
                        r, z - 0.25 * width * t, rib * PANEL - (knot + 1.6 + width) / np.maximum(r, 1)
                    )
                )
        return np.concatenate(faces)

    index = lambda side, row, col: (side * rows + row) * columns + col
    outline = [(0, c) for c in range(columns)] + [(r, columns - 1) for r in range(1, rows)]
    outline += [(rows - 1, c) for c in range(columns - 2, -1, -1)] + [(r, 0) for r in range(rows - 2, 0, -1)]
    faces = []
    for row in range(rows - 1):
        for col in range(columns - 1):
            a, b, c, d = (row, col), (row + 1, col), (row + 1, col + 1), (row, col + 1)
            faces.append([index(0, *p) for p in (a, d, c, b)])
            faces.append([index(1, *p) for p in (a, b, c, d)])
    for p, q in zip(outline, outline[1:] + outline[:1]):
        faces.append([index(0, *p), index(1, *p), index(1, *q), index(0, *q)])
    # Painted like the worn edge of the cloth it came from.
    spot = lambda i: atlas(
        "cloth", 0.80 + 0.03 * (i % columns) / columns, 0.30 + 0.08 * (i // columns % rows) / rows
    )
    pieces = [
        tube(knot_rings, 8, "cloth", capped=False),
        Mesh(flag, faces, [[spot(i) for i in f] for f in faces], "cloth"),
    ]
    pieces[0].uvs = [[spot(k) for k in range(len(f))] for f in pieces[0].faces]
    return join(pieces, "cloth")


def lathe(profile, sides, name, u=(0, 1), along=None, crease=40):
    """Spin an outline around the pole. `profile(t)` runs from bottom to top on the outside."""
    around = np.arange(sides) * 2 * np.pi / sides - np.pi

    def at(t):
        r, z = np.transpose(profile(t))
        return np.stack(
            [np.outer(r, np.sin(around)), -np.outer(r, np.cos(around)), np.repeat(z[:, None], sides, 1)], -1
        ).reshape(-1, 3)

    outline = np.asarray(profile(1), float)
    count = len(outline)
    travel = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(outline, axis=0), axis=1))])
    travel = u[0] + (u[1] - u[0]) * travel / travel[-1]
    faces, uvs = [], []
    for r in range(count - 1):
        for k in range(sides):
            n = (k + 1) % sides
            corners = [(r, k, k), (r, n, k + 1), (r + 1, n, k + 1), (r + 1, k, k)]
            if outline[r][0] == 0:
                corners.pop(0)
            elif outline[r + 1][0] == 0:
                corners.pop(3)
            faces.append(tuple(row * sides + col for row, col, _ in corners))
            if along == "around":
                uvs.append([atlas(name, turn / sides, travel[row]) for row, _, turn in corners])
            else:
                uvs.append([atlas(name, travel[row], turn / sides) for row, _, turn in corners])
    return Mesh(at, faces, uvs, name, crease)


def smooth_outline(points, steps):
    """A curve through every point, for the soft body."""
    p = np.array(points, float)
    p = np.concatenate([[2 * p[0] - p[1]], p, [2 * p[-1] - p[-2]]])
    out = []
    for i in range(1, len(p) - 2):
        for f in np.arange(steps) / steps:
            a, b, c, d = p[i - 1 : i + 3]
            out.append(
                0.5
                * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f**2 + (3 * b - a - 3 * c + d) * f**3)
            )
    return np.array(out + [p[-2]])


def body_outline(t):
    """The body fills the shade, and the ribs squeeze it as they come in. It starts with the hollow under it."""
    up = table(BODY_RISES, t)
    shape = (1 - up) * smooth_outline(BODY_CLOSED, 2) + up * smooth_outline(BODY_OPEN, 2)
    radius, height, slope = rib_line(t)
    inside = CLOTH_THICKNESS + RIB_GAP + 2 * RIB_RADIUS + BODY_CLEARANCE
    room = np.interp(-shape[:, 1], -(height - inside * np.sin(slope)), radius - inside * np.cos(slope))
    shape[:, 0] = np.maximum(np.minimum(shape[:, 0], room), BODY_HOLE)
    ceiling = body_bottom(t) + BODY_HOLLOW
    return np.concatenate([[(BODY_HOLE, ceiling), (shape[0, 0], ceiling)], shape])


def body_bottom(t):
    up = table(BODY_RISES, t)
    return (1 - up) * BODY_CLOSED[0][1] + up * BODY_OPEN[0][1]


def body():
    return lathe(body_outline, BODY_SIDES, "body", along="around", crease=60)


def eye_height(t):
    up = table(BODY_RISES, t)
    return (1 - up) * EYES["closed_height"] + up * EYES["open_height"]


def eyes():
    """Two shallow buttons on the body. The part's origin is on the pole at eye height, so it can blink and look around."""
    sides, parts = 12, []
    around = np.arange(sides) * 2 * np.pi / sides
    for side in (-1, 1):

        def at(t, side=side):
            outline = body_outline(t)
            r, z = outline[6:-4].T
            here = lambda h: np.interp(h, z, r)
            middle = eye_height(t)
            lean = (here(middle + 8) - here(middle - 8)) / 16
            a = np.radians(side * EYES["azimuth"])
            out = np.array([np.sin(a), -np.cos(a), 0])
            right = np.array([np.cos(a), np.sin(a), 0])
            normal = (out - [0, 0, lean]) / np.hypot(1, lean)
            up = np.cross(normal, right) * -1
            up = up if up[2] > 0 else -up
            up_share = table(BODY_RISES, t)
            wide, high = np.array(EYES["closed"]) * (1 - up_share) + np.array(EYES["open"]) * up_share
            center = out * here(middle) + [0, 0, middle]
            points = []
            for size, lift in ((1.0, -2.0), (0.96, 0.45), (0.62, 0.86)):
                bulge = lift * EYES["bulge"] if lift > 0 else lift
                points.append(
                    center
                    + normal * bulge
                    + size * (np.outer(np.cos(around) * wide, right) + np.outer(np.sin(around) * high, up))
                )
            return np.concatenate(points + [[center + normal * EYES["bulge"]]])

        faces = [
            (
                r * sides + k,
                r * sides + (k + 1) % sides,
                (r + 1) * sides + (k + 1) % sides,
                (r + 1) * sides + k,
            )
            for r in range(2)
            for k in range(sides)
        ]
        faces += [(2 * sides + k, 2 * sides + (k + 1) % sides, 3 * sides) for k in range(sides)]
        spot = lambda i: (
            (0.5, 0.5)
            if i == 3 * sides
            else tuple(
                0.5 + 0.48 * (1, 0.96, 0.62)[i // sides] * f(around[i % sides]) for f in (np.cos, np.sin)
            )
        )
        parts.append(Mesh(at, faces, [[atlas("eye", *spot(i)) for i in f] for f in faces], "eyes"))
    return join(parts, "eyes", crease=80)


def handle():
    bend, radius = HANDLE["bend"], HANDLE["radius"]
    turn = np.radians(HANDLE["turn"])
    toward = np.array([-np.cos(turn), -np.sin(turn), 0])
    path = [
        (0, HANDLE["top"], 0.93),
        (0, HANDLE["top"] - 5, 1.08),
        (0, HANDLE["top"] - 13, 1.08),
        (0, HANDLE["top"] - 18, 0.97),
        (0, (HANDLE["top"] + HANDLE["straight_to"]) / 2, 0.96),
        (0, HANDLE["straight_to"], 0.98),
    ]
    for a in np.radians(np.arange(15, 181, 15)):
        path.append(
            (bend * (1 - np.cos(a)), HANDLE["straight_to"] - bend * np.sin(a), 0.98 + 0.06 * a / np.pi)
        )
    up = HANDLE["straight_to"] + HANDLE["hook_up"]
    for a, size in ((0, 1.05), (12, 0.93), (20, 0.68), (24, 0.35)):
        path.append((2 * bend, up + a, size))
    path = np.array(path)
    centers = path[:, :1] * toward + path[:, 1:2] * np.array([0, 0, 1.0])
    direction = np.gradient(centers, axis=0)
    direction /= np.linalg.norm(direction, axis=1, keepdims=True)
    side = np.cross(toward, [0, 0, 1.0])
    sides = np.repeat(side[None], len(path), 0)
    ups = np.cross(direction, sides)
    length = np.linalg.norm(np.diff(centers, axis=0), axis=1).sum()
    made = tube(lambda t: (centers, ups, sides, path[:, 2] * radius), HANDLE_SIDES, "wood", scale=1 / length)
    made.surface_name = "wood"
    return made


# ================================================================ texture, painted in code

_lattice = RANDOM.random((64, 64, 64)).astype(np.float32)


def noise(points, size, octaves=4):
    """Smooth random values from 0 to 1 for points in millimeters. `size` is the width of the largest blotch."""
    total, weight, scale = 0.0, 0.0, 1 / size
    for octave in range(octaves):
        p = points * scale + 17.3 * octave
        cell = np.floor(p).astype(int)
        f = p - cell
        f = f * f * (3 - 2 * f)
        value = 0.0
        for corner in np.ndindex(2, 2, 2):
            i = (cell + corner) % 64
            share = np.prod(np.where(corner, f, 1 - f), axis=-1)
            value = value + share * _lattice[i[..., 0], i[..., 1], i[..., 2]]
        total, weight = total + value * 0.5**octave, weight + 0.5**octave
        scale *= 2.03
    return total / weight


def color(name):
    return np.array([int(COLORS[name][i : i + 2], 16) / 255 for i in (1, 3, 5)])


def mix(base, name, amount):
    amount = np.clip(amount, 0, 1)[..., None]
    return base * (1 - amount) + color(name) * amount


def step(low, high, x):
    f = np.clip((x - low) / (high - low), 0, 1)
    return f * f * (3 - 2 * f)


def paint(rim_azimuth, rim_slope, tear):
    image = np.zeros((TEXTURE, TEXTURE, 3))

    def region(name):
        left, bottom, width, height = ATLAS[name]
        u = np.clip((np.arange(width) + 0.5 - 4) / (width - 8), 0, 1)
        v = np.clip((np.arange(height) + 0.5 - 4) / (height - 8), 0, 1)
        return np.meshgrid(u, v)

    def put(name, pixels):
        left, bottom, width, height = ATLAS[name]
        image[bottom : bottom + height, left : left + width] = np.clip(pixels, 0, 1)

    for name in ("cloth", "lining"):
        u, v = region(name)
        azimuth, slope = (u - 0.5) * 2 * np.pi, (1 - v) * SLOPE_MAX
        place = surface(azimuth, slope, 1.0)
        around = azimuth * np.interp(slope, _slopes, _open_radius)
        base = np.broadcast_to(color("cloth"), (*u.shape, 3))
        base = mix(base, "cloth_dark", 0.7 * step(0.45, 0.75, noise(place, 130)))
        base = mix(base, "cloth_faded", 0.45 * step(0.5, 0.78, noise(place + 400, 90)))
        base = mix(base, "cloth_dark", 0.5 * step(140, 15, slope))
        # Thread and grime, down to a couple of millimeters.
        base = base * (0.86 + 0.28 * noise(place + 900, 9, 3))[..., None]
        base = base * (1 + 0.05 * np.sin(slope * 1.9) * np.sin(around * 1.9))[..., None]
        # Seams: a shaded valley beside each one, a dark thread, and wear along its ridge.
        seam = np.abs((azimuth / PANEL + 0.5) % 1 - 0.5) * PANEL * np.interp(slope, _slopes, _open_radius)
        base = mix(base, "cloth_dark", 0.5 * step(34, 4, seam))
        base = mix(base, "seam", 0.8 * step(3.2, 1.2, seam) * step(0.2, 0.45, noise(place, 30)))
        base = mix(
            base,
            "cloth_faded",
            0.7 * step(8, 5, seam) * step(2.6, 4.4, seam) * step(0.45, 0.6, noise(place, 18)),
        )
        for patch in PATCHES.values():
            # The shadow a thick patch leaves around itself.
            turn, s = np.radians(patch["turn"]), patch["slope"]
            x, y = (
                (azimuth - np.radians(patch["azimuth"])) * np.interp(slope, _slopes, _open_radius),
                s - slope,
            )
            a, b = x * np.cos(turn) + y * np.sin(turn), y * np.cos(turn) - x * np.sin(turn)
            beyond = np.hypot(
                np.maximum(np.abs(a) - patch["width"] / 2, 0), np.maximum(np.abs(b) - patch["height"] / 2, 0)
            )
            base = mix(base, "seam", 0.6 * step(13, 1, beyond))
        edge = np.interp(azimuth, rim_azimuth, rim_slope, period=2 * np.pi) - slope
        offset, hole = np.stack([azimuth * 300, slope], -1), tear * [300, 1]
        for a, b in zip(hole, np.roll(hole, -1, 0)):
            f = np.clip(((offset - a) @ (b - a)) / ((b - a) @ (b - a)), 0, 1)
            edge = np.minimum(edge, np.linalg.norm(offset - a - f[..., None] * (b - a), axis=-1))
        # Wear: thin scratches that get denser toward the edge, and a pale frayed line on the edge itself.
        scratch = np.maximum(
            noise(place * [1, 1, 0.3] + 200, 11, 3), noise(place * [0.35, 0.35, 1] + 700, 10, 3)
        )
        base = mix(base, "cloth_dark", 0.35 * step(80, 10, edge) * step(0.35, 0.6, noise(place + 70, 40)))
        base = mix(base, "cloth_worn", 0.75 * step(0.0, 0.1, scratch - 0.6 - 0.16 * step(0, 60, edge)))
        base = mix(base, "cloth_worn", 0.6 * step(9, 1, edge) * step(0.3, 0.5, scratch))
        if name == "lining":
            base = mix(base, "cloth_dark", np.full(u.shape, 0.35)) * 0.72
        put(name, base)

    for name in ("blue", "red"):
        u, v = region(name)
        place = np.stack([u * 95, v * 105, np.full(u.shape, 40.0 if name == "blue" else 340.0)], -1)
        base = np.broadcast_to(color(name), (*u.shape, 3)) * (0.78 + 0.44 * noise(place, 24))[..., None]
        base = base * (1 + 0.07 * np.sin(u * 230) * np.sin(v * 250))[..., None]
        edge = np.minimum(np.minimum(u, 1 - u) * 95, np.minimum(v, 1 - v) * 105)
        base = base * (1 - 0.25 * step(16, 6, edge))[..., None]
        base = mix(base, f"{name}_worn", 0.7 * step(9, 2, edge) * step(0.35, 0.6, noise(place, 12)))
        base = mix(base, f"{name}_worn", 0.6 * step(0.62, 0.74, noise(place + 80, 14)))
        put(name, base)

    u, v = region("stitch")
    threads = 0.5 + 0.5 * np.sin((u * 5 + v * 2) * 2 * np.pi)
    put(
        "stitch",
        mix(
            np.broadcast_to(color("stitch"), (*u.shape, 3)),
            "stitch_dark",
            0.35 * threads + 0.45 * step(0.22, 0, np.minimum(u, 1 - u)),
        ),
    )

    # Metal and wood wrap around, so their noise is read on a cylinder.
    u, v = region("metal")
    place = np.stack([u * 420, 26 * np.cos(v * 2 * np.pi), 26 * np.sin(v * 2 * np.pi)], -1)
    base = np.broadcast_to(color("metal"), (*u.shape, 3)) * (0.8 + 0.4 * noise(place, 22))[..., None]
    base = mix(base, "metal_light", 0.7 * step(0.55, 0.72, noise(place * [0.25, 1, 1] + 300, 14)))
    rust = 0.5 * noise(place + 600, 26) + 0.5 * noise(place + 50, 8, 3)
    base = mix(base, "rust", 0.95 * step(0.54, 0.6, rust))
    base = mix(base, "rust_dark", 0.8 * step(0.6, 0.67, rust))
    put("metal", base)

    u, v = region("wire")
    place = np.stack([u * 1100, 8 * np.cos(v * 2 * np.pi), 8 * np.sin(v * 2 * np.pi)], -1)
    base = np.broadcast_to(color("wire"), (*u.shape, 3)) * (0.8 + 0.4 * noise(place, 30))[..., None]
    put("wire", mix(base, "rust", 0.95 * step(0.5, 0.58, noise(place + 90, 30))))

    u, v = region("wood")
    place = np.stack([u * 380, 26 * np.cos(v * 2 * np.pi), 26 * np.sin(v * 2 * np.pi)], -1)
    grain = noise(place * [0.12, 1, 1], 9, 3)
    base = mix(np.broadcast_to(color("wood"), (*u.shape, 3)), "wood_dark", 1.1 * step(0.42, 0.68, grain))
    base = base * (0.85 + 0.3 * noise(place, 60))[..., None]
    base = mix(base, "wood_dark", 0.5 * step(0.07, 0.045, u) * step(0.03, 0.045, u))
    chips = noise(place * [0.4, 1, 1] + 500, 7, 3)
    base = mix(base, "wood_chip", 0.75 * step(0.68, 0.74, chips))
    base = mix(base, "wood_chip", 0.7 * step(0.05, 0.01, u) * step(0.42, 0.55, chips))
    put("wood", base)

    u, v = region("body")
    outline = body_outline(1)
    travel = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(outline, axis=0), axis=1))])
    r, z = (np.interp(v, travel / travel[-1], outline[:, i]) for i in (0, 1))
    turn = u * 2 * np.pi - np.pi
    place = np.stack([r * np.sin(turn), -r * np.cos(turn), z], -1)
    base = mix(
        np.broadcast_to(color("body"), (*u.shape, 3)), "body_cloud", 0.9 * step(0.42, 0.72, noise(place, 95))
    )
    base = mix(base, "body_deep", 0.75 * step(-95, -137, z) + 0.35 * step(0.55, 0.75, noise(place + 250, 70)))
    base = mix(base, "body_cloud", 0.7 * step(0.7, 0.76, noise(place + 500, 9, 2)))
    put("body", base)

    u, v = region("eye")
    base = mix(
        np.broadcast_to(color("eye"), (*u.shape, 3)),
        "eye_light",
        0.55 * step(0.34, 0.08, np.hypot((u - 0.4) * 1.1, v - 0.72)),
    )
    put("eye", base)
    return image


# ================================================================ movement


def path(b, *marks):
    """Glide between (beat, value) marks and stand still at each of them."""
    beats, values = np.transpose(marks)
    i = int(np.clip(np.searchsorted(beats, b, side="right") - 1, 0, len(beats) - 2))
    f = np.clip((b - beats[i]) / (beats[i + 1] - beats[i]), 0, 1)
    return values[i] + (values[i + 1] - values[i]) * f * f * (3 - 2 * f)


def flick(b, *marks):
    """Jump off at each (beat, value) mark and coast into the next, like a rib springing out."""
    beats, values = np.transpose(marks)
    i = int(np.clip(np.searchsorted(beats, b, side="right") - 1, 0, len(beats) - 2))
    f = np.clip((b - beats[i]) / (beats[i + 1] - beats[i]), 0, 1)
    return values[i] + (values[i + 1] - values[i]) * (1 - (1 - f) ** 3)


def pose(clip, b):
    """Openness, lift in mm, tilt (forward, sideways) in degrees, body squash, eye turn and eyelids at one beat."""
    p = {"open": 0.0, "lift": 0.0, "forward": 0.0, "side": 0.0, "squash": 0.0, "look": 0.0, "lids": 1.0}
    if clip == "open":
        # One push for each of the five rising chimes at beats 0, 0.5, 1, 1.5 and 2.
        p["open"] = (
            flick(b, (0, 0), (0.5, 0.14), (1, 0.34), (1.5, 0.58), (2, 0.82), (2.5, 1))
            if b < 2.5
            else path(b, (2.5, 1), (2.9, 0.955), (3.4, 1), (4, 1))
        )
        p["lift"] = path(b, (0, 0), (0.3, -5), (2.4, 20), (3.3, 6), (4, 0))
        p["side"] = path(b, (0, 0), (0.5, 2.5), (1, -2.5), (1.5, 2), (2, -1.5), (2.5, 0.8), (3.2, 0), (4, 0))
        p["squash"] = path(
            b,
            (0, 0),
            (0.25, 0.05),
            (0.5, 0.01),
            (0.75, 0.05),
            (1, 0.01),
            (1.25, 0.04),
            (1.5, 0),
            (2, 0.02),
            (2.4, -0.05),
            (3, 0.02),
            (4, 0),
        )
        p["lids"] = path(b, (0, 1), (0.2, 0.55), (1.6, 0.7), (2.1, 1.14), (3, 1.05), (4, 1))
    elif clip == "close":
        p["open"] = path(b, (0, 1), (2, 0)) if b < 2 else path(b, (2, 0), (2.6, 0.045), (3.3, 0), (4, 0))
        p["lift"] = path(b, (0, 0), (0.4, 4), (2, -14), (3.2, 3), (4, 0))
        p["forward"] = path(b, (0, 0), (1.8, 4), (3, -1), (4, 0))
        p["squash"] = path(b, (0, 0), (0.5, -0.03), (2, 0.035), (2.7, -0.01), (4, 0))
        p["lids"] = path(b, (0, 1), (1.2, 0.85), (1.9, 0.12), (2.3, 0.12), (2.7, 1), (4, 1))
    elif clip == "rest":
        # Two slow breaths and one long drift. Everything stands still where the loop joins.
        p["open"] = 0.05 * (1 - np.cos(b * np.pi / 2)) / 2
        p["squash"] = 0.02 * (1 - np.cos(b * np.pi / 2)) / 2
        p["lift"] = 14 * (1 - np.cos(b * np.pi / 4)) / 2
        p["side"] = path(b, (0, 0), (2, 2.4), (5.5, -2.4), (8, 0))
        p["forward"] = path(b, (0, 0), (3, -1.8), (6, 1.2), (8, 0))
        p["look"] = path(b, (0, 0), (2.4, 0), (3, 5), (5, 5), (5.6, -3), (7, -3), (8, 0))
        p["lids"] = path(b, (0, 1), (4.6, 1), (4.8, 0.08), (5.05, 1), (8, 1))
    elif clip == "listen":
        # She perks up and lifts her hem, looks one way, then the other, and settles.
        p["open"] = path(b, (0, 0), (0.6, 0.12), (3, 0.1), (4, 0))
        p["lift"] = path(b, (0, 0), (0.6, 10), (3, 7), (4, 0))
        p["squash"] = path(b, (0, 0), (0.5, -0.03), (1.2, 0), (4, 0))
        p["look"] = path(b, (0, 0), (0.4, 0), (0.9, 17), (1.9, 17), (2.4, -15), (3.2, -15), (3.8, 0), (4, 0))
        p["side"] = path(b, (0, 0), (0.5, 0), (1.1, 6), (1.9, 6), (2.6, -5), (3.2, -5), (4, 0))
        p["lids"] = path(b, (0, 1), (0.5, 1.15), (1.95, 1.12), (2.1, 0.1), (2.3, 1.1), (3.3, 1.05), (4, 1))
    return p


# ================================================================ into Blender


def make_materials(pixels):
    image = bpy.data.images.new("umbrelline", TEXTURE, TEXTURE, alpha=False)
    image.pixels.foreach_set(
        np.concatenate([pixels, np.ones((TEXTURE, TEXTURE, 1))], -1).astype(np.float32).ravel()
    )
    image.update()
    image.pack()
    made = {}
    for name, (roughness, metallic) in MATERIALS.items():
        material = made[name] = bpy.data.materials.new(name)
        material.use_backface_culling = True
        nodes = material.node_tree.nodes
        shader = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
        shader.inputs["Roughness"].default_value = roughness
        shader.inputs["Metallic"].default_value = metallic
        if name == "body":
            shader.inputs["Alpha"].default_value = BODY_OPACITY
        texture = nodes.new("ShaderNodeTexImage")
        texture.image = image
        material.node_tree.links.new(texture.outputs["Color"], shader.inputs["Base Color"])
    return made


def make_object(name, mesh, materials, parent, origin=lambda t: 0.0, moves=True):
    vertices = lambda t: (mesh.at(t) - [0, 0, origin(t)]) * MM
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices(1).tolist(), [], mesh.faces)
    layer = data.uv_layers.new(name="UVMap")
    layer.uv.foreach_set("vector", np.array([c for face in mesh.uvs for c in face], np.float32).ravel())
    data.materials.append(materials[mesh.surface_name])
    data.shade_smooth()
    data.set_sharp_from_angle(angle=np.radians(mesh.crease))
    if data.validate(verbose=True):
        raise ValueError(f"{name} has broken faces")
    thing = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(thing)
    thing.parent = parent
    thing.location.z = origin(1) * MM
    if moves:
        thing.shape_key_add(name="open")
        for label, t in reversed(POSES.items()):
            if label != "open":
                key = thing.shape_key_add(name=label, from_mix=False)
                key.value = 0
                key.points.foreach_set("co", vertices(t).astype(np.float32).ravel())
        data.shape_keys.name = name
    return thing


def animate(root, things):
    scene = bpy.context.scene
    frames_per_minute = BEATS_PER_MINUTE * FRAMES_PER_BEAT
    if frames_per_minute % 60:
        raise ValueError(
            f"{frames_per_minute / 60} frames a second: choose FRAMES_PER_BEAT so this is a whole number"
        )
    scene.render.fps = frames_per_minute // 60
    stops = list(POSES.values())
    slide = lambda values, t: np.interp(t, stops, [values(s) for s in stops])
    # The exporter keeps the first frame of the last track as the pose without a clip. That has to be `rest`.
    for clip in sorted(CLIPS, key=lambda name: name == "rest"):
        frames = np.arange(CLIPS[clip] * FRAMES_PER_BEAT + 1)
        poses = [pose(clip, f / FRAMES_PER_BEAT) for f in frames]
        take = lambda name: np.array([p[name] for p in poses])
        openness, squash = take("open"), take("squash")
        still = np.zeros(len(frames))
        curves = {
            root: {
                "location": (still, still, take("lift") * MM),
                "rotation_euler": (np.radians(take("forward")), np.radians(take("side")), still),
            },
            things["runner"]: {"location": (still, still, slide(runner_height, openness) * MM)},
            # The body stretches up from its bottom.
            things["body"]: {
                "location": (still, still, -slide(body_bottom, openness) * squash * MM),
                "scale": (1 - squash / 2, 1 - squash / 2, 1 + squash),
            },
            things["eyes"]: {
                "location": (still, still, slide(eye_height, openness) * MM),
                "rotation_euler": (still, still, np.radians(take("look"))),
                "scale": (still + 1, still + 1, take("lids")),
            },
        }
        weights = {}
        for label, stop in POSES.items():
            if label != "open":
                weights[f'key_blocks["{label}"].value'] = (
                    np.interp(openness, stops, [float(s == stop) for s in stops]),
                )
        for name in ("cloth", "ribs", "body", "eyes"):
            curves[things[name].data.shape_keys] = weights

        action = bpy.data.actions.new(clip)
        for owner, channels in curves.items():
            slot = action.slots.new(id_type=owner.id_type, name=owner.name)
            bag = anim_utils.action_ensure_channelbag_for_slot(action, slot)
            for data_path, values in channels.items():
                for index, line in enumerate(values):
                    curve = bag.fcurves.new(data_path, index=index)
                    curve.keyframe_points.add(len(frames))
                    curve.keyframe_points.foreach_set("co", np.stack([frames, line], 1).ravel())
                    for point in curve.keyframe_points:
                        point.interpolation = "LINEAR"
                    curve.update()
            track = owner.animation_data_create().nla_tracks.new()
            track.name = clip
            strip = track.strips.new(clip, 0, action)
            strip.action_slot = slot


def runner_height(t):
    """The top of the runner: just under the body when open, and up inside its hollow when closed."""
    return body_bottom(t) - 1 + (1 - t) * (RUNNER_TUCKED + 1)


def main():
    out = Path(sys.argv[sys.argv.index("--") + 1]).resolve() if "--" in sys.argv else OUT
    bpy.ops.wm.read_factory_settings(use_empty=True)

    azimuths, slope, triangles, tear = cloth_grid()
    tear[:, 0] = (tear[:, 0] + np.pi) % (2 * np.pi) - np.pi
    materials = make_materials(paint(azimuths[-1], slope[-1], tear))

    root = bpy.data.objects.new("umbrelline", None)
    bpy.context.scene.collection.objects.link(root)
    flip = lambda points: list(reversed(points))
    pole = [(POLE_RADIUS, HANDLE["top"] - 3), (POLE_RADIUS, 0), (POLE_RADIUS, POLE_HALF)]
    things = {
        "pole": make_object("pole", lathe(lambda t: pole, POLE_SIDES, "metal"), materials, root, moves=False),
        "tip": make_object("tip", lathe(lambda t: TIP, POLE_SIDES, "metal", u=(0.55, 0.85)), materials, root, moves=False),
        "handle": make_object("handle", handle(), materials, root, moves=False),
        "runner": make_object(
            "runner", lathe(lambda t: flip([(r, z + runner_height(t)) for r, z in RUNNER]), POLE_SIDES, "metal", u=(0.1, 0.35)),
            materials, root, runner_height, moves=False,
        ),
        "ribs": make_object("ribs", ribs(), materials, root),
        "cloth": make_object("cloth", cloth(azimuths, slope, triangles), materials, root),
        "body": make_object("body", body(), materials, root),
    }  # fmt: skip
    things["eyes"] = make_object("eyes", eyes(), materials, things["body"], eye_height)
    animate(root, things)

    out.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out), export_format="GLB", export_yup=True, export_image_format="JPEG", export_image_quality=JPEG_QUALITY,
        export_animation_mode="ACTIONS", export_merge_animation="ACTION", export_morph=True, export_morph_normal=True,
        export_optimize_animation_size=True, export_extras=False, export_cameras=False, export_lights=False,
    )  # fmt: skip
    print(f"WROTE {out} {out.stat().st_size} bytes")


if __name__ == "__main__":
    main()
