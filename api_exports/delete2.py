#!/usr/bin/env python3
"""
usgs_dem_dat_to_txt.py
Convert the raw little-endian float32 file usgs_dem.dat into a space-separated
text grid (usgs_dem.txt).  Grid shape is auto-detected to be as square as
possible.
"""
from pathlib import Path
import numpy as np
import math

DAT_FILE = Path("fastfuels_topo.dat")
TXT_FILE = DAT_FILE.with_suffix(".csv")

# ─── read entire file as little-endian float32 ───────────────────────────────
data = np.fromfile(DAT_FILE, dtype="<f4")          # "<f4" = float32 LE
count = data.size
if count == 0:
    raise ValueError("File is empty or not a float32 DEM.")

# ─── auto-detect the most square (NY, NX) that multiplies to `count` ─────────
candidates = [(a, count // a)
              for a in range(1, int(math.sqrt(count)) + 1)
              if count % a == 0]
NY, NX = min(candidates, key=lambda p: abs(p[0] - p[1]))
print(f"Detected grid shape: {NY} × {NX}")

# ─── reshape and write space-separated text file ─────────────────────────────
grid = data.reshape(NY, NX)
np.savetxt(TXT_FILE, grid, delimiter=" ", fmt="%.3f")   # space separated
print(f"✓  Wrote {TXT_FILE}  (shape {grid.shape}, dtype {grid.dtype})")
