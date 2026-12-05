# Built-in LUT Licenses and Provenance

The v1.3 catalogue replaces the earlier in-repo `generate-luts.cjs` formulas.
Every colour print, cinema print, and stylized file below is derived from an
audited open-source upstream. The only datasheet-modelled files are the seven
Ilford MGFB multigrade grades, which state their ISO R source explicitly.

The obsolete self-authored `NexFilm *`, scanner-style, and generic print-model
files have been removed. No commercial, paid, or unlicensed LUT pack is used.

## Colour print and cinema print

Upstream project: **spektrafilm** by Andrea Volpato

- Repository: <https://github.com/andreavolpato/spektrafilm>
- Audited commit: `3bb2c2d2801ff68b92019cf1dbcbb133d60832bc`
- Software licence: GPL-3.0-or-later
- Profile and LUT-data licence: CC BY-SA 4.0
- Upstream source files: `src/spektrafilm/data/profiles/{kodak_portra_400,fujifilm_pro_400h,kodak_vision3_250d,kodak_2383,kodak_2393,kodak_portra_endura,kodak_endura_premier,kodak_supra_endura,kodak_ultra_endura,kodak_ektacolor_edge,fujifilm_crystal_archive_typeii}.json`
- Export: upstream `spektrafilm-lut` exporter, one-LUT topology, 33³, sRGB in / sRGB out, 4-decimal quantisation for `.cube.gz`
- Attribution: “Derived from spektrafilm by Andrea Volpato, https://github.com/andreavolpato/spektrafilm, licensed CC BY-SA 4.0.”
- Modification: NexFilm exported these profiles to display-sRGB 33³ LUTs. The three 2383 variants additionally change the upstream profile's scan/viewing illuminant to D55, D60, or D65; the optical model and profile data remain upstream spektrafilm. Modified by NexFilm.

| Stable ID | Bundled file | Upstream film × print | Upstream profile(s) | Licence |
| :--- | :--- | :--- | :--- | :--- |
| `builtin:color-print/kodak-portra-endura` | `Kodak Portra Endura.cube.gz` | Kodak Portra 400 × Kodak Portra Endura | `kodak_portra_400`, `kodak_portra_endura` | CC BY-SA 4.0 |
| `builtin:color-print/kodak-endura-premier` | `Kodak Endura Premier.cube.gz` | Kodak Portra 400 × Kodak Endura Premier | `kodak_portra_400`, `kodak_endura_premier` | CC BY-SA 4.0 |
| `builtin:color-print/kodak-supra-endura` | `Kodak Supra Endura.cube.gz` | Kodak Portra 400 × Kodak Supra Endura | `kodak_portra_400`, `kodak_supra_endura` | CC BY-SA 4.0 |
| `builtin:color-print/kodak-ultra-endura` | `Kodak Ultra Endura.cube.gz` | Kodak Portra 400 × Kodak Ultra Endura | `kodak_portra_400`, `kodak_ultra_endura` | CC BY-SA 4.0 |
| `builtin:color-print/kodak-ektacolor-edge` | `Kodak Ektacolor Edge.cube.gz` | Kodak Portra 400 × Kodak Ektacolor Edge | `kodak_portra_400`, `kodak_ektacolor_edge` | CC BY-SA 4.0 |
| `builtin:color-print/fujifilm-crystal-archive` | `Fujifilm Crystal Archive.cube.gz` | Fujifilm PRO 400H × Fujifilm Crystal Archive Type II | `fujifilm_pro_400h`, `fujifilm_crystal_archive_typeii` | CC BY-SA 4.0 |
| `builtin:cinema-print/kodak-2383-d55` | `Kodak 2383 D55.cube.gz` | Kodak Vision3 250D × Kodak Vision 2383 (D55 scan/view) | `kodak_vision3_250d`, `kodak_2383` | CC BY-SA 4.0 |
| `builtin:cinema-print/kodak-2383-d60` | `Kodak 2383.cube.gz` | Kodak Vision3 250D × Kodak Vision 2383 (D60 scan/view) | `kodak_vision3_250d`, `kodak_2383` | CC BY-SA 4.0 |
| `builtin:cinema-print/kodak-2383-d65` | `Kodak 2383 D65.cube.gz` | Kodak Vision3 250D × Kodak Vision 2383 (D65 scan/view) | `kodak_vision3_250d`, `kodak_2383` | CC BY-SA 4.0 |
| `builtin:cinema-print/kodak-2393` | `Kodak 2393.cube.gz` | Kodak Vision3 250D × Kodak Vision 2393 | `kodak_vision3_250d`, `kodak_2393` | CC BY-SA 4.0 |

The D55/D60/D65 entries share the upstream 2383 optical model and differ only
in the profile's scan/viewing illuminant, so their difference is intentionally
subtle; D60 is the canonical 2383 look. The 2383-vs-2393 and paper-to-paper
differences are much larger.

## Stylized / creative looks

Upstream collection: **RawTherapee Film Simulation Collection**

- Authors: Pat David, Pavlov Dmitry, Michael Ezra
- Project page: <https://rawpedia.rawtherapee.com/Film_Simulation>
- Official archive: <https://rawtherapee.com/shared/HaldCLUT.zip>
- Licence: CC BY-SA 4.0

Audited distribution: **Retro-Film-LUTs** by Jack4B

- Repository: <https://github.com/Jack4B/Retro-Film-LUTs>
- Release tag: `luts-v1`, commit `0432c5a6f804dce5c7b24d2fe4a0421c6f1f73b3`
- Licence: CC BY-SA 4.0
- Source format: lossless 144³ HaldCLUT PNG
- Export: trilinear resample to 33³, 4-decimal quantisation for `.cube.gz`
- Attribution: “RawTherapee Film Simulation Collection by Pat David, Pavlov Dmitry, and Michael Ezra, CC BY-SA 4.0; distribution via Jack4B/Retro-Film-LUTs luts-v1.” Modified by NexFilm: resampled to 33³ and compressed.

| Stable ID | Bundled file | Original file in the collection | Licence |
| :--- | :--- | :--- | :--- |
| `builtin:stylized/kodak-portra-400` | `Kodak Portra 400.cube.gz` | `negative_new/kodak_portra_400.png` | CC BY-SA 4.0 |
| `builtin:stylized/kodak-ektar-100` | `Kodak Ektar 100.cube.gz` | `negative_color/kodak_ektar_100.png` | CC BY-SA 4.0 |
| `builtin:stylized/fujifilm-velvia-50` | `Fujifilm Velvia 50.cube.gz` | `colorslide/fuji_velvia_50.png` | CC BY-SA 4.0 |
| `builtin:stylized/fujifilm-provia-100f` | `Fujifilm Provia 100F.cube.gz` | `colorslide/fuji_provia_100f.png` | CC BY-SA 4.0 |
| `builtin:stylized/fujifilm-fp-100c` | `Fujifilm FP-100C.cube.gz` | `instant_pro/fuji_fp_100c.png` | CC BY-SA 4.0 |
| `builtin:stylized/kodak-tri-x-400` | `Kodak Tri-X 400.cube.gz` | `bw/kodak_tri_x_400.png` | CC BY-SA 4.0 |

## B&W multigrade paper

Source of contrast data: **Ilford Multigrade FB Classic** official product
information, ISO R contrast-grade range table.

- Product page: <https://www.ilfordphoto.com/multigrade-fb-classic>
- Data used: ISO R ranges for grades 00, 0, 1, 2, 3, 4, 5
- Grades: 00 = 150–170, 0 = 130–150, 1 = 110–130, 2 = 90–110, 3 = 75–90, 4 = 60–75, 5 = 45–60
- Implementation: NexFilm tone-response model, sRGB luminance input, neutral grayscale output, 33³, 4-decimal quantisation
- Licence for the NexFilm implementation: GPL-3.0-only
- Provenance note: these are datasheet-modelled grade responses, not scans or copies of an Ilford or third-party LUT. Ilford product names and datasheet data remain the property of their respective holders.

| Stable ID | Bundled file | ISO R range | Licence |
| :--- | :--- | :--- | :--- |
| `builtin:bw-paper/ilford-mgfb-00` | `Ilford MGFB 00.cube.gz` | 150–170 | GPL-3.0-only |
| `builtin:bw-paper/ilford-mgfb-0` | `Ilford MGFB 0.cube.gz` | 130–150 | GPL-3.0-only |
| `builtin:bw-paper/ilford-mgfb-1` | `Ilford MGFB 1.cube.gz` | 110–130 | GPL-3.0-only |
| `builtin:bw-paper/ilford-mgfb-2` | `Ilford MGFB 2.cube.gz` | 90–110 | GPL-3.0-only |
| `builtin:bw-paper/ilford-mgfb-3` | `Ilford MGFB 3.cube.gz` | 75–90 | GPL-3.0-only |
| `builtin:bw-paper/ilford-mgfb-4` | `Ilford MGFB 4.cube.gz` | 60–75 | GPL-3.0-only |
| `builtin:bw-paper/ilford-mgfb-5` | `Ilford MGFB 5.cube.gz` | 45–60 | GPL-3.0-only |

## Scanner emulation

The former Scanner Emulation group has been removed. The review found no
SP3000, Noritsu, or Flextight profile/LUT with a 100% compatible open licence
and a documented, reproducible visual model. The previous synthetic scanner
looks are not retained or relabelled, because they would falsely imply access
to proprietary scanner profiles.

Sources reviewed during that audit:

- `pdcgomes/redlamp`: no SP3000 or Noritsu scanner LUT; its `FujifilmLUT`
  loader is for user-supplied Fujifilm camera LUTs whose terms forbid
  redistribution.
- `andreavolpato/spektrafilm`: film, paper, and cinema-print profiles only; no
  scanner profile.
- RawTherapee Film Simulation Collection: camera-film HaldCLUTs only; no
  scanner profile.

The scanner group can be restored later only if a cleanly licensed, verifiable
SP3000/Noritsu asset is found.

## Trademarks

Kodak, Fujifilm, Ilford, Noritsu, Hasselblad, and the product names referenced
above are trademarks of their respective owners. They are used only to identify
the film, paper, or process being emulated. This project is not affiliated with
or endorsed by those companies or by the upstream open-source projects.
