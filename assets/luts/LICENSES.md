# Built-in LUT Licenses and Provenance

Phase 3.2 replaces every former `spektrafilm` export with NexFilm's own
Print-Only spectral model. The seventeen colour, cinema, and B&W print files
are built by `scripts/build-print-luts.py` from public manufacturer
spectroscopy and H&D data; nothing in this catalogue is derived from a
DaVinci Resolve 2383/3513 transfer pack, Trichroma Lab, Mastin/TAP, DiVERE, a
Fujifilm Frontier ICC profile, or any CC BY-NC asset. The previous
spektrafilm-derived `.cube.gz` files have been removed and are not retained
under another name.

## Print-stage models (GPL-3.0-only)

The physical model is implemented independently in NexFilm. It integrates the
vendored dye spectra against the CIE 1931 2° observer and the declared viewing
illuminant, solves equal-neutral-density weights at visual density 1.0, maps
the Cineon exposure onto each paper's H&D response, and converts the print's
spectral transmittance to Display sRGB. Three calibrated physical steps keep
the print natural instead of collapsing every stock into a cinema-print look:

1. **Interimage / block-dye unmixing.** A 3×3 Jacobian of the display log
   response with respect to the three dye densities is measured at mid grey
   for each public dye set and partially inverted (row-normalised so neutral
   density cannot pick up a cast). RA-4 papers use a stronger correction
   (0.30–0.36) than the cinema stocks (0.12).
2. **Soft chroma restraint (DIR-like inhibition).** Colour offsets in the
   exposure domain pass almost unchanged near neutral and compress smoothly
   for extreme layer separation, so blue skies, reds, and greens stay inside
   the printable range without clipping a channel.
3. **Partial chromatic adaptation.** The 2383 family is balanced once at the
   D60 cinema white point and presented with adaptation strengths of 0.55
   (D55), 0.70 (D60), and 1.00 (D65), producing an intentionally visible
   warm → neutral-warm → cool white-point ladder instead of three identical
   files.

The H&D tables are Gaussian-smoothed with a strictly rising de-ramped toe
before the C1 monotone contrast blend, which removes the raster
quantisation/dark-toe kink. The complete build inputs live under
`scripts/print-lut-data/`; rerunning
`python scripts/build-print-luts.py` reproduces every `.cube.gz` byte for byte.

### Vendored data

| Data | Upstream | Licence / terms | Local copy (SHA-256 prefix) |
| :--- | :--- | :--- | :--- |
| CIE 1931 2° CMFs | colour-science `v0.4.6` <https://github.com/colour-science/colour> | BSD-3-Clause | `cie/cie_1931_2deg.csv` — `5FD864FE26FF…` |
| CIE D50/D55/D60/D65 SPDs | colour-science `v0.4.6` | BSD-3-Clause | `cie/*.csv` — `F4072899…`, `9EDFFC24…`, `91C36494…`, `84E4ED8A…` |
| Kodak RA-4 E-4021 dye densities | NegPy commit `95003af8f82a1f9e2fc284b3456f0b4cbff2e667` <https://github.com/marcinz606/NegPy> | GPL-3.0 | `dyes/kodak_ra4_e4021.csv` — `440F30C452E8…` |
| Kodak RA-4 E-4070 dye densities | NegPy commit `95003af8f82a1f9e2fc284b3456f0b4cbff2e667` | GPL-3.0 | `dyes/kodak_ra4_e4070.csv` — `9D974EDC1B2A…` |
| Kodak H-1-2383 dye densities | NegPy commit `95003af8f82a1f9e2fc284b3456f0b4cbff2e667` | GPL-3.0 | `dyes/kodak_2383_h1_2383.csv` — `698EFBB873AA…` |
| Kodak H-1-2393 dye densities | NegPy commit `95003af8f82a1f9e2fc284b3456f0b4cbff2e667` | GPL-3.0 | `dyes/kodak_2393_h1_2393.csv` — `28D1193BDAD3…` |
| Fujifilm AF3-198E dye densities | Fujifilm public product data via NegPy commit `95003af8f82a1f9e2fc284b3456f0b4cbff2e667` | GPL-3.0 | `dyes/fujicolor_ca_af3_198e.csv` — `F532C30642B6…` |
| Kodak E-4070 H&D curves | Kodak ENDURA Premier paper datasheet E-4070 (March 2013), digitized by NexFilm from the official publication | Manufacturer datasheet data; NexFilm digitization GPL-3.0-only | `hd/kodak_e4070_hd.csv` — `AC76BE04F88E…` |
| Kodak H-1-2383 H&D curves | Kodak VISION Color Print Film 2383/3383 technical information (H-1-2383, revised August 2026), digitized by NexFilm | Manufacturer datasheet data; NexFilm digitization GPL-3.0-only | `hd/kodak_h1_2383_hd.csv` — `289A4A7EC4BC…` |
| Kodak Portra/Supra/Ultra Endura and Ektacolor Edge H&D curves | Kodak RA-4 paper publications, digitized in NegPy commit `95003af8f82a1f9e2fc284b3456f0b4cbff2e667` | GPL-3.0 | `hd/kodak_*_endura.csv`, `hd/kodak_ektacolor_edge.csv` |

The CIE tables above were extracted once from the colour-science source
(`colour/colorimetry/datasets/cmfs.py` and
`colour/colorimetry/datasets/illuminants/sds.py`, BSD-3-Clause) into compact
CSV form. The build script reads only these vendored CSVs; it never downloads
anything.

### Per-file provenance

All print-stage files are 33³ `.cube.gz` cubes with `INPUT_DOMAIN CINEON_LOG`
and Display-sRGB output. They route through the Phase 3.2 front print fork,
so nominal white is Cineon code 685 and the 685…1023 shoulder carries the
>1.0 highlight headroom.

| Stable ID | Bundled file | Dyes | H&D | Viewing | Licence |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `builtin:color-print/kodak-portra-endura` | `Kodak Portra Endura.cube.gz` | Kodak E-4021 RA-4 | Portra Endura soft-portrait curve | D50 | GPL-3.0-only |
| `builtin:color-print/kodak-supra-endura` | `Kodak Supra Endura.cube.gz` | Kodak E-4021 RA-4 | Supra Endura standard curve | D50 | GPL-3.0-only |
| `builtin:color-print/kodak-ultra-endura` | `Kodak Ultra Endura.cube.gz` | Kodak E-4021 RA-4 | Ultra Endura high-contrast curve, higher dye separation | D50 | GPL-3.0-only |
| `builtin:color-print/kodak-endura-premier` | `Kodak Endura Premier.cube.gz` | Kodak E-4070 RA-4 | Digitized E-4070 curve | D50 | GPL-3.0-only |
| `builtin:color-print/kodak-ektacolor-edge` | `Kodak Ektacolor Edge.cube.gz` | Kodak E-4021/E-4070 RA-4 | Ektacolor Edge curve, cool paper base | D50 | GPL-3.0-only |
| `builtin:color-print/fujifilm-crystal-archive` | `Fujifilm Crystal Archive.cube.gz` | Fujifilm AF3-198E | Independent monotone RA-4 fit (synthetic; no official numeric Fujifilm H&D table is public) | D50 | GPL-3.0-only |
| `builtin:cinema-print/kodak-2383-d55` | `Kodak 2383 D55.cube.gz` | Kodak H-1-2383 | Digitized H-1-2383 curve | D55 projection, 0.55 chromatic adaptation (warm gold) | GPL-3.0-only |
| `builtin:cinema-print/kodak-2383-d60` | `Kodak 2383.cube.gz` | Kodak H-1-2383 | Digitized H-1-2383 curve | D60 projection, D60-balanced dyes, 0.70 adaptation (neutral-warm) | GPL-3.0-only |
| `builtin:cinema-print/kodak-2383-d65` | `Kodak 2383 D65.cube.gz` | Kodak H-1-2383 | Digitized H-1-2383 curve | D65 projection, 1.00 adaptation (cool neutral) | GPL-3.0-only |
| `builtin:cinema-print/kodak-2393` | `Kodak 2393.cube.gz` | Kodak H-1-2393 | Independent higher-black/higher-contrast monotone fit (synthetic; no official numeric H-1-2393 table is public) | D60 projection | GPL-3.0-only |
| `builtin:bw-paper/ilford-mgfb-00` | `Ilford MGFB 00.cube.gz` | Neutral silver response | ISO R 150–170 | — | GPL-3.0-only |
| `builtin:bw-paper/ilford-mgfb-0` | `Ilford MGFB 0.cube.gz` | Neutral silver response | ISO R 130–150 | — | GPL-3.0-only |
| `builtin:bw-paper/ilford-mgfb-1` | `Ilford MGFB 1.cube.gz` | Neutral silver response | ISO R 110–130 | — | GPL-3.0-only |
| `builtin:bw-paper/ilford-mgfb-2` | `Ilford MGFB 2.cube.gz` | Neutral silver response | ISO R 90–110 | — | GPL-3.0-only |
| `builtin:bw-paper/ilford-mgfb-3` | `Ilford MGFB 3.cube.gz` | Neutral silver response | ISO R 75–90 | — | GPL-3.0-only |
| `builtin:bw-paper/ilford-mgfb-4` | `Ilford MGFB 4.cube.gz` | Neutral silver response | ISO R 60–75 | — | GPL-3.0-only |
| `builtin:bw-paper/ilford-mgfb-5` | `Ilford MGFB 5.cube.gz` | Neutral silver response | ISO R 45–60 | — | GPL-3.0-only |

Modification statement: NexFilm selected the dye set, contrast exponent,
effective D-min/D-max, dye separation, and paper tint for each file, solved
the sampled mid-grey/white anchors against the 33-node cube, and quantized
the result to 5 decimals before gzip. `Kodak 2383.cube.gz` deliberately keeps
its historical filename (and therefore the historical stable ID
`builtin:cinema-print/kodak-2383-d60`) so old archives resolve unchanged.

The Fujifilm Crystal Archive and Kodak 2393 tone responses are the two
declared approximations: their public dye spectra are used, while the H&D
shape is NexFilm's own monotone fit because the manufacturers publish no
machine-readable numeric H&D table. They are not scans or copies of any
Frontier profile, printer table, or third-party LUT.

### Ilford source

- Product page: <https://www.ilfordphoto.com/multigrade-fb-classic>
- Data used: official ISO R contrast-grade ranges (00 = 150–170 through
  5 = 45–60).
- Implementation: one shared black/white/mid-grey anchor per grade in the
  Cineon code domain, with the ISO R range controlling the straight-section
  steepness so the grades never cross. GPL-3.0-only NexFilm implementation;
  no Ilford or third-party LUT is copied.

## Look-stage files (CC BY-SA 4.0)

Upstream collection: **RawTherapee Film Simulation Collection**

- Authors: Pat David, Pavlov Dmitry, Michael Ezra
- Project page: <https://rawpedia.rawtherapee.com/Film_Simulation>
- Licence: CC BY-SA 4.0

Audited distribution: **Retro-Film-LUTs** by Jack4B

- Repository: <https://github.com/Jack4B/Retro-Film-LUTs>
- Release tag: `luts-v1`, commit `0432c5a6f804dce5c7b24d2fe4a0421c6f1f73b3`
- Source format: lossless 144³ HaldCLUT PNG
- Export: trilinear resample to 33³, 4-decimal quantisation, gzip
- Attribution: "RawTherapee Film Simulation Collection by Pat David, Pavlov
  Dmitry, and Michael Ezra, CC BY-SA 4.0; distribution via
  Jack4B/Retro-Film-LUTs luts-v1." Modified by NexFilm: resampled to 33³ and
  compressed.

| Stable ID | Bundled file | Original file in the collection | Licence |
| :--- | :--- | :--- | :--- |
| `builtin:stylized/kodak-portra-400` | `Kodak Portra 400.cube.gz` | `negative_new/kodak_portra_400.png` | CC BY-SA 4.0 |
| `builtin:stylized/kodak-ektar-100` | `Kodak Ektar 100.cube.gz` | `negative_color/kodak_ektar_100.png` | CC BY-SA 4.0 |
| `builtin:stylized/fujifilm-velvia-50` | `Fujifilm Velvia 50.cube.gz` | `colorslide/fuji_velvia_50.png` | CC BY-SA 4.0 |
| `builtin:stylized/fujifilm-provia-100f` | `Fujifilm Provia 100F.cube.gz` | `colorslide/fuji_provia_100f.png` | CC BY-SA 4.0 |
| `builtin:stylized/fujifilm-fp-100c` | `Fujifilm FP-100C.cube.gz` | `instant_pro/fuji_fp_100c.png` | CC BY-SA 4.0 |
| `builtin:stylized/kodak-tri-x-400` | `Kodak Tri-X 400.cube.gz` | `bw/kodak_tri_x_400.png` | CC BY-SA 4.0 |

These six files keep their `stage: "look"` routing: they are creative
display-sRGB looks applied at the end of the pipeline, not physical papers.

## SP3000 / Frontier stylized search (2026-12-06)

The Phase 3.2 compliance search looked for a Frontier/SP3000-style look LUT
with a clean open-source licence (MIT/CC0/CC BY-SA/GPL) before considering an
addition to the Stylized group. GitHub repository search covered `SP3000`,
`SP-3000 film`, `SP3000 LUT`, `Fuji Frontier LUT`, `Noritsu LUT`,
`frontier film simulation LUT`, `Fujifilm scan emulation`, and
`scanner film emulation cube`. The only SP3000-related repositories found
were an unlicensed raw-CCD data converter, SD-card maintenance utilities, an
Arduino library, and unrelated audio-player projects — none ships a LUT, and
none of the LUT-shaped results carried a usable licence. Unauthenticated
GitHub code search is unavailable, but the repository-level evidence matches
the earlier v1.3 audit: the RawTherapee collection and G'MIC ship film-stock
looks, not Frontier scanner profiles.

No SP3000-style file was added, and no SP3000 comparison grid is produced.
The group can only be restored when an upstream with a verifiable licence and
a reproducible source model is found; a no-license or CC BY-NC transfer pack
would violate this catalogue's terms.

## Trademarks

Kodak, Fujifilm, Ilford, and the product names referenced above are
trademarks of their respective owners. They are used only to identify the
paper, film, or process being modelled. This project is not affiliated with
or endorsed by those companies or by the upstream open-source projects.
