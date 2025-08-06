#!/usr/bin/env python3
"""
Generate burn_log.txt from mburnt_integ_delta_*_*.csv files.

Each output line:
    <timestamp>  x1 y1  x2 y2 ...

Defaults: width=152, height=152, threshold=1.0
Override via CLI:  python make_burn_log.py --width 160 --height 160 --threshold 0.8
"""

import argparse
import csv
import os
import re
import sys
from pathlib import Path

PATTERN = re.compile(r"^mburnt_integ_delta_\d{5}_(\d{5})\.csv$")


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser()
    p.add_argument("--width", type=int, default=152)
    p.add_argument("--height", type=int, default=152)
    p.add_argument("--threshold", type=float, default=1.0)
    p.add_argument("--out", type=Path, default=Path("fire_logs"))
    p.add_argument("--dir", type=Path, default=Path("."),
                   help="directory containing the CSV files")
    return p.parse_args()


def gather_files(folder: Path):
    files = []
    for f in folder.iterdir():
        m = PATTERN.match(f.name)
        if m:
            ts = int(m.group(1))
            files.append((ts, f))
    if not files:
        sys.exit("No matching CSV files found.")
    # duplicate timestamps?
    seen = set()
    for ts, _ in files:
        if ts in seen:
            sys.exit(f"Duplicate timestamp n2={ts:05d}")
        seen.add(ts)
    files.sort(key=lambda x: x[0])
    return files


def idx_to_xy(idx: int, width: int, height: int):
    """
    Convert 1-based flat index → (x, y) with Y-axis flipped
    (top row becomes bottom).
    """
    pos = idx - 1          # 0-based flat offset
    row, col = divmod(pos, width)      # row = original y (top-down)
    flipped_row = height - 1 - row     # invert Y
    return col, flipped_row



def main():
    args = parse_args()
    size = args.width * args.height

    grid = [0.0] * size
    ever_burnt = [False] * size

    files = gather_files(args.dir)
    with args.out.open("w", encoding="utf-8") as out_f:
        for ts, path in files:
            seen_idx = set()
            new_burns = []
            with path.open(newline="") as csvfile:
                reader = csv.reader(csvfile)
                for idx_str, val_str in reader:
                    idx = int(idx_str)
                    val = float(val_str)

                    if idx < 1 or idx > size:
                        sys.exit(f"Index {idx} out of range in {path.name}")
                    if idx in seen_idx:
                        sys.exit(f"Index {idx} appears twice in {path.name}")
                    seen_idx.add(idx)

                    pos = idx - 1
                    grid[pos] = val  # overwrite
                    if val >= args.threshold and not ever_burnt[pos]:
                        new_burns.append(pos)
                        ever_burnt[pos] = True

            if new_burns:
                coords = "  ".join(
                    f"{x} {y}" for pos in new_burns
                    for x, y in [idx_to_xy(pos + 1, args.width, args.height)]
                )
                out_f.write(f"{ts}  {coords}\n")

    print(f"Finished. Log written to {args.out}")


if __name__ == "__main__":
    main()
