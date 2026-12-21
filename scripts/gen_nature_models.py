"""Generates 5 bespoke nature .glb assets: oak, pine, rock outcrop, ore vein, berry bush."""
import math
import os
import random
import bpy
import bmesh
from mathutils import Vector
from blender_utils import (
    add_curved_plane,
    apply_radial_normals,
    export_glb,
    join_evaluated_meshes,
    make_cylinder,
    make_skin_skeleton,
    make_sphere,
)


def build_tree_oak(out_dir, mats):
    rng = random.Random(101)
    # 1. Gnarled branching oak skeleton with root buttresses using SKIN + SUBSURF
    verts = [
        (0.0, 0.0, -0.05),   # 0 base
        (0.06, -0.04, 1.05), # 1 lower trunk
        (-0.04, 0.05, 2.2),  # 2 mid fork
        (0.02, -0.03, 3.0),  # 3 upper crown hub
    ]
    edges = [(0, 1), (1, 2), (2, 3)]
    radii = [(0.38, 0.38), (0.27, 0.27), (0.21, 0.21), (0.14, 0.14)]

    # 5 root buttresses
    for i in range(5):
        a = (i / 5.0) * math.pi * 2.0 + 0.25
        idx = len(verts)
        verts.append((math.cos(a) * 0.62, math.sin(a) * 0.62, -0.06))
        edges.append((0, idx))
        radii.append((0.12, 0.12))

    branch_tips = [(0.02, -0.03, 3.45)]
    # 6 spreading primary boughs
    for i in range(6):
        a = (i / 6.0) * math.pi * 2.0 + rng.uniform(-0.2, 0.2)
        mid_r = rng.uniform(0.65, 0.95)
        tip_r = rng.uniform(1.25, 1.65)
        mid_z = rng.uniform(2.55, 3.05)
        tip_z = rng.uniform(3.15, 3.85)
        m_idx = len(verts)
        verts.append((math.cos(a) * mid_r, math.sin(a) * mid_r, mid_z))
        t_idx = len(verts)
        verts.append((math.cos(a) * tip_r, math.sin(a) * tip_r, tip_z))
        edges.extend([(2 if i % 2 == 0 else 3, m_idx), (m_idx, t_idx)])
        radii.extend([(0.12, 0.12), (0.055, 0.055)])
        branch_tips.append((math.cos(a) * tip_r, math.sin(a) * tip_r, tip_z))

    trunk_raw = make_skin_skeleton('OakTrunkRaw', verts, edges, radii, subsurf=1, mat=mats['bark'])
    trunk = join_evaluated_meshes([(trunk_raw, (0.95, 0.88, 0.8))], 'Trunk', mats['bark'], smooth=True, bake_ao=True, ao_height=2.8)

    # 2. 30 domed alpha-cutout broadleaf cards arranged around branch tips
    card_entries = []
    centers = branch_tips + [(0.0, 0.0, 3.85)]
    for i in range(30):
        cx, cy, cz = centers[i % len(centers)]
        ang = rng.uniform(0, math.pi * 2)
        rad = rng.uniform(0.12, 0.72)
        px = cx + math.cos(ang) * rad
        py = cy + math.sin(ang) * rad
        pz = cz + rng.uniform(-0.32, 0.68)
        sz = rng.uniform(1.45, 2.05)
        card = add_curved_plane(
            f'OakLeaf_{i}', sz, sz, bow=0.22,
            loc=(px, py, pz),
            rot=(rng.uniform(-0.9, 0.9), rng.uniform(-0.9, 0.9), rng.uniform(0, math.pi * 2))
        )
        tint = 0.88 + rng.uniform(0, 0.24)
        card_entries.append((card, (tint * 0.96, tint, tint * 0.92)))

    canopy = join_evaluated_meshes(card_entries, 'Canopy', mats['oak_leaves'], smooth=True, bake_ao=True, ao_height=4.2, keep_uvs=True)
    apply_radial_normals(canopy, (0.0, 0.0, 3.2))
    export_glb(os.path.join(out_dir, 'tree_oak.glb'), [trunk, canopy])


def build_tree_pine(out_dir, mats):
    rng = random.Random(202)
    trunk_raw = make_cylinder('PineTrunkRaw', 0.26, 0.05, 5.3, segs=10, loc=(0, 0, 2.6))
    trunk = join_evaluated_meshes([(trunk_raw, (0.9, 0.82, 0.74))], 'Trunk', mats['bark'], smooth=True, bake_ao=True, ao_height=3.5)

    card_entries = []
    tiers = 8
    for t in range(tiers):
        f = t / (tiers - 1)
        z = 1.15 + f * 3.75
        rad = 1.68 * (1.0 - f * 0.7)
        count = 4 if t >= tiers - 2 else 5
        for b in range(count):
            a = (b / count) * math.pi * 2.0 + t * 0.65 + rng.uniform(-0.12, 0.12)
            w = rad * 1.45
            length = rad * 1.55
            # Pivot card near twig base and droop gracefully outward
            card = add_curved_plane(
                f'PineBough_{t}_{b}', w, length, bow=-0.18,
                loc=(math.cos(a) * rad * 0.45, math.sin(a) * rad * 0.45, z - 0.15 * rad),
                rot=(math.radians(52 + f * 12), 0, a - math.pi * 0.5)
            )
            shade = 0.76 + f * 0.34
            card_entries.append((card, (shade, shade * 1.04, shade * 0.96)))

    canopy = join_evaluated_meshes(card_entries, 'Canopy', mats['pine_bough'], smooth=True, bake_ao=True, ao_height=4.8, keep_uvs=True)
    apply_radial_normals(canopy, (0.0, 0.0, 2.6))
    export_glb(os.path.join(out_dir, 'tree_pine.glb'), [trunk, canopy])


def _make_boulder(name, radius, scale_xyz, loc, seed):
    rng = random.Random(seed)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=radius)
    # Strata + Voronoi-like sharp facet planes
    planes = [Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-0.6, 1.0))).normalized() for _ in range(5)]
    for v in bm.verts:
        p = v.co.copy()
        p.x *= scale_xyz[0]
        p.y *= scale_xyz[1]
        p.z *= scale_xyz[2]
        n = 0.84 + 0.24 * math.sin(p.x * 2.1 + seed) * math.cos(p.y * 2.3 - seed) + 0.12 * math.sin(p.z * 3.8)
        p *= n
        for pl in planes:
            d = p.dot(pl)
            if d > radius * 0.62:
                p -= pl * (d - radius * 0.62) * 0.58
        if p.z < -0.15:
            p.z = -0.15
        v.co = p
    m = bpy.data.meshes.new(name)
    bm.to_mesh(m)
    bm.free()
    obj = bpy.data.objects.new(name, m)
    obj.location = loc
    bpy.context.scene.collection.objects.link(obj)
    dec = obj.modifiers.new('Decimate', 'DECIMATE')
    dec.ratio = 0.35
    bev = obj.modifiers.new('Bevel', 'BEVEL')
    bev.width = 0.025
    bev.segments = 1
    return obj


def build_rock_outcrop(out_dir, mats):
    entries = [
        (_make_boulder('R1', 0.96, (1.28, 1.05, 0.82), (0.0, 0.0, 0.38), 11), (0.98, 0.98, 0.96)),
        (_make_boulder('R2', 0.62, (1.15, 0.92, 0.72), (0.78, -0.35, 0.22), 23), (0.86, 0.86, 0.88)),
        (_make_boulder('R3', 0.56, (1.05, 1.18, 0.8), (-0.72, 0.32, 0.24), 37), (0.92, 0.9, 0.88)),
        (_make_boulder('R4', 0.36, (1.2, 0.9, 0.68), (0.2, 0.75, 0.14), 51), (0.88, 0.89, 0.86)),
    ]
    rock = join_evaluated_meshes(entries, 'Rock', mats['rock'], smooth=True, bake_ao=True, ao_height=1.2)
    export_glb(os.path.join(out_dir, 'rock_outcrop.glb'), [rock])


def build_ore_vein(out_dir, mats):
    rock_entries = [
        (_make_boulder('OR1', 0.92, (1.22, 1.04, 0.84), (0.0, 0.0, 0.36), 61), (0.62, 0.62, 0.66)),
        (_make_boulder('OR2', 0.56, (1.05, 0.92, 0.74), (-0.65, -0.3, 0.2), 73), (0.55, 0.56, 0.6)),
        (_make_boulder('OR3', 0.48, (1.1, 0.95, 0.78), (0.65, 0.3, 0.18), 89), (0.58, 0.58, 0.62)),
    ]
    rock = join_evaluated_meshes(rock_entries, 'Rock', mats['rock'], smooth=True, bake_ao=True, ao_height=1.2)

    crystal_entries = []
    specs = [
        ((0.36, -0.38, 0.66), (0.35, -0.25, 0.1), 0.17, 0.62),
        ((0.24, -0.44, 0.58), (0.58, 0.15, 0.3), 0.11, 0.44),
        ((-0.28, 0.24, 0.74), (-0.28, 0.3, -0.2), 0.16, 0.58),
        ((-0.46, 0.16, 0.48), (-0.5, -0.2, 0.4), 0.12, 0.45),
        ((0.62, 0.28, 0.4), (0.2, 0.55, -0.4), 0.13, 0.46),
        ((-0.52, -0.22, 0.42), (0.4, -0.45, 0.2), 0.11, 0.38),
    ]
    for i, (loc, rot, r, h) in enumerate(specs):
        c = make_cylinder(f'Crystal_{i}', r, r * 0.15, h, segs=6, loc=loc, rot=rot)
        crystal_entries.append((c, (1.0, 0.85 + (i % 2) * 0.12, 0.45)))

    crystals = join_evaluated_meshes(crystal_entries, 'Crystals', mats['ore_crystal'], smooth=False, bake_ao=False)
    export_glb(os.path.join(out_dir, 'ore_vein.glb'), [rock, crystals])


def build_berry_bush(out_dir, mats):
    rng = random.Random(303)
    leaf_entries = []
    for i in range(10):
        a = (i / 10.0) * math.pi * 2.0
        r = 0.28 if i < 6 else 0.08
        z = 0.42 if i < 6 else 0.68
        card = add_curved_plane(
            f'BushLeaf_{i}', 0.95, 0.95, bow=0.2,
            loc=(math.cos(a) * r, math.sin(a) * r, z),
            rot=(rng.uniform(-0.85, 0.85), rng.uniform(-0.85, 0.85), a)
        )
        leaf_entries.append((card, (0.92, 0.98, 0.9)))
    foliage = join_evaluated_meshes(leaf_entries, 'Foliage', mats['oak_leaves'], smooth=True, bake_ao=True, ao_height=0.95, keep_uvs=True)
    apply_radial_normals(foliage, (0.0, 0.0, 0.45))

    berry_entries = []
    for i in range(18):
        a = rng.uniform(0, math.pi * 2)
        r = rng.uniform(0.32, 0.62)
        z = rng.uniform(0.3, 0.82)
        sp = make_sphere(f'Berry_{i}', 0.068, segs=7, rings=5, loc=(math.cos(a) * r, math.sin(a) * r, z))
        berry_entries.append((sp, (0.82, 0.09, 0.15) if i % 3 else (0.36, 0.08, 0.44)))
    berries = join_evaluated_meshes(berry_entries, 'Berries', mats['berries'], smooth=True, bake_ao=False)
    export_glb(os.path.join(out_dir, 'berry_bush.glb'), [foliage, berries])


def generate_all_nature(base_dir, mats):
    out_dir = os.path.join(base_dir, 'nature')
    build_tree_oak(out_dir, mats)
    build_tree_pine(out_dir, mats)
    build_rock_outcrop(out_dir, mats)
    build_ore_vein(out_dir, mats)
    build_berry_bush(out_dir, mats)
