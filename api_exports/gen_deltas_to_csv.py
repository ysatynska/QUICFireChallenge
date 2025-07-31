#!/usr/bin/env python3
import os
import struct
from pathlib import Path

import numpy as np
from tqdm import tqdm


# ──────────────────────────────────────────────────────────────────────────────
# Helper: read a QUIC‑Fire mburnt*.bin → 1‑D float32 NumPy array
# ──────────────────────────────────────────────────────────────────────────────
def unpack_mburnt_1d(path: str | Path, *, verbose: bool = True) -> np.ndarray:
    path = Path(path)
    with path.open("rb") as f:
        rec_bytes, = struct.unpack("<i", f.read(4))
        n_cells = rec_bytes // 4

        if verbose:
            print(f"[{path.name}] header: {rec_bytes} bytes → {n_cells} floats")

        data = np.fromfile(f, dtype="<f4", count=n_cells)
        if data.size != n_cells:
            raise ValueError(f"Expected {n_cells} floats, got {data.size}.")

        trailer, = struct.unpack("<i", f.read(4))
        if trailer != rec_bytes:
            raise ValueError("Header/trailer length mismatch.")
    return data


# ──────────────────────────────────────────────────────────────────────────────
# Helper: write arrays to CSV
# ──────────────────────────────────────────────────────────────────────────────
def write_csv_1d(arr: np.ndarray, path: str | Path) -> None:
    """One value per line."""
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    np.savetxt(path, arr, delimiter=",", fmt="%.6f")


def write_delta_csv(indices: np.ndarray, values: np.ndarray, path: str | Path):
    """Two columns: index,value (only cells that changed)."""
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    if indices.size == 0:
        # create an empty file so downstream code still sees a delta marker
        Path(path).touch()
    else:
        out = np.column_stack((indices, values))
        np.savetxt(path, out, delimiter=",", fmt=["%d", "%.6f"])


# ──────────────────────────────────────────────────────────────────────────────
# Main routine
# ──────────────────────────────────────────────────────────────────────────────
def generate_deltas_from_data(data_name: str, pct_of_full_snapshot: float = 0.01) -> bool:
    """Save every full snapshot and every delta as CSV."""
    delta_dir = Path("deltas_csv_longer_name")
    delta_dir.mkdir(exist_ok=True)

    timesteps = np.arange(0, 1500 + 1, 30)
    n_timesteps = len(timesteps)
    if n_timesteps == 0:
        print("No timesteps provided.")
        return False

    print(f"Generating CSV snapshots & deltas for '{data_name}' ({n_timesteps} timesteps)…")

    interval = max(1, int(n_timesteps * pct_of_full_snapshot))  # e.g. 1 % of timesteps

    # ── initial full snapshot ────────────────────────────────────────────────
    ts0 = timesteps[0]
    prev_data = unpack_mburnt_1d(f"{data_name}/mburnt_integ-{ts0:05d}.bin", verbose=False)
    write_csv_1d(prev_data, delta_dir / f"mburnt_integ_full_t{ts0:05d}.csv")
    prev_snapshot_idx = 0

    # ── iterate over the rest ────────────────────────────────────────────────
    for i in tqdm(range(1, n_timesteps), desc="timesteps"):
        cur_ts = timesteps[i]
        cur_data = unpack_mburnt_1d(f"{data_name}/mburnt_integ-{cur_ts:05d}.bin", verbose=False)

        if i % interval == 0:
            # save another full snapshot
            write_csv_1d(cur_data, delta_dir / f"mburnt_integ_full_t{cur_ts:05d}.csv")
            prev_data = cur_data
            prev_snapshot_idx = i
        else:
            # save delta: indices & values where data changed
            diff_mask = cur_data != prev_data
            if np.any(diff_mask):
                indices = np.nonzero(diff_mask)[0].astype(np.int32)
                values = cur_data[diff_mask]
            else:
                indices = np.empty((0,), dtype=np.int32)
                values = np.empty((0,), dtype=cur_data.dtype)

            write_delta_csv(
                indices,
                values,
                delta_dir / f"mburnt_integ_delta_{timesteps[prev_snapshot_idx]:05d}_{cur_ts:05d}.csv",
            )
            prev_data = cur_data

    print("✅  Finished.")
    return True


# ──────────────────────────────────────────────────────────────────────────────
if __name__ == "__main__":
    generate_deltas_from_data("mburnt_longer_name", pct_of_full_snapshot=0.1)
