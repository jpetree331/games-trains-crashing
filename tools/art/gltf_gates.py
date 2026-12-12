"""Mechanical 3D glTF & Asset Catalog Gate Validator for Trains Crashing.

Enforces BUILD_BRIEF.md Invariant #7 & Section 7.1/8.4 across public/assets/catalog.json:
  1. Valid lane & triangle ceiling (locomotives<=16000, rolling_stock<=9000, bridges<=8000,
     buildings<=6000, props<=3000) and exact triangle count <= triBudget.
  2. Grounded origin |min_y| <= 0.03 m in glTF Y-up world space (unless floating == true).
  3. Finite, non-degenerate 3D triangle geometry (world area > 1e-10 m^2).
  4. Finite unit NORMAL buffer on every primitive (| ||N|| - 1 | <= 0.01).
  5. Finite MikkTSpace TANGENT buffer on every primitive (| ||T.xyz|| - 1 | <= 0.01,
     | |T.w| - 1 | <= 1e-4, and orthogonality |N . T.xyz| < 1e-3).
  6. Finite non-degenerate TEXCOORD_0 UVs (zero collapsed UV triangles).
  7. Lossless 8-bit .webp PBR maps (_albedo, _normal, _orm) verified via RIFF VP8L bitstream check.
  8. All catalog-declared parts and sockets present in glTF scene nodes, plus positive collision hull specs.
  9. Deterministic SHA-256 seal across .gltf + .bin + referenced .webp files.

Usage:
    python tools/art/gltf_gates.py                 # validate all entries in public/assets/catalog.json
    python tools/art/gltf_gates.py <id> [<id>...]  # validate specific asset IDs
    python tools/art/gltf_gates.py --self-test     # headless Blender 5.2 export + positive/negative gate suite
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import json
import math
import os
import struct
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

THIS_DIR = Path(__file__).resolve().parent
REPO_ROOT = THIS_DIR.parents[1]
sys.path.insert(0, str(THIS_DIR))

from pbr_textures import verify_lossless_webp  # noqa: E402

PIPELINE_CONFIG_PATH = REPO_ROOT / "art" / "pipeline.json"

COMP_TYPES: Dict[int, Tuple[str, int]] = {
    5120: ("b", 1),
    5121: ("B", 1),
    5122: ("h", 2),
    5123: ("H", 2),
    5125: ("I", 4),
    5126: ("f", 4),
}
TYPE_COUNTS: Dict[str, int] = {
    "SCALAR": 1,
    "VEC2": 2,
    "VEC3": 3,
    "VEC4": 4,
    "MAT4": 16,
}


def load_pipeline_config(config_path: Path = PIPELINE_CONFIG_PATH) -> Dict[str, Any]:
    return json.loads(config_path.read_text(encoding="utf-8"))


def compute_asset_sha256(gltf_path: Path) -> str:
    """Computes deterministic SHA-256 over .gltf bytes, sorted .bin URIs, and sorted .webp URIs."""
    gltf_path = gltf_path.resolve()
    gltf = json.loads(gltf_path.read_text(encoding="utf-8"))
    digest = hashlib.sha256()

    digest.update(b"GLTF\x00")
    digest.update(gltf_path.read_bytes())

    buf_uris = sorted(b["uri"] for b in gltf.get("buffers", []) if "uri" in b)
    for uri in buf_uris:
        buf_file = (gltf_path.parent / uri).resolve()
        digest.update(b"BIN\x00" + uri.encode("utf-8") + b"\x00")
        digest.update(buf_file.read_bytes())

    img_uris = sorted(img["uri"] for img in gltf.get("images", []) if "uri" in img)
    for uri in img_uris:
        img_file = (gltf_path.parent / uri).resolve()
        digest.update(b"WEBP\x00" + Path(uri).name.encode("utf-8") + b"\x00")
        digest.update(img_file.read_bytes())

    return digest.hexdigest()


def _read_accessor(gltf: Dict[str, Any], bins: List[bytes], accessor_idx: int) -> List[Tuple[Any, ...]]:
    acc = gltf["accessors"][accessor_idx]
    if "bufferView" not in acc:
        raise ValueError(f"Accessor {accessor_idx} missing bufferView")
    view = gltf["bufferViews"][acc["bufferView"]]
    fmt_char, comp_size = COMP_TYPES[acc["componentType"]]
    num_comp = TYPE_COUNTS[acc["type"]]
    stride = view.get("byteStride", comp_size * num_comp)
    data = bins[view["buffer"]]
    base = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
    unpack_fmt = "<" + (fmt_char * num_comp)
    return [struct.unpack_from(unpack_fmt, data, base + i * stride) for i in range(acc["count"])]


def _mat4_mul(a: Sequence[float], b: Sequence[float]) -> List[float]:
    # Column-major 4x4 matrix multiplication (glTF convention)
    return [sum(a[r + 4 * k] * b[k + 4 * c] for k in range(4)) for c in range(4) for r in range(4)]


def _node_local_matrix(node: Dict[str, Any]) -> List[float]:
    if "matrix" in node:
        return [float(x) for x in node["matrix"]]
    tx, ty, tz = node.get("translation", [0.0, 0.0, 0.0])
    qx, qy, qz, qw = node.get("rotation", [0.0, 0.0, 0.0, 1.0])
    sx, sy, sz = node.get("scale", [1.0, 1.0, 1.0])

    m = [
        1.0 - 2.0 * (qy * qy + qz * qz),
        2.0 * (qx * qy + qz * qw),
        2.0 * (qx * qz - qy * qw),
        0.0,
        2.0 * (qx * qy - qz * qw),
        1.0 - 2.0 * (qx * qx + qz * qz),
        2.0 * (qy * qz + qx * qw),
        0.0,
        2.0 * (qx * qz + qy * qw),
        2.0 * (qy * qz - qx * qw),
        1.0 - 2.0 * (qx * qx + qy * qy),
        0.0,
        float(tx),
        float(ty),
        float(tz),
        1.0,
    ]
    for col, scale_c in enumerate((sx, sy, sz)):
        for row in range(3):
            m[col * 4 + row] *= float(scale_c)
    return m


def _transform_point(m: Sequence[float], p: Sequence[float]) -> Tuple[float, float, float]:
    return (
        m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
        m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
        m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
    )


def _validate_collision_spec(collision: Any) -> List[str]:
    errs: List[str] = []
    if not isinstance(collision, dict):
        return ["missing or invalid collision object"]
    kind = collision.get("kind")
    if kind == "box":
        he = collision.get("halfExtents")
        if not (isinstance(he, list) and len(he) == 3 and all(isinstance(x, (int, float)) and x > 0 for x in he)):
            errs.append("collision kind 'box' requires positive halfExtents [hx, hy, hz]")
    elif kind == "cylinder":
        r, hh = collision.get("radius"), collision.get("halfHeight")
        if not (isinstance(r, (int, float)) and r > 0 and isinstance(hh, (int, float)) and hh > 0):
            errs.append("collision kind 'cylinder' requires positive radius and halfHeight")
    elif kind == "compound_boxes":
        boxes = collision.get("boxes")
        if not (isinstance(boxes, list) and len(boxes) > 0):
            errs.append("collision kind 'compound_boxes' requires non-empty boxes list")
        else:
            for idx, box in enumerate(boxes):
                he = box.get("halfExtents") if isinstance(box, dict) else None
                if not (isinstance(he, list) and len(he) == 3 and all(isinstance(x, (int, float)) and x > 0 for x in he)):
                    errs.append(f"compound_boxes[{idx}] requires positive halfExtents")
    else:
        errs.append(f"unsupported collision kind '{kind}'")
    return errs


def validate_catalog_entry(
    entry: Dict[str, Any],
    assets_root: Path,
    pipeline_cfg: Dict[str, Any],
) -> Dict[str, Any]:
    """Runs all mechanical gates on a single AssetCatalogEntry."""
    fails: List[str] = []
    asset_id = str(entry.get("id", "<missing-id>"))
    lane = str(entry.get("lane", ""))
    ceilings: Dict[str, int] = pipeline_cfg["lane_tri_ceilings"]
    settings: Dict[str, Any] = pipeline_cfg["settings"]

    ground_tol = float(settings.get("ground_tolerance_m", 0.03))
    norm_tol = float(settings.get("normal_length_tolerance", 0.01))
    tan_tol = float(settings.get("tangent_length_tolerance", 0.01))
    ortho_tol = float(settings.get("tangent_ortho_tolerance", 1e-3))

    # 1. Lane & metadata schema checks
    if lane not in ceilings:
        fails.append(f"invalid lane '{lane}' (expected one of {sorted(ceilings.keys())})")
    else:
        lane_ceiling = ceilings[lane]
        tri_budget = int(entry.get("triBudget", -1))
        if tri_budget <= 0 or tri_budget > lane_ceiling:
            fails.append(f"triBudget {tri_budget} exceeds locked '{lane}' ceiling {lane_ceiling}")

    mass_kg = entry.get("massKg")
    if not (isinstance(mass_kg, (int, float)) and mass_kg > 0):
        fails.append(f"invalid massKg '{mass_kg}'")

    fails.extend(_validate_collision_spec(entry.get("collision")))

    rel_path = str(entry.get("path", ""))
    gltf_path = (assets_root / rel_path).resolve()
    if not rel_path or not gltf_path.exists():
        fails.append(f"missing glTF file '{rel_path}'")
        return {"id": asset_id, "pass": False, "fails": fails, "tris": 0}

    try:
        gltf = json.loads(gltf_path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        return {"id": asset_id, "pass": False, "fails": [f"invalid glTF JSON: {exc}"], "tris": 0}

    # 2. Load binary buffers
    bins: List[bytes] = []
    for buf_idx, buf_def in enumerate(gltf.get("buffers", [])):
        uri = buf_def.get("uri")
        if not uri:
            fails.append(f"buffer[{buf_idx}] missing external .bin URI (expected GLTF_SEPARATE)")
            return {"id": asset_id, "pass": False, "fails": fails, "tris": 0}
        bin_path = (gltf_path.parent / uri).resolve()
        if not bin_path.exists():
            fails.append(f"missing binary buffer '{uri}'")
            return {"id": asset_id, "pass": False, "fails": fails, "tris": 0}
        bins.append(bin_path.read_bytes())

    # 3. Traverse scene hierarchy for world transforms & node names
    nodes = gltf.get("nodes", [])
    node_names = {str(n.get("name", "")) for n in nodes}
    world_mats: Dict[int, List[float]] = {}
    ident = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0]

    def _walk(node_idx: int, parent_m: List[float]) -> None:
        m = _mat4_mul(parent_m, _node_local_matrix(nodes[node_idx]))
        world_mats[node_idx] = m
        for child_idx in nodes[node_idx].get("children", []):
            _walk(child_idx, m)

    for scene in gltf.get("scenes", []):
        for root_idx in scene.get("nodes", []):
            _walk(root_idx, ident)

    # 4. Inspect every mesh primitive's POSITION, NORMAL, TANGENT, TEXCOORD_0
    total_tris = 0
    min_y = math.inf
    non_finite_pos = 0
    degenerate_geo_tris = 0
    missing_normals = 0
    bad_normals = 0
    missing_tangents = 0
    bad_tangents = 0
    non_ortho_tangents = 0
    missing_uvs = 0
    degenerate_uv_tris = 0

    for node_idx, node in enumerate(nodes):
        if "mesh" not in node:
            continue
        wm = world_mats.get(node_idx, ident)
        mesh_def = gltf["meshes"][node["mesh"]]
        for prim in mesh_def.get("primitives", []):
            mode = prim.get("mode", 4)
            if mode != 4:
                fails.append(f"mesh '{mesh_def.get('name', node['mesh'])}' uses non-TRIANGLES mode {mode}")
                continue

            attrs = prim.get("attributes", {})
            if "POSITION" not in attrs:
                fails.append("primitive missing POSITION attribute")
                continue

            positions = _read_accessor(gltf, bins, attrs["POSITION"])
            if "indices" in prim:
                indices = [row[0] for row in _read_accessor(gltf, bins, prim["indices"])]
            else:
                indices = list(range(len(positions)))

            total_tris += len(indices) // 3
            world_positions: List[Tuple[float, float, float]] = []
            for p in positions:
                if not all(math.isfinite(c) for c in p):
                    non_finite_pos += 1
                    world_positions.append((0.0, 0.0, 0.0))
                else:
                    wp = _transform_point(wm, p)
                    min_y = min(min_y, wp[1])
                    world_positions.append(wp)

            for t in range(0, len(indices) - 2, 3):
                a, b, c = world_positions[indices[t]], world_positions[indices[t + 1]], world_positions[indices[t + 2]]
                ux, uy, uz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
                vx, vy, vz = c[0] - a[0], c[1] - a[1], c[2] - a[2]
                cx = uy * vz - uz * vy
                cy = uz * vx - ux * vz
                cz = ux * vy - uy * vx
                area2 = math.sqrt(cx * cx + cy * cy + cz * cz)
                if area2 <= 2e-10:
                    degenerate_geo_tris += 1

            normals: Optional[List[Tuple[Any, ...]]] = None
            if "NORMAL" not in attrs:
                missing_normals += 1
            else:
                normals = _read_accessor(gltf, bins, attrs["NORMAL"])
                for n in normals:
                    if not all(math.isfinite(c) for c in n):
                        bad_normals += 1
                        continue
                    n_len = math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2])
                    if abs(n_len - 1.0) > norm_tol:
                        bad_normals += 1

            if "TANGENT" not in attrs:
                missing_tangents += 1
            else:
                tangents = _read_accessor(gltf, bins, attrs["TANGENT"])
                for idx_v, t_vec in enumerate(tangents):
                    if not all(math.isfinite(c) for c in t_vec):
                        bad_tangents += 1
                        continue
                    tx, ty, tz, tw = t_vec
                    t_len = math.sqrt(tx * tx + ty * ty + tz * tz)
                    if abs(t_len - 1.0) > tan_tol or abs(abs(tw) - 1.0) > 1e-4:
                        bad_tangents += 1
                        continue
                    if normals is not None and idx_v < len(normals):
                        nx, ny, nz = normals[idx_v]
                        if abs(nx * tx + ny * ty + nz * tz) >= ortho_tol:
                            non_ortho_tangents += 1

            if "TEXCOORD_0" not in attrs:
                missing_uvs += 1
            else:
                uvs = _read_accessor(gltf, bins, attrs["TEXCOORD_0"])
                if any(not (math.isfinite(u) and math.isfinite(v)) for u, v in uvs):
                    fails.append("non-finite TEXCOORD_0 values")
                else:
                    for t in range(0, len(indices) - 2, 3):
                        ua, ub, uc = uvs[indices[t]], uvs[indices[t + 1]], uvs[indices[t + 2]]
                        det = (ub[0] - ua[0]) * (uc[1] - ua[1]) - (ub[1] - ua[1]) * (uc[0] - ua[0])
                        if abs(det) <= 1e-12:
                            degenerate_uv_tris += 1

    if total_tris == 0:
        fails.append("asset contains 0 triangles")
    if entry.get("tris") != total_tris:
        fails.append(f"catalog tris ({entry.get('tris')}) != actual glTF tris ({total_tris})")
    tri_budget = int(entry.get("triBudget", 0))
    if tri_budget > 0 and total_tris > tri_budget:
        fails.append(f"triangles {total_tris} > triBudget {tri_budget}")
    if non_finite_pos:
        fails.append(f"{non_finite_pos} non-finite vertex POSITION values")
    if degenerate_geo_tris:
        fails.append(f"{degenerate_geo_tris} degenerate zero-area 3D triangles")
    if missing_normals:
        fails.append(f"{missing_normals} primitive(s) missing NORMAL attribute")
    if bad_normals:
        fails.append(f"{bad_normals} invalid/non-unit vertex NORMAL vectors")
    if missing_tangents:
        fails.append(f"{missing_tangents} primitive(s) missing MikkTSpace TANGENT attribute")
    if bad_tangents:
        fails.append(f"{bad_tangents} invalid/non-unit vertex TANGENT vectors (or |T.w| != 1)")
    if non_ortho_tangents:
        fails.append(f"{non_ortho_tangents} non-orthogonal N.T >= {ortho_tol} vertex tangents")
    if missing_uvs:
        fails.append(f"{missing_uvs} primitive(s) missing TEXCOORD_0 UVs")
    if degenerate_uv_tris:
        fails.append(f"{degenerate_uv_tris} degenerate zero-area UV triangles")

    # 5. Ground contact check (|min_y| <= 0.03 m unless floating: true)
    is_floating = bool(entry.get("floating", False))
    if not is_floating and math.isfinite(min_y) and abs(min_y) > ground_tol:
        fails.append(f"ungrounded origin: world min_y = {min_y:.4f} m exceeds +- {ground_tol:.3f} m")

    # 6. Lossless 8-bit WebP PBR map checks
    images = gltf.get("images", [])
    if not images:
        fails.append("no PBR texture images referenced in glTF")
    else:
        seen_suffixes = set()
        for img_idx, img_def in enumerate(images):
            uri = img_def.get("uri", "")
            if not uri:
                fails.append(f"image[{img_idx}] uses embedded buffer instead of external .webp URI")
                continue
            img_path = (gltf_path.parent / uri).resolve()
            ok, reason = verify_lossless_webp(img_path)
            if not ok:
                fails.append(f"image '{uri}' failed lossless WebP gate: {reason}")
            stem_lower = Path(uri).stem.lower()
            for suffix in ("_albedo", "_normal", "_orm"):
                if stem_lower.endswith(suffix):
                    seen_suffixes.add(suffix)
        for req_suffix in ("_albedo", "_normal", "_orm"):
            if req_suffix not in seen_suffixes:
                fails.append(f"missing required PBR texture suffix '{req_suffix}.webp'")

    # 7. Required child parts & named sockets
    for part_name in entry.get("parts", []):
        if part_name not in node_names:
            fails.append(f"missing declared part node '{part_name}'")
    for socket_name in entry.get("sockets", []):
        expected = socket_name if socket_name.startswith("socket_") else f"socket_{socket_name}"
        if socket_name not in node_names and expected not in node_names:
            fails.append(f"missing declared socket node '{expected}'")

    # 8. Deterministic SHA-256 seal check
    if not any("missing" in f for f in fails):
        actual_sha = compute_asset_sha256(gltf_path)
        declared_sha = str(entry.get("sha256", ""))
        if declared_sha != actual_sha:
            fails.append(f"sha256 mismatch (declared {declared_sha[:12]}... != actual {actual_sha[:12]}...)")

    return {
        "id": asset_id,
        "pass": len(fails) == 0,
        "fails": fails,
        "tris": total_tris,
        "min_y": min_y if math.isfinite(min_y) else 0.0,
    }


def _find_blender_exe(pipeline_cfg: Dict[str, Any]) -> Path:
    env_val = os.environ.get("BLENDER_EXE")
    if env_val:
        p = Path(env_val.strip('"'))
        if p.exists():
            return p
    default_p = Path(pipeline_cfg["settings"]["blender_exe_default"])
    if default_p.exists():
        return default_p
    raise FileNotFoundError(
        f"Blender 5.2 executable not found at '{default_p}'. Set BLENDER_EXE environment variable."
    )


def _run_blender_smoke_export(blender_exe: Path, temp_dir: Path) -> Path:
    """Invokes headless Blender 5.2 using blender_kit.py to build & export a multi-part PBR test asset."""
    from pbr_textures import make_brushed_steel_set

    tex_dir = temp_dir / "assets" / "textures"
    model_dir = temp_dir / "assets" / "models" / "props" / "smoke_rail_bogie"
    sheet_path = temp_dir / "renders" / "smoke_rail_bogie_sheet.png"
    out_gltf = model_dir / "smoke_rail_bogie.gltf"

    tex_paths = make_brushed_steel_set(tex_dir, name="smoke_steel", size=128, seed=42)

    smoke_script = temp_dir / "_blender_smoke_build.py"
    smoke_script.write_text(
        f"""from pathlib import Path
import sys

sys.path.insert(0, {repr(str(THIS_DIR))})
import blender_kit as K

K.reset_scene()
mat = K.make_pbr_material(
    name="smoke_steel",
    albedo_webp={repr(str(tex_paths["albedo"]))},
    normal_webp={repr(str(tex_paths["normal"]))},
    orm_webp={repr(str(tex_paths["orm"]))},
    metallic_factor=1.0,
    roughness_factor=1.0,
)

# Grounded bogie frame + bevelled crossbeam (lowest wheel flange rests at z = 0.000 m)
frame_left = K.bevel_box("frame_l", size=(0.18, 2.2, 0.28), location=(-0.82, 0.0, 0.52), material=mat, bevel_width=0.02)
frame_right = K.bevel_box("frame_r", size=(0.18, 2.2, 0.28), location=(0.82, 0.0, 0.52), material=mat, bevel_width=0.02)
bolster = K.extrude_prism(
    "bolster",
    outline_xy=[(-0.85, -0.22), (0.85, -0.22), (0.75, 0.22), (-0.75, 0.22)],
    height_z=0.26,
    location=(0.0, 0.0, 0.40),
    material=mat,
    bevel_width=0.018,
)
handrail = K.swept_tube(
    "grab_iron",
    points=[(-0.75, -0.95, 0.66), (-0.75, -0.95, 0.92), (0.75, -0.95, 0.92), (0.75, -0.95, 0.66)],
    radius=0.025,
    sides=10,
    material=mat,
)
root = K.join_meshes([frame_left, frame_right, bolster, handrail], name="smoke_rail_bogie", pivot_world=(0.0, 0.0, 0.0))

# Articulated child wheelset_0 whose bottom touches z = 0.000 m (radius = 0.46 m, center z = 0.46 m)
axle = K.bevel_cylinder("axle", radius=0.08, depth=1.9, location=(0.0, 0.62, 0.46), rotation_deg=(0.0, 90.0, 0.0), sides=18, material=mat)
wheel_l = K.lathe_profile(
    "wheel_l",
    profile_rz=[(0.12, -0.06), (0.43, -0.05), (0.43, 0.03), (0.46, 0.045), (0.46, 0.065), (0.12, 0.065)],
    sides=24,
    location=(-0.72, 0.62, 0.46),
    rotation_deg=(0.0, 90.0, 0.0),
    material=mat,
)
wheel_r = K.lathe_profile(
    "wheel_r",
    profile_rz=[(0.12, -0.065), (0.46, -0.065), (0.46, -0.045), (0.43, -0.03), (0.43, 0.05), (0.12, 0.06)],
    sides=24,
    location=(0.72, 0.62, 0.46),
    rotation_deg=(0.0, 90.0, 0.0),
    material=mat,
)
wheelset = K.join_meshes([axle, wheel_l, wheel_r], name="wheelset_0", pivot_world=(0.0, 0.62, 0.46))
K.parent_part(wheelset, root, keep_world=True)

K.add_socket("socket_coupler_front", location=(0.0, -1.18, 0.52), parent=root)
K.add_socket("socket_coupler_rear", location=(0.0, 1.18, 0.52), parent=root)

K.export_gltf([root], {repr(str(out_gltf))})
K.render_workbench_sheet([root], {repr(str(sheet_path))}, tile_size=192, scale_height_m=1.8)
""",
        encoding="utf-8",
    )

    cmd = [
        str(blender_exe),
        "--background",
        "--factory-startup",
        "--python-exit-code",
        "1",
        "--python",
        str(smoke_script),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0 or not out_gltf.exists():
        raise RuntimeError(
            f"Headless Blender 5.2 smoke build failed (exit {proc.returncode}):\n"
            f"STDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}"
        )
    if not sheet_path.exists() or sheet_path.stat().st_size < 1024:
        raise RuntimeError("Workbench 4-view sheet was not generated during self-test")
    return out_gltf


def run_self_test(pipeline_cfg: Dict[str, Any]) -> int:
    """Executes end-to-end headless Blender 5.2 export + positive & negative gate tests."""
    blender_exe = _find_blender_exe(pipeline_cfg)
    print(f"[self-test] Using Blender 5.2: {blender_exe}")

    with tempfile.TemporaryDirectory(prefix="trains_gltf_gate_test_") as tmp_str:
        temp_dir = Path(tmp_str)
        assets_root = temp_dir / "assets"
        out_gltf = _run_blender_smoke_export(blender_exe, temp_dir)

        # Determine exact triangle count from exported glTF to populate catalog entry
        prelim_entry: Dict[str, Any] = {
            "id": "smoke_rail_bogie",
            "lane": "props",
            "path": "models/props/smoke_rail_bogie/smoke_rail_bogie.gltf",
            "tris": 1,
            "triBudget": 2800,
            "massKg": 4200,
            "collision": {"kind": "box", "halfExtents": [0.95, 0.5, 1.15], "center": [0.0, 0.5, 0.0]},
            "parts": ["wheelset_0"],
            "sockets": ["socket_coupler_front", "socket_coupler_rear"],
            "sha256": compute_asset_sha256(out_gltf),
        }
        probe = validate_catalog_entry(prelim_entry, assets_root, pipeline_cfg)
        prelim_entry["tris"] = probe["tris"]

        # 1. Positive end-to-end check
        pos_result = validate_catalog_entry(prelim_entry, assets_root, pipeline_cfg)
        if not pos_result["pass"]:
            print("[self-test] FAIL: Positive Blender 5.2 smoke asset failed gates:")
            for f in pos_result["fails"]:
                print(f"  - {f}")
            return 1
        print(
            f"[self-test] PASS positive smoke asset 'smoke_rail_bogie' "
            f"(tris={pos_result['tris']}/{prelim_entry['triBudget']}, min_y={pos_result['min_y']:.4f} m)"
        )

        # 2. Negative check A: SHA-256 tamper detection
        bad_sha_entry = copy.deepcopy(prelim_entry)
        bad_sha_entry["sha256"] = "0" * 64
        res_sha = validate_catalog_entry(bad_sha_entry, assets_root, pipeline_cfg)
        assert not res_sha["pass"] and any("sha256" in f for f in res_sha["fails"]), "Expected sha256 failure"

        # 3. Negative check B: Missing socket detection
        bad_sock_entry = copy.deepcopy(prelim_entry)
        bad_sock_entry["sockets"] = ["socket_coupler_front", "socket_nonexistent"]
        res_sock = validate_catalog_entry(bad_sock_entry, assets_root, pipeline_cfg)
        assert not res_sock["pass"] and any("socket_nonexistent" in f for f in res_sock["fails"]), "Expected missing socket failure"

        # 4. Negative check C: Lane triangle ceiling violation
        bad_budget_entry = copy.deepcopy(prelim_entry)
        bad_budget_entry["triBudget"] = 99999
        res_budget = validate_catalog_entry(bad_budget_entry, assets_root, pipeline_cfg)
        assert not res_budget["pass"] and any("ceiling" in f for f in res_budget["fails"]), "Expected lane ceiling failure"

        # 5. Negative check D: Ungrounded origin (> 0.03 m)
        gltf_json = json.loads(out_gltf.read_text(encoding="utf-8"))
        orig_gltf_bytes = out_gltf.read_bytes()
        root_node_idx = gltf_json["scenes"][0]["nodes"][0]
        gltf_json["nodes"][root_node_idx]["translation"] = [0.0, 0.25, 0.0]
        out_gltf.write_text(json.dumps(gltf_json), encoding="utf-8")
        ungrounded_entry = copy.deepcopy(prelim_entry)
        ungrounded_entry["sha256"] = compute_asset_sha256(out_gltf)
        res_ground = validate_catalog_entry(ungrounded_entry, assets_root, pipeline_cfg)
        assert not res_ground["pass"] and any("ungrounded origin" in f for f in res_ground["fails"]), "Expected ungrounded failure"
        out_gltf.write_bytes(orig_gltf_bytes)

        # 6. Negative check E: Corrupted zero/non-unit & non-orthogonal MikkTSpace tangent + NORMAL in binary .bin
        gltf_clean = json.loads(orig_gltf_bytes.decode("utf-8"))
        bin_path = (out_gltf.parent / gltf_clean["buffers"][0]["uri"]).resolve()
        orig_bin_bytes = bin_path.read_bytes()
        prim0 = gltf_clean["meshes"][0]["primitives"][0]
        norm_acc = gltf_clean["accessors"][prim0["attributes"]["NORMAL"]]
        norm_view = gltf_clean["bufferViews"][norm_acc["bufferView"]]
        norm_off = norm_view.get("byteOffset", 0) + norm_acc.get("byteOffset", 0)
        nx0, ny0, nz0 = struct.unpack_from("<fff", orig_bin_bytes, norm_off)

        tan_acc = gltf_clean["accessors"][prim0["attributes"]["TANGENT"]]
        tan_view = gltf_clean["bufferViews"][tan_acc["bufferView"]]
        tan_off = tan_view.get("byteOffset", 0) + tan_acc.get("byteOffset", 0)

        # E1: Zero-length tangent & bad w
        mut_bin = bytearray(orig_bin_bytes)
        struct.pack_into("<ffff", mut_bin, tan_off, 0.0, 0.0, 0.0, 0.0)
        bin_path.write_bytes(bytes(mut_bin))
        bad_tan_entry = copy.deepcopy(prelim_entry)
        bad_tan_entry["sha256"] = compute_asset_sha256(out_gltf)
        res_tan = validate_catalog_entry(bad_tan_entry, assets_root, pipeline_cfg)
        assert not res_tan["pass"] and any("TANGENT" in f for f in res_tan["fails"]), "Expected TANGENT buffer failure"

        # E2: Unit tangent parallel to NORMAL (violates |N . T| < 1e-3 orthogonality)
        mut_bin_ortho = bytearray(orig_bin_bytes)
        struct.pack_into("<ffff", mut_bin_ortho, tan_off, nx0, ny0, nz0, 1.0)
        bin_path.write_bytes(bytes(mut_bin_ortho))
        bad_ortho_entry = copy.deepcopy(prelim_entry)
        bad_ortho_entry["sha256"] = compute_asset_sha256(out_gltf)
        res_ortho = validate_catalog_entry(bad_ortho_entry, assets_root, pipeline_cfg)
        assert not res_ortho["pass"] and any("non-orthogonal" in f for f in res_ortho["fails"]), "Expected N.T orthogonality failure"

        # E3: Non-unit NORMAL vector
        mut_bin_norm = bytearray(orig_bin_bytes)
        struct.pack_into("<fff", mut_bin_norm, norm_off, 0.15, 0.0, 0.0)
        bin_path.write_bytes(bytes(mut_bin_norm))
        bad_norm_entry = copy.deepcopy(prelim_entry)
        bad_norm_entry["sha256"] = compute_asset_sha256(out_gltf)
        res_norm = validate_catalog_entry(bad_norm_entry, assets_root, pipeline_cfg)
        assert not res_norm["pass"] and any("NORMAL" in f for f in res_norm["fails"]), "Expected NORMAL unit-length failure"
        bin_path.write_bytes(orig_bin_bytes)

        # 7. Negative check F: Lossy WebP bitstream rejection
        from PIL import Image

        albedo_path = assets_root / "textures" / "smoke_steel_albedo.webp"
        orig_albedo_bytes = albedo_path.read_bytes()
        Image.new("RGB", (64, 64), (160, 165, 172)).save(str(albedo_path), format="WEBP", lossless=False, quality=75)
        bad_webp_entry = copy.deepcopy(prelim_entry)
        bad_webp_entry["sha256"] = compute_asset_sha256(out_gltf)
        res_webp = validate_catalog_entry(bad_webp_entry, assets_root, pipeline_cfg)
        assert not res_webp["pass"] and any("lossless WebP" in f for f in res_webp["fails"]), "Expected lossy WebP rejection"
        albedo_path.write_bytes(orig_albedo_bytes)

        print(
            "[self-test] PASS all 8 negative mutation checks "
            "(sha256, socket, triBudget, ground, zero tangent, non-ortho N.T, non-unit normal, lossy WebP)"
        )

    print("[self-test] ALL GATES PASSED")
    return 0


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Mechanical glTF & catalog gate validator")
    parser.add_argument("ids", nargs="*", help="Optional specific asset IDs to check")
    parser.add_argument("--lane", help="Validate only assets in a specific lane")
    parser.add_argument("--catalog", help="Override path to catalog.json")
    parser.add_argument("--self-test", action="store_true", help="Run headless Blender 5.2 export & gate self-test")
    args = parser.parse_args(argv)

    pipeline_cfg = load_pipeline_config()
    if args.self_test:
        return run_self_test(pipeline_cfg)

    catalog_path = Path(args.catalog).resolve() if args.catalog else (REPO_ROOT / pipeline_cfg["paths"]["published_catalog"])
    if not catalog_path.exists():
        print(f"FAIL: catalog not found at {catalog_path}")
        return 1

    catalog_data = json.loads(catalog_path.read_text(encoding="utf-8"))
    assets: List[Dict[str, Any]] = catalog_data.get("assets", [])
    assets_root = catalog_path.parent

    if not assets and not args.ids and not args.lane:
        print(f"PASS: catalog '{catalog_path.relative_to(REPO_ROOT)}' is valid (0 assets registered yet).")
        return 0

    targets = assets
    if args.lane:
        targets = [a for a in targets if a.get("lane") == args.lane]
    if args.ids:
        wanted = set(args.ids)
        targets = [a for a in targets if a.get("id") in wanted]
        missing_ids = wanted - {a.get("id") for a in targets}
        if missing_ids:
            print(f"FAIL: unknown asset IDs requested: {', '.join(sorted(missing_ids))}")
            return 1

    all_ok = True
    for entry in targets:
        res = validate_catalog_entry(entry, assets_root, pipeline_cfg)
        all_ok = all_ok and res["pass"]
        status = "PASS" if res["pass"] else "FAIL"
        print(f"{status:<4} {res['id']:<28} tris {res['tris']:>5}/{entry.get('triBudget', '?')}")
        for failure in res["fails"]:
            print(f"     - {failure}")

    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
