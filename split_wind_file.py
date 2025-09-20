#!/usr/bin/env python3
# split_one_z_log.py
# Usage:
#   python split_one_z_log.py --in windu_z000.txt --out-root logs_tiled --prefix windu
import argparse
from pathlib import Path

ap = argparse.ArgumentParser()
ap.add_argument("--in", dest="infile", required=True)
ap.add_argument("--out-root", default="logs_tiled")
ap.add_argument("--prefix", default="windu")
args = ap.parse_args()

src = Path(args.infile)
zname = src.stem.split("_z",1)[1]  # e.g. "000"
out_dir = Path(args.out_root) / args.prefix / f"z{zname}"
out_dir.mkdir(parents=True, exist_ok=True)

with src.open() as f:
    for line in f:
        if not line.strip(): continue
        t = int(line.split()[0])
        (out_dir / f"t{t:05d}.txt").write_text(line)

print("wrote per-time files to", out_dir)
