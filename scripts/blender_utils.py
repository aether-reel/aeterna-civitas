"""Shared Blender 5.3 utilities: procedural numpy PBR textures, bmesh baking, and safe GLB export."""
import math
import os
import bpy
import bmesh
import numpy as np
from mathutils import Vector, Matrix, Euler


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def set_bsdf_input(bsdf, name, value):
    sock = bsdf.inputs.get(name)
    if sock is not None:
        sock.default_value = value


def _periodic_noise(h, w, freq_y, freq_x, rng):
    grid = rng.random((freq_y, freq_x)).astype(np.float32)
    yy = np.linspace(0, freq_y, h, endpoint=False, dtype=np.float32)
    xx = np.linspace(0, freq_x, w, endpoint=False, dtype=np.float32)
    y0 = np.floor(yy).astype(np.int32) % freq_y
    x0 = np.floor(xx).astype(np.int32) % freq_x
    y1 = (y0 + 1) % freq_y
    x1 = (x0 + 1) % freq_x
    fy = (yy - np.floor(yy)).astype(np.float32)
    fx = (xx - np.floor(xx)).astype(np.float32)
    fy = fy * fy * (3.0 - 2.0 * fy)
    fx = fx * fx * (3.0 - 2.0 * fx)

    a = grid[np.ix_(y0, x0)]
    b = grid[np.ix_(y0, x1)]
    c = grid[np.ix_(y1, x0)]
    d = grid[np.ix_(y1, x1)]
    ab = a * (1.0 - fx[None, :]) + b * fx[None, :]
    cd = c * (1.0 - fx[None, :]) + d * fx[None, :]
    return ab * (1.0 - fy[:, None]) + cd * fy[:, None]


def periodic_fbm(h, w, base_f, octaves, seed):
    rng = np.random.default_rng(seed)
    out = np.zeros((h, w), dtype=np.float32)
    amp = 0.5
    norm = 0.0
    f = base_f
    for _ in range(octaves):
        fy = max(2, min(h // 2, f))
        fx = max(2, min(w // 2, f))
        out += _periodic_noise(h, w, fy, fx, rng) * amp
        norm += amp
        amp *= 0.5
        f *= 2
    return out / max(norm, 1e-6)


def height_to_normal_rgba(height, strength=3.0):
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * strength
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * strength
    nx = -dx
    ny = dy
    nz = np.ones_like(height)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    rgba = np.ones((height.shape[0], height.shape[1], 4), dtype=np.float32)
    rgba[:, :, 0] = np.clip(nx * inv * 0.5 + 0.5, 0.0, 1.0)
    rgba[:, :, 1] = np.clip(ny * inv * 0.5 + 0.5, 0.0, 1.0)
    rgba[:, :, 2] = np.clip(nz * inv * 0.5 + 0.5, 0.0, 1.0)
    return rgba


def make_image_from_rgba(name, rgba, colorspace='sRGB'):
    h, w, _ = rgba.shape
    existing = bpy.data.images.get(name)
    if existing:
        bpy.data.images.remove(existing)
    img = bpy.data.images.new(name=name, width=w, height=h, alpha=True, float_buffer=False)
    img.colorspace_settings.name = colorspace
    # Flip vertically so numpy row 0 is at top of image when viewed in Blender
    img.pixels.foreach_set(np.flipud(np.clip(rgba, 0.0, 1.0)).ravel())
    img.pack()
    return img


def _connect_pbr(mat, albedo_img=None, normal_img=None, rough_img=None, metallic=0.0, roughness=0.82,
                 normal_strength=0.85, base_color=(1, 1, 1, 1), use_vertex_color=True,
                 alpha_clip=False, alpha_threshold=0.4, emission_color=None, emission_strength=0.0):
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    out.location = (600, 0)
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.location = (260, 0)
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])

    set_bsdf_input(bsdf, 'Metallic', metallic)
    set_bsdf_input(bsdf, 'Roughness', roughness)

    if albedo_img is not None:
        tex = nt.nodes.new('ShaderNodeTexImage')
        tex.image = albedo_img
        tex.location = (-420, 240)
        if use_vertex_color:
            vc = nt.nodes.new('ShaderNodeVertexColor')
            vc.layer_name = 'Color'
            vc.location = (-420, 20)
            mix = nt.nodes.new('ShaderNodeMix')
            mix.data_type = 'RGBA'
            mix.blend_type = 'MULTIPLY'
            mix.inputs['Factor'].default_value = 1.0
            mix.location = (-100, 180)
            nt.links.new(tex.outputs['Color'], mix.inputs[6])
            nt.links.new(vc.outputs['Color'], mix.inputs[7])
            nt.links.new(mix.outputs[2], bsdf.inputs['Base Color'])
        else:
            nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
        if alpha_clip:
            nt.links.new(tex.outputs['Alpha'], bsdf.inputs['Alpha'])
            if hasattr(mat, 'blend_method'):
                try:
                    mat.blend_method = 'CLIP'
                except Exception:
                    pass
            if hasattr(mat, 'alpha_threshold'):
                mat.alpha_threshold = alpha_threshold
    else:
        if use_vertex_color:
            vc = nt.nodes.new('ShaderNodeVertexColor')
            vc.layer_name = 'Color'
            vc.location = (-200, 180)
            nt.links.new(vc.outputs['Color'], bsdf.inputs['Base Color'])
        else:
            set_bsdf_input(bsdf, 'Base Color', base_color)

    if rough_img is not None:
        rtex = nt.nodes.new('ShaderNodeTexImage')
        rtex.image = rough_img
        rtex.location = (-420, -180)
        nt.links.new(rtex.outputs['Color'], bsdf.inputs['Roughness'])

    if normal_img is not None:
        ntex = nt.nodes.new('ShaderNodeTexImage')
        ntex.image = normal_img
        ntex.location = (-420, -440)
        nmap = nt.nodes.new('ShaderNodeNormalMap')
        nmap.inputs['Strength'].default_value = normal_strength
        nmap.location = (-100, -400)
        nt.links.new(ntex.outputs['Color'], nmap.inputs['Color'])
        nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])

    if emission_color is not None and emission_strength > 0:
        set_bsdf_input(bsdf, 'Emission Color', emission_color)
        set_bsdf_input(bsdf, 'Emission Strength', emission_strength)

    return mat


def _build_arch_atlas_images():
    """1024x1024 3x2 padded PBR atlas:
    Top row (row=1 in UV, y=0..512 in numpy):
      [0,1] Golden Thatch Straw | [1,1] Terracotta/Slate Shingles | [2,1] Coursed Stone Masonry
    Bottom row (row=0 in UV, y=512..1024 in numpy):
      [0,0] Hand-Hewn Oak Timber | [1,0] Troweled Lime Stucco/Hide | [2,0] Forged Metal/Bronze
    """
    S = 1024
    tw = S // 3
    th = S // 2
    albedo = np.ones((S, S, 4), dtype=np.float32)
    height = np.zeros((S, S), dtype=np.float32)
    rough = np.full((S, S, 4), 0.85, dtype=np.float32)
    rough[:, :, 3] = 1.0
    rng = np.random.default_rng(2026)

    def tile_slice(col, row):
        x0 = col * tw
        x1 = S if col == 2 else (col + 1) * tw
        y0 = 0 if row == 1 else th
        y1 = th if row == 1 else S
        return x0, x1, y0, y1

    # [0,1] Layered Golden Thatch Straw
    x0, x1, y0, y1 = tile_slice(0, 1)
    W, H = x1 - x0, y1 - y0
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    noise = periodic_fbm(H, W, 16, 4, 11)
    streaks = np.sin(xx * 0.95 + noise * 6.0) * 0.5 + 0.5
    courses = (yy % 42.0) / 42.0
    shade = 0.62 + 0.34 * courses + 0.16 * streaks + 0.1 * noise
    shadow = np.where(courses < 0.14, 0.58, 1.0)
    col_t = np.stack([0.66 * shade * shadow, 0.54 * shade * shadow, 0.31 * shade * shadow, np.ones_like(shade)], axis=-1)
    albedo[y0:y1, x0:x1] = np.clip(col_t, 0, 1)
    height[y0:y1, x0:x1] = courses * 0.65 + streaks * 0.25 + noise * 0.1
    rough[y0:y1, x0:x1, :3] = 0.92

    # [1,1] Overlapped Terracotta / Slate Roof Tiles
    x0, x1, y0, y1 = tile_slice(1, 1)
    W, H = x1 - x0, y1 - y0
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    n_r = periodic_fbm(H, W, 12, 3, 22)
    row_idx = (yy // 36).astype(np.int32)
    ry = (yy % 36.0) / 36.0
    rx = ((xx + (row_idx % 2) * 20.0) % 40.0) / 40.0
    tile_h = (0.35 + 0.65 * ry) * (0.8 + 0.2 * np.sin(rx * math.pi))
    seam = np.where((ry < 0.1) | (rx < 0.08), 0.52, 1.0)
    var = 0.88 + 0.24 * n_r
    albedo[y0:y1, x0:x1] = np.clip(np.stack([0.68 * var * seam, 0.64 * var * seam, 0.6 * var * seam, np.ones_like(var)], axis=-1), 0, 1)
    height[y0:y1, x0:x1] = tile_h * seam
    rough[y0:y1, x0:x1, :3] = 0.68

    # [2,1] Coursed Fieldstone & Ashlar Masonry
    x0, x1, y0, y1 = tile_slice(2, 1)
    W, H = x1 - x0, y1 - y0
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    n_s = periodic_fbm(H, W, 14, 4, 33)
    srow = (yy // 42).astype(np.int32)
    sy = (yy % 42.0) / 42.0
    sx = ((xx + (srow % 2) * 34.0) % 68.0) / 68.0
    mortar = np.where((sy < 0.09) | (sy > 0.94) | (sx < 0.05) | (sx > 0.95), 1.0, 0.0)
    stone_id = ((srow * 31 + ((xx + (srow % 2) * 34.0) // 68).astype(np.int32) * 17) % 13) / 13.0
    sv = 0.68 + stone_id * 0.26 + n_s * 0.16
    r_ch = np.where(mortar > 0.5, 0.42, 0.74 * sv)
    g_ch = np.where(mortar > 0.5, 0.40, 0.71 * sv)
    b_ch = np.where(mortar > 0.5, 0.36, 0.66 * sv)
    albedo[y0:y1, x0:x1] = np.clip(np.stack([r_ch, g_ch, b_ch, np.ones_like(sv)], axis=-1), 0, 1)
    height[y0:y1, x0:x1] = np.where(mortar > 0.5, 0.12, 0.65 + n_s * 0.35)
    rough[y0:y1, x0:x1, :3] = 0.88

    # [0,0] Hand-Hewn Dark Oak Timber & Planks
    x0, x1, y0, y1 = tile_slice(0, 0)
    W, H = x1 - x0, y1 - y0
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    n_w = periodic_fbm(H, W, 12, 4, 44)
    plank_x = (xx % 42.0) / 42.0
    plank_seam = np.where((plank_x < 0.06) | (plank_x > 0.95), 0.45, 1.0)
    grain = np.sin(xx * 0.55 + n_w * 7.5) * 0.5 + 0.5
    wv = (0.72 + 0.26 * grain + 0.16 * n_w) * plank_seam
    albedo[y0:y1, x0:x1] = np.clip(np.stack([0.52 * wv, 0.36 * wv, 0.22 * wv, np.ones_like(wv)], axis=-1), 0, 1)
    height[y0:y1, x0:x1] = (0.45 + 0.35 * grain + 0.2 * n_w) * plank_seam
    rough[y0:y1, x0:x1, :3] = 0.82

    # [1,0] Troweled Lime Stucco / Tanned Hide
    x0, x1, y0, y1 = tile_slice(1, 0)
    W, H = x1 - x0, y1 - y0
    n_p = periodic_fbm(H, W, 10, 4, 55)
    n_p2 = periodic_fbm(H, W, 28, 3, 66)
    pv = 0.78 + n_p * 0.2 + n_p2 * 0.08
    albedo[y0:y1, x0:x1] = np.clip(np.stack([0.88 * pv, 0.81 * pv, 0.69 * pv, np.ones_like(pv)], axis=-1), 0, 1)
    height[y0:y1, x0:x1] = 0.35 + n_p * 0.4 + n_p2 * 0.25
    rough[y0:y1, x0:x1, :3] = 0.9

    # [2,0] Forged Metal / Gilded Bronze
    x0, x1, y0, y1 = tile_slice(2, 0)
    W, H = x1 - x0, y1 - y0
    n_m = periodic_fbm(H, W, 18, 4, 77)
    mv = 0.76 + 0.28 * n_m
    albedo[y0:y1, x0:x1] = np.clip(np.stack([0.78 * mv, 0.68 * mv, 0.44 * mv, np.ones_like(mv)], axis=-1), 0, 1)
    height[y0:y1, x0:x1] = 0.4 + n_m * 0.5
    rough[y0:y1, x0:x1, :3] = 0.34

    return (
        make_image_from_rgba('Tex_ArchAtlas_Albedo', albedo, 'sRGB'),
        make_image_from_rgba('Tex_ArchAtlas_Normal', height_to_normal_rgba(height, 3.8), 'Non-Color'),
        make_image_from_rgba('Tex_ArchAtlas_Rough', rough, 'Non-Color'),
    )


def _build_bark_images():
    S = 512
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    n1 = periodic_fbm(S, S, 8, 4, 101)
    n2 = periodic_fbm(S, S, 24, 3, 102)
    furrows = np.sin(xx * 0.19 + n1 * 9.0) * 0.5 + 0.5
    moss = np.clip((n1 - 0.58) * 3.0, 0.0, 1.0)
    h = furrows * 0.7 + n2 * 0.3
    r = (0.28 + 0.22 * h) * (1 - moss * 0.35) + 0.22 * moss * 0.35
    g = (0.21 + 0.16 * h) * (1 - moss * 0.35) + 0.34 * moss * 0.35
    b = (0.14 + 0.10 * h) * (1 - moss * 0.35) + 0.16 * moss * 0.35
    rgba = np.stack([r, g, b, np.ones_like(h)], axis=-1)
    return (
        make_image_from_rgba('Tex_Bark_Albedo', rgba, 'sRGB'),
        make_image_from_rgba('Tex_Bark_Normal', height_to_normal_rgba(h, 4.5), 'Non-Color'),
    )


def _build_oak_leaf_images():
    S = 512
    rgba = np.zeros((S, S, 4), dtype=np.float32)
    height = np.zeros((S, S), dtype=np.float32)
    rng = np.random.default_rng(303)

    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    cx0, cy0 = S * 0.5, S * 0.5

    # Paint 48 rich overlapping broadleaf oak leaves with serrated lobes & midribs
    for i in range(48):
        ang = rng.uniform(0, math.pi * 2)
        dist = math.sqrt(rng.uniform(0.0, 1.0)) * (S * 0.33)
        lx = cx0 + math.cos(ang) * dist
        ly = cy0 + math.sin(ang) * dist
        rot = ang + rng.uniform(-0.7, 0.7)
        L = rng.uniform(44, 72)
        W = rng.uniform(24, 38)

        dx = xx - lx
        dy = yy - ly
        ca, sa = math.cos(-rot), math.sin(-rot)
        u = dx * ca - dy * sa
        v = dx * sa + dy * ca
        # Serrated oak lobe silhouette
        nu = u / L
        nv = v / W
        lobe = 1.0 + 0.22 * np.sin(nu * 9.0)
        mask = ((nu * nu) / 1.0 + (nv * nv) / (lobe * lobe + 1e-4) < 0.95) & (np.abs(nu) < 1.0)
        if not np.any(mask):
            continue

        bright = 0.76 + (1.0 - ly / S) * 0.34 + rng.uniform(-0.1, 0.12)
        vein = np.exp(-np.abs(nv) * 16.0) * 0.25
        rc = np.clip((0.23 + rng.uniform(0, 0.14)) * bright + vein * 0.2, 0, 1)
        gc = np.clip((0.40 + rng.uniform(0, 0.18)) * bright + vein * 0.22, 0, 1)
        bc = np.clip((0.14 + rng.uniform(0, 0.08)) * bright + vein * 0.08, 0, 1)

        rgba[mask, 0] = rc[mask] if np.ndim(rc) == 2 else rc
        rgba[mask, 1] = gc[mask] if np.ndim(gc) == 2 else gc
        rgba[mask, 2] = bc[mask] if np.ndim(bc) == 2 else bc
        rgba[mask, 3] = 1.0
        height[mask] = np.clip(0.5 + 0.4 * (1.0 - np.abs(nv[mask])) + 0.1 * rng.random(), 0, 1)

    return (
        make_image_from_rgba('Tex_OakLeaves_Albedo', rgba, 'sRGB'),
        make_image_from_rgba('Tex_OakLeaves_Normal', height_to_normal_rgba(height, 2.2), 'Non-Color'),
    )


def _build_pine_bough_images():
    S = 512
    rgba = np.zeros((S, S, 4), dtype=np.float32)
    height = np.zeros((S, S), dtype=np.float32)
    rng = np.random.default_rng(404)

    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    sx, sy = S * 0.5, S * 0.90

    # Fan of 9 radiating conifer twigs with dense pine needle sprays
    for b in range(9):
        t = b / 8.0
        ang = -math.pi * 0.88 + t * math.pi * 0.76
        length = S * (0.42 + (1.0 - abs(t - 0.5) * 1.7) * 0.34)
        for s in range(3, 30):
            f = s / 30.0
            px = sx + math.cos(ang) * length * f
            py = sy + math.sin(ang) * length * f
            for side in (-1.0, 1.0):
                na = ang + side * (0.58 + rng.uniform(-0.18, 0.25))
                nlen = (42 + rng.uniform(0, 26)) * (1.0 - f * 0.32)
                nw = 6.5
                dx = xx - px
                dy = yy - py
                ca, sa = math.cos(-na), math.sin(-na)
                u = dx * ca - dy * sa
                v = dx * sa + dy * ca
                mask = (u >= -4) & (u <= nlen) & (np.abs(v) <= nw * (1.0 - np.clip(u / nlen, 0, 1) * 0.65))
                if not np.any(mask):
                    continue
                shade = 0.65 + f * 0.45 + rng.uniform(-0.08, 0.14)
                rgba[mask, 0] = min(1.0, 0.14 * shade)
                rgba[mask, 1] = min(1.0, 0.30 * shade)
                rgba[mask, 2] = min(1.0, 0.16 * shade)
                rgba[mask, 3] = 1.0
                height[mask] = 0.4 + f * 0.5

    return (
        make_image_from_rgba('Tex_PineBough_Albedo', rgba, 'sRGB'),
        make_image_from_rgba('Tex_PineBough_Normal', height_to_normal_rgba(height, 2.4), 'Non-Color'),
    )


def _build_rock_images():
    S = 512
    n1 = periodic_fbm(S, S, 8, 5, 505)
    n2 = periodic_fbm(S, S, 24, 3, 506)
    ridge = 1.0 - np.abs(periodic_fbm(S, S, 10, 4, 507) * 2.0 - 1.0)
    h = n1 * 0.5 + n2 * 0.2 + ridge * 0.3
    moss = np.clip((n1 - 0.64) * 3.5, 0.0, 0.5)
    r = (0.38 + h * 0.34) * (1 - moss) + 0.32 * moss
    g = (0.37 + h * 0.33) * (1 - moss) + 0.44 * moss
    b = (0.35 + h * 0.31) * (1 - moss) + 0.24 * moss
    rgba = np.stack([r, g, b, np.ones_like(h)], axis=-1)
    return (
        make_image_from_rgba('Tex_Rock_Albedo', rgba, 'sRGB'),
        make_image_from_rgba('Tex_Rock_Normal', height_to_normal_rgba(h, 4.6), 'Non-Color'),
    )


def _build_fabric_normal():
    S = 256
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    weave = (np.sin(xx * 0.85) * np.sin(yy * 0.85)) * 0.5 + 0.5
    n = periodic_fbm(S, S, 12, 3, 606)
    return make_image_from_rgba('Tex_Fabric_Normal', height_to_normal_rgba(weave * 0.65 + n * 0.35, 1.8), 'Non-Color')


def _build_fine_cloth_normal():
    S = 256
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    # Ultra-fine linen cross-grain without diagonal striping artifacts
    weave = (np.sin(xx * 2.4) * 0.5 + np.sin(yy * 2.4) * 0.5) * 0.25 + 0.5
    n = periodic_fbm(S, S, 20, 3, 616)
    return make_image_from_rgba('Tex_FineCloth_Normal', height_to_normal_rgba(weave * 0.45 + n * 0.55, 0.9), 'Non-Color')


def _build_fur_normal():
    S = 256
    n1 = periodic_fbm(S, S, 18, 4, 626)
    n2 = periodic_fbm(S, S, 44, 2, 627)
    return make_image_from_rgba('Tex_Fur_Normal', height_to_normal_rgba(n1 * 0.65 + n2 * 0.35, 0.85), 'Non-Color')


def create_shared_materials():
    """Creates and caches the full shared PBR material library for all 22 assets."""
    mats = {}
    arch_a, arch_n, arch_r = _build_arch_atlas_images()
    bark_a, bark_n = _build_bark_images()
    oak_a, oak_n = _build_oak_leaf_images()
    pine_a, pine_n = _build_pine_bough_images()
    rock_a, rock_n = _build_rock_images()
    fab_n = _build_fabric_normal()
    fine_cloth_n = _build_fine_cloth_normal()
    fur_n = _build_fur_normal()

    mats['arch'] = _connect_pbr(bpy.data.materials.new('Mat_ArchAtlas'), arch_a, arch_n, arch_r,
                                metallic=0.05, roughness=0.82, normal_strength=0.95, use_vertex_color=True)
    mats['banner'] = _connect_pbr(bpy.data.materials.new('Mat_Banner'), None, fab_n, None,
                                  metallic=0.0, roughness=0.85, normal_strength=0.5,
                                  base_color=(1, 1, 1, 1), use_vertex_color=False)
    mats['glow'] = _connect_pbr(bpy.data.materials.new('Mat_Glow'), None, None, None,
                                metallic=0.0, roughness=0.25,
                                base_color=(1.0, 0.58, 0.18, 1.0), use_vertex_color=False,
                                emission_color=(1.0, 0.52, 0.12, 1.0), emission_strength=2.8)
    mats['bark'] = _connect_pbr(bpy.data.materials.new('Mat_Bark'), bark_a, bark_n, None,
                                metallic=0.0, roughness=0.93, normal_strength=1.1, use_vertex_color=True)
    mats['oak_leaves'] = _connect_pbr(bpy.data.materials.new('Mat_OakLeaves'), oak_a, oak_n, None,
                                      metallic=0.0, roughness=0.76, normal_strength=0.6,
                                      use_vertex_color=True, alpha_clip=True, alpha_threshold=0.4)
    mats['pine_bough'] = _connect_pbr(bpy.data.materials.new('Mat_PineBough'), pine_a, pine_n, None,
                                      metallic=0.0, roughness=0.8, normal_strength=0.6,
                                      use_vertex_color=True, alpha_clip=True, alpha_threshold=0.38)
    mats['rock'] = _connect_pbr(bpy.data.materials.new('Mat_Rock'), rock_a, rock_n, None,
                                metallic=0.04, roughness=0.86, normal_strength=1.15, use_vertex_color=True)
    mats['ore_crystal'] = _connect_pbr(bpy.data.materials.new('Mat_OreCrystal'), None, None, None,
                                       metallic=0.9, roughness=0.2,
                                       base_color=(0.94, 0.68, 0.24, 1.0), use_vertex_color=True)
    mats['berries'] = _connect_pbr(bpy.data.materials.new('Mat_Berries'), None, None, None,
                                   metallic=0.02, roughness=0.22,
                                   base_color=(0.76, 0.12, 0.18, 1.0), use_vertex_color=True)
    mats['character'] = _connect_pbr(bpy.data.materials.new('Mat_Character'), None, fine_cloth_n, None,
                                     metallic=0.02, roughness=0.76, normal_strength=0.14, use_vertex_color=True)
    mats['char_skin'] = _connect_pbr(bpy.data.materials.new('Mat_CharSkin'), None, None, None,
                                     metallic=0.0, roughness=0.66, use_vertex_color=True)
    mats['char_leather'] = _connect_pbr(bpy.data.materials.new('Mat_CharLeather'), None, fine_cloth_n, None,
                                        metallic=0.06, roughness=0.52, normal_strength=0.12, use_vertex_color=True)
    mats['char_metal'] = _connect_pbr(bpy.data.materials.new('Mat_CharMetal'), None, None, None,
                                      metallic=0.86, roughness=0.24, use_vertex_color=True)
    mats['wildlife'] = _connect_pbr(bpy.data.materials.new('Mat_Wildlife'), None, fur_n, None,
                                    metallic=0.0, roughness=0.82, normal_strength=0.16, use_vertex_color=True)
    return mats


def _box_project_uvs(bm, uv_layer, scale=0.35):
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv_layer].uv = (co.x * scale, co.y * scale)
            elif ax >= ay:
                loop[uv_layer].uv = (co.y * scale, co.z * scale)
            else:
                loop[uv_layer].uv = (co.x * scale, co.z * scale)


def remap_uv_tile(bm, uv_layer, col, row, scale=0.5, faces=None):
    """Maps UVs cleanly inside padded 3x2 architecture atlas tile (col=0..2, row=0..1)
    without per-vertex modulo wrap streaks across triangles.
    """
    u0 = col / 3.0 + 0.025
    u1 = (col + 1) / 3.0 - 0.025
    v0 = row / 2.0 + 0.03
    v1 = (row + 1) / 2.0 - 0.03
    target_faces = faces if faces is not None else bm.faces
    for f in target_faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        coords = []
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                coords.append((co.x * scale, co.y * scale))
            elif ax >= ay:
                coords.append((co.y * scale, co.z * scale))
            else:
                coords.append((co.x * scale, co.z * scale))
        min_u = math.floor(min(c[0] for c in coords))
        min_v = math.floor(min(c[1] for c in coords))
        for loop, (su, sv) in zip(f.loops, coords):
            ru = max(0.0, min(1.0, su - min_u))
            rv = max(0.0, min(1.0, sv - min_v))
            loop[uv_layer].uv = (u0 + ru * (u1 - u0), v0 + rv * (v1 - v0))


def join_evaluated_meshes(entries, name, material, smooth=True, bake_ao=True, ao_height=2.8, keep_uvs=False):
    """Depsgraph-safe combiner.
    `entries` is a list of `(obj, tint_rgb)` OR `(obj, tint_rgb, atlas_tile_tuple_or_None)`.
    Deletes source objects after baking into one clean Blender Mesh object.
    """
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    bm_all = bmesh.new()
    uv_layer = bm_all.loops.layers.uv.new('UVMap')
    col_layer = bm_all.loops.layers.float_color.new('Color')

    to_remove = []
    for entry in entries:
        obj = entry[0]
        tint = entry[1] if len(entry) > 1 and entry[1] is not None else (1.0, 1.0, 1.0)
        tile = entry[2] if len(entry) > 2 else None
        to_remove.append(obj)

        eval_obj = obj.evaluated_get(deps)
        mesh_eval = eval_obj.to_mesh()
        if len(mesh_eval.polygons) == 0:
            eval_obj.to_mesh_clear()
            continue

        bm_part = bmesh.new()
        bm_part.from_mesh(mesh_eval)
        bmesh.ops.transform(bm_part, matrix=obj.matrix_world, verts=bm_part.verts)
        bm_part.normal_update()

        part_uv = bm_part.loops.layers.uv.active
        part_col = bm_part.loops.layers.float_color.active or bm_part.loops.layers.color.active

        # Copy into master bmesh preserving UV & vertex color metadata
        vert_map = {}
        for v in bm_part.verts:
            vert_map[v] = bm_all.verts.new(v.co)
        created_faces = []
        for f in bm_part.faces:
            try:
                nf = bm_all.faces.new([vert_map[v] for v in f.verts])
                nf.smooth = smooth
                for ol, nl in zip(f.loops, nf.loops):
                    if keep_uvs and part_uv is not None:
                        nl[uv_layer].uv = ol[part_uv].uv
                    if part_col is not None:
                        c = ol[part_col]
                        nl[col_layer] = (c[0] * tint[0], c[1] * tint[1], c[2] * tint[2], 1.0)
                    else:
                        nl[col_layer] = (tint[0], tint[1], tint[2], 1.0)
                created_faces.append(nf)
            except ValueError:
                pass

        if tile is not None:
            t_col, t_row, t_scale = tile
            remap_uv_tile(bm_all, uv_layer, t_col, t_row, t_scale, created_faces)
        elif not keep_uvs or part_uv is None:
            _box_project_uvs(bm_all, uv_layer, 0.35)

        bm_part.free()
        eval_obj.to_mesh_clear()

    if bake_ao:
        for f in bm_all.faces:
            for loop in f.loops:
                z = loop.vert.co.z
                ao = 0.58 + 0.42 * max(0.0, min(1.0, z / max(ao_height, 0.1)))
                c = loop[col_layer]
                loop[col_layer] = (c[0] * ao, c[1] * ao, c[2] * ao, 1.0)

    out_mesh = bpy.data.meshes.new(name + '_Mesh')
    bm_all.to_mesh(out_mesh)
    bm_all.free()

    # Ensure active color attribute for glTF export
    if 'Color' in out_mesh.color_attributes:
        out_mesh.color_attributes.active_color = out_mesh.color_attributes['Color']
        out_mesh.color_attributes.render_color_index = list(out_mesh.color_attributes.keys()).index('Color')

    out_obj = bpy.data.objects.new(name, out_mesh)
    bpy.context.scene.collection.objects.link(out_obj)
    if material is not None:
        out_obj.data.materials.append(material)

    for obj in to_remove:
        if obj.name in bpy.data.objects:
            bpy.data.objects.remove(obj, do_unlink=True)

    return out_obj


def make_box(name, size, loc=(0, 0, 0), rot=(0, 0, 0), bevel=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=1, affect='EDGES', clamp_overlap=True)
    m = bpy.data.meshes.new(name)
    bm.to_mesh(m)
    bm.free()
    obj = bpy.data.objects.new(name, m)
    obj.location = loc
    obj.rotation_euler = rot
    bpy.context.scene.collection.objects.link(obj)
    return obj


def make_cylinder(name, r1, r2, depth, segs=12, loc=(0, 0, 0), rot=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth)
    m = bpy.data.meshes.new(name)
    bm.to_mesh(m)
    bm.free()
    obj = bpy.data.objects.new(name, m)
    obj.location = loc
    obj.rotation_euler = rot
    bpy.context.scene.collection.objects.link(obj)
    return obj


def make_sphere(name, radius, segs=12, rings=8, loc=(0, 0, 0), scale=(1, 1, 1)):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=radius)
    bmesh.ops.scale(bm, vec=Vector(scale), verts=bm.verts)
    m = bpy.data.meshes.new(name)
    bm.to_mesh(m)
    bm.free()
    obj = bpy.data.objects.new(name, m)
    obj.location = loc
    bpy.context.scene.collection.objects.link(obj)
    return obj


def make_profile_mesh(name, rings, segs=16, loc=(0, 0, 0), rot=(0, 0, 0), cap_bottom=True, cap_top=True):
    """Builds an organic lofted bmesh from elliptical/pleated cross-section rings.
    Each ring is (z, rx, ry) or (z, rx, ry, ox, oy) or (z, rx, ry, ox, oy, pleat_amp, pleat_freq).
    """
    bm = bmesh.new()
    ring_verts = []
    for ring in rings:
        z, rx, ry = ring[0], ring[1], ring[2]
        ox = ring[3] if len(ring) > 3 else 0.0
        oy = ring[4] if len(ring) > 4 else 0.0
        p_amp = ring[5] if len(ring) > 5 else 0.0
        p_freq = ring[6] if len(ring) > 6 else 0
        row = []
        for i in range(segs):
            th = (2.0 * math.pi * i) / segs
            pleat = 1.0 + (p_amp * math.cos(th * p_freq) if p_freq > 0 else 0.0)
            x = ox + math.cos(th) * rx * pleat
            y = oy + math.sin(th) * ry * pleat
            row.append(bm.verts.new((x, y, z)))
        ring_verts.append(row)

    for r_idx in range(len(ring_verts) - 1):
        r0 = ring_verts[r_idx]
        r1 = ring_verts[r_idx + 1]
        for i in range(segs):
            ni = (i + 1) % segs
            bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))

    if cap_bottom and ring_verts:
        first = rings[0]
        cx = first[3] if len(first) > 3 else 0.0
        cy = first[4] if len(first) > 4 else 0.0
        cv = bm.verts.new((cx, cy, first[0]))
        r0 = ring_verts[0]
        for i in range(segs):
            ni = (i + 1) % segs
            bm.faces.new((r0[ni], r0[i], cv))

    if cap_top and ring_verts:
        last = rings[-1]
        cx = last[3] if len(last) > 3 else 0.0
        cy = last[4] if len(last) > 4 else 0.0
        cv = bm.verts.new((cx, cy, last[0]))
        r1 = ring_verts[-1]
        for i in range(segs):
            ni = (i + 1) % segs
            bm.faces.new((r1[i], r1[ni], cv))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    m = bpy.data.meshes.new(name)
    bm.to_mesh(m)
    bm.free()
    obj = bpy.data.objects.new(name, m)
    obj.location = loc
    obj.rotation_euler = rot
    bpy.context.scene.collection.objects.link(obj)
    return obj


def make_tube_curve(name, points_radii, segs=8, cap_ends=True):
    """Builds a smooth tapered tubular bmesh along a 3D polyline [(x, y, z, r), ...].
    Ideal for filigree antlers, recurve bow limbs, spear shafts, and curved tails.
    """
    bm = bmesh.new()
    pts = [Vector((p[0], p[1], p[2])) for p in points_radii]
    rads = [p[3] for p in points_radii]
    n = len(pts)
    if n < 2:
        m = bpy.data.meshes.new(name)
        bm.free()
        obj = bpy.data.objects.new(name, m)
        bpy.context.scene.collection.objects.link(obj)
        return obj

    rings = []
    prev_u = None
    for idx in range(n):
        if idx == 0:
            tangent = (pts[1] - pts[0]).normalized()
        elif idx == n - 1:
            tangent = (pts[-1] - pts[-2]).normalized()
        else:
            t1 = (pts[idx] - pts[idx - 1]).normalized()
            t2 = (pts[idx + 1] - pts[idx]).normalized()
            s = t1 + t2
            tangent = s.normalized() if s.length > 1e-5 else t2

        if prev_u is None:
            ref = Vector((0, 0, 1)) if abs(tangent.z) < 0.9 else Vector((1, 0, 0))
            u = tangent.cross(ref).normalized()
        else:
            # Parallel transport to prevent twist
            u = (prev_u - tangent * prev_u.dot(tangent))
            if u.length < 1e-5:
                ref = Vector((0, 0, 1)) if abs(tangent.z) < 0.9 else Vector((1, 0, 0))
                u = tangent.cross(ref).normalized()
            else:
                u.normalize()
        v = tangent.cross(u).normalized()
        prev_u = u

        r = rads[idx]
        row = []
        for i in range(segs):
            th = (2.0 * math.pi * i) / segs
            pos = pts[idx] + (u * math.cos(th) + v * math.sin(th)) * r
            row.append(bm.verts.new(pos))
        rings.append(row)

    for r_idx in range(n - 1):
        r0 = rings[r_idx]
        r1 = rings[r_idx + 1]
        for i in range(segs):
            ni = (i + 1) % segs
            bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))

    if cap_ends:
        c0 = bm.verts.new(pts[0])
        for i in range(segs):
            ni = (i + 1) % segs
            bm.faces.new((rings[0][ni], rings[0][i], c0))
        c1 = bm.verts.new(pts[-1])
        for i in range(segs):
            ni = (i + 1) % segs
            bm.faces.new((rings[-1][i], rings[-1][ni], c1))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    m = bpy.data.meshes.new(name)
    bm.to_mesh(m)
    bm.free()
    obj = bpy.data.objects.new(name, m)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def make_skin_skeleton(name, verts, edges, radii, subsurf=2, mat=None):
    """Builds smooth organic branching/quadruped anatomy using SKIN + SUBSURF modifiers."""
    m = bpy.data.meshes.new(name)
    m.from_pydata(verts, edges, [])
    m.update()
    obj = bpy.data.objects.new(name, m)
    bpy.context.scene.collection.objects.link(obj)
    sk = obj.modifiers.new('Skin', 'SKIN')
    sk.use_smooth_shade = True
    for i, (rx, ry) in enumerate(radii):
        obj.data.skin_vertices[0].data[i].radius = (rx, ry)
    if subsurf > 0:
        ss = obj.modifiers.new('Subsurf', 'SUBSURF')
        ss.levels = subsurf
        ss.render_levels = subsurf
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


def add_curved_plane(name, width, height, bow=0.22, loc=(0, 0, 0), rot=(0, 0, 0)):
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new('UVMap')
    nx, ny = 2, 2
    grid = []
    for iy in range(ny + 1):
        row = []
        v = iy / ny
        for ix in range(nx + 1):
            u = ix / nx
            x = (u - 0.5) * width
            y = (v - 0.5) * height
            z = -((u - 0.5) ** 2 + (v - 0.5) ** 2) * bow * 4.0
            row.append(bm.verts.new((x, y, z)))
        grid.append(row)
    for iy in range(ny):
        for ix in range(nx):
            f = bm.faces.new((grid[iy][ix], grid[iy][ix + 1], grid[iy + 1][ix + 1], grid[iy + 1][ix]))
            uvs = [(ix / nx, iy / ny), ((ix + 1) / nx, iy / ny), ((ix + 1) / nx, (iy + 1) / ny), (ix / nx, (iy + 1) / ny)]
            for l, uv in zip(f.loops, uvs):
                l[uv_layer].uv = uv
    m = bpy.data.meshes.new(name)
    bm.to_mesh(m)
    bm.free()
    obj = bpy.data.objects.new(name, m)
    obj.location = loc
    obj.rotation_euler = rot
    bpy.context.scene.collection.objects.link(obj)
    return obj


def apply_radial_normals(obj, center):
    empty = bpy.data.objects.new('NormalTarget', None)
    empty.location = center
    bpy.context.scene.collection.objects.link(empty)
    mod = obj.modifiers.new('NormalEdit', 'NORMAL_EDIT')
    mod.mode = 'RADIAL'
    mod.target = empty
    mod.use_direction_parallel = False
    deps = bpy.context.evaluated_depsgraph_get()
    eval_obj = obj.evaluated_get(deps)
    new_mesh = bpy.data.meshes.new_from_object(eval_obj)
    obj.modifiers.remove(mod)
    old_mesh = obj.data
    obj.data = new_mesh
    bpy.data.meshes.remove(old_mesh)
    bpy.data.objects.remove(empty, do_unlink=True)


def export_glb(filepath, objects):
    os.makedirs(os.path.dirname(filepath), exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    total_polys = 0
    for obj in objects:
        obj.select_set(True)
        total_polys += len(obj.data.polygons)
    if objects:
        bpy.context.view_layer.objects.active = objects[0]

    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
        export_vertex_color='ACTIVE',
        export_image_format='WEBP',
        export_image_quality=86,
    )
    size_kb = os.path.getsize(filepath) / 1024.0
    print(f"[EXPORT] {os.path.basename(filepath):26s} | {total_polys:6d} polys | {size_kb:7.1f} KB")
    # Clean exported objects so the next asset starts fresh
    for obj in objects:
        bpy.data.objects.remove(obj, do_unlink=True)
