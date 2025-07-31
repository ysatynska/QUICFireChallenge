#!/usr/bin/env python3
"""
Unpack QUIC-Fire groundfuelheight.bin and reshape to 152 × 152.

Record layout (Fortran unformatted, little-endian):
    [Int32 len]                     # bytes in data block  = 4 * 152 * 152
    [Real*4  ground fuel height]    # 152 * 152 values (float32, metres)
    [Int32 len]
"""

from pathlib import Path
import struct
import numpy as np

# ---- hard-coded settings ---------------------------------------------------
BIN_PATH = Path("totalinitialfuelheight.bin")
NX = 152          # columns  (x direction)
NY = 152         # rows     (y direction)
CSV_PATH = BIN_PATH.with_suffix(".csv")
# ----------------------------------------------------------------------------

def read_groundfuelheight(path: Path) -> np.ndarray:
    with path.open("rb") as f:
        rec_bytes, = struct.unpack("<i", f.read(4))          # leading header
        expected_bytes = NX * NY * 4
        if rec_bytes != expected_bytes:
            raise ValueError(
                f"Header says {rec_bytes} bytes, but "
                f"NX×NY×4 = {expected_bytes}. "
                "Check grid dimensions."
            )

        data = np.fromfile(f, dtype="<f4", count=NX * NY)
        trailer, = struct.unpack("<i", f.read(4))
        if trailer != rec_bytes:
            raise ValueError("Header/trailer length mismatch.")

    return data.reshape((NY, NX))

def write_csv(arr: np.ndarray, csv_path: Path):
    with csv_path.open("w", newline="") as f:
        ny, nx = arr.shape
        f.write(f"{ny},{nx}\n")                 # metadata
        np.savetxt(f, arr, delimiter=",", fmt="%.6f")

def main():
    arr = read_groundfuelheight(BIN_PATH)
    write_csv(arr, CSV_PATH)
    print(f"✅  Wrote {CSV_PATH} (shape {arr.shape})")

if __name__ == "__main__":
    main()
