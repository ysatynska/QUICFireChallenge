#!/usr/bin/env python3
"""
Unpack the QUIC-Fire “fastfuels_topo.dat” file **and write a CSV whose
first line is "rows,cols", followed by the terrain grid**.
"""

from pathlib import Path
import struct
import numpy as np


def read_fastfuels_topo(path: str | Path,
                        nx: int | None = None,
                        ny: int | None = None,
                        strip_ghost: bool = False) -> np.ndarray:
    """Return the terrain‐height grid as a NumPy array."""
    path = Path(path)

    with path.open('rb') as f:
        rec_len = struct.unpack('<i', f.read(4))[0]            # leading length
        data    = np.fromfile(f, dtype='<f4', count=rec_len // 4)
        trail   = struct.unpack('<i', f.read(4))[0]            # trailing length
        if trail != rec_len:
            raise ValueError("Mismatch in Fortran record lengths.")

    if nx is None or ny is None:                               # auto-detect size
        cells = data.size
        dim   = int(round(cells ** 0.5))
        if dim * dim != cells:
            raise ValueError("Data is not square; pass nx and ny explicitly.")
        nx = ny = dim

    grid = data.reshape((ny, nx))
    if strip_ghost:
        grid = grid[1:-1, 1:-1]

    return grid


if __name__ == "__main__":
    topo = read_fastfuels_topo("fastfuels_topo.dat")   # ← adjust path if needed
    nrows, ncols = topo.shape

    out_path = "fastfuels_topo.csv"
    with open(out_path, "w", newline="") as f:
        # first line = dimensions
        f.write(f"{nrows},{ncols}\n")
        # append the grid (np.savetxt will continue writing to the same handle)
        np.savetxt(f, topo, delimiter=",", fmt="%.3f")

    print(f"Wrote {nrows}×{ncols} grid to {out_path} (dimensions in first row).")
