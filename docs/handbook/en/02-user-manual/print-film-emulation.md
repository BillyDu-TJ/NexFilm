---
id: print-film-emulation
track: user-manual
trackOrder: 2
chapterOrder: 5
kicker: "02 / User Manual"
title: "Print Film and Paper Emulation (3D LUTs) and B&W Silver Halide Workflows"
subtitle: "A two-stage physical print mapping model, 23 built-in 33³ LUTs, single-slot automatic stage routing, and darkroom variable-contrast workflows."
readingTime: 9
inApp: true
sinceVersion: "v1.1.0"
---

## Two-Stage Physical Print Mapping Model {#two-stage-physics}

For more than a century, a developed negative was not treated as the finished print. The frame exposed in-camera records scene density in silver halide crystals or dye couplers; it is an intermediate medium. In an optical darkroom, a finished photograph takes two physical steps:

1. **Stage 1: Negative Development and Density Inversion (Scene Reconstruction)**
   The orange film base mask is neutralized, and transmission density ratios are inverted according to the spectral sensitivity of the emulsion layers. This stage focuses on objective, uncolored physical scene reconstruction, preserving complete dynamic range from shadows to highlights.
2. **Stage 2: Secondary Paper and Print Film Exposure (Print Medium Mapping)**
   Inverted positive light from the enlarger lens projects onto photographic paper or motion picture print film. The characteristic sensitometric curve (H&D curve) of the print emulsion, its shoulder highlight rolloff, maximum reflective silver density ($D_{\max}$), and unique spectral dye absorption impart the distinctive organic texture and aesthetic character associated with analog film.

> [!NOTE] Avoiding Destructive One-Step Curves
> Many digital presets attempt to simulate film by forcing harsh S-curves across RGB channels in a single step. This destructive approach crushes delicate shadow textures, clips specular highlights, and causes unnatural hue splits. NexFilm enforces a physical two-stage pipeline: the core engine first accomplishes balanced density inversion, followed by high-precision three-dimensional lookup tables (3D LUTs) that map positive tones into authentic sensitometric print spaces.

## Built-in 23 Official 33³ 3D LUTs {#builtin-luts-matrix}

NexFilm includes 23 compressed `LUT_3D_SIZE 33` `.cube.gz` profiles. The seventeen color paper, cinema print, and B&W paper files are baked from NexFilm's own public-datasheet spectral model: their input domain is 10-bit Cineon Log (`95–1023`, with everything above 685 reserved for the highlight shoulder) and their output is Display sRGB. Dye spectra, H&D curves, illuminants, licences, and modification notes are recorded item by item in `assets/luts/LICENSES.md`, and `python scripts/build-print-luts.py` reproduces every file. The six stylized looks are real RawTherapee Film Simulation Collection HaldCLUTs distributed losslessly by Retro-Film-LUTs. The seven Ilford MGFB grades are modelled from the official ISO R contrast ranges.

### Single-Slot Automatic Routing {#single-slot-routing}

The inspector keeps exactly one LUT dropdown and one opacity slider; routing is decided automatically by the `stage` field in `manifest.json`:

- `stage: print` (color paper / cinema print / B&W paper): the LUT runs in the **front print fork, before Tone Curves**. The engine converts the linear positive into display light anchored at 0.18 mid grey, encodes Cineon Log, lets highlights above 1.0 enter the `685–1023` shoulder, blends the result with the baseline display formation at the chosen opacity, and then applies Paper Base Tint and Print Contrast.
- `stage: look` (stylized creative looks): the LUT runs at the **Display sRGB end** of the pipeline as a pure style blend with no second contrast stage.
- External custom `.cube` / `.cube.gz`: a Cineon Log declaration routes into the front print fork (1:1 compatible with industry-standard Cineon 2383/3513 LUTs); a Display sRGB declaration routes into the end look slot. The `Input Domain` selector appears only while an external custom LUT is active, so built-in papers never expose that technical option.

The 2383 D55 / D60 / D65 variants first solve H-1-2383's neutral dye balance once at the D60 cinema white point, then present a 0.55 / 0.70 / 1.00 partial chromatic adaptation ladder ("warm gold → neutral-warm → cool neutral"). RA-4 papers add spectral block-dye unmixing and soft interimage restraint to the public dye integration, keeping skies clean blue, reds out of brick tones, and greens natural while each paper keeps its own contrast and base character.

The table below keeps the detailed notes for the 14 classic paper and cinema-print looks; the additional groups follow it.

<table class="doc-table">
    <thead>
        <tr><th>Exact LUT Filename</th><th>Physical Medium Classification</th><th>Sensitometric Curve and Spectral Response</th><th>Recommended Negative Stocks and Creative Applications</th></tr>
    </thead>
    <tbody>
        <tr><td><code>Kodak 2383.cube.gz</code></td><td>35mm color motion picture print stock (D60)</td><td>The benchmark of Hollywood theatrical releases. Smooth, luminous highlight rolloff, deep cool-toned shadows, rich midtone density, and excellent skin tone separation.</td><td>Kodak Vision3 500T/250D motion picture negatives, cinematic street photography, and atmospheric night work.</td></tr>
        <tr><td><code>Kodak 2393.cube.gz</code></td><td>High-contrast color motion picture print stock</td><td>Offers deeper, punchier black density and higher overall contrast than 2383, delivering vivid saturation and dramatic separation.</td><td>Low-key night scenes, high-contrast theatrical lighting, neon urban vistas, and bold compositions.</td></tr>
        <tr><td><code>Kodak Portra Endura.cube.gz</code></td><td>Professional portrait silver halide paper</td><td>The traditional standard for portraiture. Ultra-smooth highlight transitions, open shadow detail, and accurate reproduction of delicate skin tones.</td><td>Kodak Portra 160/400/800, natural light portraiture, weddings, and documentary projects.</td></tr>
        <tr><td><code>Kodak Endura Premier.cube.gz</code></td><td>Modern professional silver halide paper</td><td>The premier standard for contemporary commercial display. Features rich saturation, crisp clean whites, and high optical acuity.</td><td>Commercial still life, modern architectural interiors, editorial fashion, and vivid street scenes.</td></tr>
        <tr><td><code>Kodak Supra Endura.cube.gz</code></td><td>All-round professional color paper</td><td>A balanced classic paper stock. Moderate contrast, vibrant color reproduction, and high archival stability.</td><td>Kodak Gold 200, ColorPlus 200, travel documentation, environmental portraits, and general photography.</td></tr>
        <tr><td><code>Kodak Ultra Endura.cube.gz</code></td><td>Ultra-high saturation and contrast paper</td><td>Maximum visual impact. Dramatic separation between shadows and highlights, intense primary colors, and dense blacks.</td><td>Kodak Ektar 100, sweeping natural landscapes, autumn foliage, and bold graphic compositions.</td></tr>
        <tr><td><code>Kodak Ektacolor Edge.cube.gz</code></td><td>Classic consumer snapshot color paper</td><td>Evokes family photo albums of the 1980s and 1990s. Slightly cool paper base, relaxed midtone contrast, and nostalgic character.</td><td>Expired color films, everyday snapshots, candid street photography, and vintage-themed work.</td></tr>
        <tr><td><code>Ilford MGFB 00.cube.gz</code></td><td>Variable contrast fiber-base paper (Grade 00)</td><td>Extremely flat, soft tone curve with maximum latitude. Compresses harsh highlights and deep shadows into a printable scale.</td><td>Extreme direct sunlight, backlit negatives, and overdeveloped contrasty frames.</td></tr>
        <tr><td><code>Ilford MGFB 0.cube.gz</code></td><td>Variable contrast fiber paper (Grade 0)</td><td>Soft contrast delivery preserving delicate gradations in both deep shadows and subtle highlights.</td><td>Diffused indoor portraits, misty mornings, and negatives requiring shadow detail retention.</td></tr>
        <tr><td><code>Ilford MGFB 1.cube.gz</code></td><td>Variable contrast fiber paper (Grade 1)</td><td>Mildly soft paper grade suited for smoothing out negatives developed with excessive gamma.</td><td>Direct sunlight street work, high-contrast architecture, and harsh ambient lighting.</td></tr>
        <tr><td><code>Ilford MGFB 2.cube.gz</code></td><td>Variable contrast fiber paper (Grade 2 Normal)</td><td>The universal darkroom standard. Balanced tonal distribution across blacks, grays, and whites following classical monochrome aesthetics.</td><td>Ilford HP5 Plus, Kodak Tri-X 400, and general black-and-white photography under balanced lighting.</td></tr>
        <tr><td><code>Ilford MGFB 3.cube.gz</code></td><td>Variable contrast fiber paper (Grade 3)</td><td>Moderate contrast boost separating subtle gray tones and adding punch to flat negatives.</td><td>Overcast skies, low-contrast vintage lenses, and flat lighting captures.</td></tr>
        <tr><td><code>Ilford MGFB 4.cube.gz</code></td><td>Variable contrast fiber paper (Grade 4)</td><td>Hard contrast rendering that deepens midtones and accentuates strong geometric silhouettes.</td><td>High-contrast street photography in the Daido Moriyama tradition, gritty night scenes, and graphic abstracts.</td></tr>
        <tr><td><code>Ilford MGFB 5.cube.gz</code></td><td>Variable contrast fiber paper (Grade 5)</td><td>Ultra-hard contrast with heavily compressed midtones, creating stark, graphic black-and-white images.</td><td>Graphic silhouettes, stark chiaroscuro studies, high-impact monochrome compositions, and experimental prints.</td></tr>
    </tbody>
</table>

Additional groups and catalog behavior:

- **Color print paper**: six pure datasheet spectral models (Portra / Supra / Ultra / Endura Premier / Ektacolor Edge / Fujifilm Crystal Archive), built from the public Kodak E-4021/E-4070 RA-4 and Fujifilm AF3-198E dye data with their individual H&D contrast characters.
- **Cinema print**: `Kodak 2383 D55 / D60 / D65` and `Kodak 2393`. The D60 file is named `Kodak 2383.cube.gz`, so old absolute-path records for `Kodak 2383.cube` resolve to it automatically.
- **B&W multigrade paper**: seven Ilford MGFB grades modelled from the official ISO R contrast ranges.
- **Creative looks**: six real RawTherapee Film Simulation Collection HaldCLUTs: Portra 400, Ektar 100, Velvia 50, Provia 100F, FP-100C, and Tri-X 400.
- **SP3000 / Frontier stylized search**: no open-source SP3000 or Frontier look LUT with a clean, verifiable licence was found, so no unlicensed or CC BY-NC asset was added and the stylized group remains the six RawTherapee HaldCLUTs.
- **Stable logical IDs**: `assets/luts/manifest.json` assigns IDs such as `builtin:cinema-print/kodak-2383-d60`. The database prefers those IDs while remaining compatible with older absolute paths and external files.

## Opacity Blending and Custom 3D LUT Specifications {#opacity-and-custom-luts}

The **Print Emulation** module provides flexible controls for fine-tuning medium characteristics:

- **Opacity Blending (0% – 100%)**:
  Defaults to 100% for full paper emulation. The slider now maps literally to 0–100% blend strength instead of being halved internally. At 60%–80%, the image keeps the neutral density of the inversion while picking up the paper's highlight rolloff and tonal weight.
- **Input Domain (Display sRGB / Cineon Log)**:
  This control appears only while an external custom LUT is active. Cineon Log routes that file into the front print fork and encodes it into the normalized 10-bit `95–1023` range, with `685` upward reserved for the shoulder; Display sRGB routes it into the end look slot. Built-in papers and cinema print are routed automatically by the manifest.
- **Paper Base Tint and Print Contrast**:
  Two small trims that are enabled only in paper mode (`stage: print`). Paper Base Tint applies a controlled red/blue white-point shift; Print Contrast blends continuously between a softer and a firmer S-curve. Both default to zero. Stylized looks never receive a second contrast stage, so the controls stay disabled.
- **Custom `.cube` / `.cube.gz` Loading**:
  NexFilm honors standard Adobe `DOMAIN_MIN` / `DOMAIN_MAX` declarations and no longer divides the entire table by 1023 merely because an HDR output value exceeds 1.0. Grid sizes such as 17³, 33³, and 65³ are supported, including transparent gzip loading.
- **Tetrahedral Interpolation**:
  The WebGL preview and CPU 16-bit export share the same tetrahedral sampler instead of pairing a hardware trilinear preview with a different export algorithm. Saturated colors and neutral midtones therefore remain numerically aligned.

> [!WARNING] Never Apply Digital Cinema Camera Log LUTs
> The external Cineon Log domain follows the industrial Cineon print convention (`95–1023`, with 685 upward as shoulder). Select it only for LUTs authored to that convention. Do not feed ARRI LogC or Sony S-Log3 Log-to-Rec709 conversion LUTs through the Cineon path; doing so will introduce severe saturation clipping and color distortions.

**Negative | Positive** in the `Negative | Positive | B&W` capsule controls the display direction; it does not rewrite the film's physical polarity. Physical polarity comes from the Roll import choice or the Library context menu. Switching a negative to Positive only inverts its density for display; entering B&W afterwards still uses the negative's monochrome density path. A true reversal film keeps `film_polarity = positive`, so B&W desaturates the positive directly.

## Pure Silver Halide Monochrome Darkroom Workflow {#bw-darkroom-workflow}

For black-and-white photographers, NexFilm offers an authentic digital equivalent of working with traditional Multigrade Variable Contrast paper under an enlarger:

1. **Switch to B&W Mode**:
   Choose **B&W** in the three-way `Negative | Positive | B&W` capsule. B&W preserves the frame's current film polarity (negative by default) and combines the three color channels into a single optical density channel; reversal film can still be marked Positive from the Library context menu. The histogram switches to monochrome luminance.
2. **Define Boundaries and Run Auto Invert**:
   Frame the active negative area and trigger **Auto Invert**. The engine measures the minimum and maximum silver densities to construct a balanced positive.
3. **Select an Ilford MGFB Paper Grade**:
   In the Print Emulation dropdown, simulate changing dichroic enlarger filters:
   - For flat, overcast scenes, apply `Ilford MGFB 3` or `4` to tighten midtones and clean up highlights;
   - For harsh direct sunlight negatives with dense highlights, apply `Ilford MGFB 0` or `00` to expand shadow separation.
4. **Preserve Authentic Silver Grain**:
   In the Detail panel, advance Masking to 40 or higher. This protects the grain structure of the emulsion while focusing contrast adjustments strictly along primary image edges.

## Emulation Boundaries and Downstream Workflow Parity {#downstream-interop}

Understanding how print emulation interfaces with downstream post-production tools ensures seamless integration into professional pipelines:

- **Standalone Delivery within NexFilm**:
  When preparing images for digital publication, social sharing, client handoff, or fine art giclée printing, apply the desired paper or film print LUT directly within the Develop workspace. Export as 16-bit TIFF or sRGB JPEG to complete your workflow in one pass.
- **DaVinci Resolve Cinema Workflows**:
  If negative captures are destined for DaVinci Resolve alongside digital cinema footage, **set Print Emulation to No Built-in LUT and export as 16-bit Linear TIFF or Linear DNG**. Delivering uncompressed linear positives allows the colorist to apply Kodak 2383 or proprietary print profiles within Resolve's ACES or DaVinci Wide Gamut environment, preserving pipeline integrity.
