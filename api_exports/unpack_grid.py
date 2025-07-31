#!/usr/bin/env python3
"""
Unpack QUIC‑URB / QUIC‑Fire vertical‑grid file grid.bin and
export every record to CSV (one file per array / scalar).

Configuration is at the top – adjust NX, NY, NZ or flags if your case differs.
"""

from pathlib import Path
import struct
import numpy as np
import pandas as pd

# ─────────────────── CONFIG ──────────────────────────────
BIN_PATH   = Path("grid.bin")   # your binary file
NX, NY, NZ = 152, 152, 25       # qugrid%nx, %ny, %nz  (nz excludes 2 ghost layers)
HAS_TOPO   = True               # True → expect topo block
HAS_FIRE   = False              # False → stop after topo block (your file ends there)
BYTE_ORDER = "<"                # "<" little‑endian, ">" big‑endian
OUT_DIR    = Path("csv_out")    # where to write the csv/txt files
OUT_FMT    = "csv"              # "csv" or "txt"
# ─────────────────────────────────────────────────────────

def _read_record(f, dtype, byte_order=BYTE_ORDER):
    """Read one Fortran‑unformatted record; return np.array or scalar."""
    lead = f.read(4)
    if not lead:
        raise EOFError("Unexpected EOF – no record header.")
    (nbytes,) = struct.unpack(f"{byte_order}i", lead)
    payload   = f.read(nbytes)
    trailer   = f.read(4)
    if len(trailer) < 4:
        raise EOFError("Unexpected EOF – incomplete record trailer.")
    (nbytes2,) = struct.unpack(f"{byte_order}i", trailer)
    if nbytes != nbytes2:
        raise ValueError("Record length mismatch (lead vs. trail).")

    dt = np.dtype(dtype).newbyteorder(byte_order)
    arr = np.frombuffer(payload, dtype=dt)
    return arr[0] if arr.size == 1 else arr


def read_quic_grid(path, nx, ny, nz, has_topo=True, has_fire=False, byte_order=BYTE_ORDER):
    """Return a dict {name: array/scalar} parsed from *path*."""
    out = {}
    with Path(path).open("rb") as f:
        # Base grid (always 2 records)
        out["z_bottoms"] = _read_record(f, np.float32, byte_order)   # nz+2
        out["z_mids"]    = _read_record(f, np.float32, byte_order)   # nz+2

        # Topography block
        if has_topo:
            out["sigma_bottoms"] = _read_record(f, np.float32, byte_order)      # nz+2
            out["sigma_mids"]    = _read_record(f, np.float32, byte_order)      # nz+2

            nz2   = nz + 2
            ntot  = nx * ny * nz2
            out["ztot"]      = _read_record(f, np.float32, byte_order)\
                                .reshape((nz2, ny, nx), order="F")
            out["z_mid_rel"] = _read_record(f, np.float32, byte_order)\
                                .reshape((nz2, ny, nx), order="F")
            out["vol_corr"]  = _read_record(f, np.float32, byte_order)\
                                .reshape((ny, nx), order="F")

        # Fire block – only if you know it’s present
        if has_fire:
            out["fire_nz"]         = _read_record(f, np.int32,  byte_order).item()
            out["fire_z_bottoms"]  = _read_record(f, np.float32, byte_order)
            out["fire_wind_nz"]    = _read_record(f, np.int32,  byte_order).item()

        # Warn if bytes remain
        leftover = f.read()
        if leftover:
            print(f"⚠️  {len(leftover)} bytes left unread (check flags or dims).")

    return out


def dump_to_csv(data, outdir=OUT_DIR, fmt=OUT_FMT):
    """Write each entry in *data* to ONE csv/txt file in *outdir*."""
    outdir = Path(outdir)
    outdir.mkdir(exist_ok=True)
    delim  = "," if fmt == "csv" else " "
    suffix = f".{fmt}"

    for key, val in data.items():
        arr = np.asarray(val)
        path = outdir / f"{key}{suffix}"

        if arr.ndim == 0:                      # scalar
            path.write_text(str(arr.item()))
        elif arr.ndim == 1:                    # vector
            np.savetxt(path, arr, delimiter=delim)
        elif arr.ndim == 2:                    # matrix
            pd.DataFrame(arr).to_csv(path, header=False, index=False, sep=delim)
        elif arr.ndim == 3:                    # 3‑D tensor → flatten k‑levels
            k, j, i = arr.shape
            pd.DataFrame(arr.reshape(k, j * i))\
                .to_csv(path, header=False, index=False, sep=delim)
        else:
            print(f"Skipping {key}: ndim={arr.ndim} not supported.")


if __name__ == "__main__":
    print("⏳ Reading", BIN_PATH)
    data = read_quic_grid(
        BIN_PATH,
        nx=NX, ny=NY, nz=NZ,
        has_topo=HAS_TOPO,
        has_fire=HAS_FIRE,
        byte_order=BYTE_ORDER,
    )

    print("💾 Writing outputs to", OUT_DIR)
    dump_to_csv(data, OUT_DIR, fmt=OUT_FMT)
    print("✅ Done – check", OUT_DIR.resolve())
