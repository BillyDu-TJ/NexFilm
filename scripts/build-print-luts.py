"""Bake NexFilm's Print-Only datasheet LUTs and the Phase 3.2 audit grids.

Every colour/cinema/B&W print LUT takes the normalized 10-bit Cineon code
(95..1023, with the shoulder above 685 reserved for >1.0 highlight headroom)
and returns Display sRGB. The model uses only public datasheet spectra and
H&D curves vendored under scripts/print-lut-data/. No spektrafilm export,
printer ICC profile, or scanner table is read.

Inputs are read-only. The script writes:
  - assets/luts/*.cube.gz (17 print LUTs, 33^3)
  - assets/luts/manifest.json (catalog metadata incl. stage routing)
  - target/phase32-visual-audit/lut-metrics.json and the comparison grids

Run: python scripts/build-print-luts.py [--no-grids]
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import math
from dataclasses import dataclass
from pathlib import Path

import numpy as np

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError as error:  # only needed for the optional audit grids
    if "build" in str(error):
        Image = None
        ImageDraw = None
        ImageFont = None
    else:
        raise

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "scripts" / "print-lut-data"
LUT_DIR = ROOT / "assets" / "luts"
AUDIT_DIR = ROOT / "target" / "phase32-visual-audit"
SOURCE_IMAGES = {
    "portrait": ROOT / "website" / "public" / "gallery" / "portra-400-pos.webp",
    "landscape": ROOT / "website" / "public" / "gallery" / "kodak-gold-200-pos.webp",
}

WL = np.arange(380.0, 781.0, 5.0)
GRID_SIZE = 33
BLACK_CODE = 95.0 / 1023.0
WHITE_CODE = 685.0 / 1023.0
CIN_BLACK_CODE = 95.0
CIN_WHITE_CODE = 685.0
MIDGRAY_SRGB = 0.4614

BW_DMIN = 0.055
BW_DMAX = 2.450
BW_MID_DENSITY = 0.720
WHITE_DENSITY_OFFSET = 0.012
BW_F_BLACK = 0.970
BW_F_WHITE = 0.0
BW_S_BLACK = 0.06
BW_S_WHITE = 0.94
CIN_OFFSET = 10.0 ** ((CIN_BLACK_CODE - CIN_WHITE_CODE) / 300.0)
CIN_MID_CODE = CIN_WHITE_CODE + 300.0 * math.log10(0.18 * (1.0 - CIN_OFFSET) + CIN_OFFSET)
BW_S_MID = (CIN_MID_CODE - CIN_BLACK_CODE) / (CIN_WHITE_CODE - CIN_BLACK_CODE)
BW_F_MID = (BW_MID_DENSITY - BW_DMIN) / (BW_DMAX - BW_DMIN)

SRGB_TO_XYZ = np.array(
    [
        [0.4124564, 0.3575761, 0.1804375],
        [0.2126729, 0.7151522, 0.0721750],
        [0.0193339, 0.1191920, 0.9503041],
    ],
    dtype=np.float64,
)
XYZ_TO_SRGB = np.linalg.inv(SRGB_TO_XYZ)
BRADFORD = np.array(
    [
        [0.8951, 0.2664, -0.1614],
        [-0.7502, 1.7135, 0.0367],
        [0.0389, -0.0685, 1.0296],
    ],
    dtype=np.float64,
)
D65_WHITE = np.array([0.95047, 1.0, 1.08883])


@dataclass(frozen=True)
class Paper:
    key: str
    stable_id: str
    title: str
    file: str
    category: str
    name_en: str
    name_zh: str
    dye_csv: str | None
    illuminant: str | None
    hd_csv: str | None
    hd_contrast: float
    synthetic_hd: bool
    synthetic_hd_kind: str
    effective_dmin: float
    effective_dmax: float
    dye_separation: float
    base_illuminant: str | None
    adapt_strength: float
    chroma_scale: float
    chroma_limit: float
    unmix_strength: float
    mid_bias_rgb: tuple[float, float, float]
    white_bias_rgb: tuple[float, float, float]
    iso_range: tuple[int, int] | None
    license: str
    source: str
    description: str

    @property
    def is_bw(self) -> bool:
        return self.iso_range is not None


def color_paper(
    key: str,
    title: str,
    name_en: str,
    name_zh: str,
    category: str,
    dye_csv: str,
    illuminant: str,
    hd_csv: str,
    *,
    hd_contrast: float = 1.0,
    synthetic_hd: bool = False,
    synthetic_hd_kind: str = "ra4",
    effective_dmin: float = 0.070,
    effective_dmax: float = 2.600,
    dye_separation: float = 0.60,
    base_illuminant: str | None = None,
    adapt_strength: float = 1.0,
    chroma_scale: float = 1.0,
    chroma_limit: float = 100.0,
    unmix_strength: float = 0.0,
    mid_bias_rgb: tuple[float, float, float] = (0.0, 0.0, 0.0),
    white_bias_rgb: tuple[float, float, float] = (0.0, 0.0, 0.0),
    file: str | None = None,
    source: str = "",
    description: str = "",
) -> Paper:
    return Paper(
        key=key,
        stable_id=f"builtin:{category}/{key}",
        title=title,
        file=file or f"{title}.cube.gz",
        category=category,
        name_en=name_en,
        name_zh=name_zh,
        dye_csv=dye_csv,
        illuminant=illuminant,
        hd_csv=hd_csv,
        hd_contrast=hd_contrast,
        synthetic_hd=synthetic_hd,
        synthetic_hd_kind=synthetic_hd_kind,
        effective_dmin=effective_dmin,
        effective_dmax=effective_dmax,
        dye_separation=dye_separation,
        base_illuminant=base_illuminant,
        adapt_strength=adapt_strength,
        chroma_scale=chroma_scale,
        chroma_limit=chroma_limit,
        unmix_strength=unmix_strength,
        mid_bias_rgb=mid_bias_rgb,
        white_bias_rgb=white_bias_rgb,
        iso_range=None,
        license="GPL-3.0-only",
        source=source,
        description=description,
    )


PAPERS: tuple[Paper, ...] = (
    color_paper(
        "kodak-portra-endura",
        "Kodak Portra Endura",
        "Kodak Portra Endura",
        "柯达 Portra Endura",
        "color-print",
        "kodak_ra4_e4021.csv",
        "D50",
        "kodak_portra_endura.csv",
        hd_contrast=0.88,
        effective_dmin=0.070,
        effective_dmax=2.580,
        dye_separation=0.66,
        chroma_scale=0.90,
        chroma_limit=1.80,
        unmix_strength=0.30,
        mid_bias_rgb=(-0.006, 0.0, 0.005),
        white_bias_rgb=(-0.005, 0.0, 0.004),
        source=(
            "NexFilm spectral print model: Kodak E-4021 public RA-4 dye density "
            "+ soft portrait H&D, D50 viewing, Cineon Log input, 33^3"
        ),
        description="E-4021 RA-4 dyes + soft portrait H&D, D50 viewing",
    ),
    color_paper(
        "kodak-supra-endura",
        "Kodak Supra Endura",
        "Kodak Supra Endura",
        "柯达 Supra Endura",
        "color-print",
        "kodak_ra4_e4021.csv",
        "D50",
        "kodak_supra_endura.csv",
        hd_contrast=1.0,
        effective_dmin=0.068,
        effective_dmax=2.620,
        dye_separation=0.70,
        chroma_scale=0.92,
        chroma_limit=1.75,
        unmix_strength=0.32,
        source=(
            "NexFilm spectral print model: Kodak E-4021 public RA-4 dye density "
            "+ standard H&D, D50 viewing, Cineon Log input, 33^3"
        ),
        description="E-4021 RA-4 dyes + standard H&D, D50 viewing",
    ),
    color_paper(
        "kodak-ultra-endura",
        "Kodak Ultra Endura",
        "Kodak Ultra Endura",
        "柯达 Ultra Endura",
        "color-print",
        "kodak_ra4_e4021.csv",
        "D50",
        "kodak_ultra_endura.csv",
        hd_contrast=1.12,
        effective_dmin=0.066,
        effective_dmax=2.660,
        dye_separation=0.80,
        chroma_scale=0.95,
        chroma_limit=1.95,
        unmix_strength=0.35,
        source=(
            "NexFilm spectral print model: Kodak E-4021 public RA-4 dye density "
            "+ high-contrast H&D, D50 viewing, Cineon Log input, 33^3"
        ),
        description="E-4021 RA-4 dyes + high-contrast H&D, D50 viewing",
    ),
    color_paper(
        "kodak-endura-premier",
        "Kodak Endura Premier",
        "Kodak Endura Premier",
        "柯达 Endura Premier",
        "color-print",
        "kodak_ra4_e4070.csv",
        "D50",
        "kodak_e4070_hd.csv",
        effective_dmin=0.070,
        effective_dmax=2.620,
        dye_separation=0.74,
        chroma_scale=0.92,
        chroma_limit=1.90,
        unmix_strength=0.33,
        mid_bias_rgb=(-0.004, 0.0, 0.003),
        white_bias_rgb=(-0.003, 0.0, 0.002),
        source=(
            "NexFilm spectral print model: Kodak E-4070 public dye density "
            "+ digitized E-4070 H&D, D50 viewing, Cineon Log input, 33^3"
        ),
        description="E-4070 RA-4 dyes + digitized E-4070 H&D, D50 viewing",
    ),
    color_paper(
        "kodak-ektacolor-edge",
        "Kodak Ektacolor Edge",
        "Kodak Ektacolor Edge",
        "柯达 Ektacolor Edge",
        "color-print",
        "kodak_ra4_e4021.csv",
        "D50",
        "kodak_ektacolor_edge.csv",
        hd_contrast=0.94,
        effective_dmin=0.075,
        effective_dmax=2.450,
        dye_separation=0.68,
        chroma_scale=0.90,
        chroma_limit=1.80,
        unmix_strength=0.30,
        mid_bias_rgb=(0.008, 0.0, -0.011),
        white_bias_rgb=(0.007, 0.0, -0.010),
        source=(
            "NexFilm spectral print model: Kodak E-4021/E-4070 public RA-4 dye "
            "density + Ektacolor Edge public H&D, D50 viewing, Cineon Log input, 33^3"
        ),
        description="E-4021 RA-4 dyes + Ektacolor Edge H&D, cool base, D50",
    ),
    color_paper(
        "fujifilm-crystal-archive",
        "Fujifilm Crystal Archive",
        "Fujifilm Crystal Archive",
        "富士 Crystal Archive",
        "color-print",
        "fujicolor_ca_af3_198e.csv",
        "D50",
        None,
        synthetic_hd=True,
        effective_dmin=0.072,
        effective_dmax=2.600,
        dye_separation=0.82,
        chroma_scale=0.95,
        chroma_limit=2.20,
        unmix_strength=0.36,
        mid_bias_rgb=(0.002, 0.0, -0.006),
        white_bias_rgb=(0.001, 0.0, -0.005),
        source=(
            "NexFilm spectral print model: Fujifilm AF3-198E public dye density "
            "+ independent monotone RA-4 H&D fit, D50 viewing, Cineon Log input, 33^3"
        ),
        description="AF3-198E dyes + independent monotone RA-4 H&D fit, D50",
    ),
    color_paper(
        "kodak-2383-d55",
        "Kodak 2383 D55",
        "Kodak 2383 D55",
        "柯达 2383 D55",
        "cinema-print",
        "kodak_2383_h1_2383.csv",
        "D55",
        "kodak_h1_2383_hd.csv",
        effective_dmin=0.060,
        effective_dmax=2.580,
        dye_separation=0.66,
        base_illuminant="D60",
        adapt_strength=0.55,
        chroma_scale=0.96,
        chroma_limit=4.0,
        unmix_strength=0.12,
        mid_bias_rgb=(0.001, 0.0, -0.002),
        white_bias_rgb=(0.001, 0.0, -0.002),
        source=(
            "NexFilm spectral print model: Kodak H-1-2383 public dye density "
            "+ digitized H-1-2383 H&D, D60-balanced dyes rendered under D55 with "
            "partial chromatic adaptation (warm 2383 D55 viewing), Cineon Log input, 33^3"
        ),
        description="H-1-2383 dyes + digitized H&D, D55 partial-adaptation warm white",
    ),
    color_paper(
        "kodak-2383-d60",
        "Kodak 2383 D60",
        "Kodak 2383 D60",
        "柯达 2383 D60",
        "cinema-print",
        "kodak_2383_h1_2383.csv",
        "D60",
        "kodak_h1_2383_hd.csv",
        file="Kodak 2383.cube.gz",
        effective_dmin=0.060,
        effective_dmax=2.580,
        dye_separation=0.66,
        base_illuminant="D60",
        adapt_strength=0.70,
        chroma_scale=0.96,
        chroma_limit=4.0,
        unmix_strength=0.12,
        mid_bias_rgb=(0.0015, 0.0, -0.0025),
        white_bias_rgb=(0.001, 0.0, -0.002),
        source=(
            "NexFilm spectral print model: Kodak H-1-2383 public dye density "
            "+ digitized H-1-2383 H&D, D60-balanced dyes rendered under D60 with "
            "partial chromatic adaptation (neutral-warm 2383 D60 viewing), Cineon Log input, 33^3"
        ),
        description="H-1-2383 dyes + digitized H&D, D60 partial-adaptation neutral-warm white",
    ),
    color_paper(
        "kodak-2383-d65",
        "Kodak 2383 D65",
        "Kodak 2383 D65",
        "柯达 2383 D65",
        "cinema-print",
        "kodak_2383_h1_2383.csv",
        "D65",
        "kodak_h1_2383_hd.csv",
        effective_dmin=0.060,
        effective_dmax=2.580,
        dye_separation=0.66,
        base_illuminant="D60",
        adapt_strength=1.0,
        chroma_scale=0.96,
        chroma_limit=4.0,
        unmix_strength=0.12,
        mid_bias_rgb=(0.0125, 0.0, -0.018),
        white_bias_rgb=(0.010, 0.0, -0.0145),
        source=(
            "NexFilm spectral print model: Kodak H-1-2383 public dye density "
            "+ digitized H-1-2383 H&D, D60-balanced dyes rendered under D65 with "
            "full chromatic adaptation (cool-neutral 2383 D65 viewing), Cineon Log input, 33^3"
        ),
        description="H-1-2383 dyes + digitized H&D, D65 full-adaptation cool white",
    ),
    color_paper(
        "kodak-2393",
        "Kodak 2393",
        "Kodak 2393",
        "柯达 2393",
        "cinema-print",
        "kodak_2393_h1_2393.csv",
        "D60",
        None,
        synthetic_hd=True,
        synthetic_hd_kind="cinema",
        hd_contrast=1.0,
        effective_dmin=0.070,
        effective_dmax=2.750,
        dye_separation=0.70,
        base_illuminant="D60",
        adapt_strength=1.0,
        chroma_scale=0.94,
        chroma_limit=3.5,
        unmix_strength=0.12,
        mid_bias_rgb=(0.004, 0.0, -0.006),
        white_bias_rgb=(0.003, 0.0, -0.005),
        source=(
            "NexFilm spectral print model: Kodak H-1-2393 public dye density "
            "+ independent higher-black/contrast monotone H&D fit, D60 projection, "
            "Cineon Log input, 33^3"
        ),
        description="H-1-2393 dyes + higher-black/contrast H&D fit, D60",
    ),
)


def bw_paper(grade: str, iso_range: tuple[int, int]) -> Paper:
    key = f"ilford-mgfb-{grade.lower()}"
    return Paper(
        key=key,
        stable_id=f"builtin:bw-paper/{key}",
        title=f"Ilford MGFB {grade}",
        file=f"Ilford MGFB {grade}.cube.gz",
        category="bw-paper",
        name_en=f"Ilford MGFB Grade {grade}",
        name_zh=f"依尔福 MGFB {grade} 号",
        dye_csv=None,
        illuminant=None,
        hd_csv=None,
        hd_contrast=1.0,
        synthetic_hd=True,
        synthetic_hd_kind="bw",
        effective_dmin=BW_DMIN,
        effective_dmax=BW_DMAX,
        dye_separation=0.0,
        base_illuminant=None,
        adapt_strength=1.0,
        chroma_scale=1.0,
        chroma_limit=100.0,
        unmix_strength=0.0,
        mid_bias_rgb=(0.0, 0.0, 0.0),
        white_bias_rgb=(0.0, 0.0, 0.0),
        iso_range=iso_range,
        license="GPL-3.0-only",
        source=(
            "NexFilm datasheet model: Ilford Multigrade FB Classic ISO R "
            f"{iso_range[0]}-{iso_range[1]}, neutral Cineon Log print response, 33^3"
        ),
        description=(
            f"Ilford Multigrade FB Classic ISO R {iso_range[0]}-{iso_range[1]} "
            "neutral print response"
        ),
    )


BW_PAPERS: tuple[Paper, ...] = tuple(
    bw_paper(grade, iso_range)
    for grade, iso_range in (
        ("00", (150, 170)),
        ("0", (130, 150)),
        ("1", (110, 130)),
        ("2", (90, 110)),
        ("3", (75, 90)),
        ("4", (60, 75)),
        ("5", (45, 60)),
    )
)

STYLIZED_LUTS: tuple[dict[str, str], ...] = (
    {
        "id": "builtin:stylized/kodak-portra-400",
        "name_en": "Kodak Portra 400",
        "name_zh": "柯达 Portra 400",
        "file": "Kodak Portra 400.cube.gz",
    },
    {
        "id": "builtin:stylized/kodak-ektar-100",
        "name_en": "Kodak Ektar 100",
        "name_zh": "柯达 Ektar 100",
        "file": "Kodak Ektar 100.cube.gz",
    },
    {
        "id": "builtin:stylized/fujifilm-velvia-50",
        "name_en": "Fujifilm Velvia 50",
        "name_zh": "富士 Velvia 50",
        "file": "Fujifilm Velvia 50.cube.gz",
    },
    {
        "id": "builtin:stylized/fujifilm-provia-100f",
        "name_en": "Fujifilm Provia 100F",
        "name_zh": "富士 Provia 100F",
        "file": "Fujifilm Provia 100F.cube.gz",
    },
    {
        "id": "builtin:stylized/fujifilm-fp-100c",
        "name_en": "Fujifilm FP-100C",
        "name_zh": "富士 FP-100C",
        "file": "Fujifilm FP-100C.cube.gz",
    },
    {
        "id": "builtin:stylized/kodak-tri-x-400",
        "name_en": "Kodak Tri-X 400",
        "name_zh": "柯达 Tri-X 400",
        "file": "Kodak Tri-X 400.cube.gz",
    },
)

STYLIZED_SOURCE = (
    "RawTherapee Film Simulation Collection via Retro-Film-LUTs luts-v1 HaldCLUT, "
    "resampled to Display sRGB 33^3"
)


def srgb_to_linear(value: np.ndarray | float) -> np.ndarray | float:
    value = np.clip(value, 0.0, 1.0)
    return np.where(value <= 0.04045, value / 12.92, ((value + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(value: np.ndarray) -> np.ndarray:
    value = np.clip(value, 0.0, 1.0)
    return np.where(value <= 0.0031308, value * 12.92, 1.055 * value ** (1.0 / 2.4) - 0.055)


def cineon_code_to_linear(code: np.ndarray) -> np.ndarray:
    offset = 10.0 ** ((CIN_BLACK_CODE - CIN_WHITE_CODE) / 300.0)
    scaled = 10.0 ** ((np.clip(code, 0.0, 1.0) * 1023.0 - CIN_WHITE_CODE) / 300.0)
    return np.maximum((scaled - offset) / (1.0 - offset), 0.0)


def encode_cineon_from_linear(linear: np.ndarray) -> np.ndarray:
    offset = 10.0 ** ((CIN_BLACK_CODE - CIN_WHITE_CODE) / 300.0)
    scaled = np.maximum(linear, 0.0) * (1.0 - offset) + offset
    code = (CIN_WHITE_CODE + 300.0 * np.log10(scaled)) / 1023.0
    # The upper clamp is 1.0, not 685/1023: >1.0 scene light belongs in the
    # print shoulder instead of being clipped away before the paper responds.
    return np.clip(code, BLACK_CODE, 1.0)


def luma_srgb(rgb: np.ndarray) -> np.ndarray:
    return 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]


def load_cie() -> tuple[np.ndarray, dict[str, np.ndarray]]:
    cmf_table = np.genfromtxt(DATA / "cie" / "cie_1931_2deg.csv", delimiter=",", names=True)
    cmf = np.stack(
        [np.interp(WL, cmf_table["wavelength_nm"], cmf_table[channel]) for channel in ("x_bar", "y_bar", "z_bar")],
        axis=-1,
    )
    lights: dict[str, np.ndarray] = {}
    for name in ("D50", "D55", "D60", "D65"):
        table = np.genfromtxt(DATA / "cie" / f"{name.lower()}.csv", delimiter=",", names=True)
        lights[name] = np.interp(WL, table["wavelength_nm"], table["spectral_power"])
    return cmf, lights


def load_dyes(filename: str) -> np.ndarray:
    table = np.genfromtxt(DATA / "dyes" / filename, delimiter=",", names=True)
    return np.stack(
        [np.interp(WL, table["wavelength_nm"], table[channel]) for channel in ("cyan", "magenta", "yellow")],
        axis=1,
    )


def lab_from_xyz(xyz: np.ndarray) -> np.ndarray:
    ratio = xyz / D65_WHITE
    f = np.where(
        ratio > (6.0 / 29.0) ** 3,
        np.cbrt(ratio),
        ratio / (3.0 * (6.0 / 29.0) ** 2) + 4.0 / 29.0,
    )
    return np.stack(
        [116.0 * f[..., 1] - 16.0, 500.0 * (f[..., 0] - f[..., 1]), 200.0 * (f[..., 1] - f[..., 2])],
        -1,
    )


def white_xyz(light: np.ndarray, cmf: np.ndarray) -> np.ndarray:
    norm = float((light * cmf[:, 1]).sum())
    return (light @ cmf) / norm


def spectral_end_weights(dyes: np.ndarray, light: np.ndarray, cmf: np.ndarray) -> np.ndarray:
    white = white_xyz(light, cmf)
    target = lab_from_xyz(white * 0.1)
    norm = float((light * cmf[:, 1]).sum())

    def xyz(amounts: np.ndarray) -> np.ndarray:
        transmittance = 10.0 ** (-(amounts @ dyes.T))
        return ((transmittance * light) @ cmf) / norm

    def residual(amounts: np.ndarray) -> np.ndarray:
        return lab_from_xyz(xyz(amounts)) - target

    amounts = np.ones(3)
    for _ in range(80):
        error = residual(amounts)
        if float(np.linalg.norm(error)) < 1e-10:
            break
        jacobian = np.empty((3, 3))
        step = 1e-6
        for channel in range(3):
            shifted = amounts.copy()
            shifted[channel] += step
            jacobian[:, channel] = (residual(shifted) - error) / step
        delta = np.linalg.lstsq(jacobian, -error, rcond=None)[0]
        amounts = np.clip(amounts + delta, 0.2, 4.0)
    return amounts


def bradford_adapt(xyz: np.ndarray, source_white: np.ndarray, destination_white: np.ndarray) -> np.ndarray:
    matrix = (
        np.linalg.inv(BRADFORD)
        @ np.diag((BRADFORD @ destination_white) / (BRADFORD @ source_white))
        @ BRADFORD
    )
    return xyz @ matrix.T


def xyz_to_srgb(xyz: np.ndarray) -> np.ndarray:
    return linear_to_srgb(xyz @ XYZ_TO_SRGB.T)


def synthetic_hd() -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    log_e = np.linspace(-3.0, 3.0, 241)
    shape = np.exp(-np.exp(-1.15 * (log_e + 0.30)))
    base = 0.10 + 2.25 * shape
    return log_e, base.copy(), base.copy()


def synthetic_cinema_hd() -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    # Kodak publishes the H-1-2393 dye spectra but no machine-readable H&D
    # table. This independent monotone print-film response keeps the published
    # character (a higher black and a harder straight section than 2383) and is
    # disclosed as a synthetic curve rather than a digitized datasheet.
    log_e = np.linspace(-3.0, 3.0, 241)
    shape = 1.0 / (1.0 + np.exp(-1.95 * (log_e + 0.18)))
    base = 0.11 + 2.55 * shape
    return log_e, base.copy(), base.copy()


def load_hd(paper: Paper) -> tuple[np.ndarray, np.ndarray]:
    if paper.synthetic_hd and paper.hd_csv is None:
        producer = synthetic_cinema_hd if paper.synthetic_hd_kind == "cinema" else synthetic_hd
        log_e, red, green = producer()
        return log_e, np.stack([red, green, green], axis=1)
    table = np.genfromtxt(DATA / "hd" / str(paper.hd_csv), delimiter=",", names=True)
    log_e = table["log_e"].astype(np.float64)
    if "density_r" in table.dtype.names:
        columns = ("density_r", "density_g", "density_b")
    else:
        columns = ("r", "g", "b")
    densities = np.stack([table[column].astype(np.float64) for column in columns], axis=1)
    return log_e, densities


@dataclass
class ToneCalibration:
    log_e: np.ndarray
    density_effective: np.ndarray
    v_mid: np.ndarray
    v_white: np.ndarray
    alpha: np.ndarray
    end_weights: np.ndarray
    log_e_slope: float
    d_mid: np.ndarray
    unmix_matrix: np.ndarray
    chroma_scale: float
    chroma_limit: float

    def raw_densities(self, linear_rgb: np.ndarray) -> np.ndarray:
        u = np.log2(np.maximum(linear_rgb, 1e-10) / 0.18)
        if self.chroma_scale != 1.0 or self.chroma_limit < 100.0:
            luma = (
                linear_rgb[:, 0] * 0.2126
                + linear_rgb[:, 1] * 0.7152
                + linear_rgb[:, 2] * 0.0721
            )
            u_neutral = np.log2(np.maximum(luma, 1e-10) / 0.18)[:, None]
            delta = u - u_neutral
            # Interimage/DIR inhibition: moderate colour offsets pass almost
            # unchanged, while extreme layer separation is softly compressed
            # instead of clipping one channel out of the printable range.
            u = u_neutral + self.chroma_scale * delta / (
                1.0 + np.abs(delta) / self.chroma_limit
            )
        v = self.v_mid[None, :] + self.alpha[None, :] * u
        densities = np.empty_like(v)
        for channel in range(3):
            densities[:, channel] = np.interp(v[:, channel], self.log_e, self.density_effective[:, channel])
        return densities

    def densities(self, linear_rgb: np.ndarray) -> np.ndarray:
        densities = self.raw_densities(linear_rgb)
        if not np.allclose(self.unmix_matrix, np.eye(3)):
            densities = self.d_mid[None, :] + (densities - self.d_mid[None, :]) @ self.unmix_matrix.T
        return np.clip(densities, 1e-4, None)

    def neutral_density(self, linear_rgb: np.ndarray) -> np.ndarray:
        """H&D response for the scene luminance, before colour separation."""
        luma = (
            linear_rgb[:, 0] * 0.2126
            + linear_rgb[:, 1] * 0.7152
            + linear_rgb[:, 2] * 0.0721
        )
        u_neutral = np.log2(np.maximum(luma, 1e-10) / 0.18)
        v = self.v_mid[0] + self.alpha[0] * u_neutral
        neutral = np.interp(v, self.log_e, self.density_effective[:, 0])
        return neutral[:, None]


def smooth_curve(values: np.ndarray, sigma: float) -> np.ndarray:
    """Gaussian smoothing with edge padding, tuned in H&D samples."""
    if sigma <= 0.0:
        return values
    radius = max(1, int(round(3.0 * sigma)))
    offsets = np.arange(-radius, radius + 1, dtype=np.float64)
    kernel = np.exp(-0.5 * (offsets / sigma) ** 2)
    kernel /= kernel.sum()
    padded = np.pad(values, radius, mode="edge")
    return np.convolve(padded, kernel, mode="valid")


def normalize_monotone(shape: np.ndarray) -> np.ndarray:
    shape = np.maximum.accumulate(np.clip(shape, 0.0, 1.0))
    low, high = float(shape[0]), float(shape[-1])
    return np.clip((shape - low) / max(high - low, 1e-9), 0.0, 1.0)


def deramp_flat_toe(shape: np.ndarray) -> np.ndarray:
    """Replace a flat D-min plateau with a gentle, strictly rising toe.

    Digitised H&D tables often repeat the minimum density for dozens of
    samples. Inverting such a plateau for the paper-white target is
    ill-conditioned and makes the three channels pick different exposures.
    """
    rising = np.flatnonzero(shape > 1e-9)
    if rising.size == 0 or rising[0] == 0:
        return shape
    first = int(rising[0])
    shape = shape.copy()
    shape[:first] = np.linspace(0.0, float(shape[first]), first, endpoint=False)
    return np.clip(shape, 0.0, 1.0)


def apply_paper_contrast(shape: np.ndarray, contrast: float) -> np.ndarray:
    """C1 monotone contrast move; avoids the power law's toe slope kink."""
    amount = float(contrast) - 1.0
    if abs(amount) < 1e-9:
        return shape
    smooth = shape * shape * (3.0 - 2.0 * shape)
    return np.clip(shape + amount * (smooth - shape), 0.0, 1.0)


def display_linear_from_densities(
    densities: np.ndarray,
    neutral_density: np.ndarray,
    paper: Paper,
    end_weights: np.ndarray,
    cmf: np.ndarray,
    lights: dict[str, np.ndarray],
) -> np.ndarray:
    light = lights[paper.illuminant]
    dyes = load_dyes(paper.dye_csv)
    separated = neutral_density + paper.dye_separation * (densities - neutral_density)
    amount = separated * end_weights[None, :]
    transmittance = 10.0 ** (-(amount @ dyes.T))
    norm = float((light * cmf[:, 1]).sum())
    xyz = ((transmittance * light) @ cmf) / norm
    source_white = white_xyz(light, cmf)
    fully_adapted = bradford_adapt(xyz, source_white, D65_WHITE)
    # Partial chromatic adaptation models a print balanced for its own
    # projection white but presented on a D65 display: strength 1.0 is
    # neutral, lower strengths retain the real illuminant cast.
    blended = xyz + paper.adapt_strength * (fully_adapted - xyz)
    return np.maximum(blended @ XYZ_TO_SRGB.T, 1e-9)


def calibrate_paper(
    paper: Paper,
    cmf: np.ndarray,
    lights: dict[str, np.ndarray],
    mid_trim: np.ndarray,
    white_trim: np.ndarray,
) -> ToneCalibration:
    # The 2383 family is balanced once at the D60 cinema white point; only the
    # rendering illuminant changes between the D55/D60/D65 display variants.
    balance_light = lights[paper.base_illuminant or paper.illuminant]
    dyes = load_dyes(paper.dye_csv)
    end_weights = spectral_end_weights(dyes, balance_light, cmf)
    end_weights = end_weights / float(np.mean(end_weights))
    log_e, raw = load_hd(paper)
    shapes = []
    for channel in range(3):
        raw_min = float(np.min(raw[:, channel]))
        raw_max = float(np.max(raw[:, channel]))
        shapes.append(np.clip((raw[:, channel] - raw_min) / max(raw_max - raw_min, 1e-9), 0.0, 1.0))
    shared_shape = np.mean(shapes, axis=0)
    # Raster-digitised H&D tables carry quantisation steps that show up as a
    # hard kink where the toe meets the straight section. Smooth first, then
    # apply a C1 monotone contrast blend instead of a power law.
    shared_shape = normalize_monotone(smooth_curve(shared_shape, 1.6))
    shared_shape = apply_paper_contrast(shared_shape, paper.hd_contrast)
    shared_shape = normalize_monotone(smooth_curve(shared_shape, 1.0))
    shared_shape = deramp_flat_toe(shared_shape)
    effective = np.repeat(
        (paper.effective_dmin + shared_shape * (paper.effective_dmax - paper.effective_dmin))[:, None],
        3,
        axis=1,
    )

    # The 33-node cube samples between grid points, so a datasheet curve with a
    # steep straight section can miss its own density anchor by a node. The
    # trims are solved against the *sampled* cube, not the continuous model.
    target_mid = -math.log10(0.18) + np.asarray(paper.mid_bias_rgb) + mid_trim
    target_white = (
        paper.effective_dmin
        + WHITE_DENSITY_OFFSET
        + np.asarray(paper.white_bias_rgb)
        + white_trim
    )
    # The white anchor must stay above the paper's D-min; a sub-D-min target
    # cannot be inverted and would give each channel a different exposure.
    target_white = np.maximum(target_white, paper.effective_dmin + 0.004)
    v_mid = np.empty(3)
    v_white = np.empty(3)
    for channel in range(3):
        order = np.argsort(effective[:, channel])
        density = effective[order, channel]
        exposure = log_e[order]
        v_mid[channel] = np.interp(target_mid[channel], density, exposure)
        v_white[channel] = np.interp(target_white[channel], density, exposure)
    u_white = math.log2(1.0 / 0.18)
    alpha = (v_white - v_mid) / u_white
    d_mid = np.array(
        [
            np.interp(v_mid[channel], log_e, effective[:, channel])
            for channel in range(3)
        ]
    )
    # Spectral interimage / block-dye unmixing: invert the local display-log
    # response Jacobian at mid grey so each input relative density drives its
    # own display channel instead of leaking into the neighbouring dyes.
    jacobian = np.empty((3, 3))
    step = 1e-4
    base_response = np.log10(
        display_linear_from_densities(
            d_mid[None, :],
            np.full((1, 1), float(np.mean(d_mid))),
            paper,
            end_weights,
            cmf,
            lights,
        )[0]
    )
    for channel in range(3):
        shifted = d_mid.copy()
        shifted[channel] += step
        shifted_response = np.log10(
            display_linear_from_densities(
                shifted[None, :],
                np.full((1, 1), float(np.mean(d_mid))),
                paper,
                end_weights,
                cmf,
                lights,
            )[0]
        )
        jacobian[:, channel] = (shifted_response - base_response) / step
    try:
        inverse = np.linalg.inv(jacobian) @ np.diag(np.diag(jacobian))
    except np.linalg.LinAlgError:
        inverse = np.eye(3)
    inverse = np.clip(inverse, -2.0, 2.0)
    unmix = np.eye(3) + paper.unmix_strength * (inverse - np.eye(3))
    # Preserve neutral density: equal density deviations must stay equal, or
    # paper white would inherit a false cast from the interimage matrix.
    unmix = unmix / unmix.sum(axis=1, keepdims=True)
    return ToneCalibration(
        log_e=log_e,
        density_effective=effective,
        v_mid=v_mid,
        v_white=v_white,
        alpha=alpha,
        end_weights=end_weights,
        log_e_slope=float(np.mean(np.gradient(effective[:, 0], log_e))),
        d_mid=d_mid,
        unmix_matrix=unmix,
        chroma_scale=paper.chroma_scale,
        chroma_limit=paper.chroma_limit,
    )


def render_density_cmy(
    densities: np.ndarray,
    neutral_density: np.ndarray,
    paper: Paper,
    calibration: ToneCalibration,
    cmf: np.ndarray,
    lights: dict[str, np.ndarray],
) -> np.ndarray:
    linear = display_linear_from_densities(
        densities,
        neutral_density,
        paper,
        calibration.end_weights,
        cmf,
        lights,
    )
    return np.clip(linear_to_srgb(linear), 0.0, 1.0)


def map_color_print(
    code: np.ndarray,
    paper: Paper,
    calibration: ToneCalibration,
    cmf: np.ndarray,
    lights: dict[str, np.ndarray],
) -> np.ndarray:
    linear = cineon_code_to_linear(code)
    densities = calibration.densities(linear)
    neutral = calibration.neutral_density(linear)
    output = render_density_cmy(densities, neutral, paper, calibration, cmf, lights)
    # A 0.15% display micro-ramp keeps the darkest 33-node gray cells strictly
    # ordered without lifting the black anchor or forming a visible plateau.
    scalar_code = np.mean(code, axis=1)
    toe = np.clip((scalar_code - BLACK_CODE) / (0.18 - BLACK_CODE), 0.0, 1.0)
    toe = toe * toe * (3.0 - 2.0 * toe)
    return np.clip(output + (0.0015 * toe)[:, None], 0.0, 1.0)


def bw_grade_curve(paper: Paper) -> tuple[float, float, float, float]:
    iso_mean = sum(paper.iso_range) / 2.0
    # Ilford's ISO R falls as the grade gets harder. The response exponent
    # below therefore falls with grade: a smaller exponent steepens the curve
    # on both sides of the shared mid-grey anchor.
    exponent = iso_mean / 100.0
    return exponent, BW_DMAX - BW_DMIN, BW_S_MID, BW_F_MID


def soft_clamp01(value: np.ndarray, knee: float = 0.06) -> np.ndarray:
    """Monotone C1 saturation into 0..1 with a flat physical paper floor."""
    low = value < knee
    high = value > 1.0 - knee
    middle = ~(low | high)
    output = np.empty_like(value)
    output[middle] = value[middle]
    t = np.clip(value[low] / knee, 0.0, 1.0)
    output[low] = knee * (t * t * (3.0 - 2.0 * t))
    t = np.clip((value[high] - (1.0 - knee)) / knee, 0.0, 1.0)
    output[high] = 1.0 - knee + knee * (t * t * (3.0 - 2.0 * t))
    return output


def map_bw_print(code: np.ndarray, paper: Paper) -> np.ndarray:
    exponent, span, s_mid, f_mid = bw_grade_curve(paper)
    # A silver response is modelled directly in the 10-bit Cineon code. All
    # grades share the black/white anchors and the mid-grey density; only the
    # ISO R exponent changes the straight-section steepness, so the grades can
    # never cross. Collapsing the three axes also keeps the cube strictly
    # neutral for any diagnostic input.
    code_10bit = np.clip(np.mean(code, axis=1) * 1023.0, 0.0, 1023.0)
    exposure = (code_10bit - CIN_BLACK_CODE) / (CIN_WHITE_CODE - CIN_BLACK_CODE)
    left = exposure <= s_mid
    fraction = np.empty_like(exposure)
    # Reaching the base anchors slightly inside the nominal code range keeps
    # the 95 and 685 codes on the flat paper floor even after 33-node
    # interpolation, so black and white are identical across grades.
    toe = np.clip((s_mid - exposure) / (s_mid - BW_S_BLACK), 0.0, None)
    shoulder = np.clip((exposure - s_mid) / (BW_S_WHITE - s_mid), 0.0, None)
    fraction[left] = f_mid + (BW_F_BLACK - f_mid) * toe[left] ** exponent
    fraction[~left] = f_mid + (BW_F_WHITE - f_mid) * shoulder[~left] ** exponent
    fraction = soft_clamp01(fraction)
    density = BW_DMIN + span * fraction
    display = linear_to_srgb(10.0 ** (-density))[:, None].repeat(3, axis=1)
    return np.clip(display, 0.0, 1.0)


def cube_grid() -> np.ndarray:
    axis = np.linspace(0.0, 1.0, GRID_SIZE)
    blue, green, red = np.meshgrid(axis, axis, axis, indexing="ij")
    return np.stack([red, green, blue], axis=-1)


def cube_text(values: np.ndarray, title: str) -> str:
    lines = [
        f"TITLE {title}",
        "DOMAIN_MIN 0.000000 0.000000 0.000000",
        "DOMAIN_MAX 1.000000 1.000000 1.000000",
        f"LUT_3D_SIZE {GRID_SIZE}",
        "INPUT_DOMAIN CINEON_LOG",
    ]
    for blue in range(GRID_SIZE):
        for green in range(GRID_SIZE):
            for red in range(GRID_SIZE):
                r, g, b = values[blue, green, red]
                lines.append(f"{r:.5f} {g:.5f} {b:.5f}")
    return "\n".join(lines) + "\n"


def write_cube(path: Path, values: np.ndarray, title: str) -> str:
    text = cube_text(values, title)
    payload = gzip.compress(text.encode("utf-8"), compresslevel=9, mtime=0)
    path.write_bytes(payload)
    return hashlib.sha256(payload).hexdigest()


def sample_tetrahedral(cube: np.ndarray, value: np.ndarray) -> np.ndarray:
    """Six-cell tetrahedral sampling with the axes in .cube R/G/B order."""
    maximum = cube.shape[0] - 1
    position = np.clip(value, 0.0, 1.0) * maximum
    low = np.floor(position).astype(np.int32)
    high = np.minimum(low + 1, maximum)
    fraction = position - low.astype(np.float64)
    lr, lg, lb = low[:, 0], low[:, 1], low[:, 2]
    hr, hg, hb = high[:, 0], high[:, 1], high[:, 2]
    # The .cube layout is blue-major; a corner named cXYZ always means
    # +X red, +Y green, +Z blue. c010 is therefore +green and c001 is +blue.
    c000 = cube[lb, lg, lr]
    c111 = cube[hb, hg, hr]
    c100 = cube[lb, lg, hr]
    c010 = cube[lb, hg, lr]
    c001 = cube[hb, lg, lr]
    c110 = cube[lb, hg, hr]
    c101 = cube[hb, lg, hr]
    c011 = cube[hb, hg, lr]
    fr, fg, fb = fraction[:, 0:1], fraction[:, 1:2], fraction[:, 2:3]
    output = np.empty_like(c000)
    x_gt_y = fr > fg
    x_gt_z = fr > fb
    y_gt_z = fg > fb
    z_gt_y = fb > fg

    mask = x_gt_y[:, 0] & y_gt_z[:, 0]
    output[mask] = (
        (1.0 - fr[mask]) * c000[mask]
        + (fr[mask] - fg[mask]) * c100[mask]
        + (fg[mask] - fb[mask]) * c110[mask]
        + fb[mask] * c111[mask]
    )
    mask = x_gt_y[:, 0] & ~y_gt_z[:, 0] & x_gt_z[:, 0]
    output[mask] = (
        (1.0 - fr[mask]) * c000[mask]
        + (fr[mask] - fb[mask]) * c100[mask]
        + (fb[mask] - fg[mask]) * c101[mask]
        + fg[mask] * c111[mask]
    )
    mask = x_gt_y[:, 0] & ~y_gt_z[:, 0] & ~x_gt_z[:, 0]
    output[mask] = (
        (1.0 - fb[mask]) * c000[mask]
        + (fb[mask] - fr[mask]) * c001[mask]
        + (fr[mask] - fg[mask]) * c101[mask]
        + fg[mask] * c111[mask]
    )
    mask = ~x_gt_y[:, 0] & z_gt_y[:, 0]
    output[mask] = (
        (1.0 - fb[mask]) * c000[mask]
        + (fb[mask] - fg[mask]) * c001[mask]
        + (fg[mask] - fr[mask]) * c011[mask]
        + fr[mask] * c111[mask]
    )
    mask = ~x_gt_y[:, 0] & ~z_gt_y[:, 0] & ~x_gt_z[:, 0]
    output[mask] = (
        (1.0 - fg[mask]) * c000[mask]
        + (fg[mask] - fb[mask]) * c010[mask]
        + (fb[mask] - fr[mask]) * c011[mask]
        + fr[mask] * c111[mask]
    )
    mask = ~x_gt_y[:, 0] & ~z_gt_y[:, 0] & x_gt_z[:, 0]
    output[mask] = (
        (1.0 - fg[mask]) * c000[mask]
        + (fg[mask] - fr[mask]) * c010[mask]
        + (fr[mask] - fb[mask]) * c110[mask]
        + fb[mask] * c111[mask]
    )
    return output


def read_gzip_cube(path: Path) -> np.ndarray:
    text = gzip.decompress(path.read_bytes()).decode("utf-8")
    size = 0
    rows: list[list[float]] = []
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or line[:1].isupper():
            continue
        parts = line.split()
        if len(parts) == 3:
            rows.append([float(value) for value in parts])
    size = round(len(rows) ** (1.0 / 3.0))
    if size**3 != len(rows):
        raise RuntimeError(f"invalid cube {path}")
    return np.asarray(rows, dtype=np.float64).reshape(size, size, size, 3)


def metrics_for_paper(
    paper: Paper,
    cube: np.ndarray,
    sha256: str,
) -> dict:
    gray_code = np.linspace(BLACK_CODE, WHITE_CODE, 33)
    gray_out = sample_tetrahedral(cube, np.repeat(gray_code[:, None], 3, axis=1))
    gray_luma = luma_srgb(gray_out)
    steps = np.diff(gray_luma)
    # A print legitimately rests on paper black/white at the domain ends. The
    # strict monotonicity requirement applies to the working print range.
    working = (gray_code >= 200.0 / 1023.0) & (gray_code <= 800.0 / 1023.0)
    strict_steps = steps[working[:-1] & working[1:]]
    positive_steps = steps[steps > 0]
    median_step = float(np.median(positive_steps)) if positive_steps.size else 0.0
    full_ramp_ratio = (
        float(steps.max() / median_step) if median_step > 0 else float("inf")
    )
    # The audit smoothness gate applies to the mid-tone working range, where
    # adjacent tone steps must stay regular. The toe/shoulder deliberately
    # compress onto paper black/white and are reported separately.
    midtone = (gray_code >= 256.0 / 1023.0) & (gray_code <= 634.0 / 1023.0)
    midtone_steps = steps[midtone[:-1] & midtone[1:]]
    midtone_positive = midtone_steps[midtone_steps > 0]
    midtone_median = (
        float(np.median(midtone_positive)) if midtone_positive.size else 0.0
    )
    max_ratio = (
        float(midtone_steps.max() / midtone_median)
        if midtone_median > 0
        else float("inf")
    )

    mid_code = float(
        encode_cineon_from_linear(np.array([0.18]))[0]
    )
    mid_rgb = sample_tetrahedral(cube, np.array([[mid_code, mid_code, mid_code]]))[0]
    black_rgb = sample_tetrahedral(cube, np.full((1, 3), BLACK_CODE))[0]
    white_rgb = sample_tetrahedral(cube, np.full((1, 3), WHITE_CODE))[0]

    headroom: dict[str, dict] = {}
    for linear_value in (1.0, 2.0, 4.0):
        code = float(encode_cineon_from_linear(np.array([linear_value]))[0])
        rgb = sample_tetrahedral(cube, np.full((1, 3), code))[0]
        headroom[f"{linear_value:.0f}x"] = {
            "code": code,
            "code_10bit": code * 1023.0,
            "rgb": rgb.tolist(),
            "luma": float(luma_srgb(rgb)),
        }

    mid_luma = float(luma_srgb(mid_rgb))
    mid_chroma = float(mid_rgb.max() - mid_rgb.min())
    black_luma = float(luma_srgb(black_rgb))
    white_luma = float(luma_srgb(white_rgb))
    mid_warmth = float(mid_rgb[0] - mid_rgb[2])
    white_warmth = float(white_rgb[0] - white_rgb[2])
    color_paper = paper.category == "color-print"
    return {
        "stable_id": paper.stable_id,
        "title": paper.title,
        "file": paper.file,
        "sha256": sha256,
        "stage": "print",
        "gray_axis": {
            "monotonic": bool(np.all(steps >= -1e-7)),
            "strictly_monotonic_working_range": bool(np.all(strict_steps > 0)),
            "max_adjacent_step_ratio": max_ratio,
            "full_ramp_step_ratio": full_ramp_ratio,
            "min_step": float(steps.min()),
            "max_step": float(steps.max()),
        },
        "midgray": {
            "code": mid_code,
            "code_10bit": mid_code * 1023.0,
            "rgb": mid_rgb.tolist(),
            "luma": mid_luma,
            "chroma": mid_chroma,
            "warmth": mid_warmth,
        },
        "black": {"rgb": black_rgb.tolist(), "luma": black_luma},
        "white": {
            "rgb": white_rgb.tolist(),
            "luma": white_luma,
            "warmth": white_warmth,
        },
        "headroom": headroom,
        "model": {
            "description": paper.description,
            "dye_csv": paper.dye_csv,
            "illuminant": paper.illuminant,
            "hd_csv": paper.hd_csv,
            "hd_contrast": paper.hd_contrast,
            "synthetic_hd": paper.synthetic_hd,
            "effective_dmin": paper.effective_dmin,
            "effective_dmax": paper.effective_dmax,
            "dye_separation": paper.dye_separation,
            "base_illuminant": paper.base_illuminant,
            "adapt_strength": paper.adapt_strength,
            "chroma_scale": paper.chroma_scale,
            "unmix_strength": paper.unmix_strength,
            "iso_range": list(paper.iso_range) if paper.iso_range else None,
        },
        "gates": {
            "monotonic_gray_axis": bool(np.all(steps >= -1e-7) and np.all(strict_steps > 0)),
            "midgray_luma_0_44_0_50": 0.44 <= mid_luma <= 0.50,
            "midgray_chroma_le_0_035": mid_chroma <= 0.035,
            "black_luma_le_0_06": black_luma <= 0.06,
            "white_luma_ge_0_91": white_luma >= 0.91,
            "gray_step_ratio_le_2_6": (not color_paper) or max_ratio <= 2.6,
            # A real paper saturates onto its base white; the shoulder gate is
            # therefore "inside the domain and not hard clipped at display 1.0",
            # not "still changing at four stops over white".
            "shoulder_not_hard_clipped": bool(
                all(
                    channel < 0.999999
                    for entry in headroom.values()
                    for channel in entry["rgb"]
                )
                and headroom["4x"]["luma"] <= white_luma + 0.05
                and headroom["4x"]["luma"] >= black_luma
            ),
            "strict_neutral_bw": bool(
                paper.is_bw and np.max(np.abs(gray_out - gray_out[:, :1])) <= 5e-6
            ),
        },
    }


def sample_outputs(cube: np.ndarray) -> dict[str, list[float]]:
    samples = {
        "skin": (0.82, 0.60, 0.48),
        "sky": (0.35, 0.59, 0.82),
        "foliage": (0.25, 0.48, 0.21),
        "shadow": (0.12, 0.11, 0.10),
    }
    result: dict[str, list[float]] = {}
    for name, rgb in samples.items():
        linear = srgb_to_linear(np.asarray(rgb, dtype=np.float64))
        codes = encode_cineon_from_linear(linear.reshape(1, 3))[0]
        result[name] = sample_tetrahedral(cube, codes[None, :])[0].tolist()
    return result


def build_all() -> tuple[dict[str, np.ndarray], dict[str, dict], dict[str, dict[str, list[float]]]]:
    cmf, lights = load_cie()
    grid = cube_grid().reshape(-1, 3)
    cubes: dict[str, np.ndarray] = {}
    metrics: dict[str, dict] = {}
    samples: dict[str, dict[str, list[float]]] = {}
    for paper in (*PAPERS, *BW_PAPERS):
        calibration = None
        calibration_trims: dict[str, list[float]] = {}
        if paper.is_bw:
            cube = map_bw_print(grid, paper).reshape(GRID_SIZE, GRID_SIZE, GRID_SIZE, 3)
        else:
            mid_trim = np.zeros(3)
            white_trim = np.zeros(3)
            mid_code = float(encode_cineon_from_linear(np.array([0.18]))[0])
            # The trims compensate 33-node interpolation only. The intended
            # cast from paper bias, interimage unmixing, and partial chromatic
            # adaptation is part of the continuous model, so the targets are
            # sampled from that model rather than assumed neutral.
            base_calibration = calibrate_paper(paper, cmf, lights, np.zeros(3), np.zeros(3))
            base_mid = map_color_print(
                np.full((1, 3), mid_code), paper, base_calibration, cmf, lights
            )[0]
            base_white = map_color_print(
                np.full((1, 3), WHITE_CODE), paper, base_calibration, cmf, lights
            )[0]
            base_mid_density = -np.log10(np.maximum(srgb_to_linear(base_mid), 1e-6))
            base_white_density = -np.log10(
                np.maximum(srgb_to_linear(base_white), 1e-6)
            )
            # Keep the physical mid/white levels while carrying over only the
            # model's colour cast (mean-removed density offsets).
            desired_mid_density = -math.log10(0.18) + (
                base_mid_density - float(np.mean(base_mid_density))
            )
            desired_white_density = (
                paper.effective_dmin
                + WHITE_DENSITY_OFFSET
                + (base_white_density - float(np.mean(base_white_density)))
            )
            desired_white_density = np.maximum(
                desired_white_density, paper.effective_dmin + 0.004
            )
            for _ in range(8):
                calibration = calibrate_paper(paper, cmf, lights, mid_trim, white_trim)
                cube = map_color_print(grid, paper, calibration, cmf, lights).reshape(
                    GRID_SIZE, GRID_SIZE, GRID_SIZE, 3
                )
                mid_rgb = sample_tetrahedral(cube, np.full((1, 3), mid_code))[0]
                white_rgb = sample_tetrahedral(cube, np.full((1, 3), WHITE_CODE))[0]
                mid_error = -np.log10(
                    np.maximum(srgb_to_linear(mid_rgb), 1e-6)
                ) - desired_mid_density
                white_error = -np.log10(
                    np.maximum(srgb_to_linear(white_rgb), 1e-6)
                ) - desired_white_density
                if float(np.max(np.abs(mid_error))) < 0.006 and float(np.max(np.abs(white_error))) < 0.006:
                    break
                mid_trim = mid_trim - 0.5 * mid_error
                white_trim = white_trim - 0.5 * white_error
            calibration_trims = {
                "mid_density_trim": mid_trim.tolist(),
                "white_density_trim": white_trim.tolist(),
            }
        sha256 = write_cube(LUT_DIR / paper.file, cube, paper.title)
        cubes[paper.key] = cube
        metrics[paper.key] = metrics_for_paper(paper, cube, sha256)
        if calibration_trims:
            metrics[paper.key]["model"].update(calibration_trims)
        samples[paper.key] = sample_outputs(cube)
        print(f"wrote {LUT_DIR / paper.file}")
    return cubes, metrics, samples


def pairwise_sample_deltas(samples: dict[str, dict[str, list[float]]]) -> dict[str, float]:
    keys = list(samples)
    deltas: dict[str, float] = {}
    for left in keys:
        for right in keys:
            if right <= left:
                continue
            maximum = 0.0
            for name in samples[left]:
                left_rgb = np.asarray(samples[left][name])
                right_rgb = np.asarray(samples[right][name])
                maximum = max(maximum, float(np.max(np.abs(left_rgb - right_rgb))))
            deltas[f"{left}__vs__{right}"] = maximum
    return deltas


def sample_delta(samples: dict[str, dict[str, list[float]]], left: str, right: str) -> float:
    pair = tuple(sorted((left, right)))
    return pairwise_sample_deltas({name: samples[name] for name in pair})[
        f"{pair[0]}__vs__{pair[1]}"
    ]


def required_sample_distinctions() -> list[tuple[str, str, float]]:
    # D55/D60/D65 intentionally share one 2383 model and differ only in the
    # projection illuminant, so their gate is a subtle-difference gate rather
    # than a paper-to-paper separation gate.
    return [
        ("kodak-portra-endura", "kodak-supra-endura", 0.015),
        ("kodak-supra-endura", "kodak-ultra-endura", 0.015),
        ("kodak-ultra-endura", "kodak-endura-premier", 0.015),
        ("kodak-endura-premier", "kodak-ektacolor-edge", 0.015),
        ("kodak-ektacolor-edge", "fujifilm-crystal-archive", 0.015),
        ("kodak-2383-d55", "kodak-2383-d60", 0.0001),
        ("kodak-2383-d60", "kodak-2383-d65", 0.0001),
        ("kodak-2383-d60", "kodak-2393", 0.020),
    ]


def verify_gates(metrics: dict[str, dict]) -> list[str]:
    failures: list[str] = []
    for key, report in metrics.items():
        for gate, passed in report["gates"].items():
            if gate == "strict_neutral_bw" and not report["model"]["iso_range"]:
                continue
            if not passed:
                failures.append(f"{key}: gate {gate} failed")

    return failures


def manifest_document() -> dict:
    categories = [
        {"id": "color-print", "name_en": "Color Print Paper", "name_zh": "彩色相纸"},
        {"id": "cinema-print", "name_en": "Cinema Print Film", "name_zh": "电影印片"},
        {"id": "bw-paper", "name_en": "B&W Multigrade Paper", "name_zh": "黑白多反差相纸"},
        {"id": "stylized", "name_en": "Stylized / Creative Looks", "name_zh": "风格化创意 LUT"},
    ]
    luts = []
    for paper in (*PAPERS, *BW_PAPERS):
        luts.append(
            {
                "id": paper.stable_id,
                "category": paper.category,
                "stage": "print",
                "name_en": paper.name_en,
                "name_zh": paper.name_zh,
                "file": paper.file,
                "default_domain": "cineon_log",
                "license": paper.license,
                "source": paper.source,
            }
        )
    for entry in STYLIZED_LUTS:
        luts.append(
            {
                "id": entry["id"],
                "category": "stylized",
                "stage": "look",
                "name_en": entry["name_en"],
                "name_zh": entry["name_zh"],
                "file": entry["file"],
                "default_domain": "display_srgb",
                "license": "CC BY-SA 4.0",
                "source": STYLIZED_SOURCE,
            }
        )
    return {"version": 1, "categories": categories, "luts": luts}


def font(size: int, *, bold: bool = False):
    candidates = [
        Path("C:/Windows/Fonts/seguisb.ttf" if bold else "C:/Windows/Fonts/segoeui.ttf"),
        Path("C:/Windows/Fonts/arialbd.ttf" if bold else "C:/Windows/Fonts/arial.ttf"),
    ]
    for path in candidates:
        if path.exists():
            return ImageFont.truetype(str(path), size)
    return ImageFont.load_default()


def titled_tile(image: np.ndarray, title: str, width: int):
    pil = Image.fromarray(np.round(np.clip(image, 0.0, 1.0) * 255.0).astype(np.uint8), mode="RGB")
    height = round(pil.height * width / pil.width)
    pil = pil.resize((width, height), Image.Resampling.LANCZOS)
    header = 58
    tile = Image.new("RGB", (width, height + header), (18, 21, 25))
    tile.paste(pil, (0, header))
    draw = ImageDraw.Draw(tile)
    draw.text((20, 15), title, fill=(246, 247, 249), font=font(24, bold=True))
    return tile


def make_grid(images: list[tuple[str, np.ndarray]], path: Path, columns: int, tile_width: int) -> None:
    margin, gap = 20, 16
    tiles = [titled_tile(image, title, tile_width) for title, image in images]
    rows = math.ceil(len(tiles) / columns)
    row_heights = [
        max(tile.height for tile in tiles[row * columns : (row + 1) * columns]) for row in range(rows)
    ]
    canvas = Image.new(
        "RGB",
        (
            margin * 2 + columns * tile_width + (columns - 1) * gap,
            margin * 2 + sum(row_heights) + (rows - 1) * gap,
        ),
        (9, 11, 14),
    )
    for index, tile in enumerate(tiles):
        row, column = divmod(index, columns)
        canvas.paste(
            tile,
            (
                margin + column * (tile_width + gap),
                margin + sum(row_heights[:row]) + row * gap,
            ),
        )
    canvas.save(path, optimize=True)
    print(f"wrote {path} ({canvas.width}x{canvas.height})")


def load_source(path: Path) -> np.ndarray:
    image = Image.open(path).convert("RGB")
    return np.asarray(image, dtype=np.float64) / 255.0


def render_print_image(image: np.ndarray, cube: np.ndarray, chunk: int = 1 << 20) -> np.ndarray:
    # Positive display source at the engine's default gamma: work is the
    # inverse-sRGB linear signal, print_linear = pow(work, 1/gamma), then the
    # Cineon encoder keeps 685..1023 available for highlight shoulder.
    flat = image.reshape(-1, 3)
    output = np.empty_like(flat)
    for start in range(0, flat.shape[0], chunk):
        stop = min(start + chunk, flat.shape[0])
        work = srgb_to_linear(flat[start:stop])
        code = encode_cineon_from_linear(work)
        output[start:stop] = sample_tetrahedral(cube, code)
    return output.reshape(image.shape)


def build_grids(cubes: dict[str, np.ndarray]) -> None:
    AUDIT_DIR.mkdir(parents=True, exist_ok=True)
    # Phase 3.2 fix round: the visual audit uses only the real prayer-flag
    # landscape capture. No portrait/AI sample is rendered.
    source = load_source(SOURCE_IMAGES["landscape"])
    color_keys = [paper.key for paper in PAPERS if paper.category == "color-print"]
    cinema_keys = [paper.key for paper in PAPERS if paper.category == "cinema-print"]
    bw_keys = ["ilford-mgfb-00", "ilford-mgfb-2", "ilford-mgfb-5"]

    def titled(key: str) -> str:
        paper = next(item for item in (*PAPERS, *BW_PAPERS) if item.key == key)
        return paper.title

    make_grid(
        [("Original", source)]
        + [(titled(key), render_print_image(source, cubes[key])) for key in color_keys],
        AUDIT_DIR / "grid-color-print-landscape.png",
        columns=4,
        tile_width=460,
    )
    make_grid(
        [("Original", source)]
        + [(titled(key), render_print_image(source, cubes[key])) for key in cinema_keys],
        AUDIT_DIR / "grid-cinema-print-landscape.png",
        columns=5,
        tile_width=430,
    )
    make_grid(
        [("Original", source)]
        + [(titled(key), render_print_image(source, cubes[key])) for key in bw_keys],
        AUDIT_DIR / "grid-bw-paper-landscape.png",
        columns=4,
        tile_width=460,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--no-grids", action="store_true", help="skip the visual audit grids")
    args = parser.parse_args()

    LUT_DIR.mkdir(parents=True, exist_ok=True)
    cubes, metrics, samples = build_all()

    # Check the MGFB grade ordering on the actual cubes and record the two
    # comparison samples as compact evidence.
    bw_keys = [paper.key for paper in BW_PAPERS]
    # 10-bit codes 300 and 600 sit inside the nominal 95..685 print range on
    # either side of the shared mid-grey anchor.
    for previous, current in zip(bw_keys, bw_keys[1:]):
        for code_10bit in (300.0, 600.0):
            code = code_10bit / 1023.0
            previous_luma = float(
                luma_srgb(sample_tetrahedral(cubes[previous], np.full((1, 3), code))[0])
            )
            current_luma = float(
                luma_srgb(sample_tetrahedral(cubes[current], np.full((1, 3), code))[0])
            )
            if code_10bit == 300.0 and not previous_luma > current_luma:
                raise RuntimeError(f"{previous}->{current}: low-end contrast did not increase")
            if code_10bit == 600.0 and not previous_luma < current_luma:
                raise RuntimeError(f"{previous}->{current}: high-end contrast did not increase")
            for key, luma in ((previous, previous_luma), (current, current_luma)):
                metrics[key].setdefault("bw_grade_order", {})[str(code_10bit)] = luma

    # 2383 projection-white ladder: D55 warm -> D60 neutral-warm -> D65 cool.
    # Both the white point and the mid grey must step by at least 0.015 in the
    # red-vs-blue channel relation so the three files are visibly distinct.
    ladder_keys = ["kodak-2383-d55", "kodak-2383-d60", "kodak-2383-d65"]
    mid_code = float(encode_cineon_from_linear(np.array([0.18]))[0])
    ladder: dict[str, dict] = {}
    for key in ladder_keys:
        white = sample_tetrahedral(cubes[key], np.full((1, 3), WHITE_CODE))[0]
        mid = sample_tetrahedral(cubes[key], np.full((1, 3), mid_code))[0]
        ladder[key] = {
            "white_rgb": white.tolist(),
            "white_warmth": float(white[0] - white[2]),
            "mid_rgb": mid.tolist(),
            "mid_warmth": float(mid[0] - mid[2]),
        }
    for field in ("white_warmth", "mid_warmth"):
        d55, d60, d65 = (ladder[key][field] for key in ladder_keys)
        if d55 - d60 < 0.015 or d60 - d65 < 0.015:
            raise RuntimeError(
                f"2383 ladder {field} is not warm->cool enough: "
                f"D55={d55:.4f} D60={d60:.4f} D65={d65:.4f}"
            )
    for left, right in zip(ladder_keys, ladder_keys[1:]):
        for field in ("white_rgb", "mid_rgb"):
            ladder[left].setdefault("max_channel_delta", {}).setdefault(right, {})[
                field
            ] = max(abs(a - b) for a, b in zip(ladder[left][field], ladder[right][field]))
    for key in ladder_keys:
        metrics[key]["variant_ladder"] = ladder

    deltas = pairwise_sample_deltas(samples)
    for left, right, minimum in required_sample_distinctions():
        delta = sample_delta(samples, left, right)
        if delta < minimum:
            raise RuntimeError(
                f"{left} vs {right}: papers too similar ({delta:.4f} < {minimum:.4f})"
            )

    failures = verify_gates(metrics)
    if failures:
        raise RuntimeError("LUT gates failed:\n  " + "\n  ".join(failures))

    manifest = manifest_document()
    (LUT_DIR / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
        newline="\n",
    )
    print(f"wrote {LUT_DIR / 'manifest.json'}")

    AUDIT_DIR.mkdir(parents=True, exist_ok=True)
    report = {
        "papers": metrics,
        "sample_outputs": samples,
        "pairwise_sample_deltas": deltas,
    }
    (AUDIT_DIR / "lut-metrics.json").write_text(
        json.dumps(report, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
        newline="\n",
    )
    print(f"wrote {AUDIT_DIR / 'lut-metrics.json'}")

    if not args.no_grids:
        build_grids(cubes)

    print(
        "Phase 3.2 print LUTs verified: "
        f"{len(PAPERS)} colour/cinema papers, {len(BW_PAPERS)} MGFB grades, all gates green."
    )


if __name__ == "__main__":
    main()
