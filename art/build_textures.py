"""Deterministic shared lossless WebP PBR texture library builder for Trains Crashing.

Generates all shared seamless PBR material sets (_albedo.webp, _normal.webp, _orm.webp,
and optional _emissive.webp) in public/assets/textures/, plus a content-addressed SHA-256
manifest verification pass. Every output file is verified as an 8-bit lossless VP8L WebP.
"""
from __future__ import annotations

import hashlib
import math
import sys
from pathlib import Path
from typing import Callable, Dict, Tuple

import numpy as np

THIS_DIR = Path(__file__).resolve().parent
REPO_ROOT = THIS_DIR.parent
TOOLS_ART_DIR = REPO_ROOT / "tools" / "art"
sys.path.insert(0, str(TOOLS_ART_DIR))

from pbr_textures import (  # noqa: E402
    make_brushed_steel_set,
    periodic_cellular,
    periodic_fbm,
    uv_grid,
    verify_lossless_webp,
    write_pbr_material_set,
)


def _smoothstep(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - edge0) / max(1e-9, edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _band_mask(coord: np.ndarray, lo: float, hi: float, feather: float = 0.008) -> np.ndarray:
    return _smoothstep(lo - feather, lo + feather, coord) * (1.0 - _smoothstep(hi - feather, hi + feather, coord))


def _rivet_grid(u: np.ndarray, v: np.ndarray, nu: int, nv: int, radius: float = 0.14) -> np.ndarray:
    fu = (u * nu) % 1.0 - 0.5
    fv = (v * nv) % 1.0 - 0.5
    d = np.sqrt(fu * fu + fv * fv)
    return 1.0 - _smoothstep(radius * 0.45, radius, d)


def _panel_seams(u: np.ndarray, v: np.ndarray, nu: int, nv: int, width: float = 0.025) -> np.ndarray:
    du = np.minimum((u * nu) % 1.0, 1.0 - ((u * nu) % 1.0))
    dv = np.minimum((v * nv) % 1.0, 1.0 - ((v * nv) % 1.0))
    su = 1.0 - _smoothstep(width * 0.3, width, du)
    sv = 1.0 - _smoothstep(width * 0.3, width, dv)
    return np.maximum(su, sv)


def _rgb(r: float, g: float, b: float, shape: Tuple[int, int]) -> np.ndarray:
    out = np.empty((shape[0], shape[1], 3), dtype=np.float64)
    out[..., 0] = r
    out[..., 1] = g
    out[..., 2] = b
    return out


def _lerp_rgb(a: np.ndarray, b: np.ndarray, t: np.ndarray) -> np.ndarray:
    return a * (1.0 - t[..., None]) + b * t[..., None]


# ---------------------------------------------------------------------------
# 1. Bare True Metals (metalness = 1.0, calibrated bright sRGB reflectance)
# ---------------------------------------------------------------------------

def build_steel_brushed(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    return make_brushed_steel_set(out_dir, name="steel_brushed", size=size, seed=101)


def build_chrome_trim(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    sheen = periodic_fbm(size, seed=112, octaves=3, base_freq=3, anisotropy_xy=(1, 10))
    micro = periodic_fbm(size, seed=119, octaves=2, base_freq=8)
    height = 0.65 * sheen + 0.35 * micro
    refl = 0.82 + 0.04 * (sheen - 0.5)
    albedo = np.stack([refl * 0.98, refl * 0.99, np.clip(refl * 1.02, 0.0, 1.0)], axis=-1)
    roughness = np.clip(0.10 + 0.04 * (1.0 - sheen), 0.07, 0.16)
    ao = np.clip(0.96 + 0.04 * height, 0.90, 1.0)
    return write_pbr_material_set(out_dir, "chrome_trim", albedo, height, roughness, 1.0, ao, normal_strength=0.65)


def build_iron_cast_dark(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    u, v = uv_grid(size)
    grain = periodic_fbm(size, seed=131, octaves=5, base_freq=5)
    pits = periodic_cellular(size, seed=137, num_cells=36)
    seams = _panel_seams(u, v, 2, 2, width=0.022)
    rivets = _rivet_grid(u + 0.04, v + 0.04, 16, 16, radius=0.16) * _panel_seams(u + 0.04, v + 0.04, 2, 2, width=0.11)
    height = np.clip(0.55 * grain + 0.25 * pits - 0.22 * seams + 0.25 * rivets, 0.0, 1.0)

    refl = 0.42 + 0.06 * (grain - 0.5) + 0.05 * rivets - 0.05 * seams
    albedo = np.stack([refl * 0.98, refl * 0.99, refl * 1.02], axis=-1)
    roughness = np.clip(0.50 + 0.12 * (1.0 - grain) - 0.10 * rivets, 0.32, 0.68)
    ao = np.clip(0.90 + 0.10 * grain - 0.24 * seams, 0.62, 1.0)
    return write_pbr_material_set(out_dir, "iron_cast_dark", albedo, height, roughness, 1.0, ao, normal_strength=1.9)


def build_brass_polished(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    brush = periodic_fbm(size, seed=149, octaves=4, base_freq=4, anisotropy_xy=(6, 1))
    micro = periodic_fbm(size, seed=157, octaves=3, base_freq=7)
    height = 0.70 * brush + 0.30 * micro
    mod = 0.96 + 0.08 * (brush - 0.5)
    albedo = np.stack(
        [np.clip(0.92 * mod, 0.0, 1.0), np.clip(0.80 * mod, 0.0, 1.0), np.clip(0.52 * mod, 0.0, 1.0)],
        axis=-1,
    )
    roughness = np.clip(0.20 + 0.06 * (1.0 - brush), 0.14, 0.30)
    ao = np.clip(0.95 + 0.05 * height, 0.88, 1.0)
    return write_pbr_material_set(out_dir, "brass_polished", albedo, height, roughness, 1.0, ao, normal_strength=0.9)


# ---------------------------------------------------------------------------
# 2. Locomotive & Rolling-Stock Painted Liveries (with ORM metallic edge/rivet wear)
# ---------------------------------------------------------------------------

def build_livery_freight_amber_red(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    u, v = uv_grid(size)
    shape = (size, size)
    grain = periodic_fbm(size, seed=201, octaves=4, base_freq=5)
    seams = _panel_seams(u, v, 6, 4, width=0.018)
    louvers = np.sin(math.tau * v * 48.0) * 0.5 + 0.5
    louver_zone = _band_mask(v, 0.44, 0.62) * _band_mask((u * 3.0) % 1.0, 0.18, 0.82)
    rivets = _rivet_grid(u, v, 24, 16, radius=0.14) * _panel_seams(u, v, 6, 4, width=0.07)

    charcoal = _rgb(0.16, 0.17, 0.19, shape)
    amber = _rgb(0.92, 0.60, 0.11, shape)
    crimson = _rgb(0.76, 0.14, 0.12, shape)
    silver = _rgb(0.84, 0.86, 0.89, shape)
    roof_slate = _rgb(0.21, 0.22, 0.25, shape)

    # Diagonal hazard chevrons along the lower pilot/sill band
    chevron_wave = ((u * 8.0 + v * 6.0) % 1.0 > 0.5).astype(np.float64)
    sill_hazard = _lerp_rgb(charcoal, amber, chevron_wave * _band_mask(v, 0.06, 0.16))

    col = sill_hazard
    col = _lerp_rgb(col, crimson, _band_mask(v, 0.21, 0.32))
    col = _lerp_rgb(col, silver, _band_mask(v, 0.315, 0.335))
    col = _lerp_rgb(col, amber, _band_mask(v, 0.335, 0.68))
    col = _lerp_rgb(col, silver, _band_mask(v, 0.675, 0.695))
    col = _lerp_rgb(col, crimson, _band_mask(v, 0.695, 0.77))
    col = _lerp_rgb(col, roof_slate, _band_mask(v, 0.77, 1.02))

    # Subtle weathering & bare-steel edge/rivet wear
    wear = np.clip(0.55 * rivets + 0.30 * seams * (grain > 0.62), 0.0, 1.0)
    col = col * (0.94 + 0.10 * grain[..., None] - 0.12 * louver_zone[..., None] * (1.0 - louvers[..., None]))
    col = _lerp_rgb(col, _rgb(0.66, 0.68, 0.72, shape), wear * 0.65)

    height = np.clip(0.50 + 0.12 * grain - 0.26 * seams + 0.18 * rivets - 0.16 * louver_zone * (1.0 - louvers), 0.0, 1.0)
    roughness = np.clip(0.36 + 0.08 * (1.0 - grain) - 0.08 * wear + 0.10 * seams, 0.22, 0.58)
    metalness = np.clip(0.06 + 0.88 * wear + 0.35 * _band_mask(v, 0.315, 0.335), 0.0, 1.0)
    ao = np.clip(0.96 - 0.24 * seams - 0.16 * louver_zone * (1.0 - louvers), 0.65, 1.0)
    return write_pbr_material_set(
        out_dir, "livery_freight_amber_red", np.clip(col, 0.0, 1.0), height, roughness, metalness, ao, normal_strength=1.7
    )


def build_livery_bullet_white_cobalt(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    u, v = uv_grid(size)
    shape = (size, size)
    sheen = periodic_fbm(size, seed=223, octaves=3, base_freq=4, anisotropy_xy=(4, 1))
    aero_seams = _panel_seams(u, v, 4, 3, width=0.012)

    skirt_dark = _rgb(0.17, 0.20, 0.25, shape)
    pearl_white = _rgb(0.93, 0.95, 0.98, shape)
    cobalt = _rgb(0.06, 0.24, 0.68, shape)
    cyan_trim = _rgb(0.24, 0.68, 0.94, shape)

    col = _lerp_rgb(pearl_white, skirt_dark, _band_mask(v, -0.05, 0.16))
    col = _lerp_rgb(col, cyan_trim, _band_mask(v, 0.325, 0.345))
    col = _lerp_rgb(col, cobalt, _band_mask(v, 0.345, 0.485))
    col = _lerp_rgb(col, cyan_trim, _band_mask(v, 0.485, 0.505))
    col = col * (0.97 + 0.05 * sheen[..., None] - 0.06 * aero_seams[..., None])

    height = np.clip(0.55 + 0.08 * sheen - 0.22 * aero_seams, 0.0, 1.0)
    roughness = np.clip(0.22 + 0.06 * (1.0 - sheen) + 0.14 * aero_seams, 0.15, 0.42)
    metalness = np.clip(0.08 + 0.35 * _band_mask(v, 0.325, 0.345) + 0.25 * aero_seams, 0.0, 1.0)
    ao = np.clip(0.98 - 0.18 * aero_seams, 0.78, 1.0)
    return write_pbr_material_set(
        out_dir, "livery_bullet_white_cobalt", np.clip(col, 0.0, 1.0), height, roughness, metalness, ao, normal_strength=1.1
    )


def build_livery_tanker_hazard(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    u, v = uv_grid(size)
    shape = (size, size)
    grain = periodic_fbm(size, seed=241, octaves=4, base_freq=5)
    weld_rings = 1.0 - _smoothstep(0.008, 0.024, np.minimum((v * 5.0) % 1.0, 1.0 - ((v * 5.0) % 1.0)))

    tank_charcoal = _rgb(0.20, 0.22, 0.25, shape)
    tank_silver = _rgb(0.62, 0.65, 0.69, shape)
    haz_red = _rgb(0.84, 0.15, 0.12, shape)
    haz_yellow = _rgb(0.96, 0.76, 0.08, shape)

    chev = (((u * 12.0 + v * 8.0) % 1.0) > 0.5).astype(np.float64)
    haz_band = _lerp_rgb(haz_red, haz_yellow, chev)

    col = _lerp_rgb(tank_charcoal, tank_silver, _band_mask(v, 0.24, 0.76) * 0.45)
    col = _lerp_rgb(col, haz_yellow, _band_mask(v, 0.39, 0.42))
    col = _lerp_rgb(col, haz_band, _band_mask(v, 0.42, 0.58))
    col = _lerp_rgb(col, haz_yellow, _band_mask(v, 0.58, 0.61))
    col = col * (0.93 + 0.12 * grain[..., None])

    in_hazard = _band_mask(v, 0.39, 0.61)
    height = np.clip(0.48 + 0.14 * grain + 0.26 * weld_rings, 0.0, 1.0)
    roughness = np.clip(0.34 + 0.10 * (1.0 - grain) - 0.05 * in_hazard, 0.22, 0.52)
    metalness = np.clip((1.0 - in_hazard) * 0.55 + 0.30 * weld_rings, 0.04, 1.0)
    ao = np.clip(0.94 + 0.06 * grain - 0.10 * weld_rings, 0.78, 1.0)
    return write_pbr_material_set(
        out_dir, "livery_tanker_hazard", np.clip(col, 0.0, 1.0), height, roughness, metalness, ao, normal_strength=1.6
    )


def build_livery_boxcar_oxide(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    u, v = uv_grid(size)
    shape = (size, size)
    grain = periodic_fbm(size, seed=257, octaves=4, base_freq=6)
    ribs = np.clip(np.cos(math.tau * u * 10.0), -1.0, 1.0) * 0.5 + 0.5
    seams = _panel_seams(u, v, 5, 3, width=0.018)
    rivets = _rivet_grid(u, v, 20, 18, radius=0.14) * _panel_seams(u, v, 5, 3, width=0.07)

    oxide = _rgb(0.55, 0.20, 0.16, shape)
    stencil = _rgb(0.88, 0.84, 0.74, shape)
    steel_wear = _rgb(0.60, 0.62, 0.65, shape)

    stencil_mask = _band_mask(v, 0.26, 0.29) * (((u * 16.0) % 1.0 > 0.28).astype(np.float64))
    wear = np.clip(0.60 * rivets + 0.35 * (ribs > 0.88) * (grain > 0.58), 0.0, 1.0)

    col = oxide * (0.90 + 0.14 * grain[..., None] + 0.08 * ribs[..., None])
    col = _lerp_rgb(col, stencil, stencil_mask * 0.85)
    col = _lerp_rgb(col, steel_wear, wear * 0.60)

    height = np.clip(0.35 + 0.38 * ribs + 0.14 * grain - 0.18 * seams + 0.18 * rivets, 0.0, 1.0)
    roughness = np.clip(0.46 + 0.12 * (1.0 - grain) - 0.12 * wear, 0.28, 0.66)
    metalness = np.clip(0.05 + 0.85 * wear, 0.0, 1.0)
    ao = np.clip(0.86 + 0.14 * ribs - 0.20 * seams, 0.62, 1.0)
    return write_pbr_material_set(
        out_dir, "livery_boxcar_oxide", np.clip(col, 0.0, 1.0), height, roughness, metalness, ao, normal_strength=2.1
    )


def _build_corrugated_container(
    out_dir: Path,
    name: str,
    base_rgb: Tuple[float, float, float],
    seed: int,
    size: int = 256,
) -> Dict[str, Path]:
    u, v = uv_grid(size)
    shape = (size, size)
    grain = periodic_fbm(size, seed=seed, octaves=4, base_freq=5)
    # Trapezoidal ISO container vertical corrugations
    wave = np.sin(math.tau * u * 18.0)
    trap = np.clip(wave * 2.2, -1.0, 1.0) * 0.5 + 0.5
    frame_border = np.maximum(_band_mask(v, 0.0, 0.08), _band_mask(v, 0.92, 1.0))

    paint = _rgb(base_rgb[0], base_rgb[1], base_rgb[2], shape)
    wear_mask = np.clip((trap > 0.85) * (grain > 0.66) * 0.55 + frame_border * (grain > 0.70) * 0.45, 0.0, 1.0)
    col = paint * (0.88 + 0.14 * trap[..., None] + 0.10 * (grain[..., None] - 0.5))
    col = _lerp_rgb(col, _rgb(0.64, 0.66, 0.70, shape), wear_mask * 0.65)

    corrug_h = trap * (1.0 - frame_border) + 0.75 * frame_border
    height = np.clip(0.72 * corrug_h + 0.28 * grain, 0.0, 1.0)
    roughness = np.clip(0.40 + 0.10 * (1.0 - grain) - 0.10 * wear_mask, 0.25, 0.60)
    metalness = np.clip(0.06 + 0.85 * wear_mask, 0.0, 1.0)
    ao = np.clip(0.80 + 0.20 * corrug_h, 0.72, 1.0)
    return write_pbr_material_set(
        out_dir, name, np.clip(col, 0.0, 1.0), height, roughness, metalness, ao, normal_strength=2.4
    )


def build_container_teal(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    return _build_corrugated_container(out_dir, "container_teal", (0.09, 0.42, 0.50), seed=271, size=size)


def build_container_orange(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    return _build_corrugated_container(out_dir, "container_orange", (0.85, 0.35, 0.11), seed=283, size=size)


# ---------------------------------------------------------------------------
# 3. Structural, Bridge, Skyscraper, Diorama & Funny Props Materials
# ---------------------------------------------------------------------------

def build_bridge_steel_weathering(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    u, v = uv_grid(size)
    shape = (size, size)
    grain = periodic_fbm(size, seed=307, octaves=5, base_freq=5)
    seams = _panel_seams(u, v, 4, 4, width=0.022)
    rivets = _rivet_grid(u + 0.03, v + 0.03, 20, 20, radius=0.17) * _panel_seams(u + 0.03, v + 0.03, 4, 4, width=0.09)

    steel_grey = _rgb(0.42, 0.46, 0.50, shape)
    rust_patina = _rgb(0.44, 0.27, 0.20, shape)
    bare_edge = _rgb(0.66, 0.68, 0.72, shape)

    patina_mask = np.clip((grain - 0.45) * 1.6, 0.0, 1.0) * 0.42
    col = _lerp_rgb(steel_grey, rust_patina, patina_mask)
    col = _lerp_rgb(col, bare_edge, rivets * 0.55)
    col = col * (0.94 + 0.10 * grain[..., None] - 0.12 * seams[..., None])

    height = np.clip(0.48 + 0.18 * grain - 0.24 * seams + 0.28 * rivets, 0.0, 1.0)
    roughness = np.clip(0.42 + 0.18 * patina_mask - 0.10 * rivets, 0.26, 0.68)
    metalness = np.clip(0.78 - 0.45 * patina_mask + 0.22 * rivets, 0.25, 1.0)
    ao = np.clip(0.94 - 0.26 * seams + 0.05 * rivets, 0.62, 1.0)
    return write_pbr_material_set(
        out_dir, "bridge_steel_weathering", np.clip(col, 0.0, 1.0), height, roughness, metalness, ao, normal_strength=2.0
    )


def build_concrete_pier(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    u, v = uv_grid(size)
    shape = (size, size)
    agg = periodic_fbm(size, seed=317, octaves=5, base_freq=6)
    pores = periodic_cellular(size, seed=331, num_cells=48)
    form_lines = _panel_seams(u, v, 3, 6, width=0.015)
    tie_holes = _rivet_grid(u + 0.16, v + 0.08, 6, 12, radius=0.09)

    base = _rgb(0.60, 0.59, 0.56, shape)
    col = base * (0.90 + 0.16 * agg[..., None] + 0.05 * pores[..., None] - 0.08 * form_lines[..., None] - 0.14 * tie_holes[..., None])
    height = np.clip(0.55 + 0.24 * agg + 0.12 * pores - 0.18 * form_lines - 0.30 * tie_holes, 0.0, 1.0)
    roughness = np.clip(0.82 + 0.10 * (1.0 - agg), 0.70, 0.94)
    ao = np.clip(0.95 - 0.18 * form_lines - 0.28 * tie_holes - 0.08 * (1.0 - pores), 0.60, 1.0)
    return write_pbr_material_set(
        out_dir, "concrete_pier", np.clip(col, 0.0, 1.0), height, roughness, 0.0, ao, normal_strength=1.8
    )


def build_concrete_fracture_core(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    u, v = uv_grid(size)
    shape = (size, size)
    stones_coarse = 1.0 - periodic_cellular(size, seed=347, num_cells=48)
    stones_fine = 1.0 - periodic_cellular(size, seed=349, num_cells=112)
    grit = periodic_fbm(size, seed=353, octaves=5, base_freq=7)
    cracks = np.clip(1.0 - _smoothstep(0.0, 0.14, np.abs(grit - 0.50)), 0.0, 1.0)

    # Distorted broken rebar mesh & cross-section stubs
    du = u + 0.025 * (grit - 0.5)
    dv = v + 0.025 * (stones_coarse - 0.5)
    rebar_u = 1.0 - _smoothstep(0.015, 0.032, np.minimum((du * 3.0) % 1.0, 1.0 - ((du * 3.0) % 1.0)))
    rebar_v = 1.0 - _smoothstep(0.015, 0.032, np.minimum((dv * 3.0) % 1.0, 1.0 - ((dv * 3.0) % 1.0)))
    rebar = np.clip(np.maximum(rebar_u, rebar_v) * _smoothstep(0.36, 0.56, grit), 0.0, 1.0)

    agg_tone = 0.62 * stones_coarse + 0.38 * stones_fine
    core_stone = _rgb(0.46, 0.44, 0.41, shape) * (0.72 + 0.48 * agg_tone[..., None] - 0.24 * cracks[..., None])
    rebar_steel = _rgb(0.52, 0.37, 0.29, shape)
    col = _lerp_rgb(core_stone, rebar_steel, rebar)

    height = np.clip(0.50 * stones_coarse + 0.28 * stones_fine + 0.14 * grit - 0.28 * cracks + 0.26 * rebar, 0.0, 1.0)
    roughness = np.clip(0.90 - 0.46 * rebar + 0.06 * (1.0 - agg_tone), 0.34, 0.96)
    metalness = np.clip(0.94 * rebar, 0.0, 1.0)
    ao = np.clip(0.62 + 0.38 * agg_tone - 0.28 * cracks, 0.42, 1.0)
    return write_pbr_material_set(
        out_dir, "concrete_fracture_core", np.clip(col, 0.0, 1.0), height, roughness, metalness, ao, normal_strength=3.2
    )


def build_skyscraper_curtain_glass(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    u, v = uv_grid(size)
    shape = (size, size)
    shimmer = periodic_fbm(size, seed=367, octaves=3, base_freq=3)
    mullion_u = 1.0 - _smoothstep(0.022, 0.040, np.minimum((u * 4.0) % 1.0, 1.0 - ((u * 4.0) % 1.0)))
    mullion_v = 1.0 - _smoothstep(0.028, 0.048, np.minimum((v * 3.0) % 1.0, 1.0 - ((v * 3.0) % 1.0)))
    mullion = np.maximum(mullion_u, mullion_v)
    spandrel = _band_mask((v * 3.0) % 1.0, 0.0, 0.20) * (1.0 - mullion)

    glass = _rgb(0.14, 0.30, 0.42, shape) * (0.90 + 0.20 * shimmer[..., None])
    spandrel_col = _rgb(0.09, 0.16, 0.22, shape)
    aluminum = _rgb(0.72, 0.75, 0.79, shape)

    col = _lerp_rgb(glass, spandrel_col, spandrel)
    col = _lerp_rgb(col, aluminum, mullion)

    height = np.clip(0.35 + 0.04 * shimmer + 0.55 * mullion - 0.06 * spandrel, 0.0, 1.0)
    roughness = np.clip(0.08 + 0.16 * spandrel + 0.20 * mullion, 0.06, 0.36)
    metalness = np.clip(0.12 + 0.88 * mullion, 0.0, 1.0)
    ao = np.clip(0.97 - 0.16 * (1.0 - mullion) * _panel_seams(u, v, 4, 3, width=0.07), 0.78, 1.0)
    return write_pbr_material_set(
        out_dir, "skyscraper_curtain_glass", np.clip(col, 0.0, 1.0), height, roughness, metalness, ao, normal_strength=1.9
    )


def build_brick_commercial(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    u, v = uv_grid(size)
    shape = (size, size)
    grain = periodic_fbm(size, seed=379, octaves=4, base_freq=7)
    rows = 16.0
    cols = 8.0
    row_idx = np.floor(v * rows)
    u_stagger = (u * cols + 0.5 * (row_idx % 2.0)) % 1.0
    v_cell = (v * rows) % 1.0

    mortar_u = 1.0 - _smoothstep(0.03, 0.06, np.minimum(u_stagger, 1.0 - u_stagger))
    mortar_v = 1.0 - _smoothstep(0.05, 0.10, np.minimum(v_cell, 1.0 - v_cell))
    mortar = np.maximum(mortar_u, mortar_v)

    # Deterministic per-brick color variation
    brick_hash = np.sin((np.floor(u * cols + 0.5 * (row_idx % 2.0)) * 12.9898 + row_idx * 78.233)) * 0.5 + 0.5
    brick_col = _rgb(0.56, 0.24, 0.18, shape) * (0.84 + 0.24 * brick_hash[..., None] + 0.12 * (grain[..., None] - 0.5))
    mortar_col = _rgb(0.62, 0.60, 0.56, shape)
    col = _lerp_rgb(brick_col, mortar_col, mortar)

    height = np.clip(0.72 * (1.0 - mortar) + 0.22 * grain, 0.0, 1.0)
    roughness = np.clip(0.80 + 0.10 * mortar + 0.06 * (1.0 - grain), 0.72, 0.94)
    ao = np.clip(0.98 - 0.30 * mortar, 0.66, 1.0)
    return write_pbr_material_set(
        out_dir, "brick_commercial", np.clip(col, 0.0, 1.0), height, roughness, 0.0, ao, normal_strength=2.3
    )


def build_timber_sleeper(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    fibers = periodic_fbm(size, seed=397, octaves=5, base_freq=4, anisotropy_xy=(1, 10))
    knots = periodic_fbm(size, seed=401, octaves=3, base_freq=3)
    shape = (size, size)
    wood_dark = _rgb(0.24, 0.16, 0.11, shape)
    wood_light = _rgb(0.39, 0.27, 0.18, shape)
    col = _lerp_rgb(wood_dark, wood_light, fibers) * (0.90 + 0.18 * knots[..., None])

    height = np.clip(0.68 * fibers + 0.32 * knots, 0.0, 1.0)
    roughness = np.clip(0.82 + 0.10 * (1.0 - fibers), 0.72, 0.94)
    ao = np.clip(0.80 + 0.20 * fibers, 0.72, 1.0)
    return write_pbr_material_set(
        out_dir, "timber_sleeper", np.clip(col, 0.0, 1.0), height, roughness, 0.0, ao, normal_strength=2.2
    )


def build_gravel_ballast(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    stones1 = 1.0 - periodic_cellular(size, seed=419, num_cells=64)
    stones2 = 1.0 - periodic_cellular(size, seed=421, num_cells=110)
    grit = periodic_fbm(size, seed=431, octaves=4, base_freq=8)
    height = np.clip(0.55 * stones1 + 0.30 * stones2 + 0.15 * grit, 0.0, 1.0)

    shape = (size, size)
    col = _rgb(0.45, 0.44, 0.42, shape) * (0.74 + 0.42 * height[..., None] + 0.12 * (grit[..., None] - 0.5))
    roughness = np.clip(0.90 + 0.06 * (1.0 - height), 0.82, 0.98)
    ao = np.clip(0.62 + 0.38 * height, 0.55, 1.0)
    return write_pbr_material_set(
        out_dir, "gravel_ballast", np.clip(col, 0.0, 1.0), height, roughness, 0.0, ao, normal_strength=3.1
    )


def build_rock_canyon(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    _, v = uv_grid(size)
    strata = periodic_fbm(size, seed=439, octaves=4, base_freq=3, anisotropy_xy=(1, 7))
    cracks = periodic_cellular(size, seed=443, num_cells=32)
    bands = 0.5 + 0.5 * np.sin(math.tau * (v * 6.0 + 0.35 * strata))
    height = np.clip(0.48 * strata + 0.34 * cracks + 0.18 * bands, 0.0, 1.0)

    shape = (size, size)
    sandstone = _rgb(0.58, 0.43, 0.32, shape)
    basalt = _rgb(0.38, 0.33, 0.30, shape)
    col = _lerp_rgb(basalt, sandstone, bands) * (0.82 + 0.30 * height[..., None])
    roughness = np.clip(0.86 + 0.08 * (1.0 - height), 0.76, 0.96)
    ao = np.clip(0.68 + 0.32 * cracks, 0.60, 1.0)
    return write_pbr_material_set(
        out_dir, "rock_canyon", np.clip(col, 0.0, 1.0), height, roughness, 0.0, ao, normal_strength=2.7
    )


def build_funny_pin_enamel(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    _, v = uv_grid(size)
    shape = (size, size)
    gloss = periodic_fbm(size, seed=457, octaves=2, base_freq=3)
    ivory = _rgb(0.96, 0.94, 0.89, shape)
    crimson = _rgb(0.86, 0.12, 0.14, shape)
    stripes = np.maximum(_band_mask(v, 0.58, 0.65), _band_mask(v, 0.70, 0.77))
    col = _lerp_rgb(ivory, crimson, stripes) * (0.98 + 0.04 * gloss[..., None])

    height = np.clip(0.50 + 0.04 * gloss + 0.08 * stripes, 0.0, 1.0)
    roughness = np.clip(0.14 + 0.04 * (1.0 - gloss), 0.10, 0.22)
    return write_pbr_material_set(
        out_dir, "funny_pin_enamel", np.clip(col, 0.0, 1.0), height, roughness, 0.0, 0.98, normal_strength=0.6
    )


def build_funny_watermelon(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    u, _ = uv_grid(size)
    shape = (size, size)
    wobble = periodic_fbm(size, seed=463, octaves=4, base_freq=4)
    stripe_wave = np.sin(math.tau * (u * 10.0 + 0.16 * (wobble - 0.5)))
    stripe_mask = _smoothstep(-0.18, 0.22, stripe_wave)

    rind_dark = _rgb(0.08, 0.32, 0.12, shape)
    rind_light = _rgb(0.38, 0.72, 0.24, shape)
    col = _lerp_rgb(rind_dark, rind_light, stripe_mask) * (0.94 + 0.12 * wobble[..., None])

    height = np.clip(0.45 + 0.16 * wobble + 0.10 * stripe_mask, 0.0, 1.0)
    roughness = np.clip(0.22 + 0.08 * (1.0 - wobble), 0.16, 0.34)
    return write_pbr_material_set(
        out_dir, "funny_watermelon", np.clip(col, 0.0, 1.0), height, roughness, 0.0, 0.96, normal_strength=0.9
    )


# ---------------------------------------------------------------------------
# 4. Companion Train & Scenic Detail Materials (glass, headlamps, firebox, steam plate, pine)
# ---------------------------------------------------------------------------

def build_steam_enamel_black(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    u, v = uv_grid(size)
    shape = (size, size)
    sheen = periodic_fbm(size, seed=503, octaves=4, base_freq=5)
    seams = _panel_seams(u, v, 4, 4, width=0.018)
    rivets = _rivet_grid(u + 0.025, v + 0.025, 20, 20, radius=0.15) * _panel_seams(u + 0.025, v + 0.025, 4, 4, width=0.08)

    base = _rgb(0.14, 0.15, 0.17, shape) * (0.90 + 0.20 * sheen[..., None])
    col = _lerp_rgb(base, _rgb(0.52, 0.54, 0.58, shape), rivets * 0.55)
    height = np.clip(0.48 + 0.12 * sheen - 0.22 * seams + 0.26 * rivets, 0.0, 1.0)
    roughness = np.clip(0.32 + 0.10 * (1.0 - sheen) - 0.08 * rivets, 0.22, 0.48)
    metalness = np.clip(0.35 + 0.65 * rivets, 0.25, 1.0)
    ao = np.clip(0.95 - 0.22 * seams, 0.68, 1.0)
    return write_pbr_material_set(
        out_dir, "steam_enamel_black", np.clip(col, 0.0, 1.0), height, roughness, metalness, ao, normal_strength=1.6
    )


def build_cab_glass_dark(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    u, v = uv_grid(size)
    shape = (size, size)
    subtle = periodic_fbm(size, seed=509, octaves=2, base_freq=2)
    gasket = _panel_seams(u, v, 2, 2, width=0.02)
    glass = _rgb(0.07, 0.12, 0.17, shape) * (0.94 + 0.12 * subtle[..., None])
    col = _lerp_rgb(glass, _rgb(0.14, 0.15, 0.16, shape), gasket)
    height = np.clip(0.50 + 0.02 * subtle + 0.22 * gasket, 0.0, 1.0)
    roughness = np.clip(0.07 + 0.48 * gasket, 0.06, 0.60)
    return write_pbr_material_set(
        out_dir, "cab_glass_dark", np.clip(col, 0.0, 1.0), height, roughness, 0.10, 0.98, normal_strength=0.7
    )


def build_headlamp_warm(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    u, v = uv_grid(size)
    shape = (size, size)
    dx, dy = u - 0.5, v - 0.5
    rad = np.sqrt(dx * dx + dy * dy) * 2.0
    fresnel_rings = 0.5 + 0.5 * np.cos(math.tau * rad * 6.0)
    core = 1.0 - _smoothstep(0.0, 0.92, rad)

    albedo = _lerp_rgb(_rgb(0.68, 0.64, 0.56, shape), _rgb(1.0, 0.95, 0.82, shape), core)
    emissive = _lerp_rgb(_rgb(0.28, 0.20, 0.08, shape), _rgb(1.0, 0.90, 0.68, shape), np.clip(core * 0.85 + 0.15 * fresnel_rings, 0.0, 1.0))
    height = np.clip(0.50 + 0.20 * core + 0.08 * fresnel_rings, 0.0, 1.0)
    return write_pbr_material_set(
        out_dir,
        "headlamp_warm",
        np.clip(albedo, 0.0, 1.0),
        height,
        roughness=0.10,
        metalness=0.0,
        ao=1.0,
        normal_strength=0.8,
        emissive=np.clip(emissive, 0.0, 1.0),
    )


def build_firebox_glow(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    shape = (size, size)
    coals = periodic_cellular(size, seed=521, num_cells=52)
    embers = periodic_fbm(size, seed=523, octaves=4, base_freq=5)
    hot = np.clip((1.0 - coals) * 0.75 + embers * 0.45 - 0.20, 0.0, 1.0)

    crust = _rgb(0.11, 0.09, 0.09, shape)
    ember_col = _rgb(1.0, 0.42, 0.08, shape)
    albedo = _lerp_rgb(crust, ember_col, hot * 0.75)
    emissive = _lerp_rgb(_rgb(0.04, 0.01, 0.0, shape), _rgb(1.0, 0.48, 0.10, shape), hot)
    height = np.clip(0.65 * coals + 0.35 * embers, 0.0, 1.0)
    return write_pbr_material_set(
        out_dir,
        "firebox_glow",
        np.clip(albedo, 0.0, 1.0),
        height,
        roughness=0.84,
        metalness=0.0,
        ao=np.clip(0.60 + 0.40 * coals, 0.55, 1.0),
        normal_strength=2.5,
        emissive=np.clip(emissive, 0.0, 1.0),
    )


def build_foliage_pine(out_dir: Path, size: int = 256) -> Dict[str, Path]:
    needles = periodic_fbm(size, seed=541, octaves=5, base_freq=7)
    clusters = 1.0 - periodic_cellular(size, seed=547, num_cells=48)
    height = np.clip(0.55 * needles + 0.45 * clusters, 0.0, 1.0)
    shape = (size, size)
    deep_pine = _rgb(0.08, 0.22, 0.11, shape)
    fresh_tip = _rgb(0.20, 0.42, 0.20, shape)
    col = _lerp_rgb(deep_pine, fresh_tip, height)
    roughness = np.clip(0.76 + 0.12 * (1.0 - height), 0.68, 0.90)
    ao = np.clip(0.62 + 0.38 * clusters, 0.56, 1.0)
    return write_pbr_material_set(
        out_dir, "foliage_pine", np.clip(col, 0.0, 1.0), height, roughness, 0.0, ao, normal_strength=2.3
    )


TEXTURE_BUILDERS: Tuple[Tuple[str, Callable[[Path, int], Dict[str, Path]]], ...] = (
    ("steel_brushed", build_steel_brushed),
    ("chrome_trim", build_chrome_trim),
    ("iron_cast_dark", build_iron_cast_dark),
    ("brass_polished", build_brass_polished),
    ("livery_freight_amber_red", build_livery_freight_amber_red),
    ("livery_bullet_white_cobalt", build_livery_bullet_white_cobalt),
    ("livery_tanker_hazard", build_livery_tanker_hazard),
    ("livery_boxcar_oxide", build_livery_boxcar_oxide),
    ("container_teal", build_container_teal),
    ("container_orange", build_container_orange),
    ("bridge_steel_weathering", build_bridge_steel_weathering),
    ("concrete_pier", build_concrete_pier),
    ("concrete_fracture_core", build_concrete_fracture_core),
    ("skyscraper_curtain_glass", build_skyscraper_curtain_glass),
    ("brick_commercial", build_brick_commercial),
    ("timber_sleeper", build_timber_sleeper),
    ("gravel_ballast", build_gravel_ballast),
    ("rock_canyon", build_rock_canyon),
    ("funny_pin_enamel", build_funny_pin_enamel),
    ("funny_watermelon", build_funny_watermelon),
    ("steam_enamel_black", build_steam_enamel_black),
    ("cab_glass_dark", build_cab_glass_dark),
    ("headlamp_warm", build_headlamp_warm),
    ("firebox_glow", build_firebox_glow),
    ("foliage_pine", build_foliage_pine),
)


def build_all_textures(textures_dir: Path | None = None, size: int = 256) -> Dict[str, Dict[str, Path]]:
    """Builds all shared lossless WebP PBR material sets and returns their path dictionary."""
    out_dir = (textures_dir or (REPO_ROOT / "public" / "assets" / "textures")).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    registry: Dict[str, Dict[str, Path]] = {}
    for mat_name, builder_fn in TEXTURE_BUILDERS:
        paths = builder_fn(out_dir, size)
        digest = hashlib.sha256()
        for role in sorted(paths.keys()):
            ok, reason = verify_lossless_webp(paths[role])
            if not ok:
                raise RuntimeError(f"Texture '{mat_name}' ({role}) failed lossless WebP verification: {reason}")
            digest.update(paths[role].read_bytes())
        registry[mat_name] = paths
        print(f"[textures] PASS {mat_name:<28} ({len(paths)} lossless .webp maps, sha256={digest.hexdigest()[:12]})")

    return registry


if __name__ == "__main__":
    built = build_all_textures()
    print(f"[textures] Built {len(built)} PBR material sets cleanly.")
