"""Deterministic seamless PBR texture builder and lossless WebP verifier.

Generates seamless periodic PBR texture sets (_albedo.webp, _normal.webp, _orm.webp,
and optional _emissive.webp) obeying the adapted JamesIV4/art-pipeline conventions:
  * Albedo: 8-bit sRGB lossless WebP (bright reflectance 0.58-0.88 on bare metals)
  * Normal: 8-bit Non-Color OpenGL (+Y green up) tangent-space normal map
  * ORM:    8-bit Non-Color packed R = Ambient Occlusion, G = Roughness, B = Metalness
  * Storage: Verified 8-bit lossless WebP (RIFF....WEBPVP8L chunk, exact=True)
"""
from __future__ import annotations

import math
from pathlib import Path
from typing import Dict, Optional, Tuple

import numpy as np
from PIL import Image


def uv_grid(size: int) -> Tuple[np.ndarray, np.ndarray]:
    """Returns periodic [0, 1) (u, v) float64 grids of shape (size, size).
    u increases left-to-right (col), v increases bottom-to-top (1 - row/size).
    """
    lin = np.arange(size, dtype=np.float64) / float(size)
    u, row_norm = np.meshgrid(lin, lin)
    v = 1.0 - row_norm
    return u, v


def periodic_fbm(
    size: int,
    seed: int,
    octaves: int = 5,
    base_freq: int = 3,
    persistence: float = 0.52,
    anisotropy_xy: Tuple[int, int] = (1, 1),
) -> np.ndarray:
    """Strictly tileable periodic multi-octave Fourier/spectral noise normalized to [0, 1]."""
    rng = np.random.default_rng(seed)
    u, row_norm = np.meshgrid(
        np.arange(size, dtype=np.float64) / float(size),
        np.arange(size, dtype=np.float64) / float(size),
    )
    acc = np.zeros((size, size), dtype=np.float64)
    amp = 1.0
    ax, ay = max(1, int(anisotropy_xy[0])), max(1, int(anisotropy_xy[1]))

    for octave in range(octaves):
        freq_scale = base_freq * (2**octave)
        # Sum 6 randomized integer harmonic waves per octave (exact periodic boundary)
        octave_field = np.zeros((size, size), dtype=np.float64)
        for _ in range(6):
            kx = int(rng.integers(-freq_scale * ax, freq_scale * ax + 1))
            ky = int(rng.integers(-freq_scale * ay, freq_scale * ay + 1))
            if kx == 0 and ky == 0:
                kx = ax
            phase = float(rng.uniform(0.0, math.tau))
            octave_field += np.cos(math.tau * (kx * u + ky * row_norm) + phase)
        acc += amp * (octave_field / 6.0)
        amp *= persistence

    lo, hi = float(acc.min()), float(acc.max())
    if hi - lo < 1e-12:
        return np.full((size, size), 0.5, dtype=np.float64)
    return (acc - lo) / (hi - lo)


def periodic_cellular(size: int, seed: int, num_cells: int = 24) -> np.ndarray:
    """Tileable Voronoi F1 cellular distance field in [0, 1] on the unit torus."""
    rng = np.random.default_rng(seed)
    pts = rng.uniform(0.0, 1.0, size=(num_cells, 2))
    lin = np.arange(size, dtype=np.float64) / float(size)
    gx, gy = np.meshgrid(lin, lin)

    min_d2 = np.full((size, size), 10.0, dtype=np.float64)
    for px, py in pts:
        dx = np.abs(gx - px)
        dx = np.minimum(dx, 1.0 - dx)
        dy = np.abs(gy - py)
        dy = np.minimum(dy, 1.0 - dy)
        d2 = dx * dx + dy * dy
        min_d2 = np.minimum(min_d2, d2)

    dist = np.sqrt(min_d2)
    hi = float(dist.max())
    return dist / hi if hi > 1e-12 else np.zeros((size, size), dtype=np.float64)


def derive_normal_map_opengl(height_field: np.ndarray, strength: float = 2.0) -> np.ndarray:
    """Derives an 8-bit tangent-space OpenGL (+Y green up) normal map from a periodic height field.

    In image coordinates (row 0 = top = high V):
      * dH/dU = (H[:, x+1] - H[:, x-1]) * 0.5   -> nx = -dH/dU * strength
      * dH/dRow = (H[y+1, :] - H[y-1, :]) * 0.5 -> dH/dV = -dH/dRow -> ny = -dH/dV = +dH/dRow * strength
    """
    h = np.asarray(height_field, dtype=np.float64)
    # Periodic Sobel filter for crisp, isotropic micro-relief without seam discontinuities
    h_ul = np.roll(np.roll(h, 1, axis=0), 1, axis=1)
    h_uc = np.roll(h, 1, axis=0)
    h_ur = np.roll(np.roll(h, 1, axis=0), -1, axis=1)
    h_ml = np.roll(h, 1, axis=1)
    h_mr = np.roll(h, -1, axis=1)
    h_dl = np.roll(np.roll(h, -1, axis=0), 1, axis=1)
    h_dc = np.roll(h, -1, axis=0)
    h_dr = np.roll(np.roll(h, -1, axis=0), -1, axis=1)

    dh_du = ((h_ur + 2.0 * h_mr + h_dr) - (h_ul + 2.0 * h_ml + h_dl)) / 8.0
    dh_drow = ((h_dl + 2.0 * h_dc + h_dr) - (h_ul + 2.0 * h_uc + h_ur)) / 8.0

    nx = -dh_du * float(strength)
    ny = dh_drow * float(strength)
    nz = np.ones_like(h)

    inv_len = 1.0 / np.sqrt(np.maximum(1e-12, nx * nx + ny * ny + nz * nz))
    nx *= inv_len
    ny *= inv_len
    nz *= inv_len

    rgb = np.stack([0.5 * nx + 0.5, 0.5 * ny + 0.5, 0.5 * nz + 0.5], axis=-1)
    return np.clip(np.rint(rgb * 255.0), 0, 255).astype(np.uint8)


def pack_orm_map(
    ao: np.ndarray | float,
    roughness: np.ndarray | float,
    metalness: np.ndarray | float,
    shape: Optional[Tuple[int, int]] = None,
) -> np.ndarray:
    """Packs Ambient Occlusion (R), Roughness (G), and Metalness (B) into an 8-bit RGB uint8 array."""
    for candidate in (ao, roughness, metalness):
        if isinstance(candidate, np.ndarray) and candidate.ndim == 2:
            shape = candidate.shape
            break
    if shape is None:
        raise ValueError("pack_orm_map requires at least one 2D array or an explicit shape=(H, W)")

    def _to_2d(val: np.ndarray | float) -> np.ndarray:
        if isinstance(val, np.ndarray):
            return np.clip(val.astype(np.float64), 0.0, 1.0)
        return np.full(shape, float(np.clip(val, 0.0, 1.0)), dtype=np.float64)

    r_ao = _to_2d(ao)
    g_rough = _to_2d(roughness)
    b_metal = _to_2d(metalness)
    orm = np.stack([r_ao, g_rough, b_metal], axis=-1)
    return np.clip(np.rint(orm * 255.0), 0, 255).astype(np.uint8)


def to_uint8_rgb(rgb_float: np.ndarray) -> np.ndarray:
    """Converts a [0, 1] float RGB array (H, W, 3) to uint8 [0, 255]."""
    arr = np.asarray(rgb_float, dtype=np.float64)
    if arr.ndim != 3 or arr.shape[2] not in (3, 4):
        raise ValueError(f"Expected (H, W, 3) or (H, W, 4) image array, got {arr.shape}")
    return np.clip(np.rint(arr * 255.0), 0, 255).astype(np.uint8)


def verify_lossless_webp(path: Path | str) -> Tuple[bool, str]:
    """Inspects binary RIFF container headers to confirm a file is an 8-bit lossless VP8L WebP."""
    p = Path(path)
    if not p.exists():
        return False, f"missing file: {p}"
    if p.suffix.lower() != ".webp":
        return False, f"expected .webp extension, got '{p.suffix}'"
    raw = p.read_bytes()
    if len(raw) < 21:
        return False, f"file too short to be valid WebP ({len(raw)} bytes)"
    if raw[0:4] != b"RIFF" or raw[8:12] != b"WEBP":
        return False, "invalid RIFF/WEBP header signature"

    # Walk top-level RIFF chunks after 'WEBP' to locate the image bitstream chunk (VP8L vs lossy VP8 )
    offset = 12
    found_vp8l = False
    found_lossy_vp8 = False
    while offset + 8 <= len(raw):
        chunk_type = raw[offset : offset + 4]
        chunk_len = int.from_bytes(raw[offset + 4 : offset + 8], "little")
        if chunk_type == b"VP8L":
            # VP8L lossless signature byte 0x2f
            if offset + 9 <= len(raw) and raw[offset + 8] == 0x2F:
                found_vp8l = True
            else:
                return False, "corrupt VP8L lossless bitstream signature"
        elif chunk_type == b"VP8 ":
            found_lossy_vp8 = True
        offset += 8 + chunk_len + (chunk_len & 1)

    if found_lossy_vp8:
        return False, "WebP uses lossy 'VP8 ' bitstream instead of lossless 'VP8L'"
    if not found_vp8l:
        return False, "WebP missing lossless 'VP8L' bitstream chunk"
    return True, "ok"


def save_lossless_webp(image_uint8: np.ndarray, out_path: Path | str) -> Path:
    """Writes an 8-bit RGB/RGBA numpy array as a verified lossless WebP (exact=True)."""
    arr = np.asarray(image_uint8)
    if arr.dtype != np.uint8:
        arr = to_uint8_rgb(arr)
    mode = "RGBA" if (arr.ndim == 3 and arr.shape[2] == 4) else "RGB"

    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    img = Image.fromarray(arr, mode=mode)
    img.save(str(out), format="WEBP", lossless=True, exact=True, quality=100, method=4)

    ok, reason = verify_lossless_webp(out)
    if not ok:
        raise RuntimeError(f"Lossless WebP verification failed for {out}: {reason}")
    return out


def write_pbr_material_set(
    out_dir: Path | str,
    name: str,
    albedo: np.ndarray,
    height_field: np.ndarray,
    roughness: np.ndarray | float,
    metalness: np.ndarray | float,
    ao: np.ndarray | float = 1.0,
    normal_strength: float = 2.0,
    emissive: Optional[np.ndarray] = None,
) -> Dict[str, Path]:
    """Writes a matched (<name>_albedo.webp, <name>_normal.webp, <name>_orm.webp, optional _emissive.webp) set."""
    base = Path(out_dir)
    base.mkdir(parents=True, exist_ok=True)

    albedo_u8 = albedo if albedo.dtype == np.uint8 else to_uint8_rgb(albedo)
    normal_u8 = derive_normal_map_opengl(height_field, strength=normal_strength)
    orm_u8 = pack_orm_map(ao=ao, roughness=roughness, metalness=metalness, shape=height_field.shape)

    paths: Dict[str, Path] = {
        "albedo": save_lossless_webp(albedo_u8, base / f"{name}_albedo.webp"),
        "normal": save_lossless_webp(normal_u8, base / f"{name}_normal.webp"),
        "orm": save_lossless_webp(orm_u8, base / f"{name}_orm.webp"),
    }
    if emissive is not None:
        emissive_u8 = emissive if emissive.dtype == np.uint8 else to_uint8_rgb(emissive)
        paths["emissive"] = save_lossless_webp(emissive_u8, base / f"{name}_emissive.webp")
    return paths


def make_brushed_steel_set(out_dir: Path | str, name: str = "steel_brushed", size: int = 256, seed: int = 101) -> Dict[str, Path]:
    """Generates a calibrated true-metal (metalness=1.0, reflectance ~0.68 sRGB) brushed steel PBR set."""
    streaks = periodic_fbm(size, seed=seed, octaves=4, base_freq=4, anisotropy_xy=(1, 8))
    micro = periodic_fbm(size, seed=seed + 17, octaves=3, base_freq=6, anisotropy_xy=(2, 2))
    height = 0.72 * streaks + 0.28 * micro

    base_refl = 0.66 + 0.07 * (streaks - 0.5) + 0.03 * (micro - 0.5)
    albedo = np.stack([base_refl * 0.98, base_refl * 0.99, np.clip(base_refl * 1.02, 0.0, 1.0)], axis=-1)
    roughness = np.clip(0.32 + 0.10 * (1.0 - streaks), 0.18, 0.52)
    ao = np.clip(0.92 + 0.08 * height, 0.82, 1.0)
    return write_pbr_material_set(
        out_dir=out_dir,
        name=name,
        albedo=albedo,
        height_field=height,
        roughness=roughness,
        metalness=1.0,
        ao=ao,
        normal_strength=1.4,
    )
