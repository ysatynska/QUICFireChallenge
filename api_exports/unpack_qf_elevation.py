#!/usr/bin/env python3
"""
unpack_QF_elevation.py   –   writes the smoothed‐plus‐zmin terrain.

Records in QF_elevation.bin (Fortran unformatted):
  1. Float32 z_min
  2. Float32 z_smooth (NX+2, NY+2)
  3. Float32 dzdx     (NX+2, NY+2)
  4. Float32 dzdy     (NX+2, NY+2)
"""

from pathlib import Path
import struct
import numpy as np

# ─── user settings ──────────────────────────────────────────────────────────
BIN_PATH = Path("QF_elevation.bin")
NX, NY   = 152, 152          # interior grid → fields are (NY+2, NX+2)
# ────────────────────────────────────────────────────────────────────────────

NGX, NGY = NX + 2, NY + 2
MAT_ELEMS = NGX * NGY
MAT_BYTES = MAT_ELEMS * 4     # Float32

def read_record(fh, count):
    lead, = struct.unpack("<i", fh.read(4))
    if lead != count * 4:
        raise ValueError(f"Record length {lead} ≠ expected {count*4}.")
    data = np.fromfile(fh, dtype="<f4", count=count)
    trail, = struct.unpack("<i", fh.read(4))
    if trail != lead:
        raise ValueError("Header/trailer mismatch.")
    return data

def write_csv(arr, path: Path):
    with path.open("w", newline="") as f:
        ny, nx = arr.shape
        f.write(f"{ny},{nx}\n")
        np.savetxt(f, arr, delimiter=",", fmt="%.3f")

def main():
    with BIN_PATH.open("rb") as fh:
        z_min   = read_record(fh, 1)[0]
        z_s     = read_record(fh, MAT_ELEMS).reshape((NY+2, NX+2))
        dzdx    = read_record(fh, MAT_ELEMS).reshape((NY+2, NX+2))
        dzdy    = read_record(fh, MAT_ELEMS).reshape((NY+2, NX+2))

    # add minimum elevation so CSV holds actual terrain height
    z_true = z_s + z_min

    write_csv(z_true, BIN_PATH.with_name("QF_elevation_true.csv"))
    write_csv(dzdx,   BIN_PATH.with_name("QF_elevation_dzdx.csv"))
    write_csv(dzdy,   BIN_PATH.with_name("QF_elevation_dzdy.csv"))

    print(f"z_min = {z_min:.3f} m")
    print("✅  CSVs written: QF_elevation_true, dzdx, dzdy")

if __name__ == "__main__":
    main()
