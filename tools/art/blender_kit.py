"""Headless Blender 5.2 procedural hard-surface modeling, PBR material, and glTF export kit.

Adapted from JamesIV4/art-pipeline (kits/xcom/geometry.py, tools/review/export_health.py,
and kits/lowpoly/lowpoly_kit.py) for Blender 5.2 + Three.js PBR runtime assets:
  * 1 unit = 1.0 metre; Blender Z-up, front along -Y (exports to glTF Y-up, +Z forward)
  * 2-segment manufactured-edge bevels + WEIGHTED_NORMAL (keep_sharp=True)
  * Explicit Triangulate (keep_custom_normals=True) + degenerate dissolve (1e-7) + UV basis repair
    so Blender exports valid finite MikkTSpace TANGENT attributes (|T.w| == 1, |N.T| < 1e-3)
  * Per-vertex BVH hemisphere + ground-plane AO stored in COLOR_0 ("AO")
  * No-inverse part parenting for articulated child nodes (bogie_*, wheelset_*) and socket_* empties
  * GLTF_SEPARATE (.gltf + .bin + lossless .webp references) + Workbench 4-view inspection sheets
"""
from __future__ import annotations

import json
import math
import os
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree


# ---------------------------------------------------------------------------
# Scene & active object management
# ---------------------------------------------------------------------------

def reset_scene() -> None:
    """Resets Blender to a clean empty scene with deterministic metric units."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0


def set_active(obj: bpy.types.Object) -> bpy.types.Object:
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    return obj


def link_object(obj: bpy.types.Object) -> bpy.types.Object:
    if obj.name not in bpy.context.scene.collection.objects:
        bpy.context.scene.collection.objects.link(obj)
    return obj


# ---------------------------------------------------------------------------
# PBR Principled BSDF material wiring (lossless WebP + glTF ORM Occlusion)
# ---------------------------------------------------------------------------

def _get_or_create_gltf_output_group() -> bpy.types.NodeTree:
    """Creates the official Blender glTF 2.0 exporter 'glTF Material Output' group for ORM Occlusion."""
    group_name = "glTF Material Output"
    if group_name in bpy.data.node_groups:
        return bpy.data.node_groups[group_name]
    tree = bpy.data.node_groups.new(group_name, "ShaderNodeTree")
    tree.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    return tree


def _load_image_cached(image_path: Path | str, non_color: bool = False) -> bpy.types.Image:
    resolved = str(Path(image_path).resolve())
    for img in bpy.data.images:
        if img.filepath and str(Path(bpy.path.abspath(img.filepath)).resolve()) == resolved:
            img.colorspace_settings.name = "Non-Color" if non_color else "sRGB"
            return img
    img = bpy.data.images.load(resolved, check_existing=True)
    img.colorspace_settings.name = "Non-Color" if non_color else "sRGB"
    return img


def make_pbr_material(
    name: str,
    albedo_webp: Path | str,
    normal_webp: Path | str,
    orm_webp: Path | str,
    base_color_factor: Tuple[float, float, float, float] = (1.0, 1.0, 1.0, 1.0),
    metallic_factor: float = 1.0,
    roughness_factor: float = 1.0,
    normal_scale: float = 1.0,
    emissive_webp: Optional[Path | str] = None,
    emissive_factor: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    emissive_strength: float = 1.0,
) -> bpy.types.Material:
    """Builds an image-backed Principled BSDF material wired for glTF 2.0 PBR + packed ORM export."""
    if name in bpy.data.materials:
        return bpy.data.materials[name]

    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    mat["pbr_albedo_path"] = str(Path(albedo_webp).resolve())
    mat["pbr_normal_path"] = str(Path(normal_webp).resolve())
    mat["pbr_orm_path"] = str(Path(orm_webp).resolve())
    if emissive_webp is not None:
        mat["pbr_emissive_path"] = str(Path(emissive_webp).resolve())

    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()

    out_node = nodes.new("ShaderNodeOutputMaterial")
    out_node.location = (520, 100)

    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (180, 100)
    links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])

    # Albedo (sRGB) -> optional tint multiply -> Base Color
    tex_albedo = nodes.new("ShaderNodeTexImage")
    tex_albedo.label = "Albedo"
    tex_albedo.location = (-520, 320)
    tex_albedo.image = _load_image_cached(albedo_webp, non_color=False)

    if any(abs(c - 1.0) > 1e-4 for c in base_color_factor[:3]):
        mix = nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.location = (-160, 320)
        mix.inputs[0].default_value = 1.0
        mix.inputs[7].default_value = base_color_factor
        links.new(tex_albedo.outputs["Color"], mix.inputs[6])
        links.new(mix.outputs[2], bsdf.inputs["Base Color"])
    else:
        links.new(tex_albedo.outputs["Color"], bsdf.inputs["Base Color"])

    # Packed ORM (Non-Color): R -> glTF Occlusion, G -> Roughness, B -> Metallic
    tex_orm = nodes.new("ShaderNodeTexImage")
    tex_orm.label = "ORM"
    tex_orm.location = (-520, 20)
    tex_orm.image = _load_image_cached(orm_webp, non_color=True)

    sep = nodes.new("ShaderNodeSeparateColor")
    sep.mode = "RGB"
    sep.location = (-220, 20)
    links.new(tex_orm.outputs["Color"], sep.inputs["Color"])

    gltf_out = nodes.new("ShaderNodeGroup")
    gltf_out.node_tree = _get_or_create_gltf_output_group()
    gltf_out.location = (180, -260)
    links.new(sep.outputs["Red"], gltf_out.inputs["Occlusion"])

    if abs(roughness_factor - 1.0) > 1e-4:
        mul_r = nodes.new("ShaderNodeMath")
        mul_r.operation = "MULTIPLY"
        mul_r.inputs[1].default_value = roughness_factor
        mul_r.location = (-30, 40)
        links.new(sep.outputs["Green"], mul_r.inputs[0])
        links.new(mul_r.outputs["Value"], bsdf.inputs["Roughness"])
    else:
        links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])

    if abs(metallic_factor - 1.0) > 1e-4:
        mul_m = nodes.new("ShaderNodeMath")
        mul_m.operation = "MULTIPLY"
        mul_m.inputs[1].default_value = metallic_factor
        mul_m.location = (-30, -90)
        links.new(sep.outputs["Blue"], mul_m.inputs[0])
        links.new(mul_m.outputs["Value"], bsdf.inputs["Metallic"])
    else:
        links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    # Tangent-space OpenGL (+Y) Normal Map (Non-Color)
    tex_norm = nodes.new("ShaderNodeTexImage")
    tex_norm.label = "Normal"
    tex_norm.location = (-520, -280)
    tex_norm.image = _load_image_cached(normal_webp, non_color=True)

    norm_map = nodes.new("ShaderNodeNormalMap")
    norm_map.space = "TANGENT"
    norm_map.inputs["Strength"].default_value = normal_scale
    norm_map.location = (-160, -280)
    links.new(tex_norm.outputs["Color"], norm_map.inputs["Color"])
    links.new(norm_map.outputs["Normal"], bsdf.inputs["Normal"])

    # Optional HDR Emission
    bsdf.inputs["Emission Color"].default_value = (*emissive_factor, 1.0)
    bsdf.inputs["Emission Strength"].default_value = emissive_strength if any(e > 0 for e in emissive_factor) or emissive_webp else 0.0
    if emissive_webp is not None:
        tex_em = nodes.new("ShaderNodeTexImage")
        tex_em.label = "Emissive"
        tex_em.location = (-520, -540)
        tex_em.image = _load_image_cached(emissive_webp, non_color=False)
        links.new(tex_em.outputs["Color"], bsdf.inputs["Emission Color"])

    return mat


# ---------------------------------------------------------------------------
# UV projection & hard-surface bevel/normal primitives
# ---------------------------------------------------------------------------

def project_metre_uvs(obj: bpy.types.Object, uv_scale: float = 0.5, mode: str = "box") -> bpy.types.Object:
    """Projects physical metre-scale UVs onto UVMap so normal maps have stable non-zero UV area."""
    bpy.context.view_layer.update()
    me = obj.data
    layer = me.uv_layers.active or me.uv_layers.new(name="UVMap")
    mw3 = obj.matrix_world.to_3x3()

    if mode == "cyl":
        center = Vector((0.0, 0.0, 0.0))
        if me.vertices:
            for v in me.vertices:
                center += v.co
            center /= len(me.vertices)
        for poly in me.polygons:
            n_local = poly.normal
            if abs(n_local.z) > 0.85:
                for li in poly.loop_indices:
                    co = me.vertices[me.loops[li].vertex_index].co
                    layer.data[li].uv = (co.x * uv_scale, co.y * uv_scale)
            else:
                angs = []
                pts = []
                for li in poly.loop_indices:
                    d = me.vertices[me.loops[li].vertex_index].co - center
                    angs.append(math.atan2(d.y, d.x))
                    pts.append(d)
                if max(angs) - min(angs) > math.pi:
                    angs = [a + math.tau if a < 0 else a for a in angs]
                rad = max(0.05, sum(math.hypot(p.x, p.y) for p in pts) / len(pts))
                for li, ang, d in zip(poly.loop_indices, angs, pts):
                    layer.data[li].uv = (ang * rad * uv_scale, d.z * uv_scale)
    else:
        for poly in me.polygons:
            nw = (mw3 @ poly.normal).normalized()
            ax = max(range(3), key=lambda i: abs(nw[i]))
            for li in poly.loop_indices:
                pw = obj.matrix_world @ me.vertices[me.loops[li].vertex_index].co
                if ax == 2:
                    u, v = pw.x, pw.y
                elif ax == 0:
                    u, v = (pw.y if nw.x >= 0 else -pw.y), pw.z
                else:
                    u, v = (-pw.x if nw.y >= 0 else pw.x), pw.z
                layer.data[li].uv = (u * uv_scale, v * uv_scale)

    obj["authored_uv"] = True
    return obj


def apply_bevel_and_weighted_normals(
    obj: bpy.types.Object,
    bevel_width: float = 0.02,
    segments: int = 2,
    angle_limit_deg: float = 30.0,
) -> bpy.types.Object:
    """Applies a 2-segment manufactured-edge bevel + smooth shading + WEIGHTED_NORMAL (keep_sharp=True)."""
    set_active(obj)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

    if bevel_width > 0.0:
        dims = obj.dimensions
        min_dim = max(0.005, min(dims.x, dims.y, dims.z))
        bevel = obj.modifiers.new("ManufacturedBevel", "BEVEL")
        bevel.width = min(bevel_width, min_dim * 0.24)
        bevel.segments = segments
        bevel.profile = 0.5
        bevel.limit_method = "ANGLE"
        bevel.angle_limit = math.radians(angle_limit_deg)
        bevel.use_clamp_overlap = True
        bpy.ops.object.modifier_apply(modifier=bevel.name)

    for poly in obj.data.polygons:
        poly.use_smooth = True

    wn = obj.modifiers.new("FlatPanelsSmoothBevels", "WEIGHTED_NORMAL")
    wn.keep_sharp = True
    bpy.ops.object.modifier_apply(modifier=wn.name)
    return obj


def _assign_material(obj: bpy.types.Object, material: Optional[bpy.types.Material]) -> None:
    if material is not None:
        obj.data.materials.clear()
        obj.data.materials.append(material)


def bevel_box(
    name: str,
    size: Tuple[float, float, float],
    location: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    rotation_deg: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    material: Optional[bpy.types.Material] = None,
    bevel_width: float = 0.02,
    segments: int = 2,
    uv_scale: float = 0.5,
) -> bpy.types.Object:
    """Creates a hard-surface box centred on location with 2-segment bevels and WeightedNormal shading."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()

    obj = link_object(bpy.data.objects.new(name, me))
    obj.location = Vector(location)
    obj.rotation_euler = Euler([math.radians(a) for a in rotation_deg])
    _assign_material(obj, material)
    apply_bevel_and_weighted_normals(obj, bevel_width=bevel_width, segments=segments)
    project_metre_uvs(obj, uv_scale=uv_scale, mode="box")
    return obj


def bevel_cylinder(
    name: str,
    radius: float,
    depth: float,
    location: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    rotation_deg: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    sides: int = 24,
    radius_top: Optional[float] = None,
    material: Optional[bpy.types.Material] = None,
    bevel_width: float = 0.012,
    segments: int = 2,
    uv_scale: float = 0.5,
) -> bpy.types.Object:
    """Creates a hard-surface cylinder/cone along local Z with bevelled caps and cylindrical UVs."""
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=sides,
        radius1=radius,
        radius2=radius if radius_top is None else radius_top,
        depth=depth,
    )
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()

    obj = link_object(bpy.data.objects.new(name, me))
    obj.location = Vector(location)
    obj.rotation_euler = Euler([math.radians(a) for a in rotation_deg])
    _assign_material(obj, material)
    apply_bevel_and_weighted_normals(obj, bevel_width=bevel_width, segments=segments, angle_limit_deg=45.0)
    project_metre_uvs(obj, uv_scale=uv_scale, mode="cyl")
    return obj


def extrude_prism(
    name: str,
    outline_xy: Sequence[Tuple[float, float]],
    height_z: float,
    location: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    rotation_deg: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    material: Optional[bpy.types.Material] = None,
    bevel_width: float = 0.018,
    segments: int = 2,
    uv_scale: float = 0.5,
) -> bpy.types.Object:
    """Extrudes a 2D polygon [(x, y), ...] along +Z by height_z with bevelled edges."""
    area2 = sum(
        outline_xy[i][0] * outline_xy[(i + 1) % len(outline_xy)][1]
        - outline_xy[(i + 1) % len(outline_xy)][0] * outline_xy[i][1]
        for i in range(len(outline_xy))
    )
    pts = list(outline_xy) if area2 >= 0 else list(reversed(outline_xy))

    bm = bmesh.new()
    bottom = [bm.verts.new((x, y, 0.0)) for x, y in pts]
    top = [bm.verts.new((x, y, height_z)) for x, y in pts]
    bm.faces.new(list(reversed(bottom)))
    bm.faces.new(top)
    n = len(pts)
    for i in range(n):
        bm.faces.new((bottom[i], bottom[(i + 1) % n], top[(i + 1) % n], top[i]))
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))

    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()

    obj = link_object(bpy.data.objects.new(name, me))
    obj.location = Vector(location)
    obj.rotation_euler = Euler([math.radians(a) for a in rotation_deg])
    _assign_material(obj, material)
    apply_bevel_and_weighted_normals(obj, bevel_width=bevel_width, segments=segments)
    project_metre_uvs(obj, uv_scale=uv_scale, mode="box")
    return obj


def lathe_profile(
    name: str,
    profile_rz: Sequence[Tuple[float, float]],
    sides: int = 32,
    location: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    rotation_deg: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    material: Optional[bpy.types.Material] = None,
    uv_scale: float = 0.5,
) -> bpy.types.Object:
    """Revolves a (radius, z) profile around local Z (ideal for flanged steel train wheels, domes, bells)."""
    bm = bmesh.new()
    rings: List[List[bmesh.types.BMVert]] = []
    for r, z in profile_rz:
        rad = max(0.002, float(r))
        ring = [
            bm.verts.new((rad * math.cos(math.tau * j / sides), rad * math.sin(math.tau * j / sides), float(z)))
            for j in range(sides)
        ]
        rings.append(ring)

    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for j in range(sides):
            jn = (j + 1) % sides
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))

    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()

    obj = link_object(bpy.data.objects.new(name, me))
    obj.location = Vector(location)
    obj.rotation_euler = Euler([math.radians(a) for a in rotation_deg])
    _assign_material(obj, material)
    for poly in obj.data.polygons:
        poly.use_smooth = True
    set_active(obj)
    wn = obj.modifiers.new("WeightedNormal", "WEIGHTED_NORMAL")
    wn.keep_sharp = True
    bpy.ops.object.modifier_apply(modifier=wn.name)
    project_metre_uvs(obj, uv_scale=uv_scale, mode="cyl")
    return obj


def swept_tube(
    name: str,
    points: Sequence[Tuple[float, float, float]],
    radius: float = 0.03,
    sides: int = 12,
    material: Optional[bpy.types.Material] = None,
    uv_scale: float = 0.5,
) -> bpy.types.Object:
    """Sweeps a capped circular tube along 3D polyline points (handrails, brake pipes, arch ribs)."""
    pts = [Vector(p) for p in points]
    bm = bmesh.new()
    rings: List[List[bmesh.types.BMVert]] = []
    n = len(pts)
    for i, p in enumerate(pts):
        tangent = (pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]).normalized()
        up = Vector((0.0, 0.0, 1.0)) if abs(tangent.z) < 0.88 else Vector((1.0, 0.0, 0.0))
        right = tangent.cross(up).normalized()
        up2 = right.cross(tangent).normalized()
        rings.append(
            [
                bm.verts.new(
                    p + radius * (math.cos(math.tau * j / sides) * right + math.sin(math.tau * j / sides) * up2)
                )
                for j in range(sides)
            ]
        )

    for i in range(n - 1):
        for j in range(sides):
            jn = (j + 1) % sides
            bm.faces.new((rings[i][j], rings[i + 1][j], rings[i + 1][jn], rings[i][jn]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))

    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()

    obj = link_object(bpy.data.objects.new(name, me))
    _assign_material(obj, material)
    for poly in obj.data.polygons:
        poly.use_smooth = True
    project_metre_uvs(obj, uv_scale=uv_scale, mode="box")
    return obj


def join_meshes(
    parts: Sequence[bpy.types.Object],
    name: str,
    pivot_world: Tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> bpy.types.Object:
    """Joins multiple mesh objects into a single mesh with clean unique material slots and local pivot."""
    valid = [p for p in parts if p is not None and p.name in bpy.data.objects]
    if not valid:
        raise ValueError(f"join_meshes('{name}') received no valid objects")

    bpy.context.view_layer.update()
    for p in valid:
        if not p.get("authored_uv"):
            project_metre_uvs(p)

    set_active(valid[0])
    for p in valid:
        p.select_set(True)
    if len(valid) > 1:
        bpy.ops.object.join()

    obj = bpy.context.object
    obj.name = name
    obj.data.name = name

    # Deduplicate material slots created during join
    orig_mats = list(obj.data.materials)
    if orig_mats:
        unique_mats = list(dict.fromkeys(m for m in orig_mats if m is not None))
        if unique_mats:
            remapped = [
                unique_mats.index(orig_mats[poly.material_index])
                if poly.material_index < len(orig_mats) and orig_mats[poly.material_index] in unique_mats
                else 0
                for poly in obj.data.polygons
            ]
            obj.data.materials.clear()
            for m in unique_mats:
                obj.data.materials.append(m)
            for poly, idx in zip(obj.data.polygons, remapped):
                poly.material_index = idx

    # Move object origin to desired pivot_world while keeping world vertex positions intact
    bpy.context.view_layer.update()
    pivot = Vector(pivot_world)
    mw = obj.matrix_world.copy()
    shift = Matrix.Translation(-pivot) @ mw
    obj.data.transform(shift)
    obj.matrix_world = Matrix.Translation(pivot)
    obj.data.update()
    return obj


# ---------------------------------------------------------------------------
# Articulated no-inverse part parenting & named sockets
# ---------------------------------------------------------------------------

def parent_part(child: bpy.types.Object, parent: bpy.types.Object, keep_world: bool = True) -> bpy.types.Object:
    """No-inverse parenting: matrix_parent_inverse is explicitly Identity so glTF node TRS is exact."""
    bpy.context.view_layer.update()
    mw = child.matrix_world.copy()
    child.parent = parent
    child.matrix_parent_inverse = Matrix.Identity(4)
    if keep_world:
        child.matrix_world = mw
    bpy.context.view_layer.update()
    return child


def add_socket(
    name: str,
    location: Tuple[float, float, float],
    parent: bpy.types.Object,
    rotation_deg: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    world_space: bool = True,
) -> bpy.types.Object:
    """Adds a named socket Empty (socket_<name>) parented cleanly with no-inverse transform."""
    socket_name = name if name.startswith("socket_") else f"socket_{name}"
    empty = link_object(bpy.data.objects.new(socket_name, None))
    empty.empty_display_type = "PLAIN_AXES"
    empty.empty_display_size = 0.25
    empty.location = Vector(location)
    empty.rotation_euler = Euler([math.radians(a) for a in rotation_deg])
    parent_part(empty, parent, keep_world=world_space)
    return empty


# ---------------------------------------------------------------------------
# Static mesh export health: Triangulate + degenerate dissolve + UV/tangent prep
# ---------------------------------------------------------------------------

def prepare_mesh_for_export(obj: bpy.types.Object) -> Dict[str, int]:
    """Cleans collapsed bevel triangles, repairs zero-determinant UVs, applies WeightedNormal,
    and verifies MikkTSpace tangent calculation succeeds before glTF export.
    """
    set_active(obj)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

    if not obj.data.uv_layers.active:
        project_metre_uvs(obj)

    # 1. Explicit Triangulate preserving custom/weighted normals
    tri_mod = obj.modifiers.new("ExportTriangulate", "TRIANGULATE")
    tri_mod.keep_custom_normals = True
    bpy.ops.object.modifier_apply(modifier=tri_mod.name)

    # 2. Dissolve sub-micron bevel slivers (1e-7 m), re-triangulate, and prune zero-area faces
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    before_faces = len(bm.faces)
    bmesh.ops.dissolve_degenerate(bm, dist=1e-7, edges=list(bm.edges))
    bmesh.ops.triangulate(bm, faces=list(bm.faces))
    tiny_faces = [f for f in bm.faces if f.calc_area() <= 1e-11]
    if tiny_faces:
        bmesh.ops.delete(bm, geom=tiny_faces, context="FACES")
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()

    # 3. Repair any collinear UV triangles so MikkTSpace never produces zero tangents
    uv_layer = obj.data.uv_layers.active
    repaired_uvs = 0
    for poly in obj.data.polygons:
        loops = list(poly.loop_indices)
        if len(loops) != 3:
            raise RuntimeError(f"Non-triangle face remained on '{obj.name}'")
        a, b, c = (uv_layer.data[li].uv.copy() for li in loops)
        det = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
        if abs(det) > 1e-12:
            continue

        normal_axis = max(range(3), key=lambda ax: abs(poly.normal[ax]))
        axes = [ax for ax in range(3) if ax != normal_axis]
        pts = [obj.data.vertices[obj.data.loops[li].vertex_index].co for li in loops]
        proj = [(pt[axes[0]], pt[axes[1]]) for pt in pts]
        low = [min(p[k] for p in proj) for k in range(2)]
        span = [max(max(p[k] for p in proj) - low[k], 1e-6) for k in range(2)]
        center = [(a.x + b.x + c.x) / 3.0, (a.y + b.y + c.y) / 3.0]
        extent = [
            max(max(a.x, b.x, c.x) - min(a.x, b.x, c.x), 0.01),
            max(max(a.y, b.y, c.y) - min(a.y, b.y, c.y), 0.01),
        ]
        for li, pt in zip(loops, proj):
            uv_layer.data[li].uv = (
                center[0] + ((pt[0] - low[0]) / span[0] - 0.5) * extent[0],
                center[1] + ((pt[1] - low[1]) / span[1] - 0.5) * extent[1],
            )
        repaired_uvs += 1

    # 4. Smooth + WeightedNormal (keep_sharp=True) + explicit MikkTSpace tangent check
    for poly in obj.data.polygons:
        poly.use_smooth = True
    set_active(obj)
    wn = obj.modifiers.new("ExportWeightedNormals", "WEIGHTED_NORMAL")
    wn.keep_sharp = True
    bpy.ops.object.modifier_apply(modifier=wn.name)

    active_uv = obj.data.uv_layers.active
    if active_uv is None:
        raise RuntimeError(f"Mesh '{obj.name}' lost active UV layer after modifier_apply")
    obj.data.calc_tangents(uvmap=active_uv.name)
    return {
        "face_cleanup_delta": before_faces - len(obj.data.polygons),
        "uv_projection_repairs": repaired_uvs,
    }


# ---------------------------------------------------------------------------
# Per-vertex BVH hemisphere + ground-plane Ambient Occlusion (COLOR_0)
# ---------------------------------------------------------------------------

def _collect_meshes(root_objects: Iterable[bpy.types.Object]) -> List[bpy.types.Object]:
    seen = set()
    meshes: List[bpy.types.Object] = []
    for root in root_objects:
        for obj in [root] + list(root.children_recursive):
            if obj.type == "MESH" and obj.name not in seen and not obj.get("review_only"):
                seen.add(obj.name)
                meshes.append(obj)
    return meshes


def _hemisphere_directions(samples: int) -> List[Vector]:
    dirs: List[Vector] = []
    golden = math.pi * (3.0 - math.sqrt(5.0))
    for i in range(samples):
        z = math.sqrt(1.0 - (i + 0.5) / float(samples))
        r = math.sqrt(max(0.0, 1.0 - z * z))
        ang = golden * i
        dirs.append(Vector((math.cos(ang) * r, math.sin(ang) * r, z)))
    return dirs


def bake_vertex_ao(
    root_objects: Sequence[bpy.types.Object],
    samples: int = 32,
    radius: float = 1.2,
    strength: float = 0.72,
    ground: bool = True,
) -> None:
    """Bakes per-vertex BVH hemisphere + z=0 ground occlusion into COLOR_0 ('AO')."""
    bpy.context.view_layer.update()
    meshes = _collect_meshes(root_objects)
    verts: List[Vector] = []
    polys: List[List[int]] = []
    for obj in meshes:
        mw = obj.matrix_world
        base = len(verts)
        verts.extend(mw @ v.co for v in obj.data.vertices)
        polys.extend([base + i for i in poly.vertices] for poly in obj.data.polygons)
    if not polys:
        return

    bvh = BVHTree.FromPolygons(verts, polys)
    dirs = _hemisphere_directions(samples)

    for obj in meshes:
        mw = obj.matrix_world
        normal_mat = mw.to_3x3().inverted_safe().transposed()
        me = obj.data
        attr = me.color_attributes.get("AO") or me.color_attributes.new("AO", "FLOAT_COLOR", "POINT")
        for v in me.vertices:
            pw = mw @ v.co
            nw = (normal_mat @ v.normal).normalized()
            if nw.length < 1e-6:
                nw = Vector((0.0, 0.0, 1.0))
            tangent = nw.orthogonal().normalized()
            bitangent = nw.cross(tangent)
            occ = 0.0
            for d in dirs:
                ray_dir = tangent * d.x + bitangent * d.y + nw * d.z
                if ground and ray_dir.z < -1e-4 and pw.z >= -0.02 and (-pw.z / ray_dir.z) <= radius:
                    occ += 1.0
                    continue
                hit = bvh.ray_cast(pw + nw * 0.008, ray_dir, radius)
                if hit[0] is not None:
                    occ += 1.0 - (hit[3] / radius) * 0.5
            ao = max(0.08, 1.0 - strength * (occ / float(len(dirs))))
            attr.data[v.index].color = (ao, ao, ao, 1.0)
        me.color_attributes.active_color = attr
        me.color_attributes.render_color_index = me.color_attributes.active_color_index


# ---------------------------------------------------------------------------
# Deterministic GLTF_SEPARATE export + lossless WebP URI preservation
# ---------------------------------------------------------------------------

def _select_hierarchy(root_objects: Sequence[bpy.types.Object]) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    for root in root_objects:
        for obj in [root] + list(root.children_recursive):
            if not obj.get("review_only"):
                obj.select_set(True)
    bpy.context.view_layer.objects.active = root_objects[0]


def export_gltf(
    root_objects: Sequence[bpy.types.Object],
    out_gltf_path: Path | str,
    bake_ao_if_missing: bool = True,
) -> Path:
    """Prepares meshes, exports GLTF_SEPARATE with MikkTSpace tangents, and normalizes lossless WebP URIs."""
    out_path = Path(out_gltf_path).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)

    meshes = _collect_meshes(root_objects)
    for m in meshes:
        prepare_mesh_for_export(m)

    if bake_ao_if_missing and not any(m.data.color_attributes.get("AO") for m in meshes):
        bake_vertex_ao(root_objects)

    for m in meshes:
        ao = m.data.color_attributes.get("AO")
        if ao:
            m.data.color_attributes.active_color = ao

    # Collect authored lossless WebP source paths by stem so we always point directly to them
    known_webp_by_name: Dict[str, Path] = {}
    for m in meshes:
        for mat in m.data.materials:
            if not mat:
                continue
            for key in ("pbr_albedo_path", "pbr_normal_path", "pbr_orm_path", "pbr_emissive_path"):
                val = mat.get(key)
                if val:
                    p = Path(val).resolve()
                    known_webp_by_name[p.name] = p
                    known_webp_by_name[p.stem] = p

    _select_hierarchy(root_objects)
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLTF_SEPARATE",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_tangents=True,
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_keep_originals=True,
        export_vertex_color="ACTIVE",
        export_active_vertex_color_when_no_material=True,
        export_all_vertex_colors=False,
        export_cameras=False,
        export_lights=False,
    )

    # Normalize exported .gltf JSON: preserve exact relative paths to verified lossless .webp files
    # and guarantee occlusionTexture is bound whenever metallicRoughnessTexture references *_orm.webp.
    gltf = json.loads(out_path.read_text(encoding="utf-8"))
    orm_texture_indices = set()

    for img_idx, img_def in enumerate(gltf.get("images", [])):
        uri = img_def.get("uri", "")
        uri_path = Path(uri)
        matched = known_webp_by_name.get(uri_path.name) or known_webp_by_name.get(uri_path.stem)
        if matched and matched.exists():
            # Remove any duplicate file Blender might have copied next to the .gltf if different location
            copied_candidate = (out_path.parent / uri).resolve()
            if copied_candidate != matched and copied_candidate.exists() and copied_candidate.parent == out_path.parent:
                copied_candidate.unlink(missing_ok=True)
            rel_posix = os.path.relpath(matched, out_path.parent).replace("\\", "/")
            img_def["uri"] = rel_posix
            img_def["mimeType"] = "image/webp"

    images_list = gltf.get("images", [])
    for tex_idx, tex_def in enumerate(gltf.get("textures", [])):
        src_idx = tex_def.get("source")
        if src_idx is None and "extensions" in tex_def and "EXT_texture_webp" in tex_def["extensions"]:
            src_idx = tex_def["extensions"]["EXT_texture_webp"].get("source")
            tex_def["source"] = src_idx
        if src_idx is not None and 0 <= src_idx < len(images_list):
            if images_list[src_idx].get("uri", "").endswith("_orm.webp"):
                orm_texture_indices.add(tex_idx)

    for mat_def in gltf.get("materials", []):
        pbr = mat_def.get("pbrMetallicRoughness", {})
        mr_tex = pbr.get("metallicRoughnessTexture")
        if mr_tex and mr_tex.get("index") in orm_texture_indices and "occlusionTexture" not in mat_def:
            mat_def["occlusionTexture"] = {"index": mr_tex["index"]}

    # Strip non-deterministic generator patch strings if needed while keeping standard glTF 2.0 asset header
    gltf["asset"] = {"version": "2.0", "generator": "TrainsCrashing-Blender5.2-Pipeline"}
    out_path.write_text(json.dumps(gltf, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return out_path


# ---------------------------------------------------------------------------
# Blender Workbench 2x2 4-view inspection sheet renderer
# ---------------------------------------------------------------------------

def render_workbench_sheet(
    root_objects: Sequence[bpy.types.Object],
    out_png_path: Path | str,
    tile_size: int = 512,
    scale_height_m: float = 1.8,
    views: Optional[Sequence[Tuple[float, float]]] = None,
) -> Path:
    """Renders a 2x2 4-view (front 3/4, back 3/4, side, miniature tabletop 35 deg) Workbench QA sheet."""
    out_path = Path(out_png_path).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)

    meshes = _collect_meshes(root_objects)
    helpers: List[bpy.types.Object] = []

    def _world_bounds(objs: Sequence[bpy.types.Object]) -> Tuple[Vector, Vector]:
        bpy.context.view_layer.update()
        lo = Vector((1e9, 1e9, 1e9))
        hi = Vector((-1e9, -1e9, -1e9))
        for o in objs:
            for corner in o.bound_box:
                w = o.matrix_world @ Vector(corner)
                lo.x, lo.y, lo.z = min(lo.x, w.x), min(lo.y, w.y), min(lo.z, w.z)
                hi.x, hi.y, hi.z = max(hi.x, w.x), max(hi.y, w.y), max(hi.z, w.z)
        return lo, hi

    lo, hi = _world_bounds(meshes)
    if scale_height_m > 0:
        post = bevel_cylinder(
            "_review_scale_post",
            radius=0.14,
            depth=scale_height_m,
            location=(hi.x + 0.6, 0.0, scale_height_m * 0.5),
            sides=12,
            bevel_width=0.01,
        )
        post["review_only"] = True
        helpers.append(post)
        lo, hi = _world_bounds(meshes + [post])

    center = (lo + hi) * 0.5
    radius = max((hi - lo).length * 0.5, 0.75)

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    shading = scene.display.shading
    shading.light = "STUDIO"
    shading.color_type = "MATERIAL"
    shading.show_shadows = True
    shading.show_cavity = True
    scene.render.resolution_x = tile_size
    scene.render.resolution_y = tile_size
    scene.render.film_transparent = False

    world = scene.world or bpy.data.worlds.new("ReviewWorld")
    scene.world = world
    world.color = (0.15, 0.19, 0.28)

    cam_data = bpy.data.cameras.new("_review_cam")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = radius * 2.45
    cam_data.clip_start = 0.1
    cam_data.clip_end = max(500.0, radius * 20.0)
    cam = link_object(bpy.data.objects.new("_review_cam", cam_data))
    cam["review_only"] = True
    helpers.append(cam)
    scene.camera = cam

    angles = list(views or [(-38.0, 22.0), (142.0, 22.0), (-90.0, 6.0), (-24.0, 36.0)])
    tile_paths: List[Path] = []
    for idx, (yaw_deg, pitch_deg) in enumerate(angles):
        yaw = math.radians(yaw_deg)
        pitch = math.radians(pitch_deg)
        direction = Vector(
            (
                math.sin(yaw) * math.cos(pitch),
                -math.cos(yaw) * math.cos(pitch),
                math.sin(pitch),
            )
        )
        cam.location = center + direction * (radius * 4.2)
        cam.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()
        tile_file = out_path.parent / f"_tile_{out_path.stem}_{idx}.png"
        scene.render.filepath = str(tile_file)
        bpy.ops.render.render(write_still=True)
        tile_paths.append(tile_file)

    # Compose 2x2 sheet in Blender Image buffer
    loaded = [bpy.data.images.load(str(tp)) for tp in tile_paths]
    w, h = loaded[0].size
    sheet = bpy.data.images.new("_review_sheet", w * 2, h * 2)
    pixels = [0.0] * (w * 2 * h * 2 * 4)
    for idx, img in enumerate(loaded):
        src = list(img.pixels)
        ox = (idx % 2) * w
        oy = (1 - idx // 2) * h
        for row in range(h):
            row_slice = src[row * w * 4 : (row + 1) * w * 4]
            dst = ((oy + row) * w * 2 + ox) * 4
            pixels[dst : dst + w * 4] = row_slice
    sheet.pixels = pixels
    sheet.filepath_raw = str(out_path)
    sheet.file_format = "PNG"
    sheet.save()

    bpy.data.images.remove(sheet)
    for img in loaded:
        bpy.data.images.remove(img)
    for tp in tile_paths:
        tp.unlink(missing_ok=True)
    for h_obj in helpers:
        data = h_obj.data
        bpy.data.objects.remove(h_obj, do_unlink=True)
        if isinstance(data, bpy.types.Mesh):
            bpy.data.meshes.remove(data)
        elif isinstance(data, bpy.types.Camera):
            bpy.data.cameras.remove(data)

    return out_path
