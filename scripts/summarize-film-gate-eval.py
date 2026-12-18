#!/usr/bin/env python3
"""Summarize film_gate_eval JSONL output and legacy film-area-eval results."""

from __future__ import annotations

import argparse
import json
from pathlib import Path


def signed_area(poly):
    return sum(
        poly[index][0] * poly[(index + 1) % len(poly)][1]
        - poly[(index + 1) % len(poly)][0] * poly[index][1]
        for index in range(len(poly))
    ) / 2.0


def area(poly):
    return abs(signed_area(poly)) if len(poly) > 2 else 0.0


def oriented(poly):
    poly = [[float(point[0]), float(point[1])] for point in poly]
    return list(reversed(poly)) if signed_area(poly) < 0 else poly


def inside(point, start, end):
    return (end[0] - start[0]) * (point[1] - start[1]) - (end[1] - start[1]) * (
        point[0] - start[0]
    ) >= -1e-12


def intersection(start, end, edge_start, edge_end):
    sx, sy = end[0] - start[0], end[1] - start[1]
    ex, ey = edge_end[0] - edge_start[0], edge_end[1] - edge_start[1]
    denominator = sx * ey - sy * ex
    if abs(denominator) < 1e-12:
        return start
    t = ((edge_start[0] - start[0]) * ey - (edge_start[1] - start[1]) * ex) / denominator
    return [start[0] + sx * t, start[1] + sy * t]


def clip(subject, polygon):
    output = list(subject)
    for index in range(len(polygon)):
        edge_start = polygon[index]
        edge_end = polygon[(index + 1) % len(polygon)]
        source = output
        output = []
        if not source:
            break
        previous = source[-1]
        previous_inside = inside(previous, edge_start, edge_end)
        for current in source:
            current_inside = inside(current, edge_start, edge_end)
            if current_inside:
                if not previous_inside:
                    output.append(intersection(previous, current, edge_start, edge_end))
                output.append(current)
            elif previous_inside:
                output.append(intersection(previous, current, edge_start, edge_end))
            previous = current
            previous_inside = current_inside
    return output


def quad_iou(left, right):
    left = oriented(left)
    right = oriented(right)
    left_area = area(left)
    right_area = area(right)
    if left_area <= 0 or right_area <= 0:
        return 0.0
    common = area(clip(left, right))
    union = left_area + right_area - common
    return max(0.0, min(1.0, common / union)) if union > 0 else 0.0


def summarize(values):
    labelled = len(values)
    if labelled == 0:
        return None
    ious = [value["iou"] for value in values]
    corners = [value["corner_error"] for value in values]
    usable = sum(iou >= 0.95 for iou in ious)
    high = [value for value in values if value["confidence"] == "high"]
    high_errors = sum(value["iou"] < 0.95 for value in high)
    return {
        "items": labelled,
        "usable_iou_0_95": usable,
        "usable_rate": usable / labelled,
        "mean_iou": sum(ious) / labelled,
        "mean_corner_error": sum(corners) / labelled,
        "high_confidence": len(high),
        "high_confidence_errors": high_errors,
        "high_confidence_error_rate": high_errors / len(high) if high else 0.0,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--truth", default="target/film-area-eval/truth.json")
    parser.add_argument("--results", default="target/film-gate-eval/results-negative-oriented.jsonl")
    parser.add_argument("--baseline", action="append", default=[])
    parser.add_argument("--report", default="")
    args = parser.parse_args()

    truth = {
        frame["id"]: frame
        for frame in json.loads(Path(args.truth).read_text(encoding="utf-8"))["frames"]
    }
    values = []
    grouped = {}
    for line in Path(args.results).read_text(encoding="utf-8").splitlines():
        record = json.loads(line)
        label = truth.get(record["id"], {}).get("points")
        points = record.get("points")
        if not label or not points:
            continue
        value = {
            "iou": quad_iou(points, label),
            "corner_error": sum(
                ((left[0] - right[0]) ** 2 + (left[1] - right[1]) ** 2) ** 0.5
                for left, right in zip(points, label)
            )
            / 4.0,
            "confidence": record.get("confidence"),
        }
        values.append(value)
        key = f"{record.get('status')}/{record.get('confidence')}"
        grouped.setdefault(key, []).append(value)
    report = {
        "current": summarize(values),
        "current_by_status": {
            key: summarize(group) for key, group in sorted(grouped.items())
        },
    }
    for path in args.baseline:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        baseline_values = []
        baseline_groups = {}
        for frame in data.get("frames", []):
            label = truth.get(frame["id"], {}).get("points")
            points = frame.get("detected") or frame.get("points")
            if not label or not points:
                continue
            value = {
                "iou": quad_iou(points, label),
                "corner_error": frame.get("corner_error", 0.0),
                "confidence": frame.get("confidence"),
            }
            baseline_values.append(value)
            key = f"{frame.get('status')}/{frame.get('confidence')}"
            baseline_groups.setdefault(key, []).append(value)
        report[Path(path).name] = {
            "summary": summarize(baseline_values),
            "by_status": {
                key: summarize(group) for key, group in sorted(baseline_groups.items())
            },
        }

    text = json.dumps(report, ensure_ascii=False, indent=2)
    if args.report:
        Path(args.report).write_text(text, encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
