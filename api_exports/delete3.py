#!/usr/bin/env python3
"""
Unpack QUIC-Fire smoothed-terrain *.bin file.

File layout (Fortran unformatted, little-endian):
    Record 1: [int32 len][real32  z_min][int32 len]
    Record 2: [int32 len][real32 (nx+2)*(ny+2)  z_smooth][int32 len]
    Record 3: [int32 len][real32 (nx+2)*(ny+2)  dzdx    ][int32 len]
    Record 4: [int32 len][real32 (nx+2)*(ny+2)  dzdy    ][int32 len]
"""

import struct
import numpy as np
from pathlib import Path

# ----------------------------------------------------------------------------------
# USER INPUTS -----------------------------------------------------------------------
# ----------------------------------------------------------------------------------
bin_path = Path("QF_elevation.bin")       # <- put your file name here
nx, ny = 322, 343                  # <- inner-domain cell counts (example only)
write_txt = True                     # set False if you don’t need text outputs
# ----------------------------------------------------------------------------------

ghost = 2                            # one ghost cell on every side
ngx, ngy = nx + ghost, ny + ghost    # array shape in the file
n_cells  = ngx * ngy

def read_record(f, dtype, count=1):
    """Read a Fortran unformatted record with 32-bit byte-count tags."""
    # tag before
    tag_bytes = f.read(4)
    if len(tag_bytes) < 4:
        raise EOFError("Unexpected end-of-file while reading record tag.")
    (nbytes,) = struct.unpack("<i", tag_bytes)   # little-endian 32-bit int
    # payload
    payload = np.fromfile(f, dtype=dtype, count=count)
    if payload.nbytes != nbytes:
        raise ValueError(
            f"Record length mismatch: tag says {nbytes} bytes, "
            f"but payload has {payload.nbytes} bytes."
        )
    # tag after
    trail = f.read(4)
    if len(trail) < 4:
        raise EOFError("Missing trailing tag.")
    (trail_bytes,) = struct.unpack("<i", trail)
    if trail_bytes != nbytes:
        raise ValueError("Leading and trailing record tags differ.")
    return payload

with bin_path.open("rb") as f:
    # Record 1 ─ min terrain elevation
    z_min = float(read_record(f, np.float32)[0])

    # Record 2 ─ smoothed terrain height (add z_min to get the real terrain)
    z_smooth = read_record(f, np.float32, count=n_cells).reshape((ngy, ngx))

    # Record 3 ─ dZ/dx
    dzdx = read_record(f, np.float32, count=n_cells).reshape((ngy, ngx))

    # Record 4 ─ dZ/dy
    dzdy = read_record(f, np.float32, count=n_cells).reshape((ngy, ngx))

print(f"Finished reading {bin_path}")
print(f"    z_min              = {z_min:.3f}  m")
print(f"    z_smooth shape     = {z_smooth.shape}")
print(f"    dzdx, dzdy shapes  = {dzdx.shape}, {dzdy.shape}")

# -------------------------------------------------------------------------------
# Absolute terrain height → CSV with n,m in the first line
# -------------------------------------------------------------------------------
z_full = z_smooth + z_min           # add the offset everywhere
n_rows, n_cols = z_full.shape       # (= ngy, ngx)

with open("z_full.csv", "w") as f:
    f.write(f"{n_rows},{n_cols}\n")          # first line: n,m
    np.savetxt(f, z_full, delimiter=",", fmt="%.7e")
print("CSV file written: z_full.csv  (first line is 'n,m')")
