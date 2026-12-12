"""Headless Blender 5.2 procedural builder for the realistic locomotive & rolling-stock fleet.

Enforces BUILD_BRIEF.md Invariant #1 (Realistic Train Visuals, Never Toy Proportions):
  * 1 unit = 1.0 metre; standard track gauge = 1.435 m; grounded at z = 0.000 m (glTF min_y = 0)
  * 2-segment manufactured-edge bevels + WEIGHTED_NORMAL (keep_sharp=True) + MikkTSpace tangents
  * Articulated child hierarchy: bogie_front, bogie_rear, wheelset_0..N (no-inverse transforms,
    exact axle/kingpin pivots for Sprint 2 bogie yaw & wheel angular velocity animation)
  * Named sockets: socket_coupler_front, socket_coupler_rear, socket_headlight, socket_exhaust,
    and cargo sockets where applicable.

Assets built (9 total):
  Locomotives (<= 16,000 tris):
    1. loco_diesel_heavy   — North American GE Evolution / EMD SD70 wide-nose heavy freight diesel
    2. loco_bullet_hsr     — Swept aerodynamic high-speed bullet power car with roof pantograph
    3. loco_steam_express  — Classic 4-8-4 Northern express steam locomotive with glowing firebox
  Rolling Stock (<= 9,000 tris):
    4. car_steam_tender        — Riveted coal & water tender for loco_steam_express
    5. car_bullet_coach        — Matching aerodynamic high-speed passenger coach
    6. car_boxcar_freight      — 50-ft ribbed steel freight boxcar with sliding doors & roofwalk
    7. car_tanker_fuel         — Pressurized fuel/chemical tank car (explosive metadata)
    8. car_flatbed_containers  — Intermodal spine container flatcar with cargo sockets
    9. car_hopper_coal         — Sloped-ribbed open-top 100-ton coal hopper car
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
from mathutils import Euler, Vector

THIS_DIR = Path(__file__).resolve().parent
REPO_ROOT = THIS_DIR.parent
TOOLS_ART_DIR = REPO_ROOT / "tools" / "art"
sys.path.insert(0, str(TOOLS_ART_DIR))

import blender_kit as K  # noqa: E402

TEXTURES_DIR = REPO_ROOT / "public" / "assets" / "textures"
MODELS_DIR = REPO_ROOT / "public" / "assets" / "models"
RENDERS_DIR = REPO_ROOT / "art" / "renders"
CACHE_DIR = REPO_ROOT / "art" / ".cache"

COUPLER_Z = 1.02


# ---------------------------------------------------------------------------
# Material loader & specialized hard-surface helpers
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


def project_livery_uvs(
    obj: bpy.types.Object,
    uv_scale: float = 0.20,
    roof_v: float = 0.87,
    belly_v: float = 0.06,
) -> bpy.types.Object:
    """Projects world-height-anchored horizontal livery UVs onto side/nose faces while mapping
    horizontal roof/underbelly faces cleanly into solid roof/sill color zones without UV degeneracy.
    """
    bpy.context.view_layer.update()
    me = obj.data
    layer = me.uv_layers.active or me.uv_layers.new(name="UVMap")
    mw = obj.matrix_world
    mw3 = mw.to_3x3()

    for poly in me.polygons:
        nw = (mw3 @ poly.normal).normalized()
        if nw.z > 0.72:
            for li in poly.loop_indices:
                pw = mw @ me.vertices[me.loops[li].vertex_index].co
                layer.data[li].uv = (pw.x * uv_scale, roof_v + pw.y * 0.004)
        elif nw.z < -0.72:
            for li in poly.loop_indices:
                pw = mw @ me.vertices[me.loops[li].vertex_index].co
                layer.data[li].uv = (pw.x * uv_scale, belly_v + pw.y * 0.004)
        elif abs(nw.x) >= abs(nw.y):
            for li in poly.loop_indices:
                pw = mw @ me.vertices[me.loops[li].vertex_index].co
                u = (pw.y if nw.x >= 0 else -pw.y) * uv_scale
                v = max(0.01, min(0.99, pw.z * uv_scale))
                layer.data[li].uv = (u, v)
        else:
            for li in poly.loop_indices:
                pw = mw @ me.vertices[me.loops[li].vertex_index].co
                u = (-pw.x if nw.y >= 0 else pw.x) * uv_scale
                v = max(0.01, min(0.99, pw.z * uv_scale))
                layer.data[li].uv = (u, v)

    obj["authored_uv"] = True
    return obj


def loft_cross_sections(
    name: str,
    stations_y_xz: Sequence[Tuple[float, Sequence[Tuple[float, float]]]],
    material: bpy.types.Material,
    cap_front: bool = True,
    cap_rear: bool = True,
    livery_uv: bool = True,
    uv_scale: float = 0.20,
    roof_v: float = 0.87,
) -> bpy.types.Object:
    """Lofts closed 2D (x, z) cross-section loops placed along longitudinal Y stations."""
    bm = bmesh.new()
    rings: List[List[bmesh.types.BMVert]] = []
    ring_len = len(stations_y_xz[0][1])

    for y_pos, loop_xz in stations_y_xz:
        if len(loop_xz) != ring_len:
            raise ValueError(f"loft_cross_sections('{name}'): mismatched ring vertex count")
        rings.append([bm.verts.new((float(x), float(y_pos), float(z))) for x, z in loop_xz])

    for idx in range(len(rings) - 1):
        r0, r1 = rings[idx], rings[idx + 1]
        for j in range(ring_len):
            jn = (j + 1) % ring_len
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))

    if cap_front:
        bm.faces.new(list(reversed(rings[0])))
    if cap_rear:
        bm.faces.new(list(rings[-1]))

    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()

    obj = K.link_object(bpy.data.objects.new(name, me))
    obj.data.materials.append(material)
    for poly in obj.data.polygons:
        poly.use_smooth = True
    K.set_active(obj)
    wn = obj.modifiers.new("LoftWeightedNormals", "WEIGHTED_NORMAL")
    wn.keep_sharp = True
    bpy.ops.object.modifier_apply(modifier=wn.name)

    if livery_uv:
        project_livery_uvs(obj, uv_scale=uv_scale, roof_v=roof_v)
    else:
        K.project_metre_uvs(obj, uv_scale=uv_scale, mode="box")
    return obj


# ---------------------------------------------------------------------------
# Shared Flanged Steel Wheelsets, Articulated Bogies & Knuckle Couplers
# ---------------------------------------------------------------------------

def build_flanged_wheelset(
    name: str,
    y_pos: float,
    flange_radius: float = 0.50,
    sides: int = 24,
    mat_steel: Optional[bpy.types.Material] = None,
    mat_iron: Optional[bpy.types.Material] = None,
    with_steam_counterweight: bool = False,
    crank_angle_deg: float = 0.0,
) -> bpy.types.Object:
    """Builds a standard-gauge (1.435 m) flanged steel railway wheelset grounded at z = 0.0000 m.
    Note: sides MUST be a multiple of 4 so bottom flange vertex lands at exact z = 0.0000 m.
    """
    if sides % 4 != 0:
        sides = ((sides + 3) // 4) * 4
    steel = mat_steel or load_mat("steel_brushed")
    iron = mat_iron or load_mat("iron_cast_dark")
    z_axle = flange_radius
    tread_r = flange_radius - 0.028
    rim_inner_r = max(0.16, flange_radius - 0.095)
    hub_r = 0.14 if not with_steam_counterweight else 0.21

    parts: List[bpy.types.Object] = []
    axle = K.bevel_cylinder(
        f"{name}_axle",
        radius=0.085 if not with_steam_counterweight else 0.115,
        depth=1.72,
        location=(0.0, y_pos, z_axle),
        rotation_deg=(0.0, 90.0, 0.0),
        sides=12,
        material=iron,
        bevel_width=0.0,
    )
    parts.append(axle)

    # Left wheel (x = -0.735): outer face toward -X (local -Z), inner flange toward +X (local +Z)
    prof_l = [
        (hub_r, -0.068),
        (tread_r, -0.060),
        (tread_r + 0.004, 0.028),
        (flange_radius, 0.046),
        (flange_radius, 0.062),
        (hub_r, 0.066),
    ]
    wl = K.lathe_profile(
        f"{name}_wl",
        profile_rz=prof_l,
        sides=sides,
        location=(-0.735, y_pos, z_axle),
        rotation_deg=(0.0, 90.0, 0.0),
        material=steel,
    )
    parts.append(wl)

    # Right wheel (x = +0.735): inner flange toward -X (local -Z), outer face toward +X (local +Z)
    prof_r = [
        (hub_r, -0.066),
        (flange_radius, -0.062),
        (flange_radius, -0.046),
        (tread_r + 0.004, -0.028),
        (tread_r, 0.060),
        (hub_r, 0.068),
    ]
    wr = K.lathe_profile(
        f"{name}_wr",
        profile_rz=prof_r,
        sides=sides,
        location=(0.735, y_pos, z_axle),
        rotation_deg=(0.0, 90.0, 0.0),
        material=steel,
    )
    parts.append(wr)

    if with_steam_counterweight:
        ang = math.radians(crank_angle_deg)
        cw_r = flange_radius * 0.56
        pin_r = flange_radius * 0.36
        for sign in (-1.0, 1.0):
            x_face = sign * 0.775
            # Dark cast-iron central driver web disc
            disc = K.bevel_cylinder(
                f"{name}_web_{int(sign)}",
                radius=flange_radius - 0.105,
                depth=0.10,
                location=(sign * 0.735, y_pos, z_axle),
                rotation_deg=(0.0, 90.0, 0.0),
                sides=16,
                material=iron,
                bevel_width=0.0,
            )
            parts.append(disc)
            # Crescent counterbalance block opposite crankpin
            cw_y = y_pos - math.cos(ang) * cw_r
            cw_z = z_axle - math.sin(ang) * cw_r
            cw = K.bevel_box(
                f"{name}_cw_{int(sign)}",
                size=(0.06, flange_radius * 0.52, flange_radius * 0.28),
                location=(x_face, cw_y, max(0.22, cw_z)),
                rotation_deg=(math.degrees(ang), 0.0, 0.0),
                material=iron,
                bevel_width=0.012,
                segments=1,
            )
            parts.append(cw)
            # Steel crankpin boss
            py = y_pos + math.cos(ang) * pin_r
            pz = z_axle + math.sin(ang) * pin_r
            pin = K.bevel_cylinder(
                f"{name}_pin_{int(sign)}",
                radius=0.075,
                depth=0.14,
                location=(sign * 0.83, py, max(0.18, pz)),
                rotation_deg=(0.0, 90.0, 0.0),
                sides=8,
                material=steel,
                bevel_width=0.0,
            )
            parts.append(pin)

    return K.join_meshes(parts, name=name, pivot_world=(0.0, y_pos, z_axle))


def build_bogie_assembly(
    bogie_name: str,
    center_y: float,
    axle_offsets_y: Sequence[float],
    wheel_start_idx: int,
    wheel_radius: float = 0.50,
    wheel_sides: int = 24,
    skirted_hsr: bool = False,
    mat_iron: Optional[bpy.types.Material] = None,
    mat_steel: Optional[bpy.types.Material] = None,
) -> Tuple[bpy.types.Object, List[bpy.types.Object]]:
    """Builds an articulated cast-iron railway bogie frame + child wheelsets."""
    iron = mat_iron or load_mat("iron_cast_dark")
    steel = mat_steel or load_mat("steel_brushed")
    z_axle = wheel_radius
    span_y = (max(axle_offsets_y) - min(axle_offsets_y)) + 1.05

    frame_parts: List[bpy.types.Object] = []
    for sign in (-1.0, 1.0):
        # Cast sideframe beam
        sf = K.bevel_box(
            f"{bogie_name}_sf_{int(sign)}",
            size=(0.17, span_y, 0.30),
            location=(sign * 0.96, center_y, z_axle + 0.08),
            material=iron,
            bevel_width=0.02,
            segments=1,
        )
        frame_parts.append(sf)

        # Journal bearing boxes & coil suspension spring packs at each axle
        for idx, dy in enumerate(axle_offsets_y):
            ay = center_y + dy
            jbox = K.bevel_cylinder(
                f"{bogie_name}_jb_{int(sign)}_{idx}",
                radius=0.14,
                depth=0.22,
                location=(sign * 0.98, ay, z_axle),
                rotation_deg=(0.0, 90.0, 0.0),
                sides=10,
                material=steel if skirted_hsr else iron,
                bevel_width=0.0,
            )
            frame_parts.append(jbox)

            spring = K.bevel_cylinder(
                f"{bogie_name}_sp_{int(sign)}_{idx}",
                radius=0.085,
                depth=0.26,
                location=(sign * 0.96, ay + (0.26 if dy <= 0 else -0.26), z_axle + 0.22),
                sides=8,
                material=steel,
                bevel_width=0.0,
            )
            frame_parts.append(spring)

        if skirted_hsr:
            damper = K.bevel_cylinder(
                f"{bogie_name}_yaw_{int(sign)}",
                radius=0.055,
                depth=1.15,
                location=(sign * 1.08, center_y, z_axle + 0.24),
                rotation_deg=(90.0, 0.0, 0.0),
                sides=8,
                material=steel,
                bevel_width=0.0,
            )
            frame_parts.append(damper)

    # Central bolster & transom crossbeams
    bolster = K.bevel_box(
        f"{bogie_name}_bolster",
        size=(1.88, 0.56, 0.28),
        location=(0.0, center_y, z_axle + 0.26),
        material=iron,
        bevel_width=0.02,
        segments=1,
    )
    frame_parts.append(bolster)

    for end_sign in (-1.0, 1.0):
        transom = K.bevel_box(
            f"{bogie_name}_tr_{int(end_sign)}",
            size=(1.82, 0.18, 0.18),
            location=(0.0, center_y + end_sign * (span_y * 0.44), z_axle + 0.08),
            material=iron,
            bevel_width=0.015,
            segments=1,
        )
        frame_parts.append(transom)

    bogie_obj = K.join_meshes(frame_parts, name=bogie_name, pivot_world=(0.0, center_y, z_axle))

    wheelsets: List[bpy.types.Object] = []
    for k, dy in enumerate(axle_offsets_y):
        ws = build_flanged_wheelset(
            name=f"wheelset_{wheel_start_idx + k}",
            y_pos=center_y + dy,
            flange_radius=wheel_radius,
            sides=wheel_sides,
            mat_steel=steel,
            mat_iron=iron,
        )
        K.parent_part(ws, bogie_obj, keep_world=True)
        wheelsets.append(ws)

    return bogie_obj, wheelsets


def add_knuckle_coupler(
    prefix: str,
    y_tip: float,
    facing_front: bool,
    mat_iron: bpy.types.Material,
) -> List[bpy.types.Object]:
    """Builds a realistic AAR Janney knuckle coupler + draft gear pocket + air hose."""
    dir_sign = -1.0 if facing_front else 1.0
    shank = K.bevel_box(
        f"{prefix}_shank",
        size=(0.24, 0.58, 0.20),
        location=(0.0, y_tip - dir_sign * 0.30, COUPLER_Z),
        material=mat_iron,
        bevel_width=0.015,
        segments=1,
    )
    head = K.bevel_box(
        f"{prefix}_head",
        size=(0.38, 0.30, 0.28),
        location=(0.0, y_tip - dir_sign * 0.06, COUPLER_Z),
        material=mat_iron,
        bevel_width=0.02,
        segments=1,
    )
    jaw = K.bevel_box(
        f"{prefix}_jaw",
        size=(0.14, 0.18, 0.24),
        location=(0.13 * dir_sign, y_tip + dir_sign * 0.08, COUPLER_Z),
        material=mat_iron,
        bevel_width=0.015,
        segments=1,
    )
    hose = K.swept_tube(
        f"{prefix}_hose",
        points=[
            (-0.34, y_tip - dir_sign * 0.32, COUPLER_Z - 0.05),
            (-0.36, y_tip - dir_sign * 0.16, COUPLER_Z - 0.30),
            (-0.28, y_tip - dir_sign * 0.04, COUPLER_Z - 0.44),
        ],
        radius=0.028,
        sides=6,
        material=mat_iron,
    )
    return [shank, head, jaw, hose]


# ---------------------------------------------------------------------------
# 1. LOCOMOTIVE: loco_diesel_heavy (North American GE Evolution / EMD SD70)
# ---------------------------------------------------------------------------

def build_loco_diesel_heavy() -> Dict[str, Any]:
    K.reset_scene()
    mat_livery = load_mat("livery_freight_amber_red")
    mat_iron = load_mat("iron_cast_dark")
    mat_steel = load_mat("steel_brushed")
    mat_brass = load_mat("brass_polished")
    mat_glass = load_mat("cab_glass_dark")
    mat_lamp = load_mat("headlamp_warm", emissive_factor=(1.0, 0.92, 0.72), emissive_strength=2.8)

    body_parts: List[bpy.types.Object] = []

    # 1. Heavy main sill platform, side walkways & anticlimbers
    sill = K.bevel_box("sill", size=(3.08, 20.10, 0.32), location=(0.0, 0.0, 1.38), material=mat_livery, bevel_width=0.025)
    project_livery_uvs(sill)
    body_parts.append(sill)

    under_spine = K.bevel_box("spine", size=(1.65, 19.20, 0.28), location=(0.0, 0.0, 1.12), material=mat_iron, bevel_width=0.02)
    body_parts.append(under_spine)

    # Front V-ribbed snowplow pilot (-Y) & rear pilot plate (+Y)
    plow = K.extrude_prism(
        "snowplow",
        outline_xy=[(-1.48, -9.80), (1.48, -9.80), (1.36, -10.12), (0.0, -10.52), (-1.36, -10.12)],
        height_z=0.92,
        location=(0.0, 0.0, 0.24),
        material=mat_iron,
        bevel_width=0.02,
    )
    body_parts.append(plow)

    rear_pilot = K.bevel_box("rear_pilot", size=(2.82, 0.26, 0.86), location=(0.0, 10.02, 0.68), material=mat_iron, bevel_width=0.02)
    body_parts.append(rear_pilot)

    body_parts.extend(add_knuckle_coupler("cpl_f", -10.68, True, mat_iron))
    body_parts.extend(add_knuckle_coupler("cpl_r", 10.68, False, mat_iron))

    # Corner stepwells at all 4 corners
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            for step_i in range(3):
                step = K.bevel_box(
                    f"step_{int(sx)}_{int(sy)}_{step_i}",
                    size=(0.36, 0.62, 0.05),
                    location=(sx * 1.36, sy * 9.48, 0.50 + step_i * 0.28),
                    material=mat_steel,
                    bevel_width=0.008,
                    segments=1,
                )
                body_parts.append(step)

    # 2. Underbelly 5,000-gal chamfered fuel tank + twin air reservoirs
    fuel_profile = [
        (-1.44, 1.16),
        (-1.44, 0.62),
        (-1.12, 0.34),
        (1.12, 0.34),
        (1.44, 0.62),
        (1.44, 1.16),
    ]
    fuel_stations = [(-2.55, fuel_profile), (2.75, fuel_profile)]
    fuel_tank = loft_cross_sections("fuel_tank", fuel_stations, mat_iron, livery_uv=False, uv_scale=0.5)
    body_parts.append(fuel_tank)

    for sx in (-1.0, 1.0):
        air_res = K.bevel_cylinder(
            f"air_res_{int(sx)}",
            radius=0.22,
            depth=2.90,
            location=(sx * 1.18, 0.10, 1.06),
            rotation_deg=(90.0, 0.0, 0.0),
            sides=16,
            material=mat_steel,
            bevel_width=0.012,
        )
        body_parts.append(air_res)

    # 3. Wide-Nose North American Safety Cab + Sloped Nose + Angled Windshields
    nose_stations = [
        (-9.65, [(-1.38, 1.50), (-1.38, 2.52), (-1.05, 2.74), (1.05, 2.74), (1.38, 2.52), (1.38, 1.50)]),
        (-7.62, [(-1.50, 1.50), (-1.50, 2.86), (-1.18, 3.06), (1.18, 3.06), (1.50, 2.86), (1.50, 1.50)]),
    ]
    nose = loft_cross_sections("wide_nose", nose_stations, mat_livery, livery_uv=True, roof_v=0.62)
    body_parts.append(nose)

    cab_stations = [
        (-7.62, [(-1.52, 1.50), (-1.52, 3.04), (-1.46, 3.06), (1.46, 3.06), (1.52, 3.04), (1.52, 1.50)]),
        (-7.10, [(-1.52, 1.50), (-1.52, 4.24), (-1.12, 4.58), (1.12, 4.58), (1.52, 4.24), (1.52, 1.50)]),
        (-4.95, [(-1.52, 1.50), (-1.52, 4.30), (-1.12, 4.64), (1.12, 4.64), (1.52, 4.30), (1.52, 1.50)]),
    ]
    cab = loft_cross_sections("safety_cab", cab_stations, mat_livery, livery_uv=True)
    body_parts.append(cab)

    # Angled twin front windshields + cab side sliding windows (recessed dark tinted glass)
    for sx in (-1.0, 1.0):
        ws_pane = K.bevel_box(
            f"windshield_{int(sx)}",
            size=(1.04, 0.10, 0.82),
            location=(sx * 0.64, -7.34, 3.66),
            rotation_deg=(21.0, 0.0, sx * -4.0),
            material=mat_glass,
            bevel_width=0.01,
        )
        body_parts.append(ws_pane)

        side_win = K.bevel_box(
            f"cab_side_win_{int(sx)}",
            size=(0.08, 1.34, 0.78),
            location=(sx * 1.50, -6.02, 3.68),
            material=mat_glass,
            bevel_width=0.01,
        )
        body_parts.append(side_win)

    # Numberboard brow + upper twin headlight + front pilot ditch lights + rear headlight
    brow = K.bevel_box("cab_brow", size=(2.18, 0.42, 0.28), location=(0.0, -7.24, 4.34), material=mat_iron, bevel_width=0.018)
    body_parts.append(brow)

    upper_lamp = K.bevel_box("upper_headlamp", size=(0.44, 0.16, 0.22), location=(0.0, -7.44, 4.36), material=mat_lamp, bevel_width=0.012)
    body_parts.append(upper_lamp)

    for sx in (-1.0, 1.0):
        ditch_pod = K.bevel_box(
            f"ditch_pod_{int(sx)}",
            size=(0.28, 0.24, 0.28),
            location=(sx * 0.92, -9.96, 1.70),
            material=mat_iron,
            bevel_width=0.015,
        )
        ditch_lens = K.bevel_cylinder(
            f"ditch_lens_{int(sx)}",
            radius=0.095,
            depth=0.08,
            location=(sx * 0.92, -10.08, 1.70),
            rotation_deg=(90.0, 0.0, 0.0),
            sides=12,
            material=mat_lamp,
            bevel_width=0.006,
        )
        body_parts.extend([ditch_pod, ditch_lens])

    # 3-chime brass air horn & PTC roof antenna
    for hx, hlen in ((-0.12, 0.42), (0.0, 0.52), (0.12, 0.36)):
        chime = K.bevel_cylinder(
            f"horn_{hx:.2f}",
            radius=0.045,
            depth=hlen,
            location=(hx, -5.35, 4.74),
            rotation_deg=(90.0, 0.0, 0.0),
            sides=10,
            radius_top=0.085,
            material=mat_brass,
            bevel_width=0.005,
        )
        body_parts.append(chime)

    # 4. Stepped Inverter Cabinet, Long Engine Hood & Flared GE Evolution Radiator Wings
    aux_cab = K.bevel_box("inverter_cab", size=(2.72, 2.05, 2.94), location=(0.0, -3.95, 2.98), material=mat_livery, bevel_width=0.025)
    project_livery_uvs(aux_cab)
    body_parts.append(aux_cab)

    long_hood = K.bevel_box("long_hood", size=(2.18, 12.25, 2.86), location=(0.0, 3.15, 2.94), material=mat_livery, bevel_width=0.025)
    project_livery_uvs(long_hood)
    body_parts.append(long_hood)

    # Dynamic brake blister & exhaust stack housing
    db_blister = K.bevel_box("dyn_brake", size=(2.42, 2.35, 0.72), location=(0.0, -1.55, 4.02), material=mat_iron, bevel_width=0.02)
    exhaust_stack = K.bevel_box("exhaust_stack", size=(0.68, 0.96, 0.34), location=(0.0, 0.95, 4.50), material=mat_iron, bevel_width=0.018)
    body_parts.extend([db_blister, exhaust_stack])

    # Signature flared radiator upper wings + twin rooftop cooling fans
    rad_profile = [
        (-1.09, 3.32),
        (-1.50, 3.84),
        (-1.50, 4.42),
        (-1.12, 4.56),
        (1.12, 4.56),
        (1.50, 4.42),
        (1.50, 3.84),
        (1.09, 3.32),
    ]
    rad_wings = loft_cross_sections(
        "radiator_wings",
        [(4.20, rad_profile), (9.05, rad_profile)],
        mat_livery,
        livery_uv=True,
    )
    body_parts.append(rad_wings)

    for fy in (5.65, 7.65):
        fan_ring = K.bevel_cylinder(
            f"rad_fan_{fy:.1f}",
            radius=0.76,
            depth=0.18,
            location=(0.0, fy, 4.58),
            sides=20,
            material=mat_iron,
            bevel_width=0.012,
        )
        fan_hub = K.bevel_cylinder(
            f"rad_hub_{fy:.1f}",
            radius=0.28,
            depth=0.22,
            location=(0.0, fy, 4.60),
            sides=12,
            material=mat_steel,
            bevel_width=0.008,
        )
        body_parts.extend([fan_ring, fan_hub])

    rear_lamp = K.bevel_box("rear_lamp", size=(0.30, 0.14, 0.24), location=(0.0, 9.30, 4.05), material=mat_lamp, bevel_width=0.01)
    body_parts.append(rear_lamp)

    # 5. Full-length side walkway tubular steel handrails & stanchions
    for sx in (-1.0, 1.0):
        rail = K.swept_tube(
            f"handrail_side_{int(sx)}",
            points=[
                (sx * 1.46, -4.85, 1.54),
                (sx * 1.46, -4.85, 2.56),
                (sx * 1.46, 9.55, 2.56),
                (sx * 1.46, 9.55, 1.54),
            ],
            radius=0.032,
            sides=8,
            material=mat_steel,
        )
        body_parts.append(rail)

        for st_y in (-3.2, -1.0, 1.2, 3.4, 5.6, 7.8):
            stanchion = K.bevel_cylinder(
                f"stanchion_{int(sx)}_{st_y:.1f}",
                radius=0.024,
                depth=1.02,
                location=(sx * 1.46, st_y, 2.04),
                sides=6,
                material=mat_steel,
                bevel_width=0.0,
            )
            body_parts.append(stanchion)

        front_rail = K.swept_tube(
            f"handrail_front_{int(sx)}",
            points=[
                (sx * 1.44, -9.75, 1.54),
                (sx * 1.44, -9.75, 2.48),
                (sx * 0.52, -9.75, 2.48),
                (sx * 0.52, -9.75, 1.54),
            ],
            radius=0.030,
            sides=6,
            material=mat_steel,
        )
        body_parts.append(front_rail)

    root = K.join_meshes(body_parts, name="loco_diesel_heavy", pivot_world=(0.0, 0.0, 0.0))

    # 6. Twin 3-Axle Heavy Cast-Iron HTCR Bogies
    bogie_f, _ = build_bogie_assembly(
        "bogie_front",
        center_y=-6.25,
        axle_offsets_y=(-1.68, 0.0, 1.68),
        wheel_start_idx=0,
        wheel_radius=0.53,
        wheel_sides=20,
        mat_iron=mat_iron,
        mat_steel=mat_steel,
    )
    bogie_r, _ = build_bogie_assembly(
        "bogie_rear",
        center_y=6.25,
        axle_offsets_y=(-1.68, 0.0, 1.68),
        wheel_start_idx=3,
        wheel_radius=0.53,
        wheel_sides=20,
        mat_iron=mat_iron,
        mat_steel=mat_steel,
    )
    K.parent_part(bogie_f, root, keep_world=True)
    K.parent_part(bogie_r, root, keep_world=True)

    # 7. Sockets
    K.add_socket("socket_coupler_front", location=(0.0, -10.75, COUPLER_Z), parent=root)
    K.add_socket("socket_coupler_rear", location=(0.0, 10.75, COUPLER_Z), parent=root)
    K.add_socket("socket_headlight", location=(0.0, -7.52, 4.36), parent=root)
    K.add_socket("socket_exhaust", location=(0.0, 0.95, 4.68), parent=root)

    return {
        "id": "loco_diesel_heavy",
        "lane": "locomotives",
        "root": root,
        "triBudget": 16000,
        "massKg": 188000,
        "collision": {"kind": "box", "halfExtents": [1.55, 2.34, 10.65], "center": [0.0, 2.34, 0.0]},
        "parts": [
            "bogie_front",
            "bogie_rear",
            "wheelset_0",
            "wheelset_1",
            "wheelset_2",
            "wheelset_3",
            "wheelset_4",
            "wheelset_5",
        ],
        "sockets": ["socket_coupler_front", "socket_coupler_rear", "socket_headlight", "socket_exhaust"],
    }


# ---------------------------------------------------------------------------
# 2. LOCOMOTIVE: loco_bullet_hsr (Swept Aerodynamic High-Speed Bullet Train)
# ---------------------------------------------------------------------------

def _hsr_cross_section(half_w: float, z_bot: float, z_top: float, waist_ratio: float = 0.42) -> List[Tuple[float, float]]:
    """Generates a smooth 16-point tumblehome aerodynamic HSR fuselage loop."""
    h = z_top - z_bot
    z_waist = z_bot + h * waist_ratio
    return [
        (-half_w * 0.70, z_bot),
        (-half_w * 0.90, z_bot + h * 0.12),
        (-half_w * 0.98, z_bot + h * 0.26),
        (-half_w, z_waist),
        (-half_w * 0.97, z_bot + h * 0.64),
        (-half_w * 0.88, z_bot + h * 0.82),
        (-half_w * 0.64, z_bot + h * 0.94),
        (-half_w * 0.25, z_top),
        (half_w * 0.25, z_top),
        (half_w * 0.64, z_bot + h * 0.94),
        (half_w * 0.88, z_bot + h * 0.82),
        (half_w * 0.97, z_bot + h * 0.64),
        (half_w, z_waist),
        (half_w * 0.98, z_bot + h * 0.26),
        (half_w * 0.90, z_bot + h * 0.12),
        (half_w * 0.70, z_bot),
    ]


def build_loco_bullet_hsr() -> Dict[str, Any]:
    K.reset_scene()
    mat_aero = load_mat("livery_bullet_white_cobalt")
    mat_glass = load_mat("cab_glass_dark")
    mat_chrome = load_mat("chrome_trim")
    mat_steel = load_mat("steel_brushed")
    mat_iron = load_mat("iron_cast_dark")
    mat_lamp = load_mat("headlamp_warm", emissive_factor=(1.0, 0.95, 0.85), emissive_strength=2.8)

    body_parts: List[bpy.types.Object] = []

    # 1. Multi-station swept duckbill aerodynamic nose cone -> tumblehome high-speed fuselage
    stations = [
        (-10.85, _hsr_cross_section(0.32, 0.98, 1.32, 0.45)),
        (-10.25, _hsr_cross_section(0.76, 0.82, 1.56, 0.42)),
        (-9.35, _hsr_cross_section(1.14, 0.68, 1.88, 0.40)),
        (-8.20, _hsr_cross_section(1.38, 0.58, 2.26, 0.38)),
        (-6.85, _hsr_cross_section(1.50, 0.54, 2.94, 0.38)),
        (-5.25, _hsr_cross_section(1.56, 0.52, 3.68, 0.40)),
        (-3.60, _hsr_cross_section(1.58, 0.52, 3.98, 0.40)),
        (10.15, _hsr_cross_section(1.58, 0.52, 3.98, 0.40)),
    ]
    fuselage = loft_cross_sections("hsr_fuselage", stations, mat_aero, livery_uv=True, uv_scale=0.20, roof_v=0.88)
    body_parts.append(fuselage)

    # 2. Flush wraparound dark-tinted cockpit canopy windshield
    canopy_stations = [
        (-8.05, _hsr_cross_section(1.06, 2.06, 2.30, 0.45)),
        (-6.85, _hsr_cross_section(1.24, 2.32, 3.00, 0.45)),
        (-5.40, _hsr_cross_section(1.20, 2.86, 3.72, 0.45)),
        (-4.55, _hsr_cross_section(0.95, 3.38, 3.86, 0.45)),
    ]
    canopy = loft_cross_sections("hsr_canopy", canopy_stations, mat_glass, livery_uv=False, uv_scale=0.5)
    body_parts.append(canopy)

    # Streamlined nose headlight pods & chrome aero nose splitter trim
    nose_trim = K.bevel_box("nose_chrome_lip", size=(0.94, 0.46, 0.08), location=(0.0, -10.55, 1.12), material=mat_chrome, bevel_width=0.012)
    body_parts.append(nose_trim)

    for sx in (-1.0, 1.0):
        lamp_bezel = K.bevel_box(
            f"hsr_lamp_bezel_{int(sx)}",
            size=(0.30, 0.92, 0.22),
            location=(sx * 0.92, -8.95, 1.62),
            rotation_deg=(14.0, 0.0, sx * -16.0),
            material=mat_chrome,
            bevel_width=0.015,
        )
        lamp_core = K.bevel_box(
            f"hsr_lamp_core_{int(sx)}",
            size=(0.22, 0.76, 0.15),
            location=(sx * 0.94, -9.02, 1.64),
            rotation_deg=(14.0, 0.0, sx * -16.0),
            material=mat_lamp,
            bevel_width=0.01,
        )
        body_parts.extend([lamp_bezel, lamp_core])

    # 3. Flush dark-tinted passenger window ribbons & sleek entry doors along both sides
    for sx in (-1.0, 1.0):
        ribbon = K.bevel_box(
            f"window_ribbon_{int(sx)}",
            size=(0.07, 11.40, 0.66),
            location=(sx * 1.535, 2.75, 2.66),
            rotation_deg=(0.0, sx * -4.0, 0.0),
            material=mat_glass,
            bevel_width=0.01,
        )
        door = K.bevel_box(
            f"hsr_door_{int(sx)}",
            size=(0.06, 0.98, 1.98),
            location=(sx * 1.545, 9.15, 2.02),
            material=mat_chrome,
            bevel_width=0.01,
        )
        door_win = K.bevel_box(
            f"hsr_door_win_{int(sx)}",
            size=(0.075, 0.56, 0.62),
            location=(sx * 1.55, 9.15, 2.64),
            material=mat_glass,
            bevel_width=0.008,
        )
        # Skirted bogie inspection shrouds
        for by in (-5.65, 6.45):
            shroud = K.bevel_box(
                f"bogie_skirt_{int(sx)}_{by:.1f}",
                size=(0.10, 3.25, 0.42),
                location=(sx * 1.38, by, 0.64),
                material=mat_iron,
                bevel_width=0.015,
            )
            body_parts.append(shroud)
        body_parts.extend([ribbon, door, door_win])

    # 4. Roof high-voltage aerodynamic insulator shroud + articulated Z-arm pantograph
    for sx in (-1.0, 1.0):
        wing = K.extrude_prism(
            f"panto_shroud_{int(sx)}",
            outline_xy=[(-0.10, 4.40), (0.10, 4.40), (0.14, 6.80), (0.08, 8.30), (-0.08, 8.30), (-0.14, 6.80)],
            height_z=0.44,
            location=(sx * 0.92, 0.0, 3.86),
            material=mat_aero,
            bevel_width=0.018,
        )
        project_livery_uvs(wing, roof_v=0.88)
        body_parts.append(wing)

    panto_base = K.bevel_box("panto_base", size=(1.32, 1.95, 0.16), location=(0.0, 6.35, 4.02), material=mat_iron, bevel_width=0.015)
    body_parts.append(panto_base)
    for ix in (-0.48, 0.48):
        for iy in (5.75, 6.95):
            ins = K.bevel_cylinder(
                f"panto_ins_{ix:.1f}_{iy:.1f}",
                radius=0.08,
                depth=0.22,
                location=(ix, iy, 4.18),
                sides=10,
                material=mat_chrome,
                bevel_width=0.006,
            )
            body_parts.append(ins)

    lower_arm = K.bevel_box(
        "panto_arm_lower",
        size=(0.08, 1.36, 0.07),
        location=(0.0, 6.20, 4.42),
        rotation_deg=(-17.0, 0.0, 0.0),
        material=mat_steel,
        bevel_width=0.008,
        segments=1,
    )
    upper_arm = K.bevel_box(
        "panto_arm_upper",
        size=(0.07, 1.06, 0.06),
        location=(0.0, 6.06, 4.78),
        rotation_deg=(18.0, 0.0, 0.0),
        material=mat_steel,
        bevel_width=0.008,
        segments=1,
    )
    collector_bow = K.bevel_box(
        "panto_bow",
        size=(1.56, 0.14, 0.06),
        location=(0.0, 6.55, 4.95),
        material=mat_chrome,
        bevel_width=0.008,
        segments=1,
    )
    body_parts.extend([lower_arm, upper_arm, collector_bow])

    # Rear aerodynamic gangway diaphragm & couplers
    gangway = K.bevel_box("rear_gangway", size=(2.62, 0.44, 3.12), location=(0.0, 10.34, 2.20), material=mat_iron, bevel_width=0.03)
    front_nose_cpl = K.bevel_box("front_auto_cpl", size=(0.36, 0.36, 0.24), location=(0.0, -10.82, 0.88), material=mat_iron, bevel_width=0.018)
    body_parts.extend([gangway, front_nose_cpl])
    body_parts.extend(add_knuckle_coupler("hsr_cpl_r", 10.76, False, mat_iron))

    root = K.join_meshes(body_parts, name="loco_bullet_hsr", pivot_world=(0.0, 0.0, 0.0))

    # 5. Twin High-Speed Skirted 2-Axle Bogies
    bogie_f, _ = build_bogie_assembly(
        "bogie_front",
        center_y=-5.65,
        axle_offsets_y=(-1.25, 1.25),
        wheel_start_idx=0,
        wheel_radius=0.46,
        wheel_sides=20,
        skirted_hsr=True,
        mat_iron=mat_iron,
        mat_steel=mat_steel,
    )
    bogie_r, _ = build_bogie_assembly(
        "bogie_rear",
        center_y=6.45,
        axle_offsets_y=(-1.25, 1.25),
        wheel_start_idx=2,
        wheel_radius=0.46,
        wheel_sides=20,
        skirted_hsr=True,
        mat_iron=mat_iron,
        mat_steel=mat_steel,
    )
    K.parent_part(bogie_f, root, keep_world=True)
    K.parent_part(bogie_r, root, keep_world=True)

    K.add_socket("socket_coupler_front", location=(0.0, -10.92, COUPLER_Z), parent=root)
    K.add_socket("socket_coupler_rear", location=(0.0, 10.82, COUPLER_Z), parent=root)
    K.add_socket("socket_headlight", location=(0.0, -9.15, 1.68), parent=root)
    K.add_socket("socket_exhaust", location=(0.0, 2.40, 4.02), parent=root)

    return {
        "id": "loco_bullet_hsr",
        "lane": "locomotives",
        "root": root,
        "triBudget": 15000,
        "massKg": 74000,
        "collision": {"kind": "box", "halfExtents": [1.58, 2.15, 10.85], "center": [0.0, 2.15, 0.0]},
        "parts": ["bogie_front", "bogie_rear", "wheelset_0", "wheelset_1", "wheelset_2", "wheelset_3"],
        "sockets": ["socket_coupler_front", "socket_coupler_rear", "socket_headlight", "socket_exhaust"],
    }


# ---------------------------------------------------------------------------
# 3. LOCOMOTIVE: loco_steam_express (Classic 4-8-4 Northern Steam Locomotive)
# ---------------------------------------------------------------------------

def build_loco_steam_express() -> Dict[str, Any]:
    K.reset_scene()
    mat_black = load_mat("steam_enamel_black")
    mat_iron = load_mat("iron_cast_dark")
    mat_steel = load_mat("steel_brushed")
    mat_brass = load_mat("brass_polished")
    mat_red_trim = load_mat("livery_boxcar_oxide", mat_name="steam_crimson_trim", base_color_factor=(1.2, 0.65, 0.65, 1.0))
    mat_glass = load_mat("cab_glass_dark")
    mat_lamp = load_mat("headlamp_warm", emissive_factor=(1.0, 0.90, 0.66), emissive_strength=3.0)
    mat_firebox = load_mat("firebox_glow", emissive_factor=(1.0, 0.45, 0.10), emissive_strength=3.2)

    body_parts: List[bpy.types.Object] = []

    # 1. Heavy Bar Frame, Slatted Cowcatcher Pilot & Front Deck
    frame_spine = K.bevel_box("bar_frame", size=(1.18, 17.60, 0.56), location=(0.0, -0.35, 1.12), material=mat_iron, bevel_width=0.02)
    pilot_beam = K.bevel_box("pilot_beam", size=(2.92, 0.46, 0.42), location=(0.0, -8.95, 1.04), material=mat_red_trim, bevel_width=0.02)
    front_deck = K.bevel_box("front_deck", size=(2.78, 1.85, 0.14), location=(0.0, -8.10, 1.32), material=mat_iron, bevel_width=0.015)
    body_parts.extend([frame_spine, pilot_beam, front_deck])

    # Slatted V-cowcatcher pilot
    cow_base = K.extrude_prism(
        "cow_base",
        outline_xy=[(-1.32, -8.95), (1.32, -8.95), (0.0, -10.18)],
        height_z=0.10,
        location=(0.0, 0.0, 0.16),
        material=mat_iron,
        bevel_width=0.012,
    )
    body_parts.append(cow_base)
    for slat_i in range(-3, 4):
        frac = abs(slat_i) / 3.5
        x_b = slat_i * 0.34
        y_b = -10.08 + frac * 1.08
        slat = K.swept_tube(
            f"cow_slat_{slat_i}",
            points=[(x_b, y_b, 0.22), (x_b * 0.85, -8.98, 0.92)],
            radius=0.032,
            sides=6,
            material=mat_iron,
        )
        body_parts.append(slat)

    body_parts.extend(add_knuckle_coupler("stm_cpl_f", -10.05, True, mat_iron))
    body_parts.extend(add_knuckle_coupler("stm_cpl_r", 9.52, False, mat_iron))

    # 2. Riveted Cylindrical Boiler, Extended Smokebox, Brass Bands, Stack, Domes & Bell
    smokebox = K.bevel_cylinder(
        "smokebox",
        radius=1.03,
        depth=3.15,
        location=(0.0, -6.35, 2.86),
        rotation_deg=(90.0, 0.0, 0.0),
        sides=20,
        material=mat_iron,
        bevel_width=0.02,
        segments=1,
    )
    boiler = K.bevel_cylinder(
        "main_boiler",
        radius=1.12,
        radius_top=1.04,
        depth=8.20,
        location=(0.0, -0.75, 2.90),
        rotation_deg=(90.0, 0.0, 0.0),
        sides=20,
        material=mat_black,
        bevel_width=0.02,
        segments=1,
    )
    firebox_wrap = K.bevel_box(
        "firebox_wrapper",
        size=(2.36, 2.95, 2.30),
        location=(0.0, 4.45, 2.78),
        material=mat_black,
        bevel_width=0.08,
        segments=1,
    )
    body_parts.extend([smokebox, boiler, firebox_wrap])

    # Convex dogged smokebox door + central brass headlamp on bracket
    sb_door = K.lathe_profile(
        "smokebox_door",
        profile_rz=[(0.96, 0.0), (0.86, 0.12), (0.52, 0.24), (0.04, 0.29)],
        sides=16,
        location=(0.0, -7.92, 2.86),
        rotation_deg=(90.0, 0.0, 0.0),
        material=mat_iron,
    )
    lamp_bracket = K.bevel_box("lamp_shelf", size=(0.56, 0.44, 0.10), location=(0.0, -8.18, 3.08), material=mat_iron, bevel_width=0.012, segments=1)
    lamp_housing = K.bevel_cylinder(
        "brass_headlamp",
        radius=0.25,
        depth=0.44,
        location=(0.0, -8.24, 3.36),
        rotation_deg=(90.0, 0.0, 0.0),
        sides=14,
        material=mat_brass,
        bevel_width=0.015,
        segments=1,
    )
    lamp_lens = K.bevel_cylinder(
        "brass_headlamp_lens",
        radius=0.20,
        depth=0.06,
        location=(0.0, -8.46, 3.36),
        rotation_deg=(90.0, 0.0, 0.0),
        sides=12,
        material=mat_lamp,
        bevel_width=0.0,
    )
    body_parts.extend([sb_door, lamp_bracket, lamp_housing, lamp_lens])

    # Polished brass boiler bands
    for by, brad in ((-4.65, 1.055), (-2.85, 1.08), (-1.05, 1.10), (0.75, 1.115), (2.55, 1.13)):
        band = K.bevel_cylinder(
            f"brass_band_{by:.1f}",
            radius=brad,
            depth=0.08,
            location=(0.0, by, 2.90),
            rotation_deg=(90.0, 0.0, 0.0),
            sides=20,
            material=mat_brass,
            bevel_width=0.0,
        )
        body_parts.append(band)

    # Flared smokestack, feedwater drum, sand dome, steam dome, brass bell & whistle
    stack = K.lathe_profile(
        "smokestack",
        profile_rz=[(0.36, 0.0), (0.28, 0.24), (0.26, 0.72), (0.35, 0.88), (0.20, 0.84)],
        sides=16,
        location=(0.0, -6.55, 3.80),
        material=mat_iron,
    )
    fwh_drum = K.bevel_cylinder(
        "feedwater_heater",
        radius=0.22,
        depth=1.42,
        location=(0.0, -7.48, 3.88),
        rotation_deg=(0.0, 90.0, 0.0),
        sides=12,
        material=mat_iron,
        bevel_width=0.0,
    )
    body_parts.extend([stack, fwh_drum])

    for d_name, dy, dr in (("sand_dome", -3.20, 0.48), ("steam_dome", -0.45, 0.52)):
        dome = K.lathe_profile(
            d_name,
            profile_rz=[(dr * 1.08, 0.0), (dr, 0.14), (dr * 0.96, 0.44), (dr * 0.68, 0.62), (0.04, 0.68)],
            sides=16,
            location=(0.0, dy, 3.92),
            material=mat_black,
        )
        body_parts.append(dome)

    # Brass bell + yoke + steam whistle
    bell = K.lathe_profile(
        "brass_bell",
        profile_rz=[(0.22, 0.0), (0.16, 0.10), (0.12, 0.24), (0.05, 0.30)],
        sides=12,
        location=(0.0, -4.65, 4.08),
        material=mat_brass,
    )
    bell_yoke = K.swept_tube(
        "bell_yoke",
        points=[(-0.24, -4.65, 3.92), (-0.24, -4.65, 4.44), (0.24, -4.65, 4.44), (0.24, -4.65, 3.92)],
        radius=0.025,
        sides=6,
        material=mat_iron,
    )
    whistle = K.bevel_cylinder(
        "brass_whistle",
        radius=0.07,
        depth=0.36,
        location=(0.28, 1.65, 4.16),
        sides=8,
        material=mat_brass,
        bevel_width=0.0,
    )
    body_parts.extend([bell, bell_yoke, whistle])

    # 3. Side Running Boards, Twin Steam Cylinders, Valve Chests & Gleaming Steel Drive Rods
    for sx in (-1.0, 1.0):
        run_board = K.bevel_box(
            f"run_board_{int(sx)}",
            size=(0.42, 12.60, 0.09),
            location=(sx * 1.32, -0.95, 2.22),
            material=mat_red_trim,
            bevel_width=0.01,
            segments=1,
        )
        boiler_rail = K.swept_tube(
            f"boiler_handrail_{int(sx)}",
            points=[(sx * 1.14, -7.45, 3.22), (sx * 1.18, 5.45, 3.26)],
            radius=0.026,
            sides=6,
            material=mat_brass,
        )
        # Main steam drive cylinder + upper piston valve chest
        main_cyl = K.bevel_cylinder(
            f"steam_cyl_{int(sx)}",
            radius=0.44,
            depth=1.55,
            location=(sx * 1.16, -6.35, 0.96),
            rotation_deg=(90.0, 0.0, 0.0),
            sides=16,
            material=mat_black,
            bevel_width=0.02,
            segments=1,
        )
        cyl_cap = K.bevel_cylinder(
            f"cyl_brass_cap_{int(sx)}",
            radius=0.41,
            depth=0.08,
            location=(sx * 1.16, -7.14, 0.96),
            rotation_deg=(90.0, 0.0, 0.0),
            sides=14,
            material=mat_brass,
            bevel_width=0.0,
        )
        valve_cyl = K.bevel_cylinder(
            f"valve_chest_{int(sx)}",
            radius=0.25,
            depth=1.42,
            location=(sx * 1.14, -6.35, 1.54),
            rotation_deg=(90.0, 0.0, 0.0),
            sides=12,
            material=mat_black,
            bevel_width=0.0,
        )
        # Gleaming steel crosshead guides, main connecting rod & coupling side rod
        guide_bar = K.bevel_box(
            f"crosshead_guide_{int(sx)}",
            size=(0.08, 2.35, 0.22),
            location=(sx * 1.08, -4.55, 1.02),
            material=mat_steel,
            bevel_width=0.01,
            segments=1,
        )
        side_rod = K.bevel_box(
            f"coupling_rod_{int(sx)}",
            size=(0.06, 6.65, 0.14),
            location=(sx * 0.89, -0.80, 0.64),
            material=mat_steel,
            bevel_width=0.01,
            segments=1,
        )
        main_rod = K.swept_tube(
            f"main_drive_rod_{int(sx)}",
            points=[(sx * 1.06, -4.65, 0.96), (sx * 0.95, -1.85, 0.64)],
            radius=0.055,
            sides=6,
            material=mat_steel,
        )
        valve_rod = K.swept_tube(
            f"valve_gear_{int(sx)}",
            points=[(sx * 1.12, -5.60, 1.54), (sx * 1.04, -1.85, 1.12)],
            radius=0.032,
            sides=6,
            material=mat_steel,
        )
        body_parts.extend([run_board, boiler_rail, main_cyl, cyl_cap, valve_cyl, guide_bar, side_rod, main_rod, valve_rod])

    # 4. Classic Riveted Engineer's Cab & Glowing Firebox Recess
    cab_stations = [
        (5.65, [(-1.54, 1.52), (-1.54, 4.18), (-1.12, 4.62), (1.12, 4.62), (1.54, 4.18), (1.54, 1.52)]),
        (9.05, [(-1.54, 1.52), (-1.54, 4.18), (-1.12, 4.62), (1.12, 4.62), (1.54, 4.18), (1.54, 1.52)]),
    ]
    cab_shell = loft_cross_sections("steam_cab", cab_stations, mat_black, livery_uv=False, uv_scale=0.5)
    cab_roof_overhang = K.bevel_box("cab_roof_lip", size=(2.96, 3.92, 0.12), location=(0.0, 7.45, 4.64), material=mat_red_trim, bevel_width=0.02, segments=1)
    cab_floor = K.bevel_box("cab_deck", size=(3.02, 3.55, 0.22), location=(0.0, 7.38, 1.44), material=mat_iron, bevel_width=0.015, segments=1)
    body_parts.extend([cab_shell, cab_roof_overhang, cab_floor])

    for sx in (-1.0, 1.0):
        cab_win = K.bevel_box(
            f"steam_cab_win_{int(sx)}",
            size=(0.08, 1.55, 0.88),
            location=(sx * 1.52, 7.25, 3.52),
            material=mat_glass,
            bevel_width=0.01,
            segments=1,
        )
        num_plate = K.bevel_box(
            f"cab_plate_{int(sx)}",
            size=(0.06, 1.15, 0.44),
            location=(sx * 1.53, 7.25, 2.48),
            material=mat_red_trim,
            bevel_width=0.008,
            segments=1,
        )
        body_parts.extend([cab_win, num_plate])

    # Recessed glowing firebox backhead visible inside rear cab portal
    firebox_frame = K.bevel_box("firebox_backhead", size=(1.68, 0.36, 1.56), location=(0.0, 8.95, 2.38), material=mat_iron, bevel_width=0.02, segments=1)
    firebox_core = K.bevel_box("firebox_ember_core", size=(1.12, 0.18, 0.92), location=(0.0, 9.10, 2.32), material=mat_firebox, bevel_width=0.02, segments=1)
    body_parts.extend([firebox_frame, firebox_core])

    root = K.join_meshes(body_parts, name="loco_steam_express", pivot_world=(0.0, 0.0, 0.0))

    # 5. 4-8-4 Northern Wheel Arrangement:
    #    bogie_front (2 pilot axles: wheelset_0, wheelset_1)
    #    4 large 1.92 m coupled driving wheelsets (wheelset_2, wheelset_3, wheelset_4, wheelset_5)
    #    bogie_rear (2 trailing firebox axles: wheelset_6, wheelset_7)
    bogie_f, _ = build_bogie_assembly(
        "bogie_front",
        center_y=-7.30,
        axle_offsets_y=(-0.78, 0.78),
        wheel_start_idx=0,
        wheel_radius=0.43,
        wheel_sides=16,
        mat_iron=mat_iron,
        mat_steel=mat_steel,
    )
    K.parent_part(bogie_f, root, keep_world=True)

    driver_ys = (-3.95, -1.85, 0.25, 2.35)
    for idx, dy in enumerate(driver_ys):
        drv = build_flanged_wheelset(
            name=f"wheelset_{2 + idx}",
            y_pos=dy,
            flange_radius=0.96,
            sides=20,
            mat_steel=mat_steel,
            mat_iron=mat_iron,
            with_steam_counterweight=True,
            crank_angle_deg=-90.0,
        )
        K.parent_part(drv, root, keep_world=True)

    bogie_r, _ = build_bogie_assembly(
        "bogie_rear",
        center_y=6.45,
        axle_offsets_y=(-0.88, 0.88),
        wheel_start_idx=6,
        wheel_radius=0.50,
        wheel_sides=16,
        mat_iron=mat_iron,
        mat_steel=mat_steel,
    )
    K.parent_part(bogie_r, root, keep_world=True)

    K.add_socket("socket_coupler_front", location=(0.0, -10.12, COUPLER_Z), parent=root)
    K.add_socket("socket_coupler_rear", location=(0.0, 9.58, COUPLER_Z), parent=root)
    K.add_socket("socket_headlight", location=(0.0, -8.50, 3.36), parent=root)
    K.add_socket("socket_exhaust", location=(0.0, -6.55, 4.72), parent=root)

    return {
        "id": "loco_steam_express",
        "lane": "locomotives",
        "root": root,
        "triBudget": 16000,
        "massKg": 215000,
        "collision": {"kind": "box", "halfExtents": [1.56, 2.36, 9.85], "center": [0.0, 2.36, 0.0]},
        "parts": [
            "bogie_front",
            "bogie_rear",
            "wheelset_0",
            "wheelset_1",
            "wheelset_2",
            "wheelset_3",
            "wheelset_4",
            "wheelset_5",
            "wheelset_6",
            "wheelset_7",
        ],
        "sockets": ["socket_coupler_front", "socket_coupler_rear", "socket_headlight", "socket_exhaust"],
    }


# ---------------------------------------------------------------------------
# 4. ROLLING STOCK: car_steam_tender
# ---------------------------------------------------------------------------

def build_car_steam_tender() -> Dict[str, Any]:
    K.reset_scene()
    mat_black = load_mat("steam_enamel_black")
    mat_iron = load_mat("iron_cast_dark")
    mat_steel = load_mat("steel_brushed")
    mat_red = load_mat("livery_boxcar_oxide", mat_name="tender_red_trim")
    mat_lamp = load_mat("headlamp_warm", emissive_factor=(1.0, 0.88, 0.62), emissive_strength=2.2)

    parts: List[bpy.types.Object] = []
    sill = K.bevel_box("tender_sill", size=(3.04, 12.60, 0.34), location=(0.0, 0.0, 1.24), material=mat_iron, bevel_width=0.025)
    cistern = K.bevel_box("water_cistern", size=(3.02, 12.20, 2.36), location=(0.0, 0.0, 2.58), material=mat_black, bevel_width=0.04)
    flare_lip = K.bevel_box("cistern_rim", size=(3.12, 12.32, 0.14), location=(0.0, 0.0, 3.80), material=mat_red, bevel_width=0.02)
    red_belt = K.bevel_box("tender_belt", size=(3.05, 12.22, 0.24), location=(0.0, 0.0, 2.25), material=mat_red, bevel_width=0.012)
    parts.extend([sill, cistern, flare_lip, red_belt])

    # Sloped coal bunker + heaped anthracite coal mound
    bunker_walls = K.bevel_box("coal_bunker", size=(2.58, 6.40, 0.56), location=(0.0, -2.55, 4.02), material=mat_black, bevel_width=0.02)
    coal_heap = K.extrude_prism(
        "coal_mound",
        outline_xy=[(-1.12, -5.45), (1.12, -5.45), (1.02, 0.35), (-1.02, 0.35)],
        height_z=0.52,
        location=(0.0, 0.0, 4.04),
        material=mat_iron,
        bevel_width=0.14,
    )
    water_hatch = K.bevel_cylinder("water_hatch", radius=0.46, depth=0.26, location=(0.0, 4.45, 3.94), sides=16, material=mat_iron, bevel_width=0.015)
    rear_lamp = K.bevel_cylinder(
        "tender_lamp",
        radius=0.16,
        depth=0.22,
        location=(0.0, 6.18, 3.55),
        rotation_deg=(90.0, 0.0, 0.0),
        sides=14,
        material=mat_lamp,
        bevel_width=0.01,
    )
    ladder = K.swept_tube(
        "tender_ladder",
        points=[(-0.34, 6.22, 1.35), (-0.34, 6.22, 4.02), (0.34, 6.22, 4.02), (0.34, 6.22, 1.35)],
        radius=0.028,
        sides=8,
        material=mat_steel,
    )
    parts.extend([bunker_walls, coal_heap, water_hatch, rear_lamp, ladder])
    parts.extend(add_knuckle_coupler("tnd_cpl_f", -6.72, True, mat_iron))
    parts.extend(add_knuckle_coupler("tnd_cpl_r", 6.72, False, mat_iron))

    root = K.join_meshes(parts, name="car_steam_tender", pivot_world=(0.0, 0.0, 0.0))

    bogie_f, _ = build_bogie_assembly("bogie_front", -3.65, (-1.05, 1.05), 0, wheel_radius=0.48, wheel_sides=20, mat_iron=mat_iron, mat_steel=mat_steel)
    bogie_r, _ = build_bogie_assembly("bogie_rear", 3.65, (-1.05, 1.05), 2, wheel_radius=0.48, wheel_sides=20, mat_iron=mat_iron, mat_steel=mat_steel)
    K.parent_part(bogie_f, root, keep_world=True)
    K.parent_part(bogie_r, root, keep_world=True)

    K.add_socket("socket_coupler_front", location=(0.0, -6.78, COUPLER_Z), parent=root)
    K.add_socket("socket_coupler_rear", location=(0.0, 6.78, COUPLER_Z), parent=root)

    return {
        "id": "car_steam_tender",
        "lane": "rolling_stock",
        "root": root,
        "triBudget": 8500,
        "massKg": 96000,
        "collision": {"kind": "box", "halfExtents": [1.54, 2.15, 6.70], "center": [0.0, 2.15, 0.0]},
        "parts": ["bogie_front", "bogie_rear", "wheelset_0", "wheelset_1", "wheelset_2", "wheelset_3"],
        "sockets": ["socket_coupler_front", "socket_coupler_rear"],
    }


# ---------------------------------------------------------------------------
# 5. ROLLING STOCK: car_bullet_coach
# ---------------------------------------------------------------------------

def build_car_bullet_coach() -> Dict[str, Any]:
    K.reset_scene()
    mat_aero = load_mat("livery_bullet_white_cobalt")
    mat_glass = load_mat("cab_glass_dark")
    mat_chrome = load_mat("chrome_trim")
    mat_steel = load_mat("steel_brushed")
    mat_iron = load_mat("iron_cast_dark")

    parts: List[bpy.types.Object] = []
    stations = [
        (-9.35, _hsr_cross_section(1.58, 0.52, 3.98, 0.40)),
        (9.35, _hsr_cross_section(1.58, 0.52, 3.98, 0.40)),
    ]
    body = loft_cross_sections("coach_fuselage", stations, mat_aero, livery_uv=True, uv_scale=0.20, roof_v=0.88)
    parts.append(body)

    for sx in (-1.0, 1.0):
        ribbon = K.bevel_box(
            f"coach_windows_{int(sx)}",
            size=(0.07, 14.20, 0.66),
            location=(sx * 1.535, 0.0, 2.66),
            rotation_deg=(0.0, sx * -4.0, 0.0),
            material=mat_glass,
            bevel_width=0.01,
        )
        parts.append(ribbon)
        for dy in (-8.10, 8.10):
            door = K.bevel_box(
                f"coach_door_{int(sx)}_{dy:.1f}",
                size=(0.06, 0.96, 1.98),
                location=(sx * 1.545, dy, 2.02),
                material=mat_chrome,
                bevel_width=0.01,
            )
            dwin = K.bevel_box(
                f"coach_dwin_{int(sx)}_{dy:.1f}",
                size=(0.075, 0.52, 0.62),
                location=(sx * 1.55, dy, 2.64),
                material=mat_glass,
                bevel_width=0.008,
            )
            parts.extend([door, dwin])
        for by in (-6.10, 6.10):
            shroud = K.bevel_box(
                f"coach_skirt_{int(sx)}_{by:.1f}",
                size=(0.10, 3.20, 0.42),
                location=(sx * 1.38, by, 0.64),
                material=mat_iron,
                bevel_width=0.015,
            )
            parts.append(shroud)

    hvac = K.bevel_box("coach_hvac", size=(1.68, 4.20, 0.22), location=(0.0, 0.0, 4.02), material=mat_steel, bevel_width=0.02)
    parts.append(hvac)

    for sy in (-1.0, 1.0):
        diaphragm = K.bevel_box(
            f"gangway_{int(sy)}",
            size=(2.62, 0.38, 3.10),
            location=(0.0, sy * 9.52, 2.20),
            material=mat_iron,
            bevel_width=0.03,
        )
        parts.append(diaphragm)

    parts.extend(add_knuckle_coupler("coach_cpl_f", -9.90, True, mat_iron))
    parts.extend(add_knuckle_coupler("coach_cpl_r", 9.90, False, mat_iron))

    root = K.join_meshes(parts, name="car_bullet_coach", pivot_world=(0.0, 0.0, 0.0))

    bogie_f, _ = build_bogie_assembly("bogie_front", -6.10, (-1.25, 1.25), 0, wheel_radius=0.46, wheel_sides=16, skirted_hsr=True, mat_iron=mat_iron, mat_steel=mat_steel)
    bogie_r, _ = build_bogie_assembly("bogie_rear", 6.10, (-1.25, 1.25), 2, wheel_radius=0.46, wheel_sides=16, skirted_hsr=True, mat_iron=mat_iron, mat_steel=mat_steel)
    K.parent_part(bogie_f, root, keep_world=True)
    K.parent_part(bogie_r, root, keep_world=True)

    K.add_socket("socket_coupler_front", location=(0.0, -9.96, COUPLER_Z), parent=root)
    K.add_socket("socket_coupler_rear", location=(0.0, 9.96, COUPLER_Z), parent=root)

    return {
        "id": "car_bullet_coach",
        "lane": "rolling_stock",
        "root": root,
        "triBudget": 8500,
        "massKg": 52000,
        "collision": {"kind": "box", "halfExtents": [1.58, 2.05, 9.90], "center": [0.0, 2.05, 0.0]},
        "parts": ["bogie_front", "bogie_rear", "wheelset_0", "wheelset_1", "wheelset_2", "wheelset_3"],
        "sockets": ["socket_coupler_front", "socket_coupler_rear"],
    }


# ---------------------------------------------------------------------------
# 6. ROLLING STOCK: car_boxcar_freight
# ---------------------------------------------------------------------------

def build_car_boxcar_freight() -> Dict[str, Any]:
    K.reset_scene()
    mat_oxide = load_mat("livery_boxcar_oxide")
    mat_steel = load_mat("steel_brushed")
    mat_iron = load_mat("iron_cast_dark")

    parts: List[bpy.types.Object] = []
    underframe = K.bevel_box("box_sill", size=(2.94, 15.80, 0.30), location=(0.0, 0.0, 1.18), material=mat_iron, bevel_width=0.02)
    car_shell = K.bevel_box("box_body", size=(2.98, 15.60, 2.98), location=(0.0, 0.0, 2.80), material=mat_oxide, bevel_width=0.025)
    peaked_roof = K.extrude_prism(
        "box_roof",
        outline_xy=[(-1.52, -7.84), (1.52, -7.84), (1.52, 7.84), (-1.52, 7.84)],
        height_z=0.18,
        location=(0.0, 0.0, 4.28),
        material=mat_steel,
        bevel_width=0.02,
    )
    roofwalk = K.bevel_box("roofwalk", size=(0.62, 16.05, 0.07), location=(0.0, 0.0, 4.50), material=mat_steel, bevel_width=0.01)
    parts.extend([underframe, car_shell, peaked_roof, roofwalk])

    # Exterior vertical stiffening posts + central sliding freight doors & guide tracks
    for sx in (-1.0, 1.0):
        for py in (-6.8, -5.1, -3.4, 3.4, 5.1, 6.8):
            post = K.bevel_box(
                f"box_post_{int(sx)}_{py:.1f}",
                size=(0.09, 0.16, 2.94),
                location=(sx * 1.51, py, 2.80),
                material=mat_oxide,
                bevel_width=0.01,
                segments=1,
            )
            parts.append(post)

        door = K.bevel_box(
            f"sliding_door_{int(sx)}",
            size=(0.12, 3.10, 2.74),
            location=(sx * 1.54, 0.0, 2.76),
            material=mat_oxide,
            bevel_width=0.018,
            segments=1,
        )
        track_top = K.bevel_box(
            f"door_track_top_{int(sx)}",
            size=(0.14, 6.40, 0.09),
            location=(sx * 1.55, 1.45, 4.18),
            material=mat_steel,
            bevel_width=0.01,
            segments=1,
        )
        track_bot = K.bevel_box(
            f"door_track_bot_{int(sx)}",
            size=(0.14, 6.40, 0.09),
            location=(sx * 1.55, 1.45, 1.36),
            material=mat_steel,
            bevel_width=0.01,
            segments=1,
        )
        parts.extend([door, track_top, track_bot])

    # End brake wheel & ladder
    brake_wheel = K.bevel_cylinder(
        "brake_wheel",
        radius=0.28,
        depth=0.07,
        location=(0.68, 7.90, 3.72),
        rotation_deg=(90.0, 0.0, 0.0),
        sides=12,
        material=mat_iron,
        bevel_width=0.0,
    )
    end_ladder = K.swept_tube(
        "box_ladder",
        points=[(-1.12, 7.88, 1.32), (-1.12, 7.88, 4.46), (-0.64, 7.88, 4.46), (-0.64, 7.88, 1.32)],
        radius=0.025,
        sides=6,
        material=mat_steel,
    )
    parts.extend([brake_wheel, end_ladder])
    parts.extend(add_knuckle_coupler("box_cpl_f", -8.32, True, mat_iron))
    parts.extend(add_knuckle_coupler("box_cpl_r", 8.32, False, mat_iron))

    root = K.join_meshes(parts, name="car_boxcar_freight", pivot_world=(0.0, 0.0, 0.0))

    bogie_f, _ = build_bogie_assembly("bogie_front", -5.45, (-0.92, 0.92), 0, wheel_radius=0.46, wheel_sides=16, mat_iron=mat_iron, mat_steel=mat_steel)
    bogie_r, _ = build_bogie_assembly("bogie_rear", 5.45, (-0.92, 0.92), 2, wheel_radius=0.46, wheel_sides=16, mat_iron=mat_iron, mat_steel=mat_steel)
    K.parent_part(bogie_f, root, keep_world=True)
    K.parent_part(bogie_r, root, keep_world=True)

    K.add_socket("socket_coupler_front", location=(0.0, -8.38, COUPLER_Z), parent=root)
    K.add_socket("socket_coupler_rear", location=(0.0, 8.38, COUPLER_Z), parent=root)

    return {
        "id": "car_boxcar_freight",
        "lane": "rolling_stock",
        "root": root,
        "triBudget": 8500,
        "massKg": 82000,
        "collision": {"kind": "box", "halfExtents": [1.56, 2.26, 8.30], "center": [0.0, 2.26, 0.0]},
        "parts": ["bogie_front", "bogie_rear", "wheelset_0", "wheelset_1", "wheelset_2", "wheelset_3"],
        "sockets": ["socket_coupler_front", "socket_coupler_rear"],
    }


# ---------------------------------------------------------------------------
# 7. ROLLING STOCK: car_tanker_fuel (Explosive Pressurized Chemical/Fuel Tanker)
# ---------------------------------------------------------------------------

def build_car_tanker_fuel() -> Dict[str, Any]:
    K.reset_scene()
    mat_tank = load_mat("livery_tanker_hazard")
    mat_iron = load_mat("iron_cast_dark")
    mat_steel = load_mat("steel_brushed")

    parts: List[bpy.types.Object] = []

    # Center sill spine & bolster cradles
    spine = K.bevel_box("tank_spine", size=(0.88, 15.60, 0.34), location=(0.0, 0.0, 1.14), material=mat_iron, bevel_width=0.02)
    parts.append(spine)

    for sy in (-5.20, 5.20):
        deck = K.bevel_box(f"tank_deck_{sy:.1f}", size=(2.78, 2.10, 0.14), location=(0.0, sy, 1.28), material=mat_iron, bevel_width=0.015)
        saddle = K.extrude_prism(
            f"tank_saddle_{sy:.1f}",
            outline_xy=[(-1.38, sy - 0.42), (1.38, sy - 0.42), (1.38, sy + 0.42), (-1.38, sy + 0.42)],
            height_z=0.78,
            location=(0.0, 0.0, 1.32),
            material=mat_iron,
            bevel_width=0.02,
        )
        parts.extend([deck, saddle])

    # Lathed pressurized horizontal steel cylinder with ellipsoidal dished end domes
    tank_r = 1.44
    half_cyl = 6.10
    tank_prof = [
        (0.05, -half_cyl - 0.92),
        (0.72, -half_cyl - 0.80),
        (1.16, -half_cyl - 0.52),
        (1.38, -half_cyl - 0.22),
        (tank_r, -half_cyl),
        (tank_r, half_cyl),
        (1.38, half_cyl + 0.22),
        (1.16, half_cyl + 0.52),
        (0.72, half_cyl + 0.80),
        (0.05, half_cyl + 0.92),
    ]
    barrel = K.lathe_profile(
        "tank_barrel",
        profile_rz=tank_prof,
        sides=24,
        location=(0.0, 0.0, 2.74),
        rotation_deg=(90.0, 0.0, 0.0),
        material=mat_tank,
        uv_scale=0.065,
    )
    # Remap barrel UVs around center v=0.5 so central red/yellow hazmat band wraps the tank waist
    me = barrel.data
    uv_layer = me.uv_layers.active
    for poly in me.polygons:
        for li in poly.loop_indices:
            co = me.vertices[me.loops[li].vertex_index].co
            ang = math.atan2(co.y, co.x)
            if ang < 0:
                ang += math.tau
            uv_layer.data[li].uv = (ang / math.tau, 0.50 + co.z / 16.0)
    parts.append(barrel)

    # Top valve dome, catwalk grating & twin side ladders
    dome = K.bevel_cylinder("valve_dome", radius=0.56, depth=0.52, location=(0.0, 0.0, 4.26), sides=14, material=mat_iron, bevel_width=0.02, segments=1)
    catwalk = K.bevel_box("tank_catwalk", size=(1.56, 2.65, 0.07), location=(0.0, 0.0, 4.24), material=mat_steel, bevel_width=0.01, segments=1)
    top_rail = K.swept_tube(
        "tank_top_rail",
        points=[
            (-0.76, -1.28, 4.26),
            (-0.76, -1.28, 4.74),
            (-0.76, 1.28, 4.74),
            (0.76, 1.28, 4.74),
            (0.76, -1.28, 4.74),
            (0.76, -1.28, 4.26),
        ],
        radius=0.026,
        sides=6,
        material=mat_steel,
    )
    parts.extend([dome, catwalk, top_rail])

    for sx in (-1.0, 1.0):
        ladder = K.swept_tube(
            f"tank_ladder_{int(sx)}",
            points=[
                (sx * 1.18, -0.26, 1.25),
                (sx * 1.52, -0.26, 2.74),
                (sx * 0.80, -0.26, 4.26),
                (sx * 0.80, 0.26, 4.26),
                (sx * 1.52, 0.26, 2.74),
                (sx * 1.18, 0.26, 1.25),
            ],
            radius=0.026,
            sides=6,
            material=mat_steel,
        )
        parts.append(ladder)

    parts.extend(add_knuckle_coupler("tnk_cpl_f", -8.12, True, mat_iron))
    parts.extend(add_knuckle_coupler("tnk_cpl_r", 8.12, False, mat_iron))

    root = K.join_meshes(parts, name="car_tanker_fuel", pivot_world=(0.0, 0.0, 0.0))

    bogie_f, _ = build_bogie_assembly("bogie_front", -5.20, (-0.92, 0.92), 0, wheel_radius=0.46, wheel_sides=16, mat_iron=mat_iron, mat_steel=mat_steel)
    bogie_r, _ = build_bogie_assembly("bogie_rear", 5.20, (-0.92, 0.92), 2, wheel_radius=0.46, wheel_sides=16, mat_iron=mat_iron, mat_steel=mat_steel)
    K.parent_part(bogie_f, root, keep_world=True)
    K.parent_part(bogie_r, root, keep_world=True)

    K.add_socket("socket_coupler_front", location=(0.0, -8.18, COUPLER_Z), parent=root)
    K.add_socket("socket_coupler_rear", location=(0.0, 8.18, COUPLER_Z), parent=root)

    return {
        "id": "car_tanker_fuel",
        "lane": "rolling_stock",
        "root": root,
        "triBudget": 8800,
        "massKg": 94000,
        "collision": {"kind": "box", "halfExtents": [1.50, 2.30, 8.10], "center": [0.0, 2.30, 0.0]},
        "parts": ["bogie_front", "bogie_rear", "wheelset_0", "wheelset_1", "wheelset_2", "wheelset_3"],
        "sockets": ["socket_coupler_front", "socket_coupler_rear"],
        "explosive": {"blastRadiusM": 22.0, "peakImpulse": 950000.0},
    }


# ---------------------------------------------------------------------------
# 8. ROLLING STOCK: car_flatbed_containers
# ---------------------------------------------------------------------------

def build_car_flatbed_containers() -> Dict[str, Any]:
    K.reset_scene()
    mat_frame = load_mat("container_orange", mat_name="intermodal_spine_orange")
    mat_iron = load_mat("iron_cast_dark")
    mat_steel = load_mat("steel_brushed")
    mat_timber = load_mat("timber_sleeper")

    parts: List[bpy.types.Object] = []
    center_spine = K.bevel_box("flat_spine", size=(0.94, 17.40, 0.36), location=(0.0, 0.0, 1.18), material=mat_frame, bevel_width=0.025)
    parts.append(center_spine)

    for sx in (-1.0, 1.0):
        side_sill = K.bevel_box(
            f"flat_sill_{int(sx)}",
            size=(0.20, 16.80, 0.30),
            location=(sx * 1.28, 0.0, 1.22),
            material=mat_frame,
            bevel_width=0.02,
        )
        parts.append(side_sill)

    for cy in (-7.20, -4.80, -2.40, 0.0, 2.40, 4.80, 7.20):
        cross = K.bevel_box(f"flat_cross_{cy:.1f}", size=(2.68, 0.24, 0.24), location=(0.0, cy, 1.22), material=mat_iron, bevel_width=0.015, segments=1)
        plank = K.bevel_box(f"flat_deck_{cy:.1f}", size=(2.36, 1.85, 0.08), location=(0.0, cy, 1.36), material=mat_timber, bevel_width=0.01, segments=1)
        parts.extend([cross, plank])

    # ISO 40-ft container twist-lock pedestals at y = +-6.09 m, x = +-1.18 m
    for sx in (-1.0, 1.0):
        for sy in (-6.05, 6.05):
            ped = K.bevel_box(
                f"twistlock_{int(sx)}_{sy:.1f}",
                size=(0.30, 0.34, 0.18),
                location=(sx * 1.18, sy, 1.44),
                material=mat_steel,
                bevel_width=0.012,
                segments=1,
            )
            parts.append(ped)

    for sy in (-1.0, 1.0):
        bulkhead = K.bevel_box(
            f"end_sill_{int(sy)}",
            size=(2.76, 0.34, 0.42),
            location=(0.0, sy * 8.55, 1.26),
            material=mat_frame,
            bevel_width=0.02,
            segments=1,
        )
        parts.append(bulkhead)

    parts.extend(add_knuckle_coupler("flt_cpl_f", -9.05, True, mat_iron))
    parts.extend(add_knuckle_coupler("flt_cpl_r", 9.05, False, mat_iron))

    root = K.join_meshes(parts, name="car_flatbed_containers", pivot_world=(0.0, 0.0, 0.0))

    bogie_f, _ = build_bogie_assembly("bogie_front", -6.15, (-0.92, 0.92), 0, wheel_radius=0.46, wheel_sides=16, mat_iron=mat_iron, mat_steel=mat_steel)
    bogie_r, _ = build_bogie_assembly("bogie_rear", 6.15, (-0.92, 0.92), 2, wheel_radius=0.46, wheel_sides=16, mat_iron=mat_iron, mat_steel=mat_steel)
    K.parent_part(bogie_f, root, keep_world=True)
    K.parent_part(bogie_r, root, keep_world=True)

    K.add_socket("socket_coupler_front", location=(0.0, -9.12, COUPLER_Z), parent=root)
    K.add_socket("socket_coupler_rear", location=(0.0, 9.12, COUPLER_Z), parent=root)
    K.add_socket("socket_cargo_0", location=(0.0, 0.0, 1.42), parent=root)
    K.add_socket("socket_cargo_upper", location=(0.0, 0.0, 4.01), parent=root)

    return {
        "id": "car_flatbed_containers",
        "lane": "rolling_stock",
        "root": root,
        "triBudget": 8500,
        "massKg": 36000,
        "collision": {"kind": "box", "halfExtents": [1.46, 0.76, 9.05], "center": [0.0, 0.76, 0.0]},
        "parts": ["bogie_front", "bogie_rear", "wheelset_0", "wheelset_1", "wheelset_2", "wheelset_3"],
        "sockets": ["socket_coupler_front", "socket_coupler_rear", "socket_cargo_0", "socket_cargo_upper"],
    }


# ---------------------------------------------------------------------------
# 9. ROLLING STOCK: car_hopper_coal
# ---------------------------------------------------------------------------

def build_car_hopper_coal() -> Dict[str, Any]:
    K.reset_scene()
    mat_body = load_mat("livery_boxcar_oxide", mat_name="hopper_oxide_dark", base_color_factor=(0.72, 0.72, 0.76, 1.0))
    mat_iron = load_mat("iron_cast_dark")
    mat_steel = load_mat("steel_brushed")

    parts: List[bpy.types.Object] = []
    sill = K.bevel_box("hop_sill", size=(2.90, 15.10, 0.28), location=(0.0, 0.0, 1.18), material=mat_iron, bevel_width=0.02)
    parts.append(sill)

    # Sloped hopper tub extruded across X width (side profile in Y-Z)
    tub = K.bevel_box("hop_tub_upper", size=(2.98, 13.60, 1.90), location=(0.0, 0.0, 3.16), material=mat_body, bevel_width=0.025)
    top_rim = K.bevel_box("hop_top_rim", size=(3.10, 13.80, 0.14), location=(0.0, 0.0, 4.16), material=mat_steel, bevel_width=0.018)
    coal_fill = K.extrude_prism(
        "hop_coal_load",
        outline_xy=[(-1.32, -6.30), (1.32, -6.30), (1.26, 6.30), (-1.26, 6.30)],
        height_z=0.38,
        location=(0.0, 0.0, 3.96),
        material=mat_iron,
        bevel_width=0.12,
    )
    parts.extend([tub, top_rim, coal_fill])

    # Sloped end sheets & 3 bottom discharge hopper chutes
    for sy in (-1.0, 1.0):
        slope = K.bevel_box(
            f"hop_slope_{int(sy)}",
            size=(2.92, 1.85, 0.16),
            location=(0.0, sy * 6.35, 1.86),
            rotation_deg=(sy * -34.0, 0.0, 0.0),
            material=mat_body,
            bevel_width=0.015,
            segments=1,
        )
        brace = K.bevel_box(
            f"hop_end_post_{int(sy)}",
            size=(2.76, 0.22, 1.48),
            location=(0.0, sy * 7.15, 2.02),
            material=mat_iron,
            bevel_width=0.015,
            segments=1,
        )
        parts.extend([slope, brace])

    for cy in (-2.55, 0.0, 2.55):
        chute = K.bevel_cylinder(
            f"hop_chute_{cy:.1f}",
            radius=1.18,
            radius_top=0.54,
            depth=0.92,
            location=(0.0, cy, 1.78),
            rotation_deg=(180.0, 0.0, 45.0),
            sides=4,
            material=mat_iron,
            bevel_width=0.02,
            segments=1,
        )
        parts.append(chute)

    # Exterior vertical stiffening ribs
    for sx in (-1.0, 1.0):
        for ry in (-5.6, -4.0, -2.4, -0.8, 0.8, 2.4, 4.0, 5.6):
            rib = K.bevel_box(
                f"hop_rib_{int(sx)}_{ry:.1f}",
                size=(0.11, 0.18, 2.04),
                location=(sx * 1.52, ry, 3.12),
                material=mat_body,
                bevel_width=0.012,
                segments=1,
            )
            parts.append(rib)

    parts.extend(add_knuckle_coupler("hop_cpl_f", -7.95, True, mat_iron))
    parts.extend(add_knuckle_coupler("hop_cpl_r", 7.95, False, mat_iron))

    root = K.join_meshes(parts, name="car_hopper_coal", pivot_world=(0.0, 0.0, 0.0))

    bogie_f, _ = build_bogie_assembly("bogie_front", -5.25, (-0.90, 0.90), 0, wheel_radius=0.46, wheel_sides=16, mat_iron=mat_iron, mat_steel=mat_steel)
    bogie_r, _ = build_bogie_assembly("bogie_rear", 5.25, (-0.90, 0.90), 2, wheel_radius=0.46, wheel_sides=16, mat_iron=mat_iron, mat_steel=mat_steel)
    K.parent_part(bogie_f, root, keep_world=True)
    K.parent_part(bogie_r, root, keep_world=True)

    K.add_socket("socket_coupler_front", location=(0.0, -8.02, COUPLER_Z), parent=root)
    K.add_socket("socket_coupler_rear", location=(0.0, 8.02, COUPLER_Z), parent=root)
    K.add_socket("socket_cargo_0", location=(0.0, 0.0, 4.18), parent=root)

    return {
        "id": "car_hopper_coal",
        "lane": "rolling_stock",
        "root": root,
        "triBudget": 8500,
        "massKg": 108000,
        "collision": {"kind": "box", "halfExtents": [1.55, 2.15, 7.95], "center": [0.0, 2.15, 0.0]},
        "parts": ["bogie_front", "bogie_rear", "wheelset_0", "wheelset_1", "wheelset_2", "wheelset_3"],
        "sockets": ["socket_coupler_front", "socket_coupler_rear", "socket_cargo_0"],
    }


TRAIN_BUILDERS = (
    build_loco_diesel_heavy,
    build_loco_bullet_hsr,
    build_loco_steam_express,
    build_car_steam_tender,
    build_car_bullet_coach,
    build_car_boxcar_freight,
    build_car_tanker_fuel,
    build_car_flatbed_containers,
    build_car_hopper_coal,
)


def build_all_trains(
    only_ids: Optional[Sequence[str]] = None,
    render_sheets: bool = True,
) -> List[Dict[str, Any]]:
    wanted = set(only_ids) if only_ids else None
    meta_entries: List[Dict[str, Any]] = []

    for builder in TRAIN_BUILDERS:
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
        meta_entries.append(entry)
        print(f"[trains] Exported {asset_id:<24} -> {rel_gltf}")

    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    if not wanted:
        (CACHE_DIR / "trains_meta.json").write_text(json.dumps(meta_entries, indent=2), encoding="utf-8")
    return meta_entries


def _parse_blender_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description="Build train fleet glTF assets in headless Blender 5.2")
    parser.add_argument("ids", nargs="*", help="Optional subset of train asset IDs")
    parser.add_argument("--no-renders", action="store_true", help="Skip Workbench 4-view sheet rendering")
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = _parse_blender_args()
    build_all_trains(only_ids=args.ids or None, render_sheets=not args.no_renders)
