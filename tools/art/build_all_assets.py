"""Deterministic end-to-end 3D PBR asset pipeline orchestrator for Trains Crashing.

Orchestrates:
  1. art/build_textures.py      -> lossless 8-bit VP8L .webp PBR material library
  2. art/build_trains.py        -> headless Blender 5.2 locomotive & rolling-stock fleet
  3. art/build_structures.py    -> headless Blender 5.2 bridges, buildings, and props
  4. public/assets/catalog.json -> exact tris, triBudget, massKg, collision, parts, sockets, SHA-256
  5. tools/art/gltf_gates.py    -> mechanical glTF / tangent / lossless WebP / grounding gate verification

Usage:
    python tools/art/build_all_assets.py
    python tools/art/build_all_assets.py --no-renders
    python tools/art/build_all_assets.py --only loco_diesel_heavy bridge_truss_span
    python tools/art/build_all_assets.py --catalog-only
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

THIS_DIR = Path(__file__).resolve().parent
REPO_ROOT = THIS_DIR.parents[1]
ART_DIR = REPO_ROOT / "art"
CACHE_DIR = ART_DIR / ".cache"
ASSETS_ROOT = REPO_ROOT / "public" / "assets"
TEXTURES_DIR = ASSETS_ROOT / "textures"
CATALOG_PATH = ASSETS_ROOT / "catalog.json"

sys.path.insert(0, str(THIS_DIR))
import gltf_gates as G  # noqa: E402


KNOWN_TRAIN_IDS = {
    "loco_diesel_heavy",
    "loco_bullet_hsr",
    "loco_steam_express",
    "car_steam_tender",
    "car_bullet_coach",
    "car_boxcar_freight",
    "car_tanker_fuel",
    "car_flatbed_containers",
    "car_hopper_coal",
}

KNOWN_STRUCTURE_IDS = {
    "bridge_truss_span",
    "bridge_girder_deck",
    "bridge_arch_segment",
    "bridge_pier_tall",
    "bridge_pier_chunk_base",
    "bridge_pier_chunk_mid",
    "bridge_pier_chunk_cap",
    "bldg_glass_column",
    "bldg_glass_floor_slab",
    "bldg_curtain_panel",
    "bldg_brick_tier",
    "bldg_roof_mechanical",
    "prop_shipping_container",
    "prop_launch_ramp",
    "prop_fuel_barrel_cluster",
    "prop_concrete_barrier",
    "prop_pine_tree",
    "prop_signal_gantry",
    "prop_bowling_pin_giant",
    "prop_watermelon_giant",
}


def _run_blender_script(
    blender_exe: Path,
    script_path: Path,
    script_args: Sequence[str],
) -> None:
    cmd = [
        str(blender_exe),
        "--background",
        "--factory-startup",
        "--python-exit-code",
        "1",
        "--python",
        str(script_path),
    ]
    if script_args:
        cmd.append("--")
        cmd.extend(script_args)

    print(f"[pipeline] Running {script_path.relative_to(REPO_ROOT)} {' '.join(script_args)}")
    proc = subprocess.run(cmd, cwd=str(REPO_ROOT), check=False)
    if proc.returncode != 0:
        raise RuntimeError(f"Blender script '{script_path.name}' failed with exit code {proc.returncode}")


def _build_textures() -> None:
    sys.path.insert(0, str(ART_DIR))
    import build_textures  # noqa: E402

    built = build_textures.build_all_textures(textures_dir=TEXTURES_DIR)
    print(f"[pipeline] Verified {len(built)} PBR texture material sets.")


def _load_cached_meta() -> List[Dict[str, Any]]:
    entries: List[Dict[str, Any]] = []
    for cache_file in ("trains_meta.json", "structures_meta.json"):
        p = CACHE_DIR / cache_file
        if not p.exists():
            raise FileNotFoundError(
                f"Missing cached metadata '{p.relative_to(REPO_ROOT)}'. Run a full build first."
            )
        entries.extend(json.loads(p.read_text(encoding="utf-8")))
    return entries


def _write_catalog(meta_entries: List[Dict[str, Any]], cfg: Dict[str, Any]) -> Dict[str, Any]:
    catalog_assets: List[Dict[str, Any]] = []
    for meta in meta_entries:
        gltf_path = (ASSETS_ROOT / meta["path"]).resolve()
        if not gltf_path.exists():
            raise FileNotFoundError(f"Exported glTF missing for '{meta['id']}': {gltf_path}")

        probe_entry = dict(meta)
        probe_entry["tris"] = 1
        probe_entry["sha256"] = ""
        probe = G.validate_catalog_entry(probe_entry, ASSETS_ROOT, cfg)

        entry: Dict[str, Any] = {
            "id": meta["id"],
            "lane": meta["lane"],
            "path": meta["path"],
            "tris": int(probe["tris"]),
            "triBudget": int(meta["triBudget"]),
            "massKg": meta["massKg"],
            "collision": meta["collision"],
            "parts": list(meta.get("parts", [])),
            "sockets": list(meta.get("sockets", [])),
        }
        if meta.get("floating"):
            entry["floating"] = True
        if "fractureChunkIds" in meta:
            entry["fractureChunkIds"] = list(meta["fractureChunkIds"])
        if "explosive" in meta:
            entry["explosive"] = meta["explosive"]
        entry["sha256"] = G.compute_asset_sha256(gltf_path)
        catalog_assets.append(entry)

    catalog = {"version": 1, "assets": catalog_assets}
    CATALOG_PATH.parent.mkdir(parents=True, exist_ok=True)
    CATALOG_PATH.write_text(json.dumps(catalog, indent=2) + "\n", encoding="utf-8")
    print(f"[pipeline] Wrote {CATALOG_PATH.relative_to(REPO_ROOT)} ({len(catalog_assets)} assets).")
    return catalog


def _run_gates(cfg: Dict[str, Any], catalog: Dict[str, Any], only_ids: Optional[Sequence[str]] = None) -> int:
    wanted = set(only_ids) if only_ids else None
    failures = 0
    checked = 0
    for entry in catalog["assets"]:
        if wanted and entry["id"] not in wanted:
            continue
        checked += 1
        res = G.validate_catalog_entry(entry, ASSETS_ROOT, cfg)
        if res["pass"]:
            print(
                f"PASS {res['id']:<28} tris={res['tris']:>5}/{entry['triBudget']:<5} "
                f"min_y={res['min_y']:+.4f}m"
            )
        else:
            failures += 1
            print(f"FAIL {res['id']}:")
            for f in res["fails"]:
                print(f"  - {f}")
    if failures:
        print(f"[pipeline] FAILED: {failures}/{checked} asset(s) failed mechanical glTF gates.")
        return 1
    print(f"[pipeline] PASS: {checked}/{checked} assets passed all mechanical glTF gates.")
    return 0


def parse_args(argv: Optional[Sequence[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Build all procedural PBR 3D assets and catalog.json")
    parser.add_argument("--only", nargs="+", default=None, help="Rebuild only the specified asset IDs")
    parser.add_argument("--skip-textures", action="store_true", help="Reuse existing lossless WebP textures")
    parser.add_argument("--no-renders", action="store_true", help="Skip 4-view Workbench QA sheet PNGs")
    parser.add_argument("--catalog-only", action="store_true", help="Skip Blender builds; regenerate catalog.json & validate")
    return parser.parse_args(argv)


def main(argv: Optional[Sequence[str]] = None) -> int:
    args = parse_args(argv)
    cfg = G.load_pipeline_config()

    if not args.catalog_only:
        if not args.skip_textures or not TEXTURES_DIR.exists():
            _build_textures()

        blender_exe = G._find_blender_exe(cfg)
        extra_flag = ["--no-renders"] if args.no_renders else []

        if args.only:
            unknown = [i for i in args.only if i not in KNOWN_TRAIN_IDS and i not in KNOWN_STRUCTURE_IDS]
            if unknown:
                raise ValueError(f"Unknown asset ID(s): {unknown}")
            train_ids = [i for i in args.only if i in KNOWN_TRAIN_IDS]
            struct_ids = [i for i in args.only if i in KNOWN_STRUCTURE_IDS]
            if train_ids:
                _run_blender_script(blender_exe, ART_DIR / "build_trains.py", [*extra_flag, *train_ids])
            if struct_ids:
                _run_blender_script(blender_exe, ART_DIR / "build_structures.py", [*extra_flag, *struct_ids])
        else:
            _run_blender_script(blender_exe, ART_DIR / "build_trains.py", extra_flag)
            _run_blender_script(blender_exe, ART_DIR / "build_structures.py", extra_flag)

    meta_entries = _load_cached_meta()
    catalog = _write_catalog(meta_entries, cfg)
    return _run_gates(cfg, catalog, only_ids=args.only)


if __name__ == "__main__":
    raise SystemExit(main())
