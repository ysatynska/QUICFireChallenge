#!/usr/bin/env python3
"""
Unpack QUIC‑Fire *firez_indexes.bin* (fuel‑cell index file) and
export everything to CSV/TXT.

Record layout  (Fortran unformatted):
  1. Int32            → firegrid%num_fuel_cells
  2. Int32            → max_k_with_fuel
  3. Int32[num_fuel]  → linear fuel‑cell IDs
  4. Int32[?]         → (i, j, k) triplets   (#ints = 3*num_fuel if present)

If you know firegrid%nx and %ny, the script can also turn the linear
IDs back into (i,j,k) for cross‑checking.
"""

from pathlib import Path
import struct
import numpy as np
import pandas as pd

# ─────────────────── CONFIG ──────────────────────────────────────
BIN_PATH   = Path("fire_indexes.bin")   # ← your file
BYTE_ORDER = "<"                         # "<" little‑endian  |  ">" big‑endian
OUT_DIR    = Path("csv_out")             # where CSV/TXT files go
OUT_FMT    = "csv"                       # "csv" or "txt"

#  If you want the script to decode linear IDs → (i,j,k),
#  set FIRE_NX and FIRE_NY; otherwise leave them None.
FIRE_NX = None        # e.g. 152
FIRE_NY = None        # e.g. 152
# ─────────────────────────────────────────────────────────────────


def _read_record(f, dtype, byte_order=BYTE_ORDER):
    """Read one Fortran‑unformatted record and return np.array or scalar."""
    lead = f.read(4)
    if not lead:
        raise EOFError("EOF reached (no header).")
    (nbytes,) = struct.unpack(f"{byte_order}i", lead)
    payload = f.read(nbytes)
    trailer = f.read(4)
    if len(trailer) < 4:
        raise EOFError("EOF reached (no trailer).")
    (nbytes2,) = struct.unpack(f"{byte_order}i", trailer)
    if nbytes != nbytes2:
        raise ValueError("Record length mismatch (lead vs. trail).")

    dt = np.dtype(dtype).newbyteorder(byte_order)
    arr = np.frombuffer(payload, dtype=dt)
    return arr[0] if arr.size == 1 else arr


def read_firez_indexes(path, byte_order=BYTE_ORDER):
    """Return dict with all arrays / scalars contained in *path*."""
    out = {}
    with Path(path).open("rb") as f:
        out["num_fuel_cells"] = _read_record(f, np.int32, byte_order).item()
        out["max_k_with_fuel"] = _read_record(f, np.int32, byte_order).item()

        n = out["num_fuel_cells"]
        out["fuel_ids"] = _read_record(f, np.int32, byte_order)

        # optional i,j,k triplets
        try:
            triplets = _read_record(f, np.int32, byte_order)
            if triplets.size == 3 * n:
                out["fuel_ijk_raw"] = triplets.reshape((n, 3))
            else:
                out["fuel_ijk_raw"] = triplets  # leave as 1‑D
        except EOFError:
            print("ℹ️  No explicit (i,j,k) triplet record found.")
    return out


def decode_linear_ids(ids, nx, ny):
    """Convert linear fuel IDs to (i,j,k) using row‑major formula from spec."""
    k  = ids // (nx * ny) + 1
    tmp = ids % (nx * ny)
    j  = tmp // nx + 1
    i  = tmp % nx + 1
    return np.vstack((i, j, k)).T.astype(np.int32)


def dump_to_csv(data, outdir=OUT_DIR, fmt=OUT_FMT):
    """Write each entry in *data* to one csv/txt file."""
    outdir = Path(outdir)
    outdir.mkdir(exist_ok=True)
    delim  = "," if fmt == "csv" else " "
    suff   = f".{fmt}"

    for key, val in data.items():
        arr  = np.asarray(val)
        path = outdir / f"{key}{suff}"

        if arr.ndim == 0:
            path.write_text(str(arr.item()))
        elif arr.ndim == 1:
            np.savetxt(path, arr, delimiter=delim, fmt="%d")
        else:
            pd.DataFrame(arr).to_csv(path, header=False, index=False,
                                     sep=delim, float_format="%.0f")


if __name__ == "__main__":
    print("⏳ Reading", BIN_PATH.name)
    data = read_firez_indexes(BIN_PATH, byte_order=BYTE_ORDER)

    # Optional: compute (i,j,k) from linear IDs
    if FIRE_NX and FIRE_NY:
        print("🧮 Decoding linear IDs → (i,j,k)")
        data["fuel_ijk_from_ids"] = decode_linear_ids(
            data["fuel_ids"], FIRE_NX, FIRE_NY
        )

    print("💾 Writing outputs to", OUT_DIR)
    dump_to_csv(data, OUT_DIR, fmt=OUT_FMT)
    print("✅ Done – check", OUT_DIR.resolve())
