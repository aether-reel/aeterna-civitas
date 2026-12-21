"""Generates all 14 bespoke building .glb assets using 3x2 padded PBR atlas + faction banners + emissive glow."""
import math
import os
import bpy
import bmesh
from mathutils import Vector, Euler
from blender_utils import (
    export_glb,
    join_evaluated_meshes,
    make_box,
    make_cylinder,
    make_skin_skeleton,
    make_sphere,
)

# 3x2 Padded Atlas Tile Coordinates: (col, row, scale)
T_THATCH = (0, 1, 0.48)
T_TILE = (1, 1, 0.52)
T_STONE = (2, 1, 0.42)
T_TIMBER = (0, 0, 0.55)
T_PLASTER = (1, 0, 0.44)
T_METAL = (2, 0, 0.55)


def _add_pitched_roof(body_entries, w, d, z_base, h_ridge, roof_tile, roof_tint, timber_tint=(0.68, 0.56, 0.44), ox=0, oy=0):
    half_w = w * 0.5 + 0.38
    slope_len = math.hypot(half_w, h_ridge)
    ang = math.atan2(h_ridge, half_w)
    over_d = d + 0.72
    cx = half_w * 0.5
    cz = z_base + h_ridge * 0.5

    body_entries.append((make_box('RL', (slope_len, over_d, 0.2), loc=(ox - cx, oy, cz), rot=(0, -ang, 0), bevel=0.03), roof_tint, roof_tile))
    body_entries.append((make_box('RR', (slope_len, over_d, 0.2), loc=(ox + cx, oy, cz), rot=(0, ang, 0), bevel=0.03), roof_tint, roof_tile))
    # Rounded carved ridge beam
    body_entries.append((make_cylinder('Ridge', 0.14, 0.14, over_d + 0.28, segs=8, loc=(ox, oy, z_base + h_ridge + 0.06), rot=(math.pi / 2, 0, 0)), timber_tint, T_TIMBER))
    # Gable triangles
    for gy in (oy - d * 0.46, oy + d * 0.46):
        bm = bmesh.new()
        v0 = bm.verts.new((ox - w * 0.5, gy, z_base))
        v1 = bm.verts.new((ox + w * 0.5, gy, z_base))
        v2 = bm.verts.new((ox, gy, z_base + h_ridge - 0.04))
        bm.faces.new((v0, v1, v2))
        bmesh.ops.solidify(bm, geom=list(bm.faces), thickness=0.14)
        m = bpy.data.meshes.new('Gable')
        bm.to_mesh(m)
        bm.free()
        obj = bpy.data.objects.new('Gable', m)
        bpy.context.scene.collection.objects.link(obj)
        body_entries.append((obj, (0.94, 0.89, 0.80), T_PLASTER))


def _add_paleo_lodge(body_entries, banner_entries, x, y, rot_z, scale, hide_tint):
    """Curved rib-framed Paleolithic hide lodge (front faces -Y)."""
    objs_b = []
    half_w = 1.5 * scale
    d = 3.2 * scale
    h = 2.25 * scale
    ang = math.atan2(h, half_w)
    slen = math.hypot(half_w, h)
    objs_b.append((make_box('HL', (slen, d, 0.14), loc=(-half_w * 0.46, 0, h * 0.48), rot=(0, -ang, 0), bevel=0.04), hide_tint, T_PLASTER))
    objs_b.append((make_box('HR', (slen, d, 0.14), loc=(half_w * 0.46, 0, h * 0.48), rot=(0, ang, 0), bevel=0.04), hide_tint, T_PLASTER))
    # Rib timber poles wrapping over outside
    for ry in (-d * 0.45, -d * 0.15, d * 0.15, d * 0.45):
        objs_b.append((make_cylinder('RibL', 0.055, 0.075, slen + 0.55 * scale, segs=6, loc=(-half_w * 0.42, ry, h * 0.52), rot=(0, -ang + 1.57, 0)), (0.65, 0.52, 0.38), T_TIMBER))
        objs_b.append((make_cylinder('RibR', 0.055, 0.075, slen + 0.55 * scale, segs=6, loc=(half_w * 0.42, ry, h * 0.52), rot=(0, ang - 1.57, 0)), (0.65, 0.52, 0.38), T_TIMBER))
    objs_b.append((make_cylinder('Ridge', 0.07, 0.07, d + 0.65 * scale, segs=6, loc=(0, 0, h + 0.04), rot=(math.pi / 2, 0, 0)), (0.6, 0.48, 0.34), T_TIMBER))
    # Recessed dark hide entrance shadow
    objs_b.append((make_box('Door', (1.15 * scale, 0.25, 1.3 * scale), loc=(0, -d * 0.44, 0.65 * scale)), (0.18, 0.12, 0.09), T_TIMBER))

    # Transform all sub-objects around (x, y) by rot_z (MUST update view_layer so matrix_world is fresh!)
    bpy.context.view_layer.update()
    rot_m = Euler((0, 0, rot_z)).to_matrix().to_4x4()
    trans_m = rot_m.copy()
    trans_m.translation = Vector((x, y, 0))
    for obj, tint, tile in objs_b:
        obj.matrix_world = trans_m @ obj.matrix_world
        body_entries.append((obj, tint, tile))

    # Woven clan banner stripe along ridge
    ban = make_box('LodgeBan', (0.42 * scale, d * 0.68, 0.18), loc=(0, 0, h + 0.08))
    bpy.context.view_layer.update()
    ban.matrix_world = trans_m @ ban.matrix_world
    banner_entries.append((ban, (1, 1, 1)))


def _add_fachwerk_posts(body_entries, w, d, z_base, h, ox=0, oy=0, tint=(0.48, 0.36, 0.26)):
    for sx in (-w * 0.5, 0, w * 0.5):
        for sy in (-d * 0.5, d * 0.5):
            body_entries.append((make_box('Post', (0.2, 0.2, h), loc=(ox + sx, oy + sy, z_base + h * 0.5)), tint, T_TIMBER))
    # Wall plate beams
    for sy in (-d * 0.5, d * 0.5):
        body_entries.append((make_box('PlateX', (w + 0.2, 0.18, 0.18), loc=(ox, oy + sy, z_base + h)), tint, T_TIMBER))
        body_entries.append((make_box('MidX', (w + 0.16, 0.16, 0.14), loc=(ox, oy + sy, z_base + h * 0.5)), tint, T_TIMBER))


def _finalize_building(out_dir, filename, body_entries, banner_entries, glow_entries, mats, ao_h=3.2):
    objs = []
    objs.append(join_evaluated_meshes(body_entries, 'Body', mats['arch'], smooth=False, bake_ao=True, ao_height=ao_h))
    if banner_entries:
        objs.append(join_evaluated_meshes(banner_entries, 'Banner', mats['banner'], smooth=True, bake_ao=False))
    if glow_entries:
        objs.append(join_evaluated_meshes(glow_entries, 'Glow', mats['glow'], smooth=True, bake_ao=False))
    export_glb(os.path.join(out_dir, filename), objs)


def build_town_center_ep1(out_dir, mats):
    body, banner, glow = [], [], []
    # Stone hearth plaza
    body.append((make_cylinder('Plaza', 4.65, 4.35, 0.34, segs=20, loc=(0, 0, 0.17)), (0.94, 0.90, 0.84), T_STONE))
    # 3 asymmetric hide lodges
    _add_paleo_lodge(body, banner, -0.45, 0.75, -0.25, 1.32, (0.96, 0.86, 0.72))
    _add_paleo_lodge(body, banner, -2.55, -1.25, -1.15, 0.72, (0.86, 0.74, 0.60))
    _add_paleo_lodge(body, banner, 2.35, 1.55, 0.65, 0.68, (0.92, 0.82, 0.68))
    # Mammoth-tusk entrance arch in front of main lodge
    for s in (-1.0, 1.0):
        tusk_verts = [(s * 1.15, -1.65, 0.3), (s * 1.3, -1.9, 1.35), (s * 0.65, -2.05, 2.35), (s * 0.08, -2.05, 2.65)]
        tusk = make_skin_skeleton('Tusk', tusk_verts, [(0, 1), (1, 2), (2, 3)],
                                  [(0.11, 0.11), (0.09, 0.09), (0.06, 0.06), (0.025, 0.025)], subsurf=1)
        body.append((tusk, (0.95, 0.90, 0.78), T_PLASTER))
    # Stone-ring campfire hearth at front-right (matching Three.js PointLight!)
    hx, hy = 1.65, -1.85
    for i in range(10):
        a = (i / 10.0) * math.pi * 2.0
        body.append((make_sphere('HStone', 0.22, segs=7, rings=5, loc=(hx + math.cos(a) * 0.76, hy + math.sin(a) * 0.76, 0.38), scale=(1.1, 0.9, 0.72)), (0.72, 0.70, 0.68), T_STONE))
    body.append((make_cylinder('FireLog1', 0.09, 0.09, 0.9, segs=6, loc=(hx, hy, 0.42), rot=(math.pi / 2, 0, 0.45)), (0.38, 0.26, 0.18), T_TIMBER))
    body.append((make_cylinder('FireLog2', 0.09, 0.09, 0.9, segs=6, loc=(hx, hy, 0.42), rot=(math.pi / 2, 0, -0.7)), (0.38, 0.26, 0.18), T_TIMBER))
    glow.append((make_sphere('Embers', 0.44, segs=8, rings=6, loc=(hx, hy, 0.56), scale=(1.0, 1.0, 1.35)), (1, 1, 1)))
    # Carved totem banner pole
    body.append((make_cylinder('Totem', 0.11, 0.075, 5.6, segs=8, loc=(2.85, -0.85, 2.9)), (0.62, 0.48, 0.34), T_TIMBER))
    banner.append((make_box('MainFlag', (1.55, 0.07, 0.88), loc=(3.65, -0.85, 5.05)), (1, 1, 1)))
    # Stacked firewood pile
    for l in range(4):
        body.append((make_cylinder('Log', 0.14, 0.15, 1.4, segs=6, loc=(-1.95 + (l % 2) * 0.3, -2.55, 0.44 + (l // 2) * 0.24), rot=(0, math.pi / 2, 0.15)), (0.66, 0.50, 0.36), T_TIMBER))
    _finalize_building(out_dir, 'town_center_ep1.glb', body, banner, glow, mats)


def build_town_center_ep2(out_dir, mats):
    body, banner, glow = [], [], []
    body.append((make_box('Plinth', (7.2, 6.2, 0.5), loc=(0, 0, 0.25), bevel=0.05), (0.94, 0.90, 0.84), T_STONE))
    body.append((make_box('HallBase', (5.4, 4.0, 0.8), loc=(0, 0.2, 0.9), bevel=0.04), (0.88, 0.86, 0.82), T_STONE))
    body.append((make_box('HallWall', (5.2, 3.8, 2.4), loc=(0, 0.2, 2.5), bevel=0.02), (0.98, 0.92, 0.82), T_PLASTER))
    _add_fachwerk_posts(body, 5.2, 3.8, 1.3, 2.4, 0, 0.2)
    _add_pitched_roof(body, 5.3, 3.9, 3.65, 2.15, T_THATCH, (0.98, 0.94, 0.84), ox=0, oy=0.2)
    # Cross-wing porch & oak door
    body.append((make_box('PorchDoor', (1.1, 0.22, 1.55), loc=(0.4, -1.75, 1.28)), (0.44, 0.30, 0.20), T_TIMBER))
    body.append((make_box('PorchRoof', (2.3, 1.35, 0.18), loc=(0.4, -2.25, 2.25), rot=(0.28, 0, 0)), (0.95, 0.90, 0.80), T_THATCH))
    # Stone chimney
    body.append((make_box('Chimney', (0.75, 0.75, 4.9), loc=(1.85, 1.2, 2.95), bevel=0.04), (0.78, 0.75, 0.72), T_STONE))
    # Bell tower
    body.append((make_box('Tower', (1.75, 1.75, 5.2), loc=(-2.65, -1.0, 2.8), bevel=0.04), (0.90, 0.86, 0.80), T_STONE))
    body.append((make_cylinder('TowerSpire', 1.45, 0.08, 2.1, segs=4, loc=(-2.65, -1.0, 6.4), rot=(0, 0, math.pi / 4)), (0.95, 0.88, 0.72), T_THATCH))
    banner.append((make_box('Flag', (1.25, 0.07, 0.72), loc=(-1.95, -1.0, 7.35)), (1, 1, 1)))
    body.append((make_cylinder('FlagPole', 0.06, 0.08, 2.1, segs=6, loc=(-2.65, -1.0, 7.1)), (0.48, 0.36, 0.24), T_TIMBER))
    # Glowing windows
    for wx in (-1.2, 1.7):
        glow.append((make_box('Win', (0.65, 0.16, 0.72), loc=(wx, -1.72, 2.55)), (1, 1, 1)))
    # Courtyard stone well
    body.append((make_cylinder('Well', 0.65, 0.68, 0.65, segs=10, loc=(2.45, -1.9, 0.82)), (0.86, 0.82, 0.76), T_STONE))
    _finalize_building(out_dir, 'town_center_ep2.glb', body, banner, glow, mats, ao_h=4.0)


def build_town_center_ep4(out_dir, mats):
    body, banner, glow = [], [], []
    body.append((make_box('Podium', (7.6, 6.6, 0.58), loc=(0, 0, 0.29), bevel=0.06), (0.96, 0.94, 0.90), T_STONE))
    body.append((make_box('CitadelMain', (5.4, 4.1, 3.6), loc=(0, 0.25, 2.38), bevel=0.04), (0.98, 0.95, 0.90), T_STONE))
    _add_pitched_roof(body, 5.5, 4.2, 4.15, 2.0, T_TILE, (0.46, 0.54, 0.66), (0.42, 0.44, 0.48), ox=0, oy=0.25)
    # Gilded cornice band
    body.append((make_box('Cornice', (5.7, 4.4, 0.26), loc=(0, 0.25, 4.05)), (0.98, 0.84, 0.46), T_METAL))
    # Corner crenellated watch-turret with spire
    body.append((make_cylinder('Turret', 1.15, 1.0, 6.2, segs=12, loc=(-2.75, -1.1, 3.3)), (0.94, 0.92, 0.88), T_STONE))
    body.append((make_cylinder('TurretSpire', 1.25, 0.08, 2.4, segs=12, loc=(-2.75, -1.1, 7.5)), (0.44, 0.52, 0.66), T_TILE))
    banner.append((make_box('Std1', (1.2, 0.06, 0.72), loc=(-2.05, -1.1, 8.7)), (1, 1, 1)))
    body.append((make_cylinder('Pole', 0.06, 0.06, 2.0, segs=6, loc=(-2.75, -1.1, 8.5)), (0.85, 0.72, 0.40), T_METAL))
    # Portico columns & glowing arched windows
    for cx in (-1.5, -0.5, 0.5, 1.5):
        body.append((make_cylinder('Col', 0.2, 0.22, 2.8, segs=10, loc=(cx, -2.1, 1.98)), (0.98, 0.96, 0.92), T_STONE))
    for wx in (-1.2, 0.0, 1.2):
        glow.append((make_box('ArchWin', (0.6, 0.14, 1.0), loc=(wx, -1.82, 3.15)), (1, 1, 1)))
    _finalize_building(out_dir, 'town_center_ep4.glb', body, banner, glow, mats, ao_h=4.5)


def build_house_ep1(out_dir, mats):
    body, banner, glow = [], [], []
    body.append((make_box('Pad', (3.3, 2.9, 0.18), loc=(0, 0, 0.09), bevel=0.04), (0.88, 0.84, 0.76), T_STONE))
    _add_paleo_lodge(body, banner, 0, 0, 0, 0.95, (0.94, 0.84, 0.70))
    body.append((make_cylinder('Log', 0.12, 0.12, 1.1, segs=6, loc=(1.42, -0.25, 0.3), rot=(math.pi / 2, 0, 0.15)), (0.64, 0.48, 0.34), T_TIMBER))
    _finalize_building(out_dir, 'house_ep1.glb', body, banner, glow, mats, ao_h=2.2)


def build_house_ep2(out_dir, mats):
    body, banner, glow = [], [], []
    body.append((make_box('Base', (3.1, 2.6, 0.42), loc=(0, 0, 0.21), bevel=0.04), (0.90, 0.86, 0.80), T_STONE))
    body.append((make_box('Walls', (2.8, 2.35, 1.75), loc=(0, 0, 1.28)), (0.98, 0.92, 0.82), T_PLASTER))
    _add_fachwerk_posts(body, 2.8, 2.35, 0.42, 1.75)
    _add_pitched_roof(body, 2.88, 2.4, 2.15, 1.4, T_THATCH, (0.96, 0.92, 0.80))
    body.append((make_box('Chim', (0.55, 0.55, 2.4), loc=(0.95, 0.65, 2.55), bevel=0.03), (0.80, 0.76, 0.72), T_STONE))
    body.append((make_box('Door', (0.65, 0.14, 1.05), loc=(-0.4, -1.2, 0.92)), (0.44, 0.30, 0.20), T_TIMBER))
    glow.append((make_box('Win', (0.5, 0.14, 0.54), loc=(0.55, -1.2, 1.38)), (1, 1, 1)))
    banner.append((make_box('Pennant', (0.52, 0.08, 0.36), loc=(0.55, -1.22, 1.98)), (1, 1, 1)))
    _finalize_building(out_dir, 'house_ep2.glb', body, banner, glow, mats, ao_h=2.8)


def build_house_ep4(out_dir, mats):
    body, banner, glow = [], [], []
    body.append((make_box('Ground', (2.9, 2.5, 1.55), loc=(0, 0, 0.78), bevel=0.03), (0.92, 0.89, 0.84), T_STONE))
    body.append((make_box('Upper', (3.15, 2.75, 1.6), loc=(0, 0, 2.32), bevel=0.02), (0.98, 0.93, 0.85), T_PLASTER))
    _add_fachwerk_posts(body, 3.15, 2.75, 1.52, 1.6)
    _add_pitched_roof(body, 3.22, 2.8, 3.1, 1.5, T_TILE, (0.58, 0.44, 0.38))
    body.append((make_box('Door', (0.66, 0.16, 1.1), loc=(-0.45, -1.28, 0.55)), (0.40, 0.28, 0.18), T_TIMBER))
    glow.append((make_box('Win1', (0.48, 0.14, 0.56), loc=(0.55, -1.4, 2.28)), (1, 1, 1)))
    glow.append((make_box('Win2', (0.48, 0.14, 0.56), loc=(-0.55, -1.4, 2.28)), (1, 1, 1)))
    banner.append((make_box('Shield', (0.45, 0.08, 0.55), loc=(0.65, -1.3, 0.95)), (1, 1, 1)))
    _finalize_building(out_dir, 'house_ep4.glb', body, banner, glow, mats, ao_h=3.4)


def build_camp(out_dir, mats):
    body, banner, glow = [], [], []
    body.append((make_box('Deck', (3.9, 3.3, 0.24), loc=(0, 0, 0.12), bevel=0.04), (0.86, 0.82, 0.76), T_STONE))
    body.append((make_box('Shed', (2.6, 2.2, 1.55), loc=(-0.4, 0.1, 0.98)), (0.80, 0.68, 0.54), T_TIMBER))
    _add_pitched_roof(body, 2.75, 2.3, 1.72, 0.98, T_THATCH, (0.94, 0.88, 0.76), ox=-0.4, oy=0.1)
    for i in range(4):
        body.append((make_cylinder('Log', 0.18, 0.19, 1.6, segs=8, loc=(1.32, -0.45 + (i % 2) * 0.36, 0.42 + (i // 2) * 0.28), rot=(math.pi / 2, 0, 0)), (0.72, 0.55, 0.40), T_TIMBER))
    body.append((make_box('Crate', (0.75, 0.75, 0.68), loc=(1.3, 0.65, 0.56), bevel=0.03), (0.82, 0.66, 0.48), T_TIMBER))
    body.append((make_cylinder('Pole', 0.06, 0.07, 2.8, segs=6, loc=(-1.6, -1.1, 1.5)), (0.5, 0.38, 0.26), T_TIMBER))
    banner.append((make_box('Flag', (0.85, 0.06, 0.55), loc=(-1.18, -1.1, 2.5)), (1, 1, 1)))
    _finalize_building(out_dir, 'camp.glb', body, banner, glow, mats, ao_h=2.4)


def build_farm(out_dir, mats):
    body, banner, glow = [], [], []
    # Ploughed earth base & furrows
    body.append((make_box('Soil', (5.4, 5.4, 0.16), loc=(0, 0, 0.08), bevel=0.02), (0.48, 0.36, 0.24), T_TIMBER))
    for fy in (-1.65, -0.55, 0.55, 1.65):
        body.append((make_box('Furrow', (4.6, 0.48, 0.12), loc=(0, fy, 0.19)), (0.36, 0.26, 0.18), T_TIMBER))
    # Split-rail fence
    for fx in (-2.6, 0, 2.6):
        for fy in (-2.6, 2.6):
            body.append((make_box('FPost', (0.16, 0.16, 0.74), loc=(fx, fy, 0.4)), (0.64, 0.50, 0.36), T_TIMBER))
    body.append((make_box('RailN', (5.2, 0.09, 0.09), loc=(0, 2.6, 0.58)), (0.66, 0.52, 0.38), T_TIMBER))
    body.append((make_box('RailS', (5.2, 0.09, 0.09), loc=(0, -2.6, 0.58)), (0.66, 0.52, 0.38), T_TIMBER))
    body.append((make_box('RailW', (0.09, 5.2, 0.09), loc=(-2.6, 0, 0.58)), (0.66, 0.52, 0.38), T_TIMBER))
    body.append((make_box('RailE', (0.09, 5.2, 0.09), loc=(2.6, 0, 0.58)), (0.66, 0.52, 0.38), T_TIMBER))
    # Corner thatched granary barn at (-1.85, +1.85) in Blender -> (-1.85, -1.85) in Three.js
    body.append((make_box('Barn', (1.45, 1.28, 1.18), loc=(-1.85, 1.85, 0.68)), (0.82, 0.66, 0.48), T_TIMBER))
    _add_pitched_roof(body, 1.5, 1.32, 1.24, 0.75, T_THATCH, (0.98, 0.92, 0.76), ox=-1.85, oy=1.85)
    _finalize_building(out_dir, 'farm.glb', body, banner, glow, mats, ao_h=2.0)


def build_barracks(out_dir, mats):
    body, banner, glow = [], [], []
    body.append((make_box('Base', (6.0, 4.9, 0.36), loc=(0, 0, 0.18), bevel=0.05), (0.88, 0.85, 0.80), T_STONE))
    body.append((make_box('Hall', (4.6, 3.5, 2.55), loc=(0, 0.3, 1.62), bevel=0.04), (0.94, 0.90, 0.84), T_STONE))
    _add_pitched_roof(body, 4.7, 3.6, 2.86, 1.4, T_TILE, (0.58, 0.42, 0.34), ox=0, oy=0.3)
    for bx in (-2.25, 2.25):
        body.append((make_box('Bastion', (1.22, 1.22, 3.35), loc=(bx, -1.4, 1.95), bevel=0.04), (0.90, 0.88, 0.84), T_STONE))
        body.append((make_cylinder('Cap', 1.0, 0.08, 1.25, segs=4, loc=(bx, -1.4, 4.2), rot=(0, 0, math.pi / 4)), (0.58, 0.42, 0.34), T_TILE))
        banner.append((make_box('Std', (0.86, 0.08, 1.55), loc=(bx * 0.56, -1.46, 2.0)), (1, 1, 1)))
    body.append((make_box('Gate', (1.22, 0.22, 1.5), loc=(0, -1.48, 1.1)), (0.36, 0.24, 0.16), T_TIMBER))
    _finalize_building(out_dir, 'barracks.glb', body, banner, glow, mats, ao_h=3.6)


def build_shrine(out_dir, mats):
    body, banner, glow = [], [], []
    body.append((make_cylinder('Step1', 3.05, 2.75, 0.38, segs=20, loc=(0, 0, 0.19)), (0.94, 0.92, 0.88), T_STONE))
    body.append((make_cylinder('Step2', 2.45, 2.28, 0.26, segs=20, loc=(0, 0, 0.5)), (0.98, 0.96, 0.92), T_STONE))
    for i in range(8):
        a = (i / 8.0) * math.pi * 2.0
        cx, cy = math.cos(a) * 1.9, math.sin(a) * 1.9
        body.append((make_cylinder('Col', 0.26, 0.21, 3.0, segs=12, loc=(cx, cy, 2.12)), (0.98, 0.95, 0.90), T_STONE))
        body.append((make_box('Cap', (0.56, 0.56, 0.22), loc=(cx, cy, 3.65), bevel=0.03), (0.96, 0.92, 0.84), T_STONE))
    # Carved circular ring architrave
    bm = bmesh.new()
    segs = 24
    for i in range(segs):
        a = (i / segs) * math.pi * 2.0
        bmesh.ops.create_cube(bm, size=1.0)
    bm.free()
    ring_obj = bpy.data.objects.new('ArchRing', bpy.data.meshes.new('ArchRing'))
    bpy.context.scene.collection.objects.link(ring_obj)
    bpy.ops.mesh.primitive_torus_add(major_radius=1.9, minor_radius=0.22, major_segments=24, minor_segments=8, location=(0, 0, 3.88))
    torus = bpy.context.active_object
    bpy.data.objects.remove(ring_obj, do_unlink=True)
    body.append((torus, (0.96, 0.82, 0.44), T_METAL))
    # Central sacred fire-altar
    body.append((make_cylinder('Altar', 0.72, 0.55, 0.95, segs=12, loc=(0, 0, 1.05)), (0.86, 0.82, 0.76), T_STONE))
    glow.append((make_sphere('SacredFlame', 0.42, segs=10, rings=8, loc=(0, 0, 1.88), scale=(1, 1, 1.45)), (1, 1, 1)))
    banner.append((make_box('Drape1', (0.5, 0.08, 1.4), loc=(0, -1.9, 2.95)), (1, 1, 1)))
    _finalize_building(out_dir, 'shrine.glb', body, banner, glow, mats, ao_h=3.6)


def build_tower(out_dir, mats):
    body, banner, glow = [], [], []
    body.append((make_cylinder('Base', 2.08, 1.72, 0.52, segs=12, loc=(0, 0, 0.26)), (0.86, 0.84, 0.80), T_STONE))
    body.append((make_cylinder('Shaft', 1.62, 1.24, 6.0, segs=12, loc=(0, 0, 3.45)), (0.94, 0.90, 0.84), T_STONE))
    # Overhanging timber hoarding gallery
    body.append((make_box('Hoard', (2.95, 2.95, 1.15), loc=(0, 0, 6.65), bevel=0.04), (0.68, 0.54, 0.40), T_TIMBER))
    body.append((make_cylinder('Spire', 2.45, 0.12, 2.15, segs=4, loc=(0, 0, 8.2), rot=(0, 0, math.pi / 4)), (0.48, 0.56, 0.68), T_TILE))
    glow.append((make_box('Slit', (0.28, 0.16, 0.85), loc=(0, -1.42, 4.65)), (1, 1, 1)))
    banner.append((make_box('Std', (0.78, 0.08, 1.38), loc=(0, -1.5, 5.2)), (1, 1, 1)))
    _finalize_building(out_dir, 'tower.glb', body, banner, glow, mats, ao_h=5.2)


def build_forge(out_dir, mats):
    body, banner, glow = [], [], []
    body.append((make_box('Pad', (4.8, 3.9, 0.3), loc=(0, 0, 0.15), bevel=0.04), (0.84, 0.82, 0.78), T_STONE))
    body.append((make_box('Shop', (3.15, 2.6, 2.15), loc=(-0.45, 0, 1.36), bevel=0.03), (0.78, 0.72, 0.66), T_STONE))
    _add_pitched_roof(body, 3.25, 2.7, 2.42, 1.2, T_TILE, (0.44, 0.40, 0.38), ox=-0.45)
    # Tall chimney at (-1.25, +0.75) in Blender -> (-1.25, -0.75) in Three.js matching smoke particles!
    body.append((make_box('Chimney', (0.98, 0.98, 4.45), loc=(-1.25, 0.75, 2.42), bevel=0.04), (0.64, 0.60, 0.58), T_STONE))
    glow.append((make_box('Coals', (0.78, 0.35, 0.82), loc=(1.15, -0.25, 0.86)), (1, 1, 1)))
    # Anvil on oak stump
    body.append((make_cylinder('Stump', 0.34, 0.36, 0.52, segs=8, loc=(1.45, -1.0, 0.5)), (0.58, 0.44, 0.30), T_TIMBER))
    body.append((make_box('Anvil', (0.68, 0.34, 0.28), loc=(1.45, -1.0, 0.88), bevel=0.03), (0.36, 0.38, 0.42), T_METAL))
    banner.append((make_box('Sign', (0.82, 0.08, 0.85), loc=(-0.45, -1.34, 2.1)), (1, 1, 1)))
    _finalize_building(out_dir, 'forge.glb', body, banner, glow, mats, ao_h=3.2)


def build_market(out_dir, mats):
    body, banner, glow = [], [], []
    body.append((make_box('Plaza', (5.5, 4.5, 0.28), loc=(0, 0, 0.14), bevel=0.05), (0.92, 0.88, 0.82), T_STONE))
    body.append((make_box('ArcadeWall', (4.9, 0.55, 1.35), loc=(0, 1.68, 0.92)), (0.94, 0.90, 0.84), T_STONE))
    for i, sx in enumerate((-1.65, 0.0, 1.65)):
        body.append((make_box('Counter', (1.28, 1.38, 0.95), loc=(sx, -0.1, 0.72), bevel=0.03), (0.76, 0.58, 0.40), T_TIMBER))
        for px in (-0.56, 0.56):
            body.append((make_cylinder('Post', 0.06, 0.06, 1.9, segs=6, loc=(sx + px, -0.74, 1.2)), (0.48, 0.36, 0.24), T_TIMBER))
        awning = make_box('Awning', (1.48, 1.85, 0.14), loc=(sx, -0.1, 2.12), rot=(-0.22, 0, 0), bevel=0.02)
        if i == 0:
            banner.append((awning, (1, 1, 1)))
        else:
            tint = (0.92, 0.74, 0.32) if i == 1 else (0.78, 0.32, 0.28)
            body.append((awning, tint, T_PLASTER))
    _finalize_building(out_dir, 'market.glb', body, banner, glow, mats, ao_h=2.4)


def build_wonder(out_dir, mats):
    """Grand Pantheon / Basilica Monument of Humanity."""
    body, banner, glow = [], [], []
    body.append((make_cylinder('Pod1', 6.2, 5.7, 0.62, segs=28, loc=(0, 0, 0.31)), (0.98, 0.96, 0.92), T_STONE))
    body.append((make_cylinder('Pod2', 5.2, 4.75, 1.05, segs=28, loc=(0, 0, 1.12)), (0.95, 0.92, 0.86), T_STONE))
    bpy.ops.mesh.primitive_torus_add(major_radius=4.9, minor_radius=0.22, major_segments=32, minor_segments=8, location=(0, 0, 1.72))
    body.append((bpy.context.active_object, (0.98, 0.82, 0.42), T_METAL))
    # 12 fluted classical peristyle columns
    for i in range(12):
        a = (i / 12.0) * math.pi * 2.0
        body.append((make_cylinder('PCol', 0.33, 0.27, 4.5, segs=12, loc=(math.cos(a) * 3.85, math.sin(a) * 3.85, 3.88)), (1.0, 0.98, 0.94), T_STONE))
    # Buttressed rotunda drum + arched glow windows
    body.append((make_cylinder('Drum', 3.95, 3.5, 1.6, segs=24, loc=(0, 0, 6.72)), (0.96, 0.94, 0.88), T_STONE))
    for i in range(8):
        a = (i / 8.0) * math.pi * 2.0
        glow.append((make_box('DrumWin', (0.65, 0.25, 0.85), loc=(math.cos(a) * 3.65, math.sin(a) * 3.65, 6.75), rot=(0, 0, a + math.pi / 2)), (1, 1, 1)))
    # Ribbed gilded dome + cupola lantern + spire
    dome = make_sphere('Dome', 2.88, segs=24, rings=14, loc=(0, 0, 7.45))
    bm = bmesh.new()
    bm.from_mesh(dome.data)
    for v in list(bm.verts):
        if v.co.z < -0.05:
            bm.verts.remove(v)
    bm.to_mesh(dome.data)
    bm.free()
    body.append((dome, (1.0, 0.84, 0.40), T_METAL))
    body.append((make_cylinder('Lantern', 0.65, 0.45, 1.35, segs=12, loc=(0, 0, 10.65)), (0.98, 0.95, 0.88), T_STONE))
    body.append((make_cylinder('Spire', 0.42, 0.05, 2.35, segs=10, loc=(0, 0, 12.2)), (1.0, 0.86, 0.44), T_METAL))
    bpy.ops.mesh.primitive_torus_add(major_radius=3.75, minor_radius=0.22, major_segments=28, minor_segments=8, location=(0, 0, 6.35))
    banner.append((bpy.context.active_object, (1, 1, 1)))
    _finalize_building(out_dir, 'wonder.glb', body, banner, glow, mats, ao_h=6.5)


def generate_all_buildings(base_dir, mats):
    out_dir = os.path.join(base_dir, 'buildings')
    build_town_center_ep1(out_dir, mats)
    build_town_center_ep2(out_dir, mats)
    build_town_center_ep4(out_dir, mats)
    build_house_ep1(out_dir, mats)
    build_house_ep2(out_dir, mats)
    build_house_ep4(out_dir, mats)
    build_camp(out_dir, mats)
    build_farm(out_dir, mats)
    build_barracks(out_dir, mats)
    build_shrine(out_dir, mats)
    build_tower(out_dir, mats)
    build_forge(out_dir, mats)
    build_market(out_dir, mats)
    build_wonder(out_dir, mats)
