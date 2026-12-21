"""Generates 3 bespoke, filigree character .glb assets:
- deer.glb: graceful European stag with 3-joint legs, cupped ears & 10-point filigree antlers
- wolf.glb: lean timber wolf with tapered muzzle, pointed ears, angled hocks & sweeping tail
- human_parts.glb: 17 anatomically proportioned (1:7 head-to-body), pivot-accurate modular meshes

Coordinate rule: -Y is forward in Blender (+Z forward in Three.js), +Z is up in Blender.
"""
import math
import os
import bpy
import bmesh
from mathutils import Vector
from blender_utils import (
    export_glb,
    join_evaluated_meshes,
    make_box,
    make_cylinder,
    make_profile_mesh,
    make_skin_skeleton,
    make_sphere,
    make_tube_curve,
)


def _srgb(r, g, b):
    """Converts sRGB [0..1] colors to linear RGB for Blender float_color / glTF COLOR_0."""
    def conv(c):
        return ((c + 0.055) / 1.055) ** 2.4 if c > 0.04045 else c / 12.92
    return (conv(r), conv(g), conv(b))


def _colorize_by_position(obj, color_fn):
    col_layer = obj.data.color_attributes.get('Color')
    if col_layer is None:
        return
    for poly in obj.data.polygons:
        for li in poly.loop_indices:
            vi = obj.data.loops[li].vertex_index
            co = obj.data.vertices[vi].co
            r, g, b = color_fn(co)
            col_layer.data[li].color = (r, g, b, 1.0)


def _make_diamond_blade(name, z0, z1, w_base, w_tip, t_base, t_tip, loc=(0, 0, 0)):
    """Builds a crisp diamond-cross-section tapered sword or spear blade along +Z."""
    bm = bmesh.new()
    n_steps = 6
    rings = []
    for i in range(n_steps):
        f = i / (n_steps - 1)
        z = z0 + (z1 - z0) * f
        # Slight graceful swell then sharp needle taper in final third
        taper = 1.0 - 0.18 * f if f < 0.72 else max(0.0, 0.87 * (1.0 - (f - 0.72) / 0.28))
        hw = (w_base * (1.0 - f) + w_tip * f) * 0.5
        if f > 0.72:
            hw = max(w_tip * 0.5, w_base * 0.42 * (1.0 - (f - 0.72) / 0.28))
        ht = (t_base * (1.0 - f) + t_tip * f) * 0.5
        if i == n_steps - 1:
            tip_v = bm.verts.new((0.0, 0.0, z1))
            rings.append([tip_v])
        else:
            v_r = bm.verts.new((hw, 0.0, z))
            v_f = bm.verts.new((0.0, -ht, z))
            v_l = bm.verts.new((-hw, 0.0, z))
            v_b = bm.verts.new((0.0, ht, z))
            rings.append([v_r, v_f, v_l, v_b])

    for i in range(n_steps - 2):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(4):
            nk = (k + 1) % 4
            bm.faces.new((r0[k], r0[nk], r1[nk], r1[k]))
    # Tip pyramid
    last_ring = rings[-2]
    tip_v = rings[-1][0]
    for k in range(4):
        nk = (k + 1) % 4
        bm.faces.new((last_ring[k], last_ring[nk], tip_v))
    # Cap base
    bm.faces.new((rings[0][3], rings[0][2], rings[0][1], rings[0][0]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    m = bpy.data.meshes.new(name)
    bm.to_mesh(m)
    bm.free()
    obj = bpy.data.objects.new(name, m)
    obj.location = loc
    bpy.context.scene.collection.objects.link(obj)
    return obj


def _make_cupped_ear(name, length, width, thickness, loc, rot):
    """Builds a delicate tapered leaf/triangular animal ear."""
    rings = [
        (0.0, width * 0.42, thickness * 0.65, 0.0, 0.0),
        (length * 0.35, width * 0.52, thickness * 0.42, 0.0, -thickness * 0.2),
        (length * 0.72, width * 0.34, thickness * 0.28, 0.0, -thickness * 0.15),
        (length, width * 0.07, thickness * 0.10, 0.0, 0.0),
    ]
    return make_profile_mesh(name, rings, segs=8, loc=loc, rot=rot)


# ─────────────────────────────────────────────────────────────────────────────
# 1. FILIGREE EUROPEAN STAG (deer.glb)
# ─────────────────────────────────────────────────────────────────────────────

def build_deer(out_dir, mats):
    # Graceful, lean anatomical stag body facing -Y (total shoulder height ~0.88m, antlers ~1.46m)
    verts = [
        (0.0, -0.27, 0.73),   # 0 chest/withers
        (0.0, 0.03, 0.72),    # 1 slender mid-back / tucked waist
        (0.0, 0.33, 0.75),    # 2 muscular hindquarters
        (0.0, -0.37, 0.90),   # 3 lower arched neck
        (0.0, -0.45, 1.07),   # 4 upper slender neck
        (0.0, -0.52, 1.15),   # 5 cranium / brow
        (0.0, -0.62, 1.12),   # 6 bridge of muzzle
        (0.0, -0.71, 1.09),   # 7 delicate nose tip
        (0.0, 0.45, 0.71),    # 8 small white tail
        # Front-Left 3-joint leg (shoulder -> knee -> fetlock -> hoof at z=0.015)
        (-0.095, -0.26, 0.52), (-0.092, -0.27, 0.33), (-0.088, -0.28, 0.13), (-0.088, -0.30, 0.018),  # 9..12
        # Front-Right 3-joint leg
        (0.095, -0.26, 0.52),  (0.092, -0.27, 0.33),  (0.088, -0.28, 0.13),  (0.088, -0.30, 0.018),   # 13..16
        # Rear-Left 3-joint leg with angled backward hock!
        (-0.105, 0.33, 0.55),  (-0.100, 0.41, 0.36),  (-0.094, 0.36, 0.14),  (-0.094, 0.34, 0.018),   # 17..20
        # Rear-Right 3-joint leg with angled backward hock!
        (0.105, 0.33, 0.55),   (0.100, 0.41, 0.36),   (0.094, 0.36, 0.14),   (0.094, 0.34, 0.018),    # 21..24
    ]
    edges = [
        (0, 1), (1, 2), (0, 3), (3, 4), (4, 5), (5, 6), (6, 7), (2, 8),
        (0, 9), (9, 10), (10, 11), (11, 12),
        (0, 13), (13, 14), (14, 15), (15, 16),
        (2, 17), (17, 18), (18, 19), (19, 20),
        (2, 21), (21, 22), (22, 23), (23, 24),
    ]
    radii = [
        (0.125, 0.155), (0.102, 0.122), (0.128, 0.140),
        (0.072, 0.086), (0.054, 0.062), (0.062, 0.064), (0.038, 0.036), (0.024, 0.022), (0.034, 0.036),
        (0.044, 0.048), (0.025, 0.026), (0.016, 0.016), (0.019, 0.022),
        (0.044, 0.048), (0.025, 0.026), (0.016, 0.016), (0.019, 0.022),
        (0.056, 0.062), (0.028, 0.030), (0.016, 0.016), (0.019, 0.022),
        (0.056, 0.062), (0.028, 0.030), (0.016, 0.016), (0.019, 0.022),
    ]
    body_raw = make_skin_skeleton('DeerBody', verts, edges, radii, subsurf=2, mat=mats['wildlife'])

    parts = [(body_raw, (1.0, 1.0, 1.0))]

    # Delicate cupped deer ears tucked firmly into skull sides
    parts.append((_make_cupped_ear('DeerEarL', 0.140, 0.064, 0.018, (-0.034, -0.495, 1.150), (-0.26, -0.76, 0.22)), _srgb(0.56, 0.34, 0.18)))
    parts.append((_make_cupped_ear('DeerEarR', 0.140, 0.064, 0.018, (0.034, -0.495, 1.150), (-0.26, 0.76, -0.22)), _srgb(0.56, 0.34, 0.18)))

    # Small dark eyes cleanly half-recessed into skull brow
    parts.append((make_sphere('DeerEyeL', 0.0105, segs=8, rings=6, loc=(-0.043, -0.556, 1.148)), _srgb(0.06, 0.05, 0.04)))
    parts.append((make_sphere('DeerEyeR', 0.0105, segs=8, rings=6, loc=(0.043, -0.556, 1.148)), _srgb(0.06, 0.05, 0.04)))

    # Ultra-filigree 10-point branching stag antlers rooted solidly inside cranium!
    antler_col = _srgb(0.84, 0.77, 0.62)
    for side in (-1.0, 1.0):
        # Sweeping main beam starting embedded inside skull at z=1.162
        main_beam = [
            (side * 0.026, -0.505, 1.162, 0.013),
            (side * 0.088, -0.465, 1.275, 0.011),
            (side * 0.180, -0.415, 1.375, 0.0095),
            (side * 0.252, -0.435, 1.475, 0.0075),
            (side * 0.272, -0.485, 1.555, 0.003),
        ]
        # Forward brow tine
        brow_tine = [
            (side * 0.064, -0.482, 1.230, 0.009),
            (side * 0.086, -0.580, 1.275, 0.0065),
            (side * 0.080, -0.650, 1.335, 0.0028),
        ]
        # Mid trez tine curving forward & upward
        trez_tine = [
            (side * 0.152, -0.432, 1.345, 0.0085),
            (side * 0.188, -0.520, 1.415, 0.006),
            (side * 0.183, -0.580, 1.485, 0.0028),
        ]
        # Upper inner crown fork
        crown_in = [
            (side * 0.232, -0.422, 1.445, 0.0075),
            (side * 0.192, -0.432, 1.525, 0.005),
            (side * 0.172, -0.452, 1.585, 0.0028),
        ]
        # Rear crown point
        crown_back = [
            (side * 0.218, -0.422, 1.425, 0.007),
            (side * 0.252, -0.352, 1.505, 0.005),
            (side * 0.262, -0.312, 1.555, 0.0028),
        ]
        for idx, curve in enumerate((main_beam, brow_tine, trez_tine, crown_in, crown_back)):
            parts.append((make_tube_curve(f'Antler_{side}_{idx}', curve, segs=6), antler_col))

    deer = join_evaluated_meshes(parts, 'Deer', mats['wildlife'], smooth=True, bake_ao=False)

    def paint(co):
        # Eyes (tight bounding radius so dark color never bleeds onto face)
        if abs(abs(co.x) - 0.043) < 0.0115 and abs(co.y + 0.556) < 0.0115 and abs(co.z - 1.148) < 0.0115:
            return _srgb(0.06, 0.04, 0.03)
        # Ivory antlers
        if co.z > 1.205 and abs(co.x) > 0.025 and co.y < -0.28:
            if co.z > 1.265 or abs(co.x) > 0.135 or co.y < -0.535:
                tip_t = max(0.0, min(1.0, (co.z - 1.21) / 0.35))
                return _srgb(0.68 + 0.22 * tip_t, 0.60 + 0.24 * tip_t, 0.46 + 0.26 * tip_t)
        # Dark cloven hooves & lower stockings
        if co.z < 0.075:
            return _srgb(0.16, 0.12, 0.09)
        if co.z < 0.22:
            t = (co.z - 0.075) / 0.145
            return _srgb(0.32 + 0.22 * t, 0.20 + 0.13 * t, 0.12 + 0.06 * t)
        # Dark nose leather
        if co.y < -0.675:
            return _srgb(0.16, 0.12, 0.10)
        # White rump mirror & tail underside
        if co.y > 0.37 and 0.58 < co.z < 0.80:
            return _srgb(0.90, 0.86, 0.78)
        # Warm cream throat & tucked belly
        if (co.z < 0.62 and abs(co.x) < 0.082 and -0.26 < co.y < 0.28) or (co.y < -0.41 and 0.74 < co.z < 1.06 and abs(co.x) < 0.044):
            return _srgb(0.84, 0.76, 0.63)
        # Rich warm European red-deer chestnut coat (slightly deeper along spine)
        top_shade = 0.84 if co.z > 0.79 and abs(co.x) < 0.085 else 1.0
        return _srgb(0.58 * top_shade, 0.35 * top_shade, 0.18 * top_shade)

    _colorize_by_position(deer, paint)
    export_glb(os.path.join(out_dir, 'deer.glb'), [deer])


# ─────────────────────────────────────────────────────────────────────────────
# 2. AGILE TIMBER WOLF (wolf.glb)
# ─────────────────────────────────────────────────────────────────────────────

def build_wolf(out_dir, mats):
    # Lean predatory timber-wolf anatomy facing -Y (shoulder height ~0.58m, length ~1.1m)
    verts = [
        (0.0, -0.27, 0.47),   # 0 deep athletic chest / ruff
        (0.0, 0.03, 0.46),    # 1 lean tucked waist
        (0.0, 0.30, 0.47),    # 2 agile hips
        (0.0, -0.39, 0.55),   # 3 proud neck with ruff
        (0.0, -0.49, 0.60),   # 4 wedge skull
        (0.0, -0.62, 0.57),   # 5 tapered muzzle bridge
        (0.0, -0.73, 0.555),  # 6 pointed black nose
        # Front-Left 3-joint canine leg
        (-0.095, -0.26, 0.33), (-0.092, -0.25, 0.17), (-0.090, -0.27, 0.022),  # 7..9
        # Front-Right 3-joint canine leg
        (0.095, -0.26, 0.33),  (0.092, -0.25, 0.17),  (0.090, -0.27, 0.022),   # 10..12
        # Rear-Left 3-joint canine leg with angled hock
        (-0.098, 0.31, 0.34),  (-0.095, 0.39, 0.20),  (-0.092, 0.34, 0.022),   # 13..15
        # Rear-Right 3-joint canine leg with angled hock
        (0.098, 0.31, 0.34),   (0.095, 0.39, 0.20),   (0.092, 0.34, 0.022),    # 16..18
    ]
    edges = [
        (0, 1), (1, 2), (0, 3), (3, 4), (4, 5), (5, 6),
        (0, 7), (7, 8), (8, 9),
        (0, 10), (10, 11), (11, 12),
        (2, 13), (13, 14), (14, 15),
        (2, 16), (16, 17), (17, 18),
    ]
    radii = [
        (0.118, 0.138), (0.084, 0.100), (0.098, 0.110),
        (0.092, 0.098), (0.078, 0.076), (0.038, 0.036), (0.020, 0.018),
        (0.038, 0.042), (0.024, 0.024), (0.026, 0.030),
        (0.038, 0.042), (0.024, 0.024), (0.026, 0.030),
        (0.048, 0.054), (0.026, 0.028), (0.026, 0.030),
        (0.048, 0.054), (0.026, 0.028), (0.026, 0.030),
    ]
    body_raw = make_skin_skeleton('WolfBody', verts, edges, radii, subsurf=2, mat=mats['wildlife'])
    parts = [(body_raw, (1.0, 1.0, 1.0))]

    # Tall alert pointed wolf ears rooted firmly into the cranium
    parts.append((_make_cupped_ear('WolfEarL', 0.125, 0.064, 0.020, (-0.038, -0.465, 0.616), (0.12, -0.22, 0.16)), _srgb(0.28, 0.28, 0.31)))
    parts.append((_make_cupped_ear('WolfEarR', 0.125, 0.064, 0.020, (0.038, -0.465, 0.616), (0.12, 0.22, -0.16)), _srgb(0.28, 0.28, 0.31)))

    # Sweeping bushy tapered tail
    tail_pts = [
        (0.0, 0.34, 0.47, 0.036),
        (0.0, 0.48, 0.40, 0.052),
        (0.0, 0.62, 0.31, 0.056),
        (0.0, 0.74, 0.27, 0.040),
        (0.0, 0.83, 0.30, 0.015),
    ]
    parts.append((make_tube_curve('WolfTail', tail_pts, segs=8), _srgb(0.32, 0.32, 0.35)))

    # Crisp pale amber predatory eyes half-recessed into brow
    parts.append((make_sphere('WolfEyeL', 0.0095, segs=8, rings=6, loc=(-0.039, -0.548, 0.606)), _srgb(0.92, 0.66, 0.18)))
    parts.append((make_sphere('WolfEyeR', 0.0095, segs=8, rings=6, loc=(0.039, -0.548, 0.606)), _srgb(0.92, 0.66, 0.18)))

    wolf = join_evaluated_meshes(parts, 'Wolf', mats['wildlife'], smooth=True, bake_ao=False)

    def paint(co):
        # Amber eyes (tight sphere check so color never bleeds onto snout/cheeks)
        if abs(abs(co.x) - 0.039) < 0.0105 and abs(co.y + 0.548) < 0.0105 and abs(co.z - 0.606) < 0.0105:
            return _srgb(0.92, 0.66, 0.18)
        # Black nose & muzzle tip
        if co.y < -0.685:
            return _srgb(0.11, 0.11, 0.13)
        # Dark ear backs/tips & tail tip
        if co.y > 0.68 or co.z > 0.68:
            return _srgb(0.20, 0.21, 0.24)
        # Dark charcoal dorsal saddle across back & neck
        if co.z > 0.50 and -0.44 < co.y < 0.36 and abs(co.x) < 0.095:
            return _srgb(0.24, 0.25, 0.28)
        # Pale cream chest, jaw underside & belly
        if (co.z < 0.39 and abs(co.x) < 0.080 and -0.45 < co.y < 0.25) or (co.y < -0.49 and co.z < 0.555):
            return _srgb(0.76, 0.74, 0.69)
        # Darker paws
        if co.z < 0.08:
            return _srgb(0.28, 0.28, 0.30)
        # Grizzled warm timber-wolf flanks
        return _srgb(0.46, 0.45, 0.43)

    _colorize_by_position(wolf, paint)
    export_glb(os.path.join(out_dir, 'wolf.glb'), [wolf])


# ─────────────────────────────────────────────────────────────────────────────
# 3. FILIGREE MODULAR HUMANOID PARTS (human_parts.glb — 17 named meshes)
#    Proportions: 1.62m total height, ~1:7 head-to-body ratio, anatomical joints
#    - Torso & Belt & Quiver origin at waist (world y = 0.96)
#    - Head & Hair & HairAlt & Helm origin at head center (world y = 1.50)
#    - Leg origin at HIP JOINT (world y = 0.78, sole at z = -0.78)
#    - Arm & Cloak origin at SHOULDER JOINT (world y = 1.29, hand grip at z = -0.50, y = -0.056)
#    - Weapons & Shield origin at HAND GRIP (0, 0, 0)
# ─────────────────────────────────────────────────────────────────────────────

def build_human_parts(out_dir, mats):
    parts = []

    # 1. TORSO: Slender anatomical belted tunic with pleated skirt, collar & smooth shoulder cap sleeves
    #    Origin z = 0 corresponds to world y = 0.96 (waist)
    tunic_rings = [
        (-0.40, 0.172, 0.134, 0.0, 0.004, 0.062, 8),   # flared pleated skirt hem (clears swinging legs cleanly!)
        (-0.28, 0.156, 0.118, 0.0, 0.003, 0.046, 8),   # mid skirt
        (-0.14, 0.136, 0.100, 0.0, 0.002, 0.022, 8),   # upper hip
        (-0.02, 0.102, 0.072, 0.0, 0.000, 0.008, 8),   # cinched waist under belt
        (0.04,  0.106, 0.075, 0.0, -0.004, 0.0, 0),    # ribcage base
        (0.16,  0.132, 0.085, 0.0, -0.008, 0.0, 0),    # sculpted chest
        (0.27,  0.150, 0.082, 0.0, -0.005, 0.0, 0),    # upper chest / deltoid line
        (0.34,  0.152, 0.072, 0.0, 0.000, 0.0, 0),     # tapered shoulders (world y=1.30)
        (0.38,  0.078, 0.064, 0.0, 0.002, 0.0, 0),     # trapezius slope
        (0.405, 0.054, 0.054, 0.0, 0.002, 0.0, 0),     # tunic collar rim (world y=1.365)
    ]
    torso_body = make_profile_mesh('TorsoBody', tunic_rings, segs=18)

    # Embroidered neckline collar ring
    collar = make_profile_mesh('TorsoCollar', [
        (0.382, 0.068, 0.062, 0.0, -0.003),
        (0.402, 0.060, 0.058, 0.0, -0.002),
        (0.414, 0.050, 0.050, 0.0, 0.000),
    ], segs=16)

    # Smooth rounded shoulder cap-sleeves enclosing the arm pivot cleanly (zero shoulder gap or skin poke-through!)
    sleeve_rings = [
        (0.036, 0.022, 0.024),
        (0.015, 0.050, 0.052),
        (-0.045, 0.056, 0.056),
        (-0.125, 0.048, 0.048),
        (-0.155, 0.050, 0.050),  # neat cuffed sleeve hem
    ]
    sleeve_l = make_profile_mesh('SleeveL', sleeve_rings, segs=14, loc=(-0.152, 0.0, 0.332), rot=(0.0, -0.22, 0.0))
    sleeve_r = make_profile_mesh('SleeveR', sleeve_rings, segs=14, loc=(0.152, 0.0, 0.332), rot=(0.0, 0.22, 0.0))

    parts.append(join_evaluated_meshes([
        (torso_body, (1.0, 1.0, 1.0)),
        (collar, (1.0, 0.96, 0.88)),
        (sleeve_l, (0.96, 0.96, 0.96)),
        (sleeve_r, (0.96, 0.96, 0.96)),
    ], 'Torso', mats['character'], smooth=True, bake_ao=False))

    # 2. BELT: Rich saddle-leather belt, flush diagonal baldric strap, brass buckle & hip pouch!
    #    Origin z = 0 matches Torso (world y = 0.96)
    belt_ring = make_profile_mesh('BeltMain', [
        (-0.028, 0.116, 0.084, 0.0, 0.0),
        (0.022,  0.115, 0.084, 0.0, 0.0),
    ], segs=18)
    buckle_frame = make_box('BeltBuckle', (0.042, 0.014, 0.046), loc=(0.0, -0.086, -0.003), bevel=0.004)
    belt_tongue = make_box('BeltTongue', (0.020, 0.010, 0.13), loc=(-0.032, -0.092, -0.075), rot=(0.10, 0.0, 0.08), bevel=0.003)
    # Flush diagonal leather baldric curving cleanly outside tunic chest & back
    baldric_pts = [
        (0.102, -0.038, 0.365, 0.013),
        (0.062, -0.096, 0.240, 0.012),
        (0.005, -0.098, 0.130, 0.012),
        (-0.068, -0.078, 0.038, 0.012),
        (-0.118, -0.008, -0.004, 0.013),
        (-0.062, 0.086, 0.085, 0.012),
        (0.028, 0.094, 0.235, 0.012),
        (0.102, 0.042, 0.365, 0.013),
    ]
    baldric = make_tube_curve('BeltBaldric', baldric_pts, segs=6, cap_ends=False)
    # Compact hip leather pouch
    pouch = make_sphere('BeltPouch', 0.042, segs=10, rings=7, loc=(-0.128, 0.018, -0.065), scale=(0.60, 0.95, 1.15))
    parts.append(join_evaluated_meshes([
        (belt_ring, _srgb(0.30, 0.18, 0.10)),
        (belt_tongue, _srgb(0.26, 0.15, 0.08)),
        (baldric, _srgb(0.34, 0.21, 0.12)),
        (pouch, _srgb(0.36, 0.22, 0.12)),
        (buckle_frame, _srgb(0.92, 0.74, 0.30)),
    ], 'Belt', mats['char_leather'], smooth=True, bake_ao=False))

    # 3. HEAD: Refined realistic oval head + slender neck + subtle nose, jaw & ears (1:7 ratio!)
    #    Origin z = 0 corresponds to world y = 1.50
    head_rings = [
        (-0.165, 0.044, 0.044, 0.0, 0.004),   # neck base tucked inside collar (world y=1.335)
        (-0.115, 0.038, 0.040, 0.0, 0.004),   # slender throat/neck
        (-0.095, 0.046, 0.056, 0.0, -0.016),  # chin & jaw tip
        (-0.060, 0.064, 0.075, 0.0, -0.012),  # lower jaw / mouth
        (-0.020, 0.076, 0.084, 0.0, -0.008),  # cheekbones
        (0.025,  0.080, 0.090, 0.0, -0.004),  # brow / temples
        (0.075,  0.076, 0.086, 0.0, 0.002),   # upper cranium
        (0.112,  0.054, 0.062, 0.0, 0.004),   # crown
        (0.126,  0.018, 0.020, 0.0, 0.004),   # apex (world y=1.626)
    ]
    head_mesh = make_profile_mesh('HeadSculpt', head_rings, segs=18)
    # Delicate sculpted nose bridge (not a clown ball!)
    nose_rings = [
        (-0.038, 0.012, 0.014, 0.0, -0.086),
        (-0.022, 0.015, 0.018, 0.0, -0.094),
        (0.015,  0.010, 0.010, 0.0, -0.088),
    ]
    nose = make_profile_mesh('HeadNose', nose_rings, segs=8)
    # Subtle ears
    ear_l = make_sphere('HeadEarL', 0.020, segs=7, rings=5, loc=(-0.078, 0.004, -0.008), scale=(0.45, 0.72, 1.15))
    ear_r = make_sphere('HeadEarR', 0.020, segs=7, rings=5, loc=(0.078, 0.004, -0.008), scale=(0.45, 0.72, 1.15))

    head_obj = join_evaluated_meshes([
        (head_mesh, (1.0, 1.0, 1.0)),
        (nose, (0.99, 0.95, 0.93)),
        (ear_l, (0.96, 0.90, 0.87)),
        (ear_r, (0.96, 0.90, 0.87)),
    ], 'Head', mats['char_skin'], smooth=True, bake_ao=False)
    # Subtle miniature ambient shading under chin & eye sockets (keeps skin tint intact)
    def shade_head(co):
        if co.z < -0.098 and co.y < -0.01:
            return (0.86, 0.82, 0.80)  # under-chin shadow
        if -0.010 < co.z < 0.022 and co.y < -0.068 and 0.018 < abs(co.x) < 0.048:
            return (0.84, 0.80, 0.78)  # subtle eye hollow definition
        return (1.0, 1.0, 1.0)
    _colorize_by_position(head_obj, shade_head)
    parts.append(head_obj)

    # 4. HAIR (Swept medieval/ancient layered short-medium hair, origin at world y = 1.50)
    hair_rings = [
        (-0.075, 0.064, 0.068, 0.0, 0.036, 0.04, 6),  # nape locks
        (-0.025, 0.084, 0.088, 0.0, 0.016, 0.03, 6),  # side volume behind ears
        (0.030,  0.090, 0.098, 0.0, 0.002, 0.02, 5),  # brow hairline
        (0.082,  0.086, 0.096, 0.0, 0.004, 0.0, 0),   # crown
        (0.122,  0.062, 0.070, 0.0, 0.005, 0.0, 0),
        (0.138,  0.020, 0.022, 0.0, 0.005, 0.0, 0),
    ]
    hair_cap = make_profile_mesh('HairCap', hair_rings, segs=16)
    # Forehead fringe lock
    fringe = make_sphere('HairFringe', 0.055, segs=10, rings=7, loc=(0.012, -0.064, 0.062), scale=(1.15, 0.65, 0.58))
    parts.append(join_evaluated_meshes([
        (hair_cap, (1.0, 1.0, 1.0)),
        (fringe, (0.95, 0.95, 0.95)),
    ], 'Hair', mats['wildlife'], smooth=True, bake_ao=False))

    # 5. HAIR_ALT (Parted long hair gathered in a graceful braided low bun, origin at world y = 1.50)
    hair2_cap = make_profile_mesh('Hair2Cap', [
        (-0.060, 0.072, 0.078, 0.0, 0.028),
        (-0.010, 0.086, 0.092, 0.0, 0.014),
        (0.040,  0.090, 0.098, 0.0, 0.004),
        (0.088,  0.085, 0.094, 0.0, 0.005),
        (0.125,  0.060, 0.068, 0.0, 0.005),
        (0.138,  0.018, 0.020, 0.0, 0.005),
    ], segs=16)
    bun = make_sphere('HairBun', 0.056, segs=12, rings=8, loc=(0.0, 0.098, -0.005), scale=(0.95, 0.85, 0.90))
    # Subtle side waves framing the temples
    wave_l = make_sphere('HairWaveL', 0.036, segs=8, rings=6, loc=(-0.074, -0.018, 0.015), scale=(0.55, 1.05, 1.35))
    wave_r = make_sphere('HairWaveR', 0.036, segs=8, rings=6, loc=(0.074, -0.018, 0.015), scale=(0.55, 1.05, 1.35))
    parts.append(join_evaluated_meshes([
        (hair2_cap, (1.0, 1.0, 1.0)),
        (bun, (0.94, 0.94, 0.94)),
        (wave_l, (0.98, 0.98, 0.98)),
        (wave_r, (0.98, 0.98, 0.98)),
    ], 'HairAlt', mats['wildlife'], smooth=True, bake_ao=False))

    # 6. LEG: Anatomically sculpted, HIP-PIVOTED at z = 0 (world y = 0.78), sole at z = -0.78!
    trouser_rings = [
        (0.03,  0.054, 0.058, 0.0, 0.000),   # rounded hip socket
        (-0.14, 0.050, 0.054, 0.0, -0.002),  # slim upper thigh
        (-0.30, 0.041, 0.044, 0.0, -0.004),  # lower thigh
        (-0.38, 0.035, 0.038, 0.0, -0.006),  # sculpted knee
        (-0.48, 0.038, 0.042, 0.0, 0.006),   # athletic calf
        (-0.55, 0.032, 0.034, 0.0, 0.004),   # lower calf tucking into boot
    ]
    trouser = make_profile_mesh('LegTrouser', trouser_rings, segs=12)

    # Cuffed fitted leather boot + slender ankle + forward-pointing foot!
    boot_shaft_rings = [
        (-0.52, 0.037, 0.039, 0.0, 0.004),   # turned leather cuff rim
        (-0.56, 0.033, 0.035, 0.0, 0.003),
        (-0.67, 0.023, 0.025, 0.0, 0.002),   # razor-slender ankle!
        (-0.73, 0.026, 0.032, 0.0, -0.008),  # heel/instep
        (-0.78, 0.028, 0.038, 0.0, -0.012),  # heel sole
    ]
    boot_shaft = make_profile_mesh('LegBootShaft', boot_shaft_rings, segs=12)
    # Tapered forward leather foot/toe pointing toward -Y (forward!)
    foot_rings = [
        (0.025,  0.027, 0.028, 0.0, -0.748),
        (-0.045, 0.030, 0.022, 0.0, -0.754),
        (-0.105, 0.024, 0.014, 0.0, -0.764),
        (-0.132, 0.011, 0.007, 0.0, -0.770),
    ]
    # Build foot along -Y by rotating a +Z profile by -pi/2 around X
    foot_raw = make_profile_mesh('LegFoot', [
        (0.00, 0.027, 0.026, 0.0, 0.000),
        (0.06, 0.029, 0.021, 0.0, -0.005),
        (0.11, 0.023, 0.014, 0.0, -0.011),
        (0.135, 0.011, 0.007, 0.0, -0.015),
    ], segs=10, loc=(0.0, 0.015, -0.754), rot=(math.pi / 2, 0.0, 0.0))

    parts.append(join_evaluated_meshes([
        (trouser, (1.0, 1.0, 1.0)),
        (boot_shaft, (0.46, 0.34, 0.24)),
        (foot_raw, (0.42, 0.30, 0.20)),
    ], 'Leg', mats['character'], smooth=True, bake_ao=False))

    # 7. ARM: Anatomically sculpted, SHOULDER-PIVOTED at z = 0 (world y = 1.29),
    #    gentle natural forward elbow bend, hand grip at (0, -0.056, -0.50)!
    arm_rings = [
        (0.02,  0.034, 0.035, 0.0, 0.000),   # shoulder socket inside cap sleeve
        (-0.10, 0.031, 0.032, 0.0, 0.002),   # slim upper arm
        (-0.22, 0.025, 0.027, 0.0, 0.010),   # natural slightly bent elbow
        (-0.33, 0.024, 0.025, 0.0, -0.015),  # tapered forearm
        (-0.44, 0.017, 0.018, 0.0, -0.044),  # delicate slender wrist!
        (-0.49, 0.022, 0.013, 0.0, -0.056),  # sculpted palm
        (-0.545, 0.018, 0.009, 0.0, -0.064), # tapered fingers
        (-0.565, 0.009, 0.005, 0.0, -0.066), # fingertips
    ]
    arm_body = make_profile_mesh('ArmBody', arm_rings, segs=12)
    thumb = make_sphere('ArmThumb', 0.011, segs=6, rings=5, loc=(0.0, -0.072, -0.495), scale=(0.65, 0.85, 1.7))
    parts.append(join_evaluated_meshes([
        (arm_body, (1.0, 1.0, 1.0)),
        (thumb, (0.98, 0.96, 0.94)),
    ], 'Arm', mats['char_skin'], smooth=True, bake_ao=False))

    # 8. CLOAK: Draped shoulder mantle & flowing tapered back cape (origin at shoulder world y = 1.29)
    bm_c = bmesh.new()
    n_rows = 8
    n_cols = 10
    grid = []
    for ir in range(n_rows):
        v = ir / (n_rows - 1)  # 0 = collar/shoulders, 1 = sweeping lower hem
        z = 0.065 - v * 0.88   # world y = 1.355 down to 0.475
        half_ang = 0.96 - v * 0.14  # wraps cleanly over shoulders, graceful curtain behind back
        rad_x = 0.178 + v * 0.115
        rad_y = 0.105 + v * 0.145
        row = []
        for ic in range(n_cols):
            u = ic / (n_cols - 1) * 2.0 - 1.0  # -1..+1
            th = math.pi * 0.5 + u * half_ang  # centered around +Y (back!)
            ripple = math.sin(u * math.pi * 3.0) * 0.014 * v
            x = math.cos(th) * (rad_x + ripple)
            y = math.sin(th) * (rad_y + ripple) + v * 0.055
            row.append(bm_c.verts.new((x, y, z)))
        grid.append(row)
    for ir in range(n_rows - 1):
        for ic in range(n_cols - 1):
            bm_c.faces.new((grid[ir][ic], grid[ir][ic + 1], grid[ir + 1][ic + 1], grid[ir + 1][ic]))
    bmesh.ops.solidify(bm_c, geom=list(bm_c.faces), thickness=0.012)
    bmesh.ops.recalc_face_normals(bm_c, faces=bm_c.faces)
    m_c = bpy.data.meshes.new('CloakSheet')
    bm_c.to_mesh(m_c)
    bm_c.free()
    cloak_sheet = bpy.data.objects.new('CloakSheet', m_c)
    bpy.context.scene.collection.objects.link(cloak_sheet)

    # Smooth draped shoulder cowl / mantle curving gently into the tunic without a harsh horizontal shelf
    mantle = make_profile_mesh('CloakMantle', [
        (-0.035, 0.168, 0.098, 0.0, 0.014),
        (0.022,  0.156, 0.092, 0.0, 0.010),
        (0.060,  0.098, 0.078, 0.0, 0.006),
        (0.080,  0.062, 0.060, 0.0, 0.004),
    ], segs=18)
    parts.append(join_evaluated_meshes([
        (cloak_sheet, (0.92, 0.92, 0.92)),
        (mantle, (0.96, 0.96, 0.96)),
    ], 'Cloak', mats['character'], smooth=True, bake_ao=False))

    # 9. QUIVER: Slender leather arrow quiver slung diagonally across archer's back (origin world y = 0.96)
    q_entries = []
    q_tube = make_cylinder('QuiverBody', 0.026, 0.038, 0.44, segs=12, loc=(0.03, 0.118, 0.14), rot=(0.14, 0.36, 0.0))
    q_rim = make_cylinder('QuiverRim', 0.042, 0.042, 0.032, segs=12, loc=(0.105, 0.144, 0.335), rot=(0.14, 0.36, 0.0))
    q_entries.append((q_tube, (0.34, 0.21, 0.12)))
    q_entries.append((q_rim, (0.24, 0.15, 0.09)))
    # 5 protruding arrow shafts + crisp ivory fletching vanes
    for k in range(5):
        ang = (k / 5.0) * math.pi * 2.0
        ox = math.cos(ang) * 0.016
        oy = math.sin(ang) * 0.014
        ashaft = make_cylinder(f'QArr_{k}', 0.0038, 0.0038, 0.17, segs=5,
                               loc=(0.125 + ox, 0.152 + oy, 0.39), rot=(0.14, 0.36, 0.0))
        fletch = make_box(f'QFletch_{k}', (0.018, 0.004, 0.055),
                          loc=(0.148 + ox, 0.160 + oy, 0.445), rot=(0.14, 0.36, ang))
        q_entries.append((ashaft, (0.62, 0.46, 0.28)))
        q_entries.append((fletch, (0.94, 0.90, 0.80)))
    parts.append(join_evaluated_meshes(q_entries, 'Quiver', mats['char_leather'], smooth=True, bake_ao=False))

    # 10. HELM: Sleek fitted historical Spangenhelm / crested bronze-steel helmet (origin world y = 1.50)
    helm_dome = make_profile_mesh('HelmDome', [
        (0.010, 0.091, 0.102, 0.0, 0.004),
        (0.045, 0.092, 0.104, 0.0, 0.004),
        (0.095, 0.082, 0.094, 0.0, 0.004),
        (0.132, 0.052, 0.060, 0.0, 0.004),
        (0.152, 0.016, 0.018, 0.0, 0.004),
    ], segs=18)
    brow_band = make_profile_mesh('HelmBrow', [
        (0.004, 0.095, 0.106, 0.0, 0.004),
        (0.032, 0.095, 0.106, 0.0, 0.004),
    ], segs=18)
    nasal = make_box('HelmNasal', (0.014, 0.010, 0.064), loc=(0.0, -0.100, -0.008), bevel=0.002)
    cheek_l = make_box('HelmCheekL', (0.014, 0.056, 0.092), loc=(-0.084, -0.022, -0.032), rot=(0.0, 0.16, 0.18), bevel=0.004)
    cheek_r = make_box('HelmCheekR', (0.014, 0.056, 0.092), loc=(0.084, -0.022, -0.032), rot=(0.0, -0.16, -0.18), bevel=0.004)
    neck_guard = make_box('HelmNeckG', (0.145, 0.020, 0.065), loc=(0.0, 0.098, -0.016), rot=(-0.25, 0.0, 0.0), bevel=0.004)
    # Graceful arched filigree ridge / crest
    crest_pts = [
        (0.0, -0.078, 0.115, 0.012),
        (0.0, -0.015, 0.175, 0.016),
        (0.0, 0.065,  0.178, 0.017),
        (0.0, 0.135,  0.125, 0.013),
        (0.0, 0.165,  0.045, 0.008),
    ]
    crest = make_tube_curve('HelmCrest', crest_pts, segs=8)
    parts.append(join_evaluated_meshes([
        (helm_dome, (1.0, 1.0, 1.0)),
        (brow_band, (0.86, 0.86, 0.86)),
        (nasal, (0.90, 0.90, 0.90)),
        (cheek_l, (0.88, 0.88, 0.88)),
        (cheek_r, (0.88, 0.88, 0.88)),
        (neck_guard, (0.86, 0.86, 0.86)),
        (crest, (0.96, 0.92, 0.86)),
    ], 'Helm', mats['char_metal'], smooth=True, bake_ao=False))

    # 11. WEAPON_TOOL: Slender curved ash bearded woodsman's axe (grip at 0,0,0)
    haft_pts = [
        (0.0, 0.010, -0.18, 0.011),
        (0.0, 0.000, 0.00, 0.012),
        (0.0, -0.008, 0.24, 0.011),
        (0.0, 0.004, 0.50, 0.012),
        (0.0, 0.006, 0.57, 0.011),
    ]
    haft = make_tube_curve('ToolHaft', haft_pts, segs=8)
    # Forged socket collar + bearded wedge axe blade pointing forward (-Y)
    axe_eye = make_box('ToolEye', (0.028, 0.052, 0.062), loc=(0.0, 0.002, 0.51), bevel=0.004)
    bm_axe = bmesh.new()
    # Tapered bearded axe head: thicker at eye (y=-0.02), razor-thin curved edge at y=-0.145
    v_bl = bm_axe.verts.new((-0.009, -0.020, 0.480))
    v_br = bm_axe.verts.new((0.009, -0.020, 0.480))
    v_tl = bm_axe.verts.new((-0.009, -0.020, 0.540))
    v_tr = bm_axe.verts.new((0.009, -0.020, 0.540))
    v_el = bm_axe.verts.new((-0.002, -0.142, 0.435))
    v_er = bm_axe.verts.new((0.002, -0.142, 0.435))
    v_ml = bm_axe.verts.new((-0.002, -0.152, 0.495))
    v_mr = bm_axe.verts.new((0.002, -0.152, 0.495))
    v_ul = bm_axe.verts.new((-0.002, -0.135, 0.562))
    v_ur = bm_axe.verts.new((0.002, -0.135, 0.562))
    bm_axe.faces.new((v_bl, v_el, v_ml, v_tl))
    bm_axe.faces.new((v_ml, v_ul, v_tl))
    bm_axe.faces.new((v_br, v_tr, v_mr, v_er))
    bm_axe.faces.new((v_mr, v_tr, v_ur))
    bm_axe.faces.new((v_el, v_er, v_mr, v_ml))
    bm_axe.faces.new((v_ml, v_mr, v_ur, v_ul))
    bm_axe.faces.new((v_tl, v_ul, v_ur, v_tr))
    bm_axe.faces.new((v_bl, v_br, v_er, v_el))
    bmesh.ops.recalc_face_normals(bm_axe, faces=bm_axe.faces)
    m_axe = bpy.data.meshes.new('AxeBlade')
    bm_axe.to_mesh(m_axe)
    bm_axe.free()
    axe_blade = bpy.data.objects.new('AxeBlade', m_axe)
    bpy.context.scene.collection.objects.link(axe_blade)
    parts.append(join_evaluated_meshes([
        (haft, (0.46, 0.30, 0.16)),
        (axe_eye, (0.52, 0.56, 0.62)),
        (axe_blade, (0.82, 0.86, 0.90)),
    ], 'Weapon_Tool', mats['char_metal'], smooth=True, bake_ao=False))

    # 12. WEAPON_SPEAR: Ultra-slender ash pole, diamond leaf spearhead & cloth pennant (grip at 0,0,0)
    spear_shaft = make_cylinder('SpearShaft', 0.0095, 0.0105, 1.84, segs=8, loc=(0.0, 0.0, 0.22))
    spear_butt = make_cylinder('SpearButt', 0.004, 0.0115, 0.09, segs=8, loc=(0.0, 0.0, -0.73))
    spear_socket = make_cylinder('SpearSocket', 0.011, 0.0145, 0.09, segs=8, loc=(0.0, 0.0, 1.14))
    spear_head = _make_diamond_blade('SpearHead', 1.17, 1.46, 0.044, 0.002, 0.014, 0.002)
    # Delicate fluttering pennant streamer below socket
    pennant = make_box('SpearPennant', (0.006, 0.16, 0.068), loc=(0.0, 0.085, 1.05), rot=(0.25, 0.0, 0.0), bevel=0.002)
    parts.append(join_evaluated_meshes([
        (spear_shaft, (0.48, 0.33, 0.19)),
        (spear_butt, (0.68, 0.66, 0.60)),
        (spear_socket, (0.76, 0.78, 0.82)),
        (spear_head, (0.90, 0.93, 0.96)),
        (pennant, (0.88, 0.72, 0.26)),
    ], 'Weapon_Spear', mats['char_metal'], smooth=True, bake_ao=False))

    # 13. WEAPON_SWORD: Filigree diamond-section tapered blade, swept brass crossguard & pommel (grip at 0,0,0)
    sw_grip = make_cylinder('SwGrip', 0.0105, 0.0115, 0.16, segs=8, loc=(0.0, 0.0, 0.0))
    sw_pom = make_sphere('SwPommel', 0.022, segs=10, rings=7, loc=(0.0, 0.0, -0.095), scale=(1.0, 0.82, 1.15))
    guard_pts = [
        (-0.088, 0.0, 0.098, 0.007),
        (-0.045, 0.0, 0.084, 0.011),
        (0.0,    0.0, 0.082, 0.014),
        (0.045,  0.0, 0.084, 0.011),
        (0.088,  0.0, 0.098, 0.007),
    ]
    sw_guard = make_tube_curve('SwGuard', guard_pts, segs=8)
    sw_blade = _make_diamond_blade('SwBlade', 0.086, 0.80, 0.036, 0.002, 0.010, 0.002)
    parts.append(join_evaluated_meshes([
        (sw_grip, (0.28, 0.18, 0.11)),
        (sw_pom, (0.88, 0.72, 0.30)),
        (sw_guard, (0.90, 0.74, 0.32)),
        (sw_blade, (0.90, 0.93, 0.96)),
    ], 'Weapon_Sword', mats['char_metal'], smooth=True, bake_ao=False))

    # 14. WEAPON_BOW: Graceful double-curved composite recurve bow + hairline string + nocked arrow!
    bow_pts = [
        (0.0, 0.155, -0.52, 0.006),
        (0.0, 0.110, -0.42, 0.0085),
        (0.0, -0.030, -0.24, 0.011),
        (0.0, -0.068, -0.09, 0.0125),
        (0.0, -0.056, 0.00, 0.0135),
        (0.0, -0.068, 0.09, 0.0125),
        (0.0, -0.030, 0.24, 0.011),
        (0.0, 0.110, 0.42, 0.0085),
        (0.0, 0.155, 0.52, 0.006),
    ]
    bow_limbs = make_tube_curve('BowLimbs', bow_pts, segs=8)
    bow_string = make_cylinder('BowString', 0.0022, 0.0022, 1.02, segs=5, loc=(0.0, 0.155, 0.0))
    # Nocked wooden arrow pointing forward (-Y)
    nocked_shaft = make_cylinder('BowArrowShaft', 0.0038, 0.0038, 0.62, segs=6,
                                 loc=(0.012, -0.06, 0.02), rot=(math.pi / 2, 0.0, 0.0))
    nocked_tip = make_cylinder('BowArrowTip', 0.011, 0.001, 0.055, segs=4,
                               loc=(0.012, -0.39, 0.02), rot=(math.pi / 2, 0.0, 0.0))
    nocked_fletch = make_box('BowArrowFletch', (0.016, 0.052, 0.004), loc=(0.012, 0.19, 0.02))
    parts.append(join_evaluated_meshes([
        (bow_limbs, (0.50, 0.32, 0.16)),
        (bow_string, (0.90, 0.86, 0.76)),
        (nocked_shaft, (0.64, 0.48, 0.28)),
        (nocked_tip, (0.86, 0.89, 0.92)),
        (nocked_fletch, (0.95, 0.92, 0.84)),
    ], 'Weapon_Bow', mats['char_leather'], smooth=True, bake_ao=False))

    # 15. WEAPON_STAFF: Slender carved scholar's staff with filigree bronze astrolabe finial!
    st_shaft = make_cylinder('StaffShaft', 0.0095, 0.011, 1.56, segs=8, loc=(0.0, 0.0, -0.04))
    st_collar = make_cylinder('StaffCollar', 0.018, 0.014, 0.05, segs=10, loc=(0.0, 0.0, 0.75))
    # Two thin intersecting astrolabe rings
    def _ring_curve(name, radius, plane='xz', cz=0.84):
        pts = []
        for i in range(17):
            th = (i / 16.0) * math.pi * 2.0
            if plane == 'xz':
                pts.append((math.cos(th) * radius, 0.0, cz + math.sin(th) * radius, 0.0055))
            else:
                pts.append((0.0, math.cos(th) * radius, cz + math.sin(th) * radius, 0.0055))
        return make_tube_curve(name, pts, segs=6, cap_ends=False)
    ring_a = _ring_curve('StaffRingA', 0.068, 'xz', 0.845)
    ring_b = _ring_curve('StaffRingB', 0.054, 'yz', 0.845)
    orb = make_sphere('StaffOrb', 0.018, segs=8, rings=6, loc=(0.0, 0.0, 0.845))
    parts.append(join_evaluated_meshes([
        (st_shaft, (0.44, 0.29, 0.16)),
        (st_collar, (0.88, 0.72, 0.30)),
        (ring_a, (0.94, 0.78, 0.36)),
        (ring_b, (0.94, 0.78, 0.36)),
        (orb, (0.52, 0.82, 1.0)),
    ], 'Weapon_Staff', mats['char_metal'], smooth=True, bake_ao=False))

    # 16. SHIELD: Thin curved historical round buckler / heater-round with iron rim & conical boss!
    bm_sh = bmesh.new()
    segs_s = 18
    rings_s = [(0.0, -0.032), (0.075, -0.028), (0.155, -0.014), (0.215, 0.012)]
    ring_vs = []
    center_v = bm_sh.verts.new((0.0, -0.032, 0.0))
    for r_val, y_val in rings_s[1:]:
        row = []
        for i in range(segs_s):
            th = (i / segs_s) * math.pi * 2.0
            row.append(bm_sh.verts.new((math.cos(th) * r_val, y_val, math.sin(th) * r_val)))
        ring_vs.append(row)
    for i in range(segs_s):
        ni = (i + 1) % segs_s
        bm_sh.faces.new((center_v, ring_vs[0][i], ring_vs[0][ni]))
    for r_idx in range(len(ring_vs) - 1):
        for i in range(segs_s):
            ni = (i + 1) % segs_s
            bm_sh.faces.new((ring_vs[r_idx][i], ring_vs[r_idx + 1][i], ring_vs[r_idx + 1][ni], ring_vs[r_idx][ni]))
    bmesh.ops.solidify(bm_sh, geom=list(bm_sh.faces), thickness=0.014)
    bmesh.ops.recalc_face_normals(bm_sh, faces=bm_sh.faces)
    m_sh = bpy.data.meshes.new('ShieldShell')
    bm_sh.to_mesh(m_sh)
    bm_sh.free()
    sh_shell = bpy.data.objects.new('ShieldShell', m_sh)
    bpy.context.scene.collection.objects.link(sh_shell)
    # Iron rim ring around shield edge
    rim_pts = [(math.cos((i / 18.0) * math.pi * 2.0) * 0.216, 0.014, math.sin((i / 18.0) * math.pi * 2.0) * 0.216, 0.011) for i in range(19)]
    sh_rim = make_tube_curve('ShieldRim', rim_pts, segs=6, cap_ends=False)
    # Sleek conical steel umbo boss
    sh_boss = make_cylinder('ShieldBoss', 0.048, 0.008, 0.036, segs=12, loc=(0.0, -0.046, 0.0), rot=(math.pi / 2, 0.0, 0.0))
    parts.append(join_evaluated_meshes([
        (sh_shell, (1.0, 1.0, 1.0)),
        (sh_rim, (0.48, 0.50, 0.54)),
        (sh_boss, (0.86, 0.84, 0.78)),
    ], 'Shield', mats['character'], smooth=True, bake_ao=False))

    # 17. CARRY: Compact woven wicker basket / tied leather resource bundle
    basket = make_profile_mesh('CarryBasket', [
        (-0.090, 0.066, 0.062),
        (-0.025, 0.092, 0.086),
        (0.050,  0.098, 0.090),
        (0.084,  0.094, 0.086),
        (0.098,  0.052, 0.048),
    ], segs=14)
    cord = make_profile_mesh('CarryCord', [
        (0.072, 0.100, 0.092),
        (0.086, 0.100, 0.092),
    ], segs=14)
    parts.append(join_evaluated_meshes([
        (basket, (1.0, 1.0, 1.0)),
        (cord, _srgb(0.68, 0.56, 0.38)),
    ], 'Carry', mats['char_leather'], smooth=True, bake_ao=False))

    export_glb(os.path.join(out_dir, 'human_parts.glb'), parts)


def generate_all_characters(base_dir, mats):
    out_dir = os.path.join(base_dir, 'characters')
    build_deer(out_dir, mats)
    build_wolf(out_dir, mats)
    build_human_parts(out_dir, mats)
