#!/usr/bin/env python3
"""Compose color visual regression matrices and UI patrol contact sheets.

All outputs are written strictly into --run-dir (under target/).
Never writes to test_picture/.
"""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont

FONT_CANDIDATES = [
    r"C:\Windows\Fonts\msyh.ttc",
    r"C:\Windows\Fonts\simhei.ttf",
    "/System/Library/Fonts/PingFang.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]

BG_COLOR = (20, 21, 26)
CARD_BG = (30, 32, 39)
BORDER_COLOR = (58, 62, 74)
TEXT_PRIMARY = (238, 240, 246)
TEXT_MUTED = (166, 173, 190)
COLOR_PASS = (72, 199, 142)
COLOR_WARN = (245, 185, 66)
COLOR_FAIL = (240, 86, 96)

WARN_DELTA_RGB = 12.0
FAIL_DELTA_RGB = 25.0


def load_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for candidate in FONT_CANDIDATES:
        if Path(candidate).exists():
            try:
                return ImageFont.truetype(candidate, size)
            except OSError:
                continue
    return ImageFont.load_default()


def fit_contain(img: Image.Image, box_w: int, box_h: int) -> Image.Image:
    copy = img.convert("RGB")
    copy.thumbnail((box_w, box_h), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (box_w, box_h), (12, 13, 16))
    x = (box_w - copy.width) // 2
    y = (box_h - copy.height) // 2
    canvas.paste(copy, (x, y))
    return canvas


def status_color(status: str) -> tuple[int, int, int]:
    if status == "FAIL":
        return COLOR_FAIL
    if status == "WARN":
        return COLOR_WARN
    return COLOR_PASS


def evaluate_sample(sample: dict[str, Any], base: dict[str, Any] | None) -> tuple[str, list[str], float]:
    reasons: list[str] = []
    status = "PASS"
    max_delta = 0.0

    if sample.get("has_nan"):
        status = "FAIL"
        reasons.append("has_nan")
    if sample.get("assert_auto_polarity") and sample.get("detected_polarity") != sample.get("expected_polarity"):
        status = "FAIL"
        reasons.append(f"polarity {sample.get('detected_polarity')}!={sample.get('expected_polarity')}")

    if base is not None:
        cur_rgb = sample.get("mean_rgb_255", [0, 0, 0])
        base_rgb = base.get("mean_rgb_255", [0, 0, 0])
        deltas = [abs(cur_rgb[i] - base_rgb[i]) for i in range(3)]
        max_delta = max(deltas)
        if max_delta > FAIL_DELTA_RGB:
            status = "FAIL"
            reasons.append(f"dRGB={max_delta:.1f}")
        elif max_delta > WARN_DELTA_RGB and status == "PASS":
            status = "WARN"
            reasons.append(f"dRGB={max_delta:.1f}")

        if sample.get("working_basis") != base.get("working_basis"):
            if status == "PASS":
                status = "WARN"
            reasons.append(f"basis {base.get('working_basis')}->{sample.get('working_basis')}")
        if sample.get("has_unmix") != base.get("has_unmix"):
            status = "FAIL"
            reasons.append(f"unmix {base.get('has_unmix')}->{sample.get('has_unmix')}")
        if sample.get("detected_polarity") != base.get("detected_polarity"):
            if status == "PASS":
                status = "WARN"
            reasons.append(f"pol {base.get('detected_polarity')}->{sample.get('detected_polarity')}")

    return status, reasons, max_delta


def fmt_rgb(rgb: list[float]) -> str:
    return f"{rgb[0]:.1f},{rgb[1]:.1f},{rgb[2]:.1f}"


def compose_ui_matrix(ui_dir: Path) -> int:
    report_path = ui_dir / "report.json"
    if not report_path.exists():
        raise SystemExit(f"Missing UI report: {report_path}")
    report = json.loads(report_path.read_text(encoding="utf-8"))
    shots = report.get("screenshots", [])
    if not shots:
        raise SystemExit("No screenshots listed in UI report")

    cols = 2
    rows = math.ceil(len(shots) / cols)
    tile_w, tile_h = 680, 430
    header_h = 42
    pad = 16
    top_banner = 56
    canvas_w = pad + cols * (tile_w + pad)
    canvas_h = top_banner + pad + rows * (tile_h + header_h + pad)

    canvas = Image.new("RGB", (canvas_w, canvas_h), BG_COLOR)
    draw = ImageDraw.Draw(canvas)
    font_title = load_font(22)
    font_label = load_font(16)

    overall = "PASS" if report.get("ok") else "FAIL"
    draw.text(
        (pad, 15),
        f"NexFilm UI Visual Patrol  |  Viewport {report.get('viewport', '1360x860')}  |  {overall}",
        fill=status_color(overall),
        font=font_title,
    )

    for idx, shot in enumerate(shots):
        r, c = divmod(idx, cols)
        x = pad + c * (tile_w + pad)
        y = top_banner + pad + r * (tile_h + header_h + pad)
        draw.rectangle((x, y, x + tile_w, y + header_h + tile_h), fill=CARD_BG, outline=BORDER_COLOR, width=1)
        st = "PASS" if shot.get("ok", True) else "FAIL"
        label = f"{shot.get('label', shot.get('file'))}   [{st}]"
        draw.text((x + 12, y + 10), label, fill=status_color(st) if st != "PASS" else TEXT_PRIMARY, font=font_label)
        img_path = ui_dir / shot["file"]
        if img_path.exists():
            fitted = fit_contain(Image.open(img_path), tile_w - 8, tile_h - 8)
            canvas.paste(fitted, (x + 4, y + header_h + 4))

    out_path = ui_dir / "ui-matrix.jpg"
    canvas.save(out_path, quality=90)
    print(f"[ui-matrix] Wrote {out_path} ({canvas.width}x{canvas.height})")
    return 0


def compose_color_matrix(run_dir: Path, baseline_dir: Path | None) -> int:
    metrics_path = run_dir / "metrics.json"
    if not metrics_path.exists():
        raise SystemExit(f"Missing metrics.json: {metrics_path}")
    run_metrics = json.loads(metrics_path.read_text(encoding="utf-8"))
    samples = run_metrics.get("samples", [])
    if not samples:
        raise SystemExit("metrics.json contains no samples")

    base_map: dict[str, dict[str, Any]] = {}
    baseline_name = None
    if baseline_dir is not None and (baseline_dir / "metrics.json").exists():
        base_metrics = json.loads((baseline_dir / "metrics.json").read_text(encoding="utf-8"))
        baseline_name = baseline_dir.name
        for item in base_metrics.get("samples", []):
            base_map[item["id"]] = item

    has_baseline = bool(base_map)
    evaluations = []
    fail_count = 0
    warn_count = 0

    for sample in samples:
        base = base_map.get(sample["id"]) if has_baseline else None
        status, reasons, max_delta = evaluate_sample(sample, base)
        if status == "FAIL":
            fail_count += 1
        elif status == "WARN":
            warn_count += 1
        evaluations.append((sample, base, status, reasons, max_delta))

    font_title = load_font(24)
    font_label = load_font(15)
    font_small = load_font(13)
    pad = 16
    top_banner = 64

    if has_baseline:
        cols = 2
        img_w, img_h = 380, 250
        gap_ab = 6
        tile_w = img_w * 2 + gap_ab + 12
        header_h = 58
    else:
        cols = 3
        img_w, img_h = 440, 280
        gap_ab = 0
        tile_w = img_w + 12
        header_h = 62

    rows = math.ceil(len(evaluations) / cols)
    tile_h = header_h + img_h + 10
    canvas_w = pad + cols * (tile_w + pad)
    canvas_h = top_banner + pad + rows * (tile_h + pad)

    canvas = Image.new("RGB", (canvas_w, canvas_h), BG_COLOR)
    draw = ImageDraw.Draw(canvas)

    mode_label = f"A/B vs {baseline_name}" if has_baseline else "Baseline Snapshot"
    overall = "FAIL" if fail_count > 0 else ("WARN" if warn_count > 0 else "PASS")
    draw.text(
        (pad, 18),
        f"NexFilm Color Visual Matrix ({mode_label})  |  {len(evaluations)} samples  |  "
        f"{overall} (warn={warn_count}, fail={fail_count})  |  head={run_metrics.get('git_head', '?')}",
        fill=status_color(overall),
        font=font_title,
    )

    report_lines = [
        f"# NexFilm Color Visual Regression Report ({mode_label})",
        "",
        f"- **Git HEAD**: `{run_metrics.get('git_head', 'unknown')}`",
        f"- **Samples**: {len(evaluations)} | **Warnings**: {warn_count} | **Failures**: {fail_count}",
        f"- **Status**: **{overall}**",
        "",
        "| ID | Category | Mode | Basis | Unmix | Polarity | Mean RGB (0-255) | ΔMax | Status | Notes |",
        "| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |",
    ]

    for idx, (sample, base, status, reasons, max_delta) in enumerate(evaluations):
        r, c = divmod(idx, cols)
        x = pad + c * (tile_w + pad)
        y = top_banner + pad + r * (tile_h + pad)
        outline = status_color(status) if status != "PASS" else BORDER_COLOR
        draw.rectangle((x, y, x + tile_w, y + tile_h), fill=CARD_BG, outline=outline, width=2 if status != "PASS" else 1)

        badge_text = status
        badge_w = 56
        draw.rectangle((x + tile_w - badge_w - 6, y + 6, x + tile_w - 6, y + 26), fill=(18, 20, 25), outline=status_color(status), width=1)
        draw.text((x + tile_w - badge_w + 4, y + 7), badge_text, fill=status_color(status), font=font_label)

        title = f"{sample['id']}  |  {sample['category']}  |  {sample['mode']}"
        max_title_px = tile_w - badge_w - 22
        while draw.textlength(title, font=font_label) > max_title_px and len(title) > 12:
            title = title[:-4] + "..."
        draw.text((x + 8, y + 6), title, fill=TEXT_PRIMARY, font=font_label)

        sub = (
            f"basis={sample['working_basis']} border={sample.get('border_confidence', '?')} "
            f"unmix={'Y' if sample['has_unmix'] else 'N'} RGB={fmt_rgb(sample['mean_rgb_255'])}"
        )
        if has_baseline and base is not None:
            sub += f"  Δ={max_delta:.1f}"
        if reasons:
            sub += f"  [{'; '.join(reasons)}]"
        draw.text((x + 8, y + 32), sub, fill=TEXT_MUTED, font=font_small)

        cur_path = run_dir / "renders" / f"{sample['id']}.jpg"
        if has_baseline:
            base_path = baseline_dir / "renders" / f"{sample['id']}.jpg" if baseline_dir else None
            if base_path and base_path.exists():
                b_img = fit_contain(Image.open(base_path), img_w, img_h)
                canvas.paste(b_img, (x + 6, y + header_h))
                draw.text((x + 12, y + header_h + 6), f"BASE ({baseline_name})", fill=(255, 255, 255), font=font_small)
            if cur_path.exists():
                c_img = fit_contain(Image.open(cur_path), img_w, img_h)
                canvas.paste(c_img, (x + 6 + img_w + gap_ab, y + header_h))
                draw.text((x + 12 + img_w + gap_ab, y + header_h + 6), "CURRENT", fill=(255, 255, 255), font=font_small)
        else:
            if cur_path.exists():
                c_img = fit_contain(Image.open(cur_path), img_w, img_h)
                canvas.paste(c_img, (x + 6, y + header_h))

        delta_str = f"{max_delta:.1f}" if base is not None else "-"
        report_lines.append(
            f"| `{sample['id']}` | {sample['category']} | `{sample['mode']}` | "
            f"`{sample['working_basis']}` | {'Y' if sample['has_unmix'] else 'N'} | "
            f"{sample['detected_polarity']} ({sample['polarity_confidence']}) | "
            f"`{fmt_rgb(sample['mean_rgb_255'])}` | {delta_str} | **{status}** | {'; '.join(reasons) or '-'} |"
        )

    matrix_path = run_dir / "matrix.jpg"
    canvas.save(matrix_path, quality=90)
    report_path = run_dir / "report.md"
    report_path.write_text("\n".join(report_lines) + "\n", encoding="utf-8")

    print(f"[visual-matrix] Wrote {matrix_path} ({canvas.width}x{canvas.height})")
    print(f"[visual-matrix] Wrote {report_path}")
    print(f"[visual-matrix] Overall: {overall} (warn={warn_count}, fail={fail_count})")
    return 1 if fail_count > 0 else 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Compose NexFilm visual regression matrix")
    parser.add_argument("--run-dir", required=True, help="Directory holding metrics.json or UI report.json")
    parser.add_argument("--baseline-dir", help="Optional baseline directory for A/B diff")
    parser.add_argument("--ui-mode", action="store_true", help="Compose UI patrol screenshots")
    args = parser.parse_args()

    run_dir = Path(args.run_dir).resolve()
    if args.ui_mode:
        return compose_ui_matrix(run_dir)
    baseline_dir = Path(args.baseline_dir).resolve() if args.baseline_dir else None
    return compose_color_matrix(run_dir, baseline_dir)


if __name__ == "__main__":
    raise SystemExit(main())
