#!/usr/bin/env python3
"""
unpack_mburnt.py  –  auto‑detect cell count from the Fortran record header.

Hard‑coded:
    BIN_PATH   – binary file to unpack
    FORCE_SHAPE = None            # keep 1‑D
                 = (ny, nx)       # reshape to user‑supplied dims
                 = "auto-square"  # reshape to √n × √n when n is a perfect square
"""

import struct
import numpy as np
from pathlib import Path
from math import isqrt

# ------------------------------------------------------------------------- #
BIN_PATH     = Path("mburnt_integ-01500.bin")   # <‑‑ your file
FORCE_SHAPE  = "auto-square"   # None | (ny, nx) | "auto-square"
# ------------------------------------------------------------------------- #

def read_fortran_array(path: Path) -> np.ndarray:
    with path.open("rb") as f:
        rec_bytes, = struct.unpack("<i", f.read(4))          # leading header
        n_cells = rec_bytes // 4
        print(f"Header says: {rec_bytes} bytes → {n_cells} floats")

        data = np.fromfile(f, dtype="<f4", count=n_cells)
        if data.size != n_cells:
            raise ValueError(f"Expected {n_cells} floats, got {data.size}.")

        trailer, = struct.unpack("<i", f.read(4))            # trailing header
        if trailer != rec_bytes:
            raise ValueError("Header/Trailer length mismatch "
                             f"({rec_bytes} vs {trailer}).")

    return data

def decide_shape(flat: np.ndarray) -> np.ndarray:
    if FORCE_SHAPE is None:
        return flat                                           # keep 1‑D
    if FORCE_SHAPE == "auto-square":
        root = isqrt(flat.size)
        if root * root == flat.size:
            print(f"Auto‑detected square grid: {root} × {root}")
            return flat.reshape((root, root))
        print("Not a perfect square – keeping 1‑D.")
        return flat
    # user‑supplied tuple
    ny, nx = FORCE_SHAPE
    if ny * nx != flat.size:
        raise ValueError(f"FORCE_SHAPE {FORCE_SHAPE} "
                         f"≠ total cells {flat.size}.")
    print(f"Reshaping to user grid: {ny} × {nx}")
    return flat.reshape((ny, nx))

def write_csv(arr: np.ndarray, csv_path: Path):
    with csv_path.open("w", newline="") as f:
        if arr.ndim == 2:
            ny, nx = arr.shape
            f.write(f"{ny},{nx}\n")
        np.savetxt(f, arr, delimiter=",", fmt="%.6f")

def main():
    flat = read_fortran_array(BIN_PATH)
    arr  = decide_shape(flat)
    out  = BIN_PATH.with_suffix(".csv")
    write_csv(arr, out)
    print(f"✅  Wrote {out} (shape {arr.shape})")

if __name__ == "__main__":
    main()
