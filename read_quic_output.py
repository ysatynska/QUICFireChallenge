import struct
import numpy as np
import argparse
import re
import sys
import os
from pathlib import Path
from tqdm import tqdm
import csv

# ──────────────────────────────────────────────────────────────────────────────
# Helper: read a QUIC-Fire mburnt*.bin → 1-D float32 NumPy array
# ──────────────────────────────────────────────────────────────────────────────
def unpack_mburnt_1d(path: str | Path, *, verbose: bool = False) -> np.ndarray:
    """Reads a single mburnt binary file and returns a 1D numpy array."""
    path = Path(path)
    with path.open("rb") as f:
        rec_bytes, = struct.unpack("<i", f.read(4))
        n_cells = rec_bytes // 4
        if verbose:
            print(f"[{path.name}] header: {rec_bytes} bytes → {n_cells} floats")
        data = np.fromfile(f, dtype="<f4", count=n_cells)
        if data.size != n_cells:
            raise ValueError(f"Expected {n_cells} floats, got {data.size}.")
        trailer, = struct.unpack("<i", f.read(4))
        if trailer != rec_bytes:
            raise ValueError("Header/trailer length mismatch.")
    return data

# ──────────────────────────────────────────────────────────────────────────────
# Helper: write elevation data to CSV
# ──────────────────────────────────────────────────────────────────────────────
def write_csv_elevation(arr: np.ndarray, path: Path):
    """
    Writes elevation data to a CSV file with dimensions on the first line.
    """
    with path.open("w", newline="") as f:
        ny, nx = arr.shape
        f.write(f"{ny} {nx}\n")
        np.savetxt(f, arr, delimiter=",", fmt="%.3f")

# ──────────────────────────────────────────────────────────────────────────────
# Helper: read a QUIC-Fire QF_elevation.bin
# ──────────────────────────────────────────────────────────────────────────────
def unpack_elevation(path: str | Path, nx: int, ny: int) -> dict:
    """
    Reads QF_elevation.bin and returns a dictionary of the extracted data.
    The function also saves the data to CSV files.
    """
    ngx, ngy = nx + 2, ny + 2
    mat_elems = ngx * ngy
    def read_record(fh, count):
        lead, = struct.unpack("<i", fh.read(4))
        if lead != count * 4:
            raise ValueError(
                f"Record length {lead} ≠ expected {count*4}. "
                f"This suggests the configured grid dimensions (NX={nx}, NY={ny}) "
                f"do not match the binary file."
            )
        data = np.fromfile(fh, dtype="<f4", count=count)
        trail, = struct.unpack("<i", fh.read(4))
        if trail != lead:
            raise ValueError("Header/trailer mismatch.")
        return data

    with Path(path).open("rb") as fh:
        z_min = read_record(fh, 1)[0]
        z_s = read_record(fh, mat_elems).reshape((ny + 2, nx + 2))
        dzdx = read_record(fh, mat_elems).reshape((ny + 2, nx + 2))
        dzdy = read_record(fh, mat_elems).reshape((ny + 2, nx + 2))

    # Add minimum elevation to get the true terrain height
    z_true = z_s + z_min
    
    # Save the elevation data to CSV files
    write_csv_elevation(z_true, path.with_name("QF_elevation_true.csv"))
    write_csv_elevation(dzdx, path.with_name("QF_elevation_dzdx.csv"))
    write_csv_elevation(dzdy, path.with_name("QF_elevation_dzdy.csv"))
    
    return {
        "z_min": z_min,
        "z_true": z_true,
        "dzdx": dzdx,
        "dzdy": dzdy,
    }

# ──────────────────────────────────────────────────────────────────────────────
# Main routine to generate deltas and process burns
# ──────────────────────────────────────────────────────────────────────────────
def generate_deltas_in_memory(data_name: str, pct_of_full_snapshot: float = 0.01) -> dict:
    """
    Generates deltas from QUIC-Fire data and returns them as a dictionary.
    No CSV files are saved to disk.
    """
    timesteps = np.arange(0, 1500 + 1, 30)
    n_timesteps = len(timesteps)
    if n_timesteps == 0:
        print("No timesteps provided.")
        return {}

    print(f"Generating deltas for '{data_name}' ({n_timesteps} timesteps)…")
    interval = max(1, int(n_timesteps * pct_of_full_snapshot))
    
    delta_data = {}
    
    # Initial full snapshot
    ts0 = timesteps[0]
    prev_data = unpack_mburnt_1d(f"{data_name}/mburnt_integ-{ts0:05d}.bin")
    
    prev_snapshot_idx = 0
    
    # Iterate over the rest
    for i in tqdm(range(1, n_timesteps), desc="timesteps"):
        cur_ts = timesteps[i]
        cur_data = unpack_mburnt_1d(f"{data_name}/mburnt_integ-{cur_ts:05d}.bin")
        
        if i % interval == 0:
            # New full snapshot, reset previous data
            prev_data = cur_data
            prev_snapshot_idx = i
        else:
            # Save delta: indices & values where data changed
            diff_mask = cur_data != prev_data
            if np.any(diff_mask):
                indices = np.nonzero(diff_mask)[0].astype(np.int32)
                values = cur_data[diff_mask]
                delta_data[cur_ts] = (indices, values)
            
            prev_data = cur_data
            
    print("✅ Finished delta generation.")
    return delta_data

def idx_to_xy(idx: int, width: int, height: int):
    """
    Convert 1-based flat index → (x, y) with Y-axis flipped
    (top row becomes bottom).
    """
    pos = idx - 1          # 0-based flat offset
    row, col = divmod(pos, width)      # row = original y (top-down)
    flipped_row = height - 1 - row     # invert Y
    return col, flipped_row

def make_burn_log_from_deltas(
    delta_data: dict,
    width: int,
    height: int,
    threshold: float,
    out_path: Path
):
    """
    Generates burn_log.txt from in-memory delta data.
    """
    size = width * height
    grid = np.zeros(size, dtype=np.float32)
    ever_burnt = np.zeros(size, dtype=bool)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    
    with out_path.open("w", encoding="utf-8") as out_f:
        # Get sorted timestamps
        sorted_timestamps = sorted(delta_data.keys())
        
        for ts in tqdm(sorted_timestamps, desc="processing deltas"):
            indices, values = delta_data[ts]
            
            new_burns = []
            for i, idx in enumerate(indices):
                pos = idx # indices are 0-based from np.nonzero
                val = values[i]
                
                # Check if pos is within bounds before processing
                if 0 <= pos < size:
                    grid[pos] = val
                    if val >= threshold and not ever_burnt[pos]:
                        new_burns.append(pos)
                        ever_burnt[pos] = True
                
            if new_burns:
                coords = "  ".join(
                    f"{x} {y}" for pos in new_burns
                    for x, y in [idx_to_xy(pos + 1, width, height)]
                )
                out_f.write(f"{ts}  {coords}\n")

    print(f"✅ Finished. Log written to {out_path}")

def convert_treelist_to_csv(treelist_filename: str, output_csv_filename: str):
    """
    Convert a treelist from fastfuels output file to a CSV file.
    
    Args:
        treelist_filename (str): Path to the input treelist file
        output_csv_filename (str): Path to the output CSV file
    """
    # Column names taken from here: https://github.com/lanl/Trees
    column_names = [
        "ID", #index, needed for Unreal Engine importing CSVs.
        "TreeID",
        "X", # meters
        "Y", # meters
        "TreeHeight", # meters
        "HeightToCanopyBase", # meters
        "CanopyDiameter", # meters
        "HeightToMaxCanopyDiameter", # meters
        "CanopyBulkDensity", # kg/m^3
        "CanopyMoistureContent",
        "CanopyFuelRadius", # meters
    ]

    # Check if the treelist file exists
    treelist_path = treelist_filename

    if not os.path.exists(treelist_path):
        print(f"Treelist file {treelist_path} does not exist.")
        return

    with open(treelist_path, 'r') as f:
        lines = f.readlines()
    
    # parse lines to extract tree data, where each line is a tree and 
    # the data is seperated by whitespace
    # Note: there is no header in the treelist file, so the first line is a tree
    tree_data = []
    index = 0
    for line in lines:
        # Split the line into values and convert to appropriate types
        values = line.strip().split()
        values.insert(0, str(index))
        if len(values) == len(column_names):
            tree_data.append([float(v) if i > 0 else int(v) for i, v in enumerate(values)])
        else:
            print(f"Line in treelist file is malformed: {line}")
        index += 1

    # save the the tree data to a CSV file
    output_csv_path = output_csv_filename

    with open(output_csv_path, 'w', newline='') as csvfile:
        writer = csv.writer(csvfile)
        writer.writerow(column_names)
        writer.writerows(tree_data)

    print(f"Converted {treelist_filename} to {output_csv_filename}.")

# ──────────────────────────────────────────────────────────────────────────────
# Main execution block
# ──────────────────────────────────────────────────────────────────────────────
if __name__ == "__main__":
    # --- Configuration ---
    DATA_NAME = "mburnt_integ_quic"
    ELEVATION_BIN_PATH = Path("QF_elevation.bin")
    BURN_LOG_PATH = Path("fire_logs/burn_log.txt")
    TREELIST_PATH = Path("final_treelist.txt")
    
    # These must match the actual grid size of your binary files.
    # The error message indicates the grid for QF_elevation.bin is not 152x152.
    # The record size of 447120 bytes corresponds to 111780 elements.
    # This means (WIDTH+2) * (HEIGHT+2) = 111780.
    WIDTH = 322
    HEIGHT = 343
    THRESHOLD = 1.0
    PCT_FULL_SNAPSHOT = 0.1
    
    # --- Step 1: Process burn data and generate deltas in memory ---
    delta_data = generate_deltas_in_memory(DATA_NAME, pct_of_full_snapshot=PCT_FULL_SNAPSHOT)
    
    # --- Step 2: Create burn log from in-memory deltas ---
    make_burn_log_from_deltas(delta_data, WIDTH, HEIGHT, THRESHOLD, BURN_LOG_PATH)
    
    # --- Step 3: Process elevation data and save as CSVs ---
    print("\nProcessing elevation data...")
    if ELEVATION_BIN_PATH.exists():
        try:
            elevation_data = unpack_elevation(ELEVATION_BIN_PATH, WIDTH, HEIGHT)
            print(f"z_min = {elevation_data['z_min']:.3f} m")
            print("✅ Elevation data processed and saved to CSVs.")
        except FileNotFoundError:
            print(f"Warning: {ELEVATION_BIN_PATH} not found. Skipping.")
        except ValueError as e:
            # Catch the specific error and provide a more helpful message
            print(f"❌ Error processing elevation data: {e}")
            print("Please check that the WIDTH and HEIGHT variables match the dimensions of your QF_elevation.bin file.")
    else:
        print(f"Warning: {ELEVATION_BIN_PATH} not found. Skipping.")
    
    convert_treelist_to_csv(TREELIST_PATH, "treelist.csv")