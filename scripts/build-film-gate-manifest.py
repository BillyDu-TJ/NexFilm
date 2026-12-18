#!/usr/bin/env python3
"""Convert a film-area-eval truth.json into a tools/film_gate_eval manifest."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
from pathlib import Path
from PIL import Image, ImageOps


def oriented_preview(source: Path, geom: dict, output_dir: Path) -> Path:
    """Apply the same full-frame orientation as commands::orient_detection_thumbnail."""
    angle = float(geom.get("angle") or 0.0)
    turns = int(round(float(geom.get("rotate_90_count") or 0))) % 4
    flip_h = bool(geom.get("flip_h"))
    flip_v = bool(geom.get("flip_v"))
    if abs(angle) <= 0.01 and turns == 0 and not flip_h and not flip_v:
        return source
    output_dir.mkdir(parents=True, exist_ok=True)
    key = hashlib.sha1(
        f"{source}|{angle}|{turns}|{flip_h}|{flip_v}".encode("utf-8")
    ).hexdigest()[:16]
    target = output_dir / f"{key}.png"
    if target.is_file():
        return target
    image = Image.open(source).convert("RGB")
    if abs(angle) > 0.01:
        width, height = image.size
        radians = math.radians(angle)
        cosine = abs(math.cos(radians))
        sine = abs(math.sin(radians))
        new_width = math.ceil(width * cosine + height * sine)
        new_height = math.ceil(width * sine + height * cosine)
        diagonal = math.ceil(math.hypot(width, height))
        expanded = Image.new("RGB", (diagonal, diagonal), (0, 0, 0))
        expanded.paste(image, ((diagonal - width) // 2, (diagonal - height) // 2))
        rotated = expanded.rotate(
            -angle,
            resample=Image.Resampling.BICUBIC,
            center=(diagonal / 2.0, diagonal / 2.0),
        )
        crop_x = (diagonal - new_width) // 2
        crop_y = (diagonal - new_height) // 2
        image = rotated.crop((crop_x, crop_y, crop_x + new_width, crop_y + new_height))
    if turns == 1:
        image = image.transpose(Image.Transpose.ROTATE_270)
    elif turns == 2:
        image = image.transpose(Image.Transpose.ROTATE_180)
    elif turns == 3:
        image = image.transpose(Image.Transpose.ROTATE_90)
    if flip_h:
        image = ImageOps.mirror(image)
    if flip_v:
        image = ImageOps.flip(image)
    image.save(target)
    return target


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--truth", default="target/film-area-eval/truth.json")
    parser.add_argument("--output", default="target/film-gate-eval/manifest.json")
    parser.add_argument(
        "--polarity",
        choices=("negative", "positive-sim", "auto"),
        default="negative",
    )
    parser.add_argument("--filter", default="", help="substring match on source_path")
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument(
        "--oriented-images-dir",
        default="target/film-gate-eval/oriented",
        help="cache directory for geometry-oriented previews",
    )
    parser.add_argument(
        "--no-orient",
        action="store_true",
        help="use the unmodified film-area-eval previews",
    )
    args = parser.parse_args()

    truth_path = Path(args.truth).resolve()
    root = truth_path.parent
    truth = json.loads(truth_path.read_text(encoding="utf-8"))
    output = Path(args.output).resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    oriented_dir = Path(args.oriented_images_dir).resolve()

    items = []
    for frame in truth.get("frames", []):
        if args.filter and args.filter.casefold() not in frame.get("source_path", "").casefold():
            continue
        image = (root / frame["image"]).resolve()
        if not image.is_file():
            continue
        if frame.get("orient_with_geom") and not args.no_orient:
            image = oriented_preview(image, frame.get("geom") or {}, oriented_dir)
        polarity = {
            "negative": "negative",
            "positive-sim": "positive",
            "auto": "auto",
        }[args.polarity]
        items.append(
            {
                "id": frame["id"],
                "image": str(image),
                "label": frame.get("points"),
                "roll_format": frame.get("roll_format"),
                "polarity": polarity,
                "invert": args.polarity == "positive-sim",
                "category": frame.get("category"),
                "source_path": frame.get("source_path"),
            }
        )
        if args.limit and len(items) >= args.limit:
            break

    output.write_text(json.dumps({"items": items}, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Wrote {len(items)} manifest items to {output}")


if __name__ == "__main__":
    main()
