import os, re
from pathlib import Path
from typing import Optional
import numpy as np
import pandas as pd
from tqdm import tqdm

FULL_RE  = re.compile(r"^(?P<name>.+)_full_t(?P<t>\d+)\.csv$")
DELTA_RE = re.compile(r"^(?P<name>.+)_delta_(?P<tfull>\d+)_(?P<t>\d+)\.csv$")

def _read_idx_val_zyx(path: str):
    """
    Robust CSV reader -> (z, y, x, vals).
    - Handles headers like 'i0,i1,i2,value' or 'index,value' where 'index' is 'z,y,x'.
    - Coerces indices via round to int, values to float.
    - If a leading singleton dim was saved (e.g., time=0), drops that all-zero column.
    """
    df = pd.read_csv(path, header=0, sep=",", engine="python", skipinitialspace=True)
    df = df.dropna(axis=1, how="all")
    if df.empty or df.shape[1] < 2:
        return (np.array([], dtype=np.int64),
                np.array([], dtype=np.int64),
                np.array([], dtype=np.int64),
                np.array([], dtype=float))

    # If the first column packs "z,y,x" as text (because of 'index,value' header), split it
    if df.shape[1] == 2 and len(df) and ("," in str(df.iloc[0,0])):
        first = df.columns[0]
        split = df[first].astype(str).str.split(",", expand=True).apply(lambda s: s.str.strip())
        df = pd.concat([split, df[[df.columns[-1]]]], axis=1)

    ncols = df.shape[1]
    idx_df = df.iloc[:, :ncols-1]
    val_s  = df.iloc[:,  ncols-1]

    idx_df = idx_df.apply(pd.to_numeric, errors="coerce")
    val_s  = pd.to_numeric(val_s, errors="coerce")
    mask = (~idx_df.isna().any(axis=1)) & (~val_s.isna())
    if not mask.all():
        idx_df = idx_df[mask]
        val_s  = val_s[mask]

    idx_np = np.rint(idx_df.to_numpy(dtype=float, copy=False)).astype(np.int64, copy=False)
    vals   = val_s.to_numpy(dtype=float, copy=False)

    # Drop any leading singleton (all equal) index columns; keep last 3
    if idx_np.shape[1] > 3:
        keep_cols = [c for c in range(idx_np.shape[1]) if not np.all(idx_np[:, c] == idx_np[0, c])]
        if len(keep_cols) >= 3:
            idx_np = idx_np[:, keep_cols[-3:]]  # take last 3 non-singletons
        else:
            idx_np = idx_np[:, -3:]

    # If fewer than 3 provided, pad zeros
    if idx_np.shape[1] < 3:
        pad = np.zeros((idx_np.shape[0], 3-idx_np.shape[1]), dtype=np.int64)
        idx_np = np.hstack([idx_np, pad])

    z, y, x = idx_np[:, 0], idx_np[:, 1], idx_np[:, 2]
    return z, y, x, vals

def _load_full_to_array(path: str):
    z, y, x, vals = _read_idx_val_zyx(path)
    if vals.size == 0:
        raise ValueError(f"Empty FULL CSV: {path}")
    Z = int(z.max()) + 1
    Y = int(y.max()) + 1
    X = int(x.max()) + 1
    arr = np.zeros((Z, Y, X), dtype=float)
    arr[z, y, x] = vals
    return arr

def _apply_delta_and_collect_crossings(arr, path, ever_burnt, thr, use_abs=False):
    """
    Apply delta values into arr IN-PLACE.
    Return per-z dict: {z: [(x,y,v), ...]} for NEW crossings (value >= thr AND not seen before).
    """
    z, y, x, vals = _read_idx_val_zyx(path)
    if vals.size == 0:
        return {}

    crossings = {}
    meets = (np.abs(vals) >= thr) if use_abs else (vals >= thr)

    idx_rows_meet    = np.where(meets)[0]
    idx_rows_notmeet = np.where(~meets)[0]

    # rows that meet the threshold (and might be first-time)
    for r in idx_rows_meet:
        zz, yy, xx, v = int(z[r]), int(y[r]), int(x[r]), float(vals[r])
        if 0 <= zz < arr.shape[0] and 0 <= yy < arr.shape[1] and 0 <= xx < arr.shape[2]:
            arr[zz, yy, xx] = v
            if not ever_burnt[zz, yy, xx]:
                ever_burnt[zz, yy, xx] = True
                crossings.setdefault(zz, []).append((int(xx), int(yy), v))

    # rows that do NOT meet threshold still update the field value
    for r in idx_rows_notmeet:
        zz, yy, xx = int(z[r]), int(y[r]), int(x[r])
        if 0 <= zz < arr.shape[0] and 0 <= yy < arr.shape[1] and 0 <= xx < arr.shape[2]:
            arr[zz, yy, xx] = float(vals[r])

    return crossings

def make_plume_logs_per_slice_from_csv(
    base_dir: str,
    out_dir: str,
    threshold: float,
    *,
    abs_value: bool = False,
    data_name_hint: Optional[str] = None
):
    """
    Walks {base_dir} containing FULL/DELTA CSVs and writes one log per z-slice:
      plume_z000.txt, plume_z001.txt, ...

    NEW FORMAT (per request):
    Lines: "timestamp  x y v  x y v  ...", where (x,y) are 0-based grid coords and v is the value.
    """
    base = Path(base_dir)
    outp = Path(out_dir)
    outp.mkdir(parents=True, exist_ok=True)

    # Gather files
    fulls = {}        # t -> path
    deltas = {}       # (tfull, t) -> path
    for fn in os.listdir(base):
        if not fn.endswith(".csv"): 
            continue
        m = FULL_RE.match(fn)
        if m:
            t = int(m.group("t"))
            fulls[t] = base / fn
            continue
        m = DELTA_RE.match(fn)
        if m:
            tf, t = int(m.group("tfull")), int(m.group("t"))
            deltas[(tf, t)] = base / fn

    if not fulls:
        raise FileNotFoundError(f"No FULL csvs in {base_dir}")

    z_logs = None         # list of open file handles per z
    Z = Y = X = None
    ever_burnt = None
    current = None

    sorted_full_times = sorted(fulls.keys())
    for t_full in tqdm(sorted_full_times, desc="segments (FULL→DELTA)"):
        # Load this full snapshot
        current = _load_full_to_array(str(fulls[t_full]))
        if Z is None:
            Z, Y, X = current.shape
            # open one file per z
            z_logs = [ (outp / f"plume_z{z:03d}.txt").open("w", encoding="utf-8") for z in range(Z) ]
            # never-burnt mask per voxel
            ever_burnt = np.zeros((Z, Y, X), dtype=bool)

        # Log initial crossings at this FULL (first time we see them), with values
        if abs_value:
            meets = (np.abs(current) >= threshold) & (~ever_burnt)
        else:
            meets = (current >= threshold) & (~ever_burnt)

        if meets.any():
            for z in range(Z):
                coords = np.argwhere(meets[z])  # (N,2) of (y,x)
                if coords.size:
                    # sort by y, then x for determinism
                    coords = coords[np.lexsort((coords[:,1], coords[:,0]))]
                    # write: t_full  x y v  x y v ...
                    parts = [str(t_full)]
                    for (yy, xx) in coords:
                        ever_burnt[z, yy, xx] = True
                        v = float(current[z, yy, xx])
                        parts.append(f"{int(xx)} {int(yy)} {v:g}")
                    z_logs[z].write("  ".join(parts) + "\n")

        # Apply deltas for this full, in time order
        seg_times = sorted(t for (tf, t) in deltas.keys() if tf == t_full)
        for t in seg_times:
            path = deltas[(t_full, t)]
            crossings = _apply_delta_and_collect_crossings(
                current, str(path), ever_burnt, threshold, use_abs=abs_value
            )
            if crossings:
                for z in sorted(crossings.keys()):
                    x_y_v_list = crossings[z]
                    if not x_y_v_list:
                        continue
                    # write: t  x y v  x y v ...
                    parts = [str(t)] + [f"{int(x)} {int(y)} {float(v):g}" for (x, y, v) in x_y_v_list]
                    z_logs[z].write("  ".join(parts) + "\n")

    # Close files
    if z_logs:
        for f in z_logs:
            f.close()

    print(f"Wrote one plume log per z-slice to: {outp}")

# Example invocation (adjust paths/threshold as needed)
if __name__ == "__main__":
    make_plume_logs_per_slice_from_csv(
        base_dir="public/data/qu_wplume",
        out_dir="public/data/plume",
        threshold=0.5,
        abs_value=False
    )
