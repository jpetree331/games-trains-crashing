"""Headless Blender 5.2 procedural builder for bridges, destructible buildings, and props.

Conforms to BUILD_BRIEF.md Section 7.1 & Section 8.4:
  * 1 unit = 1.0 metre; Blender Z-up, track aligned along Y (glTF Y-up, +Z forward)
  * Grounded origin: min_z = 0.000 m (glTF min_y = 0.000 m)
  * 2-segment / 1-segment manufactured-edge bevels + WEIGHTED_NORMAL + MikkTSpace tangents
  * Pre-sliced bridge pier fracture chunks with concrete_fracture_core interior cross-section caps

Assets built (20 total):
  Bridges (<= 8,000 tris):
    1. bridge_truss_span         — 24 m Warren/Pratt steel through-truss railway bridge span
    2. bridge_girder_deck        — 20 m riveted plate-girder deck viaduct span
    3. bridge_arch_segment       — 16 m reinforced concrete/stone viaduct arch span
    4. bridge_pier_tall          — 14 m tapered concrete hammerhead bridge pier (fracturable)
    5. bridge_pier_chunk_base    — Pre-sliced base chunk with concrete_fracture_core top cap
    6. bridge_pier_chunk_mid     — Pre-sliced middle chunk with dual concrete_fracture_core caps
    7. bridge_pier_chunk_cap     — Pre-sliced hammerhead cap chunk with concrete_fracture_core bottom
  Buildings (<= 6,000 tris):
    8. bldg_glass_column         — 4.5 m structural steel-clad skyscraper corner column
    9. bldg_glass_floor_slab     — 14 m x 14 m concrete floor plate with waffle ribs & core collar
   10. bldg_curtain_panel        — 4.4 m x 4.5 m reflective glass & aluminum mullion curtain bay
   11. bldg_brick_tier           — 10 m x 10 m x 4.2 m brick commercial story module
   12. bldg_roof_mechanical      — 14 m x 14 m skyscraper roof parapet, HVAC chillers & beacon
  Props (<= 3,000 tris):
   13. prop_shipping_container   — 40-ft corrugated ISO intermodal container
   14. prop_launch_ramp          — Heavy steel & hazard-striped track derailment jump ramp
   15. prop_fuel_barrel_cluster  — Palletized 6-drum pressurized fuel cluster (explosive metadata)
   16. prop_concrete_barrier     — 4 m Jersey-profile precast concrete barrier
   17. prop_pine_tree            — 7.6 m miniature-diorama tiered conifer pine tree
   18. prop_signal_gantry        — 6.6 m overhead steel railroad signal gantry with glowing lenses
   19. prop_bowling_pin_giant    — 4.8 m Cartoon-Chaos glossy enamel giant bowling pin
   20. prop_watermelon_giant     — 3.4 m Cartoon-Chaos striped giant watermelon
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

import bmesh
import bpy
from mathutils import Matrix, Vector

THIS_DIR = Path(__file__).resolve().parent
REPO_ROOT = THIS_DIR.parent
TOOLS_ART_DIR = REPO_ROOT / "tools" / "art"
sys.path.insert(0, str(TOOLS_ART_DIR))

import blender_kit as K  # noqa: E402

TEXTURES_DIR = REPO_ROOT / "public" / "assets" / "textures"
MODELS_DIR = REPO_ROOT / "public" / "assets" / "models"
RENDERS_DIR = REPO_ROOT / "art" / "renders"
CACHE_DIR = REPO_ROOT / "art" / ".cache"

HALF_GAUGE = 1.435 * 0.5


# ---------------------------------------------------------------------------
# Shared material & structural geometry helpers
# ---------------------------------------------------------------------------

def load_mat(
    tex_stem: str,
    mat_name: Optional[str] = None,
    base_color_factor: Tuple[float, float, float, float] = (1.0, 1.0, 1.0, 1.0),
    metallic_factor: float = 1.0,
    roughness_factor: float = 1.0,
    normal_scale: float = 1.0,
    emissive_factor: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    emissive_strength: float = 1.0,
) -> bpy.types.Material:
    em_path = TEXTURES_DIR / f"{tex_stem}_emissive.webp"
    return K.make_pbr_material(
        name=mat_name or tex_stem,
        albedo_webp=TEXTURES_DIR / f"{tex_stem}_albedo.webp",
        normal_webp=TEXTURES_DIR / f"{tex_stem}_normal.webp",
        orm_webp=TEXTURES_DIR / f"{tex_stem}_orm.webp",
        base_color_factor=base_color_factor,
        metallic_factor=metallic_factor,
        roughness_factor=roughness_factor,
        normal_scale=normal_scale,
        emissive_webp=em_path if em_path.exists() else None,
        emissive_factor=emissive_factor,
        emissive_strength=emissive_strength,
    )


def add_beam_between(
    name: str,
    p0: Tuple[float, float, float],
    p1: Tuple[float, float, float],
    width: float,
    thickness: float,
    material: bpy.types.Material,
    bevel_width: float = 0.012,
    segments: int = 1,
) -> bpy.types.Object:
    """Creates a bevelled structural steel strut aligned cleanly between two 3D endpoints."""
    v0 = Vector(p0)
    v1 = Vector(p1)
    delta = v1 - v0
    length = max(0.05, delta.length)
    mid = (v0 + v1) * 0.5
    obj = K.bevel_box(
        name,
        size=(width, thickness, length),
        location=(0.0, 0.0, 0.0),
        material=material,
        bevel_width=bevel_width,
        segments=segments,
    )
    rot_q = delta.normalized().to_track_quat("Z", "Y")
    obj.rotation_euler = rot_q.to_euler()
    obj.location = mid
    K.project_metre_uvs(obj, uv_scale=0.5, mode="box")
    return obj


def add_track_deck_strip(
    prefix: str,
    length_y: float,
    deck_z: float,
    sleeper_step: float = 0.80,
    include_ballast: bool = False,
) -> List[bpy.types.Object]:
    """Adds realistic timber sleepers + gleaming steel I-rails along local Y at z = deck_z."""
    mat_timber = load_mat("timber_sleeper")
    mat_steel = load_mat("steel_brushed")
    parts: List[bpy.types.Object] = []

    if include_ballast:
        mat_ballast = load_mat("gravel_ballast")
        ballast = K.bevel_box(
            f"{prefix}_ballast",
            size=(3.4, length_y - 0.12, 0.24),
            location=(0.0, 0.0, deck_z + 0.10),
            material=mat_ballast,
            bevel_width=0.04,
            segments=1,
        )
        parts.append(ballast)
        sleeper_z = deck_z + 0.24
    else:
        sleeper_z = deck_z + 0.08

    n_ties = max(4, int(length_y / sleeper_step))
    start_y = -length_y * 0.5 + 0.45
    step = (length_y - 0.90) / max(1, n_ties - 1)
    for i in range(n_ties):
        ty = start_y + i * step
        tie = K.bevel_box(
            f"{prefix}_tie_{i}",
            size=(2.55, 0.24, 0.15),
            location=(0.0, ty, sleeper_z),
            material=mat_timber,
            bevel_width=0.015,
            segments=1,
        )
        parts.append(tie)

    rail_z = sleeper_z + 0.14
    for sign in (-1.0, 1.0):
        rail = K.bevel_box(
            f"{prefix}_rail_{int(sign)}",
            size=(0.11, length_y, 0.16),
            location=(sign * HALF_GAUGE, 0.0, rail_z),
            material=mat_steel,
            bevel_width=0.012,
            segments=1,
        )
        parts.append(rail)

    return parts


def _fracture_cap_relief(dx: float, dy: float, seed_phase: float, upward: bool) -> float:
    """Deterministic rugged fracture relief in [0.0, 0.34] m with flat perimeter lip anchor."""
    wave = (
        0.50
        + 0.28 * math.sin(dx * 2.1 + seed_phase) * math.cos(dy * 2.7 - seed_phase * 0.7)
        + 0.22 * math.cos(dx * 3.8 - dy * 3.1 + seed_phase * 1.3)
    )
    val = max(0.02, min(0.32, wave * 0.30))
    return val if upward else -val


def build_fractured_concrete_chunk(
    name: str,
    hx_bot: float,
    hy_bot: float,
    hx_top: float,
    hy_top: float,
    height: float,
    fracture_bottom: bool,
    fracture_top: bool,
    seed_phase: float = 0.0,
) -> bpy.types.Object:
    """Builds a multi-material concrete chunk (outer concrete_pier + rugged concrete_fracture_core caps)."""
    mat_concrete = load_mat("concrete_pier")
    mat_core = load_mat("concrete_fracture_core")
    mat_iron = load_mat("iron_cast_dark")

    # 8-point chamfered octagon perimeter per ring for realistic bevelled concrete edges
    def _oct_ring(hx: float, hy: float, z_base: float, relief_sign: int) -> List[Tuple[float, float, float]]:
        cx = hx * 0.76
        cy = hy * 0.72
        pts_xy = [
            (-cx, -hy),
            (cx, -hy),
            (hx, -cy),
            (hx, cy),
            (cx, hy),
            (-cx, hy),
            (-hx, cy),
            (-hx, -cy),
        ]
        out = []
        for idx, (x, y) in enumerate(pts_xy):
            dz = 0.0
            if relief_sign != 0:
                dz = (0.08 + 0.14 * ((idx * 37 + int(seed_phase * 10)) % 5) / 4.0) * relief_sign
            out.append((x, y, z_base + dz))
        return out

    bm = bmesh.new()
    # Bottom ring: if fractured, ensure lowest vertex lands at z = 0.000 m (min_z = 0)
    bot_pts = _oct_ring(hx_bot, hy_bot, 0.0, 1 if fracture_bottom else 0)
    if fracture_bottom:
        min_bot_z = min(p[2] for p in bot_pts)
        bot_pts = [(x, y, z - min_bot_z) for x, y, z in bot_pts]

    top_pts = _oct_ring(hx_top, hy_top, height, -1 if fracture_top else 0)

    v_bot = [bm.verts.new(p) for p in bot_pts]
    v_top = [bm.verts.new(p) for p in top_pts]

    # Outer shell faces (material slot 0 = concrete_pier)
    n = len(v_bot)
    for i in range(n):
        f = bm.faces.new((v_bot[i], v_bot[(i + 1) % n], v_top[(i + 1) % n], v_top[i]))
        f.material_index = 0

    # Bottom cap (material slot 1 if fractured else 0)
    if fracture_bottom:
        c_bot = bm.verts.new((0.0, 0.0, 0.24))
        for i in range(n):
            f = bm.faces.new((v_bot[(i + 1) % n], v_bot[i], c_bot))
            f.material_index = 1
    else:
        f = bm.faces.new(list(reversed(v_bot)))
        f.material_index = 0

    # Top cap (material slot 1 if fractured else 0)
    if fracture_top:
        c_top = bm.verts.new((0.0, 0.0, height - 0.26))
        for i in range(n):
            f = bm.faces.new((v_top[i], v_top[(i + 1) % n], c_top))
            f.material_index = 1
    else:
        f = bm.faces.new(v_top)
        f.material_index = 0

    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()

    obj = K.link_object(bpy.data.objects.new(name, me))
    obj.data.materials.append(mat_concrete)
    obj.data.materials.append(mat_core)
    for poly in obj.data.polygons:
        poly.use_smooth = True
    K.set_active(obj)
    wn = obj.modifiers.new("ChunkWeightedNormals", "WEIGHTED_NORMAL")
    wn.keep_sharp = True
    bpy.ops.object.modifier_apply(modifier=wn.name)
    K.project_metre_uvs(obj, uv_scale=0.35, mode="box")

    parts: List[bpy.types.Object] = [obj]

    # Add protruding bent steel rebar stubs inside fractured ends (staying strictly >= z=0.02)
    rebar_offsets = [(-hx_top * 0.48, -hy_top * 0.35), (hx_top * 0.48, -hy_top * 0.35), (-hx_top * 0.48, hy_top * 0.35), (hx_top * 0.48, hy_top * 0.35)]
    if fracture_top:
        for idx, (rx, ry) in enumerate(rebar_offsets):
            stub = K.bevel_cylinder(
                f"{name}_rebar_top_{idx}",
                radius=0.042,
                depth=0.46,
                location=(rx, ry, height - 0.02),
                rotation_deg=(12.0 * (1 if idx % 2 == 0 else -1), 10.0 * (1 if idx < 2 else -1), 0.0),
                sides=6,
                material=mat_iron,
                bevel_width=0.0,
            )
            parts.append(stub)
    if fracture_bottom:
        for idx, (rx, ry) in enumerate(rebar_offsets):
            stub = K.bevel_cylinder(
                f"{name}_rebar_bot_{idx}",
                radius=0.040,
                depth=0.32,
                location=(rx, ry, 0.22),
                rotation_deg=(10.0 * (-1 if idx % 2 == 0 else 1), 8.0 * (-1 if idx < 2 else 1), 0.0),
                sides=6,
                material=mat_iron,
                bevel_width=0.0,
            )
            parts.append(stub)

    return K.join_meshes(parts, name=name, pivot_world=(0.0, 0.0, 0.0))


# ---------------------------------------------------------------------------
# 1. BRIDGES (<= 8,000 tris each)
# ---------------------------------------------------------------------------

def build_bridge_truss_span() -> Dict[str, Any]:
    K.reset_scene()
    mat_steel = load_mat("bridge_steel_weathering")
    mat_iron = load_mat("iron_cast_dark")

    parts: List[bpy.types.Object] = []
    span_len = 24.0
    half_len = span_len * 0.5
    truss_x = 2.45
    bot_z = 0.55
    top_z = 6.15
    n_bays = 6
    bay_len = span_len / n_bays

    # Steel pier bearing shoes at z = 0.00..0.38
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            shoe = K.bevel_box(
                f"truss_shoe_{int(sx)}_{int(sy)}",
                size=(0.64, 0.86, 0.38),
                location=(sx * truss_x, sy * (half_len - 0.45), 0.19),
                material=mat_iron,
                bevel_width=0.015,
                segments=1,
            )
            parts.append(shoe)

    # Bottom & top longitudinal truss chords + stringers under rails
    for sx in (-1.0, 1.0):
        x_pos = sx * truss_x
        bot_chord = K.bevel_box(f"bot_chord_{int(sx)}", size=(0.36, span_len, 0.40), location=(x_pos, 0.0, bot_z), material=mat_steel, bevel_width=0.015, segments=1)
        top_chord = K.bevel_box(f"top_chord_{int(sx)}", size=(0.36, span_len - bay_len * 1.4, 0.38), location=(x_pos, 0.0, top_z), material=mat_steel, bevel_width=0.015, segments=1)
        stringer = K.bevel_box(f"stringer_{int(sx)}", size=(0.24, span_len, 0.36), location=(sx * HALF_GAUGE, 0.0, bot_z + 0.12), material=mat_iron, bevel_width=0.012, segments=1)
        parts.extend([bot_chord, top_chord, stringer])

        # Vertical posts, slanted end posts, and Warren/Pratt diagonals
        for i in range(n_bays):
            y0 = -half_len + i * bay_len
            y1 = y0 + bay_len
            if i == 0:
                # Slanted portal end post rising from (-half_len, bot_z) -> (-half_len + bay_len, top_z)
                parts.append(add_beam_between(f"end_f_{int(sx)}", (x_pos, y0 + 0.25, bot_z), (x_pos, y1, top_z), 0.34, 0.34, mat_steel))
            elif i == n_bays - 1:
                parts.append(add_beam_between(f"end_r_{int(sx)}", (x_pos, y0, top_z), (x_pos, y1 - 0.25, bot_z), 0.34, 0.34, mat_steel))
            else:
                # Alternating Pratt/Warren diagonals + gusset plates
                if i % 2 == 1:
                    parts.append(add_beam_between(f"diag_{int(sx)}_{i}", (x_pos, y0, top_z), (x_pos, y1, bot_z), 0.22, 0.24, mat_steel))
                else:
                    parts.append(add_beam_between(f"diag_{int(sx)}_{i}", (x_pos, y0, bot_z), (x_pos, y1, top_z), 0.22, 0.24, mat_steel))

            if 0 < i < n_bays:
                vert = K.bevel_box(
                    f"vert_{int(sx)}_{i}",
                    size=(0.24, 0.26, top_z - bot_z),
                    location=(x_pos, y0, (bot_z + top_z) * 0.5),
                    material=mat_steel,
                    bevel_width=0.012,
                    segments=1,
                )
                parts.append(vert)

    # Transverse floor cross-girders + overhead sway/portal bracing struts
    for i in range(n_bays + 1):
        gy = -half_len + i * bay_len
        if i == 0:
            gy += 0.25
        elif i == n_bays:
            gy -= 0.25
        xg = K.bevel_box(f"floor_girder_{i}", size=(truss_x * 2.0 + 0.22, 0.30, 0.42), location=(0.0, gy, bot_z), material=mat_iron, bevel_width=0.015, segments=1)
        parts.append(xg)
        if 0 < i < n_bays:
            top_strut = K.bevel_box(f"top_strut_{i}", size=(truss_x * 2.0, 0.24, 0.26), location=(0.0, gy, top_z), material=mat_steel, bevel_width=0.012, segments=1)
            parts.append(top_strut)
            if i < n_bays - 1:
                parts.append(add_beam_between(f"top_x1_{i}", (-truss_x, gy, top_z), (truss_x, gy + bay_len, top_z), 0.16, 0.16, mat_iron, bevel_width=0.0))
                parts.append(add_beam_between(f"top_x2_{i}", (truss_x, gy, top_z), (-truss_x, gy + bay_len, top_z), 0.16, 0.16, mat_iron, bevel_width=0.0))

    # Portal end knee braces
    for sy in (-1.0, 1.0):
        py = sy * (half_len - bay_len)
        portal = K.bevel_box(f"portal_beam_{int(sy)}", size=(truss_x * 2.0 + 0.2, 0.32, 0.58), location=(0.0, py, top_z - 0.14), material=mat_steel, bevel_width=0.015, segments=1)
        parts.append(portal)

    parts.extend(add_track_deck_strip("truss", span_len, deck_z=bot_z + 0.30, sleeper_step=0.80, include_ballast=False))

    root = K.join_meshes(parts, name="bridge_truss_span", pivot_world=(0.0, 0.0, 0.0))
    K.add_socket("socket_deck_front", location=(0.0, -half_len, bot_z + 0.52), parent=root)
    K.add_socket("socket_deck_rear", location=(0.0, half_len, bot_z + 0.52), parent=root)
    K.add_socket("socket_pier_front", location=(0.0, -half_len + 0.45, 0.0), parent=root)
    K.add_socket("socket_pier_rear", location=(0.0, half_len - 0.45, 0.0), parent=root)

    return {
        "id": "bridge_truss_span",
        "lane": "bridges",
        "root": root,
        "triBudget": 8000,
        "massKg": 185000,
        "collision": {"kind": "box", "halfExtents": [2.75, 3.25, 12.0], "center": [0.0, 3.25, 0.0]},
        "parts": [],
        "sockets": ["socket_deck_front", "socket_deck_rear", "socket_pier_front", "socket_pier_rear"],
    }


def build_bridge_girder_deck() -> Dict[str, Any]:
    K.reset_scene()
    mat_steel = load_mat("bridge_steel_weathering")
    mat_iron = load_mat("iron_cast_dark")
    mat_conc = load_mat("concrete_pier")

    parts: List[bpy.types.Object] = []
    span_len = 20.0
    half_len = span_len * 0.5
    girder_x = 1.65

    # Bearing shoes at z = 0.00..0.28
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            shoe = K.bevel_box(f"grd_shoe_{int(sx)}_{int(sy)}", size=(0.58, 0.72, 0.28), location=(sx * girder_x, sy * (half_len - 0.45), 0.14), material=mat_iron, bevel_width=0.015, segments=1)
            parts.append(shoe)

        # Deep riveted plate girder web + bottom & top flanges
        web = K.bevel_box(f"grd_web_{int(sx)}", size=(0.14, span_len, 1.85), location=(sx * girder_x, 0.0, 1.24), material=mat_steel, bevel_width=0.01, segments=1)
        bot_flg = K.bevel_box(f"grd_bflg_{int(sx)}", size=(0.54, span_len, 0.12), location=(sx * girder_x, 0.0, 0.34), material=mat_iron, bevel_width=0.01, segments=1)
        top_flg = K.bevel_box(f"grd_tflg_{int(sx)}", size=(0.54, span_len, 0.12), location=(sx * girder_x, 0.0, 2.16), material=mat_iron, bevel_width=0.01, segments=1)
        parts.extend([web, bot_flg, top_flg])

        # Vertical web stiffeners
        for sy_pos in (-9.0, -6.75, -4.5, -2.25, 0.0, 2.25, 4.5, 6.75, 9.0):
            stiff = K.bevel_box(f"grd_stiff_{int(sx)}_{sy_pos:.1f}", size=(0.44, 0.12, 1.72), location=(sx * girder_x, sy_pos, 1.24), material=mat_steel, bevel_width=0.008, segments=1)
            parts.append(stiff)

    # Transverse bracing & concrete/ballast deck slab
    for cy in (-8.5, -4.25, 0.0, 4.25, 8.5):
        cross = K.bevel_box(f"grd_cross_{cy:.1f}", size=(girder_x * 2.0, 0.20, 0.28), location=(0.0, cy, 1.15), material=mat_iron, bevel_width=0.01, segments=1)
        parts.append(cross)

    deck_slab = K.bevel_box("grd_deck_slab", size=(4.40, span_len, 0.30), location=(0.0, 0.0, 2.34), material=mat_conc, bevel_width=0.02, segments=1)
    parts.append(deck_slab)
    for sx in (-1.0, 1.0):
        curb = K.bevel_box(f"grd_curb_{int(sx)}", size=(0.24, span_len, 0.34), location=(sx * 2.08, 0.0, 2.62), material=mat_steel, bevel_width=0.015, segments=1)
        parts.append(curb)

    parts.extend(add_track_deck_strip("girder", span_len, deck_z=2.49, sleeper_step=0.82, include_ballast=False))

    root = K.join_meshes(parts, name="bridge_girder_deck", pivot_world=(0.0, 0.0, 0.0))
    K.add_socket("socket_deck_front", location=(0.0, -half_len, 2.71), parent=root)
    K.add_socket("socket_deck_rear", location=(0.0, half_len, 2.71), parent=root)
    K.add_socket("socket_pier_front", location=(0.0, -half_len + 0.45, 0.0), parent=root)
    K.add_socket("socket_pier_rear", location=(0.0, half_len - 0.45, 0.0), parent=root)

    return {
        "id": "bridge_girder_deck",
        "lane": "bridges",
        "root": root,
        "triBudget": 6500,
        "massKg": 142000,
        "collision": {"kind": "box", "halfExtents": [2.25, 1.45, 10.0], "center": [0.0, 1.45, 0.0]},
        "parts": [],
        "sockets": ["socket_deck_front", "socket_deck_rear", "socket_pier_front", "socket_pier_rear"],
    }


def build_bridge_arch_segment() -> Dict[str, Any]:
    K.reset_scene()
    mat_conc = load_mat("concrete_pier")
    mat_iron = load_mat("iron_cast_dark")

    parts: List[bpy.types.Object] = []
    span_len = 16.0
    half_len = span_len * 0.5
    width = 4.60
    deck_z = 11.10

    # Twin masonry/concrete end pier pedestals rising from z = 0.0 to deck_z
    for sy in (-1.0, 1.0):
        base = K.bevel_box(f"arch_foot_{int(sy)}", size=(width + 0.36, 2.40, 1.10), location=(0.0, sy * (half_len - 1.20), 0.55), material=mat_conc, bevel_width=0.03, segments=1)
        shaft = K.bevel_box(f"arch_shaft_{int(sy)}", size=(width, 2.10, deck_z - 1.10), location=(0.0, sy * (half_len - 1.05), 1.10 + (deck_z - 1.10) * 0.5), material=mat_conc, bevel_width=0.03, segments=1)
        parts.extend([base, shaft])

    # Parabolic concrete arch vault ring + vertical spandrel columns
    n_seg = 10
    y_span = 11.8
    arch_base_z = 4.60
    arch_rise = 5.20
    for i in range(n_seg):
        t0 = -1.0 + 2.0 * i / n_seg
        t1 = -1.0 + 2.0 * (i + 1) / n_seg
        y0 = t0 * (y_span * 0.5)
        y1 = t1 * (y_span * 0.5)
        z0 = arch_base_z + arch_rise * (1.0 - t0 * t0)
        z1 = arch_base_z + arch_rise * (1.0 - t1 * t1)
        seg = add_beam_between(f"arch_voussoir_{i}", (0.0, y0, z0), (0.0, y1, z1), width - 0.14, 0.78, mat_conc, bevel_width=0.02, segments=1)
        parts.append(seg)

        tm = 0.5 * (t0 + t1)
        ym = 0.5 * (y0 + y1)
        zm = arch_base_z + arch_rise * (1.0 - tm * tm)
        col_h = max(0.45, deck_z - zm - 0.15)
        for sx in (-1.0, 1.0):
            spandrel = K.bevel_box(
                f"spandrel_{i}_{int(sx)}",
                size=(0.46, 0.64, col_h),
                location=(sx * (width * 0.5 - 0.34), ym, zm + col_h * 0.5),
                material=mat_conc,
                bevel_width=0.015,
                segments=1,
            )
            parts.append(spandrel)

    # Top deck slab, stone belt course, parapet walls, ballast & tracks
    belt = K.bevel_box("arch_belt", size=(width + 0.34, span_len, 0.32), location=(0.0, 0.0, deck_z - 0.16), material=mat_conc, bevel_width=0.02, segments=1)
    deck = K.bevel_box("arch_deck", size=(width + 0.10, span_len, 0.36), location=(0.0, 0.0, deck_z + 0.18), material=mat_conc, bevel_width=0.02, segments=1)
    parts.extend([belt, deck])
    for sx in (-1.0, 1.0):
        parapet = K.bevel_box(f"arch_parapet_{int(sx)}", size=(0.34, span_len, 0.72), location=(sx * (width * 0.5 - 0.12), 0.0, deck_z + 0.68), material=mat_conc, bevel_width=0.02, segments=1)
        parts.append(parapet)

    parts.extend(add_track_deck_strip("arch", span_len, deck_z=deck_z + 0.36, sleeper_step=0.80, include_ballast=True))

    root = K.join_meshes(parts, name="bridge_arch_segment", pivot_world=(0.0, 0.0, 0.0))
    K.add_socket("socket_deck_front", location=(0.0, -half_len, deck_z + 0.74), parent=root)
    K.add_socket("socket_deck_rear", location=(0.0, half_len, deck_z + 0.74), parent=root)

    return {
        "id": "bridge_arch_segment",
        "lane": "bridges",
        "root": root,
        "triBudget": 7000,
        "massKg": 240000,
        "collision": {"kind": "box", "halfExtents": [2.40, 6.00, 8.00], "center": [0.0, 6.00, 0.0]},
        "parts": [],
        "sockets": ["socket_deck_front", "socket_deck_rear"],
    }


def build_bridge_pier_tall() -> Dict[str, Any]:
    K.reset_scene()
    mat_conc = load_mat("concrete_pier")
    mat_iron = load_mat("iron_cast_dark")

    parts: List[bpy.types.Object] = []
    # Stepped foundation plinth grounded at z = 0.0
    foot1 = K.bevel_box("pier_foot_bot", size=(6.40, 3.20, 0.80), location=(0.0, 0.0, 0.40), material=mat_conc, bevel_width=0.04, segments=1)
    foot2 = K.bevel_box("pier_foot_top", size=(5.50, 2.75, 0.65), location=(0.0, 0.0, 1.12), material=mat_conc, bevel_width=0.03, segments=1)
    parts.extend([foot1, foot2])

    # Tapered octagonal central shaft z = 1.44 .. 11.90
    shaft = build_fractured_concrete_chunk(
        "pier_shaft",
        hx_bot=2.45,
        hy_bot=1.22,
        hx_top=1.95,
        hy_top=1.02,
        height=10.46,
        fracture_bottom=False,
        fracture_top=False,
    )
    shaft.location = Vector((0.0, 0.0, 1.44))
    parts.append(shaft)

    # Hammerhead cantilevered pier cap + steel bridge bearing pedestals
    cap_corbel = K.bevel_box("pier_cap_corbel", size=(5.60, 2.45, 0.90), location=(0.0, 0.0, 12.35), material=mat_conc, bevel_width=0.04, segments=1)
    cap_head = K.bevel_box("pier_cap_head", size=(6.40, 2.85, 0.90), location=(0.0, 0.0, 13.25), material=mat_conc, bevel_width=0.04, segments=1)
    parts.extend([cap_corbel, cap_head])
    for sx in (-1.0, 1.0):
        bearing = K.bevel_box(f"pier_bearing_{int(sx)}", size=(0.95, 1.65, 0.30), location=(sx * 2.15, 0.0, 13.85), material=mat_iron, bevel_width=0.02, segments=1)
        parts.append(bearing)

    root = K.join_meshes(parts, name="bridge_pier_tall", pivot_world=(0.0, 0.0, 0.0))
    K.add_socket("socket_top_bearing", location=(0.0, 0.0, 14.0), parent=root)

    return {
        "id": "bridge_pier_tall",
        "lane": "bridges",
        "root": root,
        "triBudget": 4500,
        "massKg": 320000,
        "collision": {"kind": "box", "halfExtents": [3.20, 7.00, 1.60], "center": [0.0, 7.00, 0.0]},
        "parts": [],
        "sockets": ["socket_top_bearing"],
        "fractureChunkIds": ["bridge_pier_chunk_base", "bridge_pier_chunk_mid", "bridge_pier_chunk_cap"],
    }


def build_bridge_pier_chunk_base() -> Dict[str, Any]:
    K.reset_scene()
    mat_conc = load_mat("concrete_pier")
    foot1 = K.bevel_box("chunk_base_f1", size=(6.40, 3.20, 0.80), location=(0.0, 0.0, 0.40), material=mat_conc, bevel_width=0.04, segments=1)
    foot2 = K.bevel_box("chunk_base_f2", size=(5.50, 2.75, 0.65), location=(0.0, 0.0, 1.12), material=mat_conc, bevel_width=0.03, segments=1)
    shaft = build_fractured_concrete_chunk(
        "chunk_base_shaft",
        hx_bot=2.45,
        hy_bot=1.22,
        hx_top=2.28,
        hy_top=1.15,
        height=3.20,
        fracture_bottom=False,
        fracture_top=True,
        seed_phase=1.1,
    )
    shaft.location = Vector((0.0, 0.0, 1.44))
    root = K.join_meshes([foot1, foot2, shaft], name="bridge_pier_chunk_base", pivot_world=(0.0, 0.0, 0.0))
    return {
        "id": "bridge_pier_chunk_base",
        "lane": "bridges",
        "root": root,
        "triBudget": 3500,
        "massKg": 120000,
        "collision": {"kind": "box", "halfExtents": [3.20, 2.35, 1.60], "center": [0.0, 2.35, 0.0]},
        "parts": [],
        "sockets": [],
    }


def build_bridge_pier_chunk_mid() -> Dict[str, Any]:
    K.reset_scene()
    root = build_fractured_concrete_chunk(
        "bridge_pier_chunk_mid",
        hx_bot=2.25,
        hy_bot=1.14,
        hx_top=2.04,
        hy_top=1.06,
        height=4.70,
        fracture_bottom=True,
        fracture_top=True,
        seed_phase=2.4,
    )
    return {
        "id": "bridge_pier_chunk_mid",
        "lane": "bridges",
        "root": root,
        "triBudget": 3500,
        "massKg": 95000,
        "collision": {"kind": "box", "halfExtents": [2.25, 2.35, 1.15], "center": [0.0, 2.35, 0.0]},
        "parts": [],
        "sockets": [],
    }


def build_bridge_pier_chunk_cap() -> Dict[str, Any]:
    K.reset_scene()
    mat_conc = load_mat("concrete_pier")
    mat_iron = load_mat("iron_cast_dark")

    stem = build_fractured_concrete_chunk(
        "chunk_cap_stem",
        hx_bot=2.02,
        hy_bot=1.05,
        hx_top=1.95,
        hy_top=1.02,
        height=2.30,
        fracture_bottom=True,
        fracture_top=False,
        seed_phase=3.7,
    )
    corbel = K.bevel_box("chunk_cap_corbel", size=(5.60, 2.45, 0.90), location=(0.0, 0.0, 2.75), material=mat_conc, bevel_width=0.04, segments=1)
    head = K.bevel_box("chunk_cap_head", size=(6.40, 2.85, 0.90), location=(0.0, 0.0, 3.65), material=mat_conc, bevel_width=0.04, segments=1)
    parts = [stem, corbel, head]
    for sx in (-1.0, 1.0):
        bearing = K.bevel_box(f"chunk_cap_brg_{int(sx)}", size=(0.95, 1.65, 0.30), location=(sx * 2.15, 0.0, 4.25), material=mat_iron, bevel_width=0.02, segments=1)
        parts.append(bearing)
    root = K.join_meshes(parts, name="bridge_pier_chunk_cap", pivot_world=(0.0, 0.0, 0.0))
    return {
        "id": "bridge_pier_chunk_cap",
        "lane": "bridges",
        "root": root,
        "triBudget": 3500,
        "massKg": 105000,
        "collision": {"kind": "box", "halfExtents": [3.20, 2.20, 1.50], "center": [0.0, 2.20, 0.0]},
        "parts": [],
        "sockets": [],
    }


# ---------------------------------------------------------------------------
# 2. BUILDINGS (<= 6,000 tris each)
# ---------------------------------------------------------------------------

def build_bldg_glass_column() -> Dict[str, Any]:
    K.reset_scene()
    mat_steel = load_mat("steel_brushed")
    mat_iron = load_mat("iron_cast_dark")
    mat_core = load_mat("concrete_fracture_core")

    base_plate = K.bevel_box("col_base_plate", size=(1.04, 1.04, 0.18), location=(0.0, 0.0, 0.09), material=mat_iron, bevel_width=0.015, segments=1)
    core_bot = K.bevel_box("col_core_bot", size=(0.82, 0.82, 0.24), location=(0.0, 0.0, 0.28), material=mat_core, bevel_width=0.015, segments=1)
    shaft = K.bevel_box("col_shaft", size=(0.88, 0.88, 3.84), location=(0.0, 0.0, 2.25), material=mat_steel, bevel_width=0.025, segments=2)
    core_top = K.bevel_box("col_core_top", size=(0.82, 0.82, 0.24), location=(0.0, 0.0, 4.22), material=mat_core, bevel_width=0.015, segments=1)
    top_plate = K.bevel_box("col_top_plate", size=(1.04, 1.04, 0.18), location=(0.0, 0.0, 4.41), material=mat_iron, bevel_width=0.015, segments=1)

    parts = [base_plate, core_bot, shaft, core_top, top_plate]
    for sx in (-1.0, 1.0):
        fin = K.bevel_box(f"col_fin_{int(sx)}", size=(0.12, 0.98, 3.76), location=(sx * 0.45, 0.0, 2.25), material=mat_iron, bevel_width=0.01, segments=1)
        parts.append(fin)

    root = K.join_meshes(parts, name="bldg_glass_column", pivot_world=(0.0, 0.0, 0.0))
    return {
        "id": "bldg_glass_column",
        "lane": "buildings",
        "root": root,
        "triBudget": 1800,
        "massKg": 18000,
        "collision": {"kind": "box", "halfExtents": [0.52, 2.25, 0.52], "center": [0.0, 2.25, 0.0]},
        "parts": [],
        "sockets": [],
    }


def build_bldg_glass_floor_slab() -> Dict[str, Any]:
    K.reset_scene()
    mat_conc = load_mat("concrete_pier")
    mat_core = load_mat("concrete_fracture_core")
    mat_steel = load_mat("steel_brushed")

    parts: List[bpy.types.Object] = []
    # Main floor deck grounded at z = 0.0..0.56
    deck = K.bevel_box("slab_deck", size=(13.60, 13.60, 0.42), location=(0.0, 0.0, 0.35), material=mat_conc, bevel_width=0.02, segments=1)
    spandrel = K.bevel_box("slab_spandrel", size=(14.00, 14.00, 0.50), location=(0.0, 0.0, 0.31), material=mat_steel, bevel_width=0.02, segments=1)
    core_collar = K.bevel_box("slab_core", size=(3.80, 3.80, 0.58), location=(0.0, 0.0, 0.29), material=mat_core, bevel_width=0.02, segments=1)
    parts.extend([deck, spandrel, core_collar])

    # Structural waffle ribs on underside (touching z = 0.0)
    for off in (-4.4, 0.0, 4.4):
        rib_x = K.bevel_box(f"slab_rib_x_{off:.1f}", size=(13.4, 0.32, 0.22), location=(0.0, off, 0.11), material=mat_conc, bevel_width=0.015, segments=1)
        rib_y = K.bevel_box(f"slab_rib_y_{off:.1f}", size=(0.32, 13.4, 0.22), location=(off, 0.0, 0.11), material=mat_conc, bevel_width=0.015, segments=1)
        parts.extend([rib_x, rib_y])

    root = K.join_meshes(parts, name="bldg_glass_floor_slab", pivot_world=(0.0, 0.0, 0.0))
    K.add_socket("socket_top_center", location=(0.0, 0.0, 0.58), parent=root)
    return {
        "id": "bldg_glass_floor_slab",
        "lane": "buildings",
        "root": root,
        "triBudget": 3200,
        "massKg": 165000,
        "collision": {"kind": "box", "halfExtents": [7.0, 0.29, 7.0], "center": [0.0, 0.29, 0.0]},
        "parts": [],
        "sockets": ["socket_top_center"],
    }


def build_bldg_curtain_panel() -> Dict[str, Any]:
    K.reset_scene()
    mat_glass = load_mat("skyscraper_curtain_glass")
    mat_chrome = load_mat("chrome_trim")
    mat_iron = load_mat("iron_cast_dark")

    parts: List[bpy.types.Object] = []
    # Glass curtain pane + aluminum structural mullions
    pane = K.bevel_box("curtain_glass", size=(4.32, 0.14, 4.38), location=(0.0, 0.0, 2.25), material=mat_glass, bevel_width=0.01, segments=1)
    parts.append(pane)

    for mx in (-2.14, -0.71, 0.71, 2.14):
        mullion = K.bevel_box(f"mullion_v_{mx:.2f}", size=(0.12, 0.26, 4.48), location=(mx, 0.0, 2.25), material=mat_chrome, bevel_width=0.012, segments=1)
        parts.append(mullion)

    for mz in (0.06, 1.35, 3.15, 4.44):
        transom = K.bevel_box(f"transom_h_{mz:.2f}", size=(4.40, 0.24, 0.12), location=(0.0, 0.0, mz), material=mat_chrome, bevel_width=0.01, segments=1)
        parts.append(transom)

    for cx in (-1.6, 1.6):
        clip = K.bevel_box(f"anchor_clip_{cx:.1f}", size=(0.24, 0.34, 0.14), location=(cx, 0.0, 0.07), material=mat_iron, bevel_width=0.008, segments=1)
        parts.append(clip)

    root = K.join_meshes(parts, name="bldg_curtain_panel", pivot_world=(0.0, 0.0, 0.0))
    return {
        "id": "bldg_curtain_panel",
        "lane": "buildings",
        "root": root,
        "triBudget": 2000,
        "massKg": 6500,
        "collision": {"kind": "box", "halfExtents": [2.20, 2.25, 0.18], "center": [0.0, 2.25, 0.0]},
        "parts": [],
        "sockets": [],
    }


def build_bldg_brick_tier() -> Dict[str, Any]:
    K.reset_scene()
    mat_brick = load_mat("brick_commercial")
    mat_conc = load_mat("concrete_pier")
    mat_glass = load_mat("cab_glass_dark")

    parts: List[bpy.types.Object] = []
    # Core masonry shell + concrete base plinth & projecting upper cornice
    plinth = K.bevel_box("brick_plinth", size=(10.16, 10.16, 0.36), location=(0.0, 0.0, 0.18), material=mat_conc, bevel_width=0.02, segments=1)
    core = K.bevel_box("brick_core", size=(9.80, 9.80, 3.55), location=(0.0, 0.0, 2.12), material=mat_brick, bevel_width=0.03, segments=1)
    cornice = K.bevel_box("brick_cornice", size=(10.36, 10.36, 0.32), location=(0.0, 0.0, 4.04), material=mat_conc, bevel_width=0.025, segments=1)
    parts.extend([plinth, core, cornice])

    # Recessed commercial window bays + limestone sills & lintels on all 4 facades
    bay_offsets = (-2.9, 0.0, 2.9)
    for side_idx in range(4):
        ang_deg = side_idx * 90.0
        ang = math.radians(ang_deg)
        nx, ny = math.sin(ang), -math.cos(ang)
        tx, ty = math.cos(ang), math.sin(ang)
        for bx in bay_offsets:
            wx = nx * 4.92 + tx * bx
            wy = ny * 4.92 + ty * bx
            win = K.bevel_box(
                f"brick_win_{side_idx}_{bx:.1f}",
                size=(1.75, 0.14, 2.05),
                location=(wx, wy, 2.18),
                rotation_deg=(0.0, 0.0, ang_deg),
                material=mat_glass,
                bevel_width=0.01,
                segments=1,
            )
            sill = K.bevel_box(
                f"brick_sill_{side_idx}_{bx:.1f}",
                size=(1.94, 0.24, 0.14),
                location=(nx * 4.98 + tx * bx, ny * 4.98 + ty * bx, 1.12),
                rotation_deg=(0.0, 0.0, ang_deg),
                material=mat_conc,
                bevel_width=0.01,
                segments=1,
            )
            lintel = K.bevel_box(
                f"brick_lintel_{side_idx}_{bx:.1f}",
                size=(1.98, 0.24, 0.18),
                location=(nx * 4.98 + tx * bx, ny * 4.98 + ty * bx, 3.26),
                rotation_deg=(0.0, 0.0, ang_deg),
                material=mat_conc,
                bevel_width=0.01,
                segments=1,
            )
            parts.extend([win, sill, lintel])

    root = K.join_meshes(parts, name="bldg_brick_tier", pivot_world=(0.0, 0.0, 0.0))
    K.add_socket("socket_top_center", location=(0.0, 0.0, 4.20), parent=root)
    return {
        "id": "bldg_brick_tier",
        "lane": "buildings",
        "root": root,
        "triBudget": 5600,
        "massKg": 195000,
        "collision": {"kind": "box", "halfExtents": [5.10, 2.10, 5.10], "center": [0.0, 2.10, 0.0]},
        "parts": [],
        "sockets": ["socket_top_center"],
    }


def build_bldg_roof_mechanical() -> Dict[str, Any]:
    K.reset_scene()
    mat_conc = load_mat("concrete_pier")
    mat_steel = load_mat("steel_brushed")
    mat_iron = load_mat("iron_cast_dark")
    mat_weather = load_mat("bridge_steel_weathering")
    mat_beacon = load_mat("headlamp_warm", emissive_factor=(1.0, 0.28, 0.12), emissive_strength=3.0)

    parts: List[bpy.types.Object] = []
    # Roof slab & perimeter parapet walls
    deck = K.bevel_box("roof_slab", size=(14.0, 14.0, 0.44), location=(0.0, 0.0, 0.22), material=mat_conc, bevel_width=0.025, segments=1)
    parts.append(deck)
    for sx in (-1.0, 1.0):
        p_ew = K.bevel_box(f"parapet_ew_{int(sx)}", size=(0.42, 14.0, 0.96), location=(sx * 6.79, 0.0, 0.92), material=mat_conc, bevel_width=0.02, segments=1)
        p_ns = K.bevel_box(f"parapet_ns_{int(sx)}", size=(13.16, 0.42, 0.96), location=(0.0, sx * 6.79, 0.92), material=mat_conc, bevel_width=0.02, segments=1)
        parts.extend([p_ew, p_ns])

    # Elevator/stair penthouse + twin HVAC chillers + spire/aviation beacon
    penthouse = K.bevel_box("roof_penthouse", size=(5.60, 5.20, 2.40), location=(-1.40, 1.40, 1.64), material=mat_steel, bevel_width=0.03, segments=1)
    pent_cap = K.bevel_box("roof_pent_cap", size=(5.85, 5.45, 0.24), location=(-1.40, 1.40, 2.94), material=mat_iron, bevel_width=0.02, segments=1)
    mast = K.bevel_cylinder("roof_mast", radius=0.09, depth=1.60, location=(-1.40, 1.40, 3.76), sides=8, material=mat_steel, bevel_width=0.0)
    beacon = K.bevel_cylinder("roof_beacon", radius=0.18, depth=0.22, location=(-1.40, 1.40, 4.62), sides=10, material=mat_beacon, bevel_width=0.0)
    parts.extend([penthouse, pent_cap, mast, beacon])

    for idx, (hx, hy) in enumerate(((3.40, -2.60), (3.40, 2.20))):
        hvac = K.bevel_box(f"hvac_unit_{idx}", size=(2.80, 3.40, 1.45), location=(hx, hy, 1.16), material=mat_weather, bevel_width=0.02, segments=1)
        fan_shroud = K.bevel_cylinder(f"hvac_fan_{idx}", radius=0.82, depth=0.24, location=(hx, hy, 1.98), sides=14, material=mat_iron, bevel_width=0.01, segments=1)
        parts.extend([hvac, fan_shroud])

    duct = K.bevel_box("hvac_duct", size=(3.20, 0.72, 0.56), location=(1.10, -2.60, 0.72), material=mat_steel, bevel_width=0.015, segments=1)
    parts.append(duct)

    root = K.join_meshes(parts, name="bldg_roof_mechanical", pivot_world=(0.0, 0.0, 0.0))
    return {
        "id": "bldg_roof_mechanical",
        "lane": "buildings",
        "root": root,
        "triBudget": 4800,
        "massKg": 88000,
        "collision": {"kind": "box", "halfExtents": [7.0, 1.90, 7.0], "center": [0.0, 1.90, 0.0]},
        "parts": [],
        "sockets": [],
    }


# ---------------------------------------------------------------------------
# 3. PROPS (<= 3,000 tris each)
# ---------------------------------------------------------------------------

def build_prop_shipping_container() -> Dict[str, Any]:
    K.reset_scene()
    mat_teal = load_mat("container_teal")
    mat_steel = load_mat("steel_brushed")
    mat_chrome = load_mat("chrome_trim")

    parts: List[bpy.types.Object] = []
    # 40-ft ISO container (2.44 m W x 12.19 m L x 2.59 m H), bottom at z = 0.0
    body = K.bevel_box("iso_shell", size=(2.40, 12.10, 2.50), location=(0.0, 0.0, 1.29), material=mat_teal, bevel_width=0.025, segments=2)
    parts.append(body)

    # ISO corner castings + vertical corner posts + top/bottom side rails
    for sx in (-1.0, 1.0):
        rail_bot = K.bevel_box(f"iso_rbot_{int(sx)}", size=(0.14, 12.18, 0.14), location=(sx * 1.16, 0.0, 0.07), material=mat_steel, bevel_width=0.01, segments=1)
        rail_top = K.bevel_box(f"iso_rtop_{int(sx)}", size=(0.14, 12.18, 0.14), location=(sx * 1.16, 0.0, 2.52), material=mat_steel, bevel_width=0.01, segments=1)
        parts.extend([rail_bot, rail_top])
        for sy in (-1.0, 1.0):
            post = K.bevel_box(f"iso_post_{int(sx)}_{int(sy)}", size=(0.16, 0.16, 2.59), location=(sx * 1.15, sy * 6.01, 1.295), material=mat_steel, bevel_width=0.01, segments=1)
            parts.append(post)

    # Rear cargo door locking bars
    for lx in (-0.68, -0.26, 0.26, 0.68):
        bar = K.bevel_cylinder(f"door_lock_{lx:.2f}", radius=0.024, depth=2.32, location=(lx, 6.08, 1.29), sides=6, material=mat_chrome, bevel_width=0.0)
        parts.append(bar)

    root = K.join_meshes(parts, name="prop_shipping_container", pivot_world=(0.0, 0.0, 0.0))
    return {
        "id": "prop_shipping_container",
        "lane": "props",
        "root": root,
        "triBudget": 2400,
        "massKg": 28000,
        "collision": {"kind": "box", "halfExtents": [1.22, 1.30, 6.10], "center": [0.0, 1.30, 0.0]},
        "parts": [],
        "sockets": [],
    }


def build_prop_launch_ramp() -> Dict[str, Any]:
    K.reset_scene()
    mat_steel = load_mat("bridge_steel_weathering")
    mat_hazard = load_mat("livery_tanker_hazard")
    mat_iron = load_mat("iron_cast_dark")
    mat_rail = load_mat("steel_brushed")

    parts: List[bpy.types.Object] = []
    # Wedge ramp profile in (Y, Z) extruded across X (-1.45 .. +1.45):
    # Low entry at y = -3.70, z = 0.02 -> soaring launch lip at y = +3.70, z = 1.85
    bm = bmesh.new()
    pts_yz = [(-3.70, 0.0), (3.70, 0.0), (3.70, 1.80), (-3.70, 0.08)]
    v_l = [bm.verts.new((-1.42, y, z)) for y, z in pts_yz]
    v_r = [bm.verts.new((1.42, y, z)) for y, z in pts_yz]
    bm.faces.new(list(reversed(v_l)))
    bm.faces.new(v_r)
    for i in range(4):
        bm.faces.new((v_l[i], v_l[(i + 1) % 4], v_r[(i + 1) % 4], v_r[i]))
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    me = bpy.data.meshes.new("ramp_wedge")
    bm.to_mesh(me)
    bm.free()
    wedge = K.link_object(bpy.data.objects.new("ramp_wedge", me))
    wedge.data.materials.append(mat_steel)
    K.apply_bevel_and_weighted_normals(wedge, bevel_width=0.02, segments=1)
    K.project_metre_uvs(wedge, uv_scale=0.35, mode="box")
    parts.append(wedge)

    # Sloped hazard-chevron deck plate + twin wheel-guide steel rails
    slope_ang = math.degrees(math.atan2(1.72, 7.40))
    slope_len = math.hypot(7.40, 1.72)
    deck = K.bevel_box("ramp_hazard_deck", size=(2.68, slope_len, 0.12), location=(0.0, 0.0, 0.96), rotation_deg=(slope_ang, 0.0, 0.0), material=mat_hazard, bevel_width=0.015, segments=1)
    parts.append(deck)

    for sx in (-1.0, 1.0):
        guide = K.bevel_box(f"ramp_guide_{int(sx)}", size=(0.14, slope_len, 0.24), location=(sx * HALF_GAUGE, 0.0, 1.06), rotation_deg=(slope_ang, 0.0, 0.0), material=mat_rail, bevel_width=0.01, segments=1)
        side_gusset = K.bevel_box(f"ramp_gusset_{int(sx)}", size=(0.16, 1.65, 1.72), location=(sx * 1.46, 2.85, 0.86), material=mat_iron, bevel_width=0.015, segments=1)
        parts.extend([guide, side_gusset])

    root = K.join_meshes(parts, name="prop_launch_ramp", pivot_world=(0.0, 0.0, 0.0))
    K.add_socket("socket_entry", location=(0.0, -3.70, 0.08), parent=root)
    K.add_socket("socket_exit", location=(0.0, 3.70, 1.85), parent=root)
    return {
        "id": "prop_launch_ramp",
        "lane": "props",
        "root": root,
        "triBudget": 2400,
        "massKg": 14000,
        "collision": {"kind": "box", "halfExtents": [1.55, 0.93, 3.70], "center": [0.0, 0.93, 0.0]},
        "parts": [],
        "sockets": ["socket_entry", "socket_exit"],
    }


def build_prop_fuel_barrel_cluster() -> Dict[str, Any]:
    K.reset_scene()
    mat_hazard = load_mat("livery_tanker_hazard")
    mat_timber = load_mat("timber_sleeper")
    mat_iron = load_mat("iron_cast_dark")

    parts: List[bpy.types.Object] = []
    # Wooden pallet grounded at z = 0.0
    pallet = K.bevel_box("barrel_pallet", size=(1.96, 1.32, 0.14), location=(0.0, 0.0, 0.07), material=mat_timber, bevel_width=0.012, segments=1)
    parts.append(pallet)

    # 6 pressurized steel 55-gal hazmat fuel drums (3 x 2 cluster)
    for ix, bx in enumerate((-0.62, 0.0, 0.62)):
        for iy, by in enumerate((-0.32, 0.32)):
            drum = K.bevel_cylinder(
                f"fuel_drum_{ix}_{iy}",
                radius=0.28,
                depth=0.92,
                location=(bx, by, 0.60),
                sides=14,
                material=mat_hazard,
                bevel_width=0.012,
                segments=1,
            )
            bung = K.bevel_cylinder(
                f"drum_bung_{ix}_{iy}",
                radius=0.06,
                depth=0.06,
                location=(bx + 0.10, by, 1.07),
                sides=8,
                material=mat_iron,
                bevel_width=0.0,
            )
            parts.extend([drum, bung])

    for sx in (-1.0, 1.0):
        strap_y = K.bevel_box(f"pallet_strap_y_{int(sx)}", size=(0.04, 1.24, 0.05), location=(sx * 0.92, 0.0, 0.62), material=mat_iron, bevel_width=0.0, segments=1)
        parts.append(strap_y)
    for sy in (-1.0, 1.0):
        strap_x = K.bevel_box(f"pallet_strap_x_{int(sy)}", size=(1.88, 0.04, 0.05), location=(0.0, sy * 0.61, 0.62), material=mat_iron, bevel_width=0.0, segments=1)
        parts.append(strap_x)

    root = K.join_meshes(parts, name="prop_fuel_barrel_cluster", pivot_world=(0.0, 0.0, 0.0))
    return {
        "id": "prop_fuel_barrel_cluster",
        "lane": "props",
        "root": root,
        "triBudget": 2800,
        "massKg": 1600,
        "collision": {"kind": "box", "halfExtents": [0.98, 0.55, 0.66], "center": [0.0, 0.55, 0.0]},
        "parts": [],
        "sockets": [],
        "explosive": {"blastRadiusM": 12.0, "peakImpulse": 420000.0},
    }


def build_prop_concrete_barrier() -> Dict[str, Any]:
    K.reset_scene()
    mat_conc = load_mat("concrete_pier")
    mat_refl = load_mat("headlamp_warm", emissive_factor=(1.0, 0.72, 0.18), emissive_strength=2.2)

    # Jersey-barrier cross-section in (X, Z) lofted along Y (-2.0 .. +2.0)
    prof = [(-0.40, 0.0), (0.40, 0.0), (0.40, 0.22), (0.20, 0.42), (0.14, 1.10), (-0.14, 1.10), (-0.20, 0.42), (-0.40, 0.22)]
    bm = bmesh.new()
    r0 = [bm.verts.new((x, -2.0, z)) for x, z in prof]
    r1 = [bm.verts.new((x, 2.0, z)) for x, z in prof]
    bm.faces.new(list(reversed(r0)))
    bm.faces.new(r1)
    n = len(prof)
    for i in range(n):
        bm.faces.new((r0[i], r0[(i + 1) % n], r1[(i + 1) % n], r1[i]))
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    me = bpy.data.meshes.new("jersey_barrier")
    bm.to_mesh(me)
    bm.free()

    body = K.link_object(bpy.data.objects.new("jersey_barrier", me))
    body.data.materials.append(mat_conc)
    K.apply_bevel_and_weighted_normals(body, bevel_width=0.02, segments=1)
    K.project_metre_uvs(body, uv_scale=0.5, mode="box")

    refl = K.bevel_box("barrier_reflector", size=(0.14, 0.22, 0.06), location=(0.0, 0.0, 1.12), material=mat_refl, bevel_width=0.008, segments=1)
    root = K.join_meshes([body, refl], name="prop_concrete_barrier", pivot_world=(0.0, 0.0, 0.0))
    return {
        "id": "prop_concrete_barrier",
        "lane": "props",
        "root": root,
        "triBudget": 900,
        "massKg": 3800,
        "collision": {"kind": "box", "halfExtents": [0.40, 0.55, 2.00], "center": [0.0, 0.55, 0.0]},
        "parts": [],
        "sockets": [],
    }


def build_prop_pine_tree() -> Dict[str, Any]:
    K.reset_scene()
    mat_bark = load_mat("timber_sleeper")
    mat_pine = load_mat("foliage_pine")

    parts: List[bpy.types.Object] = []
    trunk = K.bevel_cylinder("pine_trunk", radius=0.34, radius_top=0.14, depth=2.60, location=(0.0, 0.0, 1.30), sides=8, material=mat_bark, bevel_width=0.0)
    parts.append(trunk)

    # 4 tiered miniature conifer needle cones
    tiers = [
        (1.80, 2.20, 2.40),
        (1.42, 2.00, 3.65),
        (1.06, 1.85, 4.90),
        (0.68, 1.65, 6.20),
    ]
    for idx, (rad, h, cz) in enumerate(tiers):
        cone = K.bevel_cylinder(
            f"pine_tier_{idx}",
            radius=rad,
            radius_top=0.05,
            depth=h,
            location=(0.0, 0.0, cz),
            rotation_deg=(0.0, 0.0, idx * 18.0),
            sides=10,
            material=mat_pine,
            bevel_width=0.015,
            segments=1,
        )
        parts.append(cone)

    root = K.join_meshes(parts, name="prop_pine_tree", pivot_world=(0.0, 0.0, 0.0))
    return {
        "id": "prop_pine_tree",
        "lane": "props",
        "root": root,
        "triBudget": 1800,
        "massKg": 1200,
        "collision": {"kind": "cylinder", "radius": 1.50, "halfHeight": 3.80, "center": [0.0, 3.80, 0.0]},
        "parts": [],
        "sockets": [],
    }


def build_prop_signal_gantry() -> Dict[str, Any]:
    K.reset_scene()
    mat_steel = load_mat("bridge_steel_weathering")
    mat_iron = load_mat("iron_cast_dark")
    mat_cat = load_mat("steel_brushed")
    mat_lamp = load_mat("headlamp_warm", emissive_factor=(0.25, 1.0, 0.42), emissive_strength=2.8)

    parts: List[bpy.types.Object] = []
    # Twin support towers at x = +-3.05 m (clear width 5.6 m for standard trains)
    for sx in (-1.0, 1.0):
        px = sx * 3.05
        foot = K.bevel_box(f"sig_foot_{int(sx)}", size=(0.76, 0.96, 0.44), location=(px, 0.0, 0.22), material=mat_iron, bevel_width=0.02, segments=1)
        leg_f = K.bevel_box(f"sig_legf_{int(sx)}", size=(0.20, 0.20, 6.40), location=(px, -0.26, 3.60), material=mat_steel, bevel_width=0.01, segments=1)
        leg_r = K.bevel_box(f"sig_legr_{int(sx)}", size=(0.20, 0.20, 6.40), location=(px, 0.26, 3.60), material=mat_steel, bevel_width=0.01, segments=1)
        parts.extend([foot, leg_f, leg_r])
        for bz in (1.8, 3.6, 5.4):
            brace = K.bevel_box(f"sig_brace_{int(sx)}_{bz:.1f}", size=(0.26, 0.62, 0.14), location=(px, 0.0, bz), material=mat_steel, bevel_width=0.008, segments=1)
            parts.append(brace)

    # Overhead truss girder + catwalk + twin searchlight signal heads
    top_beam = K.bevel_box("sig_top_beam", size=(6.55, 0.72, 0.30), location=(0.0, 0.0, 6.65), material=mat_steel, bevel_width=0.015, segments=1)
    bot_beam = K.bevel_box("sig_bot_beam", size=(6.55, 0.72, 0.26), location=(0.0, 0.0, 5.75), material=mat_steel, bevel_width=0.015, segments=1)
    catwalk = K.bevel_box("sig_catwalk", size=(6.20, 0.92, 0.08), location=(0.0, 0.0, 5.62), material=mat_cat, bevel_width=0.01, segments=1)
    parts.extend([top_beam, bot_beam, catwalk])

    for vx in (-2.0, -1.0, 0.0, 1.0, 2.0):
        strut = K.bevel_box(f"sig_strut_{vx:.1f}", size=(0.14, 0.64, 0.85), location=(vx, 0.0, 6.20), material=mat_steel, bevel_width=0.008, segments=1)
        parts.append(strut)

    for hx in (-1.15, 1.15):
        head = K.bevel_cylinder(f"sig_head_{hx:.2f}", radius=0.34, depth=0.32, location=(hx, -0.44, 6.22), rotation_deg=(90.0, 0.0, 0.0), sides=12, material=mat_iron, bevel_width=0.01, segments=1)
        lens = K.bevel_cylinder(f"sig_lens_{hx:.2f}", radius=0.14, depth=0.06, location=(hx, -0.60, 6.22), rotation_deg=(90.0, 0.0, 0.0), sides=10, material=mat_lamp, bevel_width=0.0)
        parts.extend([head, lens])

    root = K.join_meshes(parts, name="prop_signal_gantry", pivot_world=(0.0, 0.0, 0.0))
    return {
        "id": "prop_signal_gantry",
        "lane": "props",
        "root": root,
        "triBudget": 2800,
        "massKg": 7500,
        "collision": {
            "kind": "compound_boxes",
            "boxes": [
                {"center": [-3.05, 3.40, 0.0], "halfExtents": [0.38, 3.40, 0.48]},
                {"center": [3.05, 3.40, 0.0], "halfExtents": [0.38, 3.40, 0.48]},
                {"center": [0.0, 6.20, 0.0], "halfExtents": [3.30, 0.60, 0.48]},
            ],
        },
        "parts": [],
        "sockets": [],
    }


def build_prop_bowling_pin_giant() -> Dict[str, Any]:
    K.reset_scene()
    mat_pin = load_mat("funny_pin_enamel")

    # Classic ten-pin lathe profile scaled to 4.8 m giant Cartoon Chaos size (grounded at z = 0.0)
    profile_rz = [
        (0.38, 0.00),
        (0.54, 0.22),
        (0.66, 0.50),
        (0.76, 1.05),
        (0.76, 1.55),
        (0.66, 2.00),
        (0.50, 2.48),
        (0.35, 2.98),
        (0.28, 3.45),
        (0.36, 3.88),
        (0.42, 4.22),
        (0.38, 4.52),
        (0.24, 4.72),
        (0.03, 4.80),
    ]
    pin = K.lathe_profile("prop_bowling_pin_giant", profile_rz=profile_rz, sides=24, material=mat_pin)

    # Map V linearly [0..1] along height 0..4.8 m so twin crimson neck stripes land cleanly at neck (v=0.58..0.77)
    me = pin.data
    uv_layer = me.uv_layers.active
    for poly in me.polygons:
        for li in poly.loop_indices:
            co = me.vertices[me.loops[li].vertex_index].co
            ang = math.atan2(co.y, co.x)
            if ang < 0:
                ang += math.tau
            uv_layer.data[li].uv = (ang / math.tau, max(0.01, min(0.99, co.z / 4.80)))

    return {
        "id": "prop_bowling_pin_giant",
        "lane": "props",
        "root": pin,
        "triBudget": 1800,
        "massKg": 2400,
        "collision": {"kind": "cylinder", "radius": 0.74, "halfHeight": 2.40, "center": [0.0, 2.40, 0.0]},
        "parts": [],
        "sockets": [],
    }


def build_prop_watermelon_giant() -> Dict[str, Any]:
    K.reset_scene()
    mat_melon = load_mat("funny_watermelon")
    mat_stem = load_mat("foliage_pine")

    # Oblong 3.4 m giant watermelon resting on its side (bottom at z = 0.000 m, center z = 1.38 m)
    half_len = 1.70
    rad = 1.38
    rings = 10
    prof = []
    for i in range(rings + 1):
        theta = -math.pi * 0.5 + math.pi * (i / rings)
        r = max(0.05, rad * math.cos(theta))
        z_local = half_len * math.sin(theta)
        prof.append((r, z_local))

    melon = K.lathe_profile(
        "melon_body",
        profile_rz=prof,
        sides=20,
        location=(0.0, 0.0, rad),
        rotation_deg=(90.0, 0.0, 0.0),
        material=mat_melon,
    )
    # Cylindrical longitudinal stripes along Y
    me = melon.data
    uv_layer = me.uv_layers.active
    for poly in me.polygons:
        for li in poly.loop_indices:
            co = me.vertices[me.loops[li].vertex_index].co
            ang = math.atan2(co.y, co.x)
            if ang < 0:
                ang += math.tau
            uv_layer.data[li].uv = (ang / math.tau, 0.5 + co.z / (half_len * 2.2))

    stem = K.bevel_cylinder("melon_stem", radius=0.14, radius_top=0.09, depth=0.34, location=(0.0, half_len + 0.10, rad), rotation_deg=(90.0, 0.0, 0.0), sides=8, material=mat_stem, bevel_width=0.0)
    root = K.join_meshes([melon, stem], name="prop_watermelon_giant", pivot_world=(0.0, 0.0, 0.0))

    return {
        "id": "prop_watermelon_giant",
        "lane": "props",
        "root": root,
        "triBudget": 1600,
        "massKg": 3200,
        "collision": {"kind": "cylinder", "radius": 1.38, "halfHeight": 1.38, "center": [0.0, 1.38, 0.0]},
        "parts": [],
        "sockets": [],
    }


STRUCTURE_BUILDERS = (
    build_bridge_truss_span,
    build_bridge_girder_deck,
    build_bridge_arch_segment,
    build_bridge_pier_tall,
    build_bridge_pier_chunk_base,
    build_bridge_pier_chunk_mid,
    build_bridge_pier_chunk_cap,
    build_bldg_glass_column,
    build_bldg_glass_floor_slab,
    build_bldg_curtain_panel,
    build_bldg_brick_tier,
    build_bldg_roof_mechanical,
    build_prop_shipping_container,
    build_prop_launch_ramp,
    build_prop_fuel_barrel_cluster,
    build_prop_concrete_barrier,
    build_prop_pine_tree,
    build_prop_signal_gantry,
    build_prop_bowling_pin_giant,
    build_prop_watermelon_giant,
)


def build_all_structures(
    only_ids: Optional[Sequence[str]] = None,
    render_sheets: bool = True,
) -> List[Dict[str, Any]]:
    wanted = set(only_ids) if only_ids else None
    meta_entries: List[Dict[str, Any]] = []

    for builder in STRUCTURE_BUILDERS:
        spec = builder()
        asset_id = spec["id"]
        if wanted and asset_id not in wanted:
            continue
        lane = spec["lane"]
        root = spec["root"]

        rel_gltf = f"models/{lane}/{asset_id}/{asset_id}.gltf"
        out_gltf = MODELS_DIR / lane / asset_id / f"{asset_id}.gltf"
        K.export_gltf([root], out_gltf)

        if render_sheets:
            sheet_path = RENDERS_DIR / f"{asset_id}_sheet.png"
            K.render_workbench_sheet([root], sheet_path, tile_size=448, scale_height_m=1.8)

        entry: Dict[str, Any] = {
            "id": asset_id,
            "lane": lane,
            "path": rel_gltf,
            "triBudget": spec["triBudget"],
            "massKg": spec["massKg"],
            "collision": spec["collision"],
            "parts": spec["parts"],
            "sockets": spec["sockets"],
        }
        if "explosive" in spec:
            entry["explosive"] = spec["explosive"]
        if "fractureChunkIds" in spec:
            entry["fractureChunkIds"] = spec["fractureChunkIds"]
        meta_entries.append(entry)
        print(f"[structures] Exported {asset_id:<28} -> {rel_gltf}")

    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    if not wanted:
        (CACHE_DIR / "structures_meta.json").write_text(json.dumps(meta_entries, indent=2), encoding="utf-8")
    return meta_entries


def _parse_blender_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description="Build structure/building/prop glTF assets in headless Blender 5.2")
    parser.add_argument("ids", nargs="*", help="Optional subset of structure/prop asset IDs")
    parser.add_argument("--no-renders", action="store_true", help="Skip Workbench 4-view sheet rendering")
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = _parse_blender_args()
    build_all_structures(only_ids=args.ids or None, render_sheets=not args.no_renders)
