import struct
import json
import csv
import numpy as np
import argparse
import re
import sys
import zipfile
import tempfile
from pathlib import Path
from tqdm import tqdm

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
    out_dir = Path("public/data/terrain")
    out_dir.mkdir(parents=True, exist_ok=True)
    filename = "dem.csv"
    output_path = out_dir / filename
    # true elevation to the requested path/name
    write_csv_elevation(z_true, output_path)
    print(f"{filename} written to {output_path}")
    
    return {
        "z_min": z_min,
        "z_true": z_true,
        "dzdx": dzdx,
        "dzdy": dzdy,
    }

# ──────────────────────────────────────────────────────────────────────────────
# Main routine to generate deltas and process burns
# ──────────────────────────────────────────────────────────────────────────────
def generate_deltas_in_memory(data_path: Path, pct_of_full_snapshot: float = 0.01) -> dict:
    """
    Generates deltas from QUIC-Fire data and returns them as a dictionary.
    No CSV files are saved to disk.
    """

    # Discover timesteps by scanning for existing files.
    print(f"Scanning for mburnt files in {data_path}...")
    bin_files = sorted(data_path.glob("mburnt_integ-*.bin"))
    
    # Extract the integer timestep from each filename
    timesteps = [int(re.search(r'-(\d+)\.bin$', p.name).group(1)) for p in bin_files]
    
    n_timesteps = len(timesteps)
    if n_timesteps < 2: # Need at least two files to make a delta
        print("Not enough mburnt files found to generate deltas.")
        return {}

    print(f"Generating deltas for {n_timesteps} found timesteps…")
    interval = max(1, int(n_timesteps * pct_of_full_snapshot))

    if n_timesteps == 0:
        print("No timesteps provided.")
        return {}
    print(f"Generating deltas for {data_path.name} ({n_timesteps} timesteps)…")
    interval = max(1, int(n_timesteps * pct_of_full_snapshot))
    
    delta_data = {}
    
    # Initial full snapshot
    ts0 = timesteps[0]
    prev_data = unpack_mburnt_1d(data_path / f"mburnt_integ-{ts0:05d}.bin")
    
    prev_snapshot_idx = 0
    
    # Iterate over the rest
    for i in tqdm(range(1, n_timesteps), desc="timesteps"):
        cur_ts = timesteps[i]
        cur_data = unpack_mburnt_1d(data_path / f"mburnt_integ-{cur_ts:05d}.bin")
        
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
            
    print("Finished delta generation.")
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
    print(f"fire_logs written to {out_path}")

def convert_treelist_to_csv(treelist_path: str | Path, output_csv_path: str | Path):
    """
    Converts a treelist from a fastfuels output file to a CSV file.
    Detects headers, performs column mapping, and outputs a specific set of columns.
    Calculates radii from diameters when needed, converts units to meters, and
    leaves radius values blank if not provided.

    Args:
        treelist_path (str | Path): Path to the input treelist file.
        output_csv_path (str | Path): Path for the output CSV file.
    """
    treelist_path = Path(treelist_path)
    output_csv_path = Path(output_csv_path)

    # Define the output column names, all in meters for consistency
    output_column_names = [
        "ID",
        "X_M",
        "Y_M",
        "TreeHeight_M",
        "HeightToCanopyBase_M",
        "CanopyFuelRadius_M",
        "TreeRadius_M",
    ]

    DEFAULT_VALUES = {
        "X_M": 0.0,
        "Y_M": 0.0,
        "TreeHeight_M": 10.0,
        "HeightToCanopyBase_M": 3,
        "CanopyFuelRadius_M": None,
        "TreeRadius_M": None,
    }

    if not treelist_path.exists():
        print(f"Error: Treelist file not found at {treelist_path}")
        return

    with open(treelist_path, "r") as f:
        lines = f.readlines()

    # ----------------------------------------------------------------------
    # Header Detection and Column Mapping
    # ----------------------------------------------------------------------
    has_header = False
    input_headers = []
    data_lines = lines

    def split_line(line: str):
        if "," in line:
            return [v.strip() for v in line.split(",")]
        else:
            return line.split()

    has_leading_empty_header = False

    if lines:
        first_line_raw = lines[0].rstrip("\n")
        first_line_values = split_line(first_line_raw)

        # Heuristics: if the line starts with a comma or clearly has text headers, treat as header
        is_prob_header = first_line_raw.startswith(",") or any(
            any(c.isalpha() for c in cell) for cell in first_line_values
        )

        if is_prob_header:
            print("Header row detected. Proceeding with column mapping.")
            has_header = True
            # KEEP empties so indices align with data (critical for leading comma cases)
            input_headers = [h.strip().upper() for h in first_line_values]
            has_leading_empty_header = (len(input_headers) > 0 and input_headers[0] == "")
            data_lines = lines[1:]
        else:
            print("No header row detected. Skipping straight to data processing.")

    if has_header:
        # A dictionary mapping output column -> (input_index, unit, is_diameter)
        column_mapping = {}

        # Define potential input header aliases for each output column (uppercase)
        column_aliases = {
            "X": ["X", "X_M"],
            "Y": ["Y", "Y_M"],
            "TREEHEIGHT": ["TREEHEIGHT", "TH", "HT", "HT_M"],
            "HEIGHTTOCANOPYBASE": ["HEIGHTTOCANOPYBASE", "CBH", "CBH_M"],
            "CANOPYFUELRADIUS": ["CANOPYFUELRADIUS", "CR", "CROWN_RADIUS_M"],
            "TREERADIUS": ["TREERADIUS", "TR", "RADIUS_M"],
            "CANOPYDIAMETER": ["CANOPYDIAMETER", "CD", "CD_M"],
            "TREEDIAMETER": ["TREEDIAMETER", "DBH", "DIA", "DIA_CM", "DBH_CM"],
        }

        def unit_from_header(name_upper: str) -> str:
            return "CM" if "_CM" in name_upper else "M"

        # Step 1: Automated matching
        if has_header:
            for output_col in output_column_names[1:]:
                base_key = output_col.split("_")[0].upper()  # e.g., "X", "TREEHEIGHT", etc.

                for i, input_col in enumerate(input_headers):
                    if not input_col:  # skip the leading empty header cell
                        continue

                    aliases = column_aliases.get(base_key, [])
                    # Try radius columns first (direct radius)
                    if base_key in ["CANOPYFUELRADIUS", "TREERADIUS"]:
                        if input_col in [a.upper() for a in aliases]:
                            column_mapping[output_col] = (i, unit_from_header(input_col), False)
                            break
                    else:
                        if input_col in [a.upper() for a in aliases]:
                            column_mapping[output_col] = (i, unit_from_header(input_col), False)
                            break

            # If radius columns weren't matched, try diameter fallbacks
            if "CanopyFuelRadius_M" not in column_mapping:
                for i, input_col in enumerate(input_headers):
                    if not input_col:
                        continue
                    if input_col in [a.upper() for a in column_aliases["CANOPYDIAMETER"]]:
                        column_mapping["CanopyFuelRadius_M"] = (i, unit_from_header(input_col), True)
                        break

            if "TreeRadius_M" not in column_mapping:
                for i, input_col in enumerate(input_headers):
                    if not input_col:
                        continue
                    if input_col in [a.upper() for a in column_aliases["TREEDIAMETER"]]:
                        column_mapping["TreeRadius_M"] = (i, unit_from_header(input_col), True)
                        break

        # ----------------------------------------------------------------------
        # Data Processing and Output
        # ----------------------------------------------------------------------
        tree_data = []

        # Pre-fetch x/y mapping if present, as they are required.
        x_map = column_mapping.get("X_M")
        y_map = column_mapping.get("Y_M")

        if not x_map or not y_map:
            print("Error: X_M and/or Y_M columns could not be mapped from the header. Cannot process file.")
            # Create an empty file with headers to indicate failure
            output_csv_path.parent.mkdir(parents=True, exist_ok=True)
            with open(output_csv_path, "w", newline="") as csvfile:
                writer = csv.writer(csvfile)
                writer.writerow(output_column_names)
            return

        row_counter = 0  # Fallback ID if one isn't provided in the data

        for line in data_lines:
            values = split_line(line.strip())
            if not values or all(v == "" for v in values):
                continue

            # Determine row_id if present (from the first column)
            row_id = None
            if has_leading_empty_header and len(values) > 0 and values[0]:
                try:
                    row_id = int(float(values[0]))
                except ValueError:
                    pass  # Leave as None if it's not a number

            # Get the correct indices for X and Y directly from the mapping
            x_idx, _, _ = x_map
            y_idx, _, _ = y_map

            # Bounds and numeric-ness check for X/Y
            try:
                if len(values) <= x_idx or len(values) <= y_idx:
                    continue
                # Ensure X and Y are valid numbers before processing the row
                float(values[x_idx])
                float(values[y_idx])
            except (ValueError, IndexError):
                continue

            # Create a new row with default values
            final_row = {col: DEFAULT_VALUES.get(col) for col in output_column_names[1:]}

            # Fill from mapping (with unit conversion and diameter->radius if needed)
            for output_col, mapping_details in column_mapping.items():
                input_idx, unit, is_diameter = mapping_details
                if input_idx is None or input_idx >= len(values):
                    continue

                raw_value_str = values[input_idx]
                # Skip empty cells; the default value will be used instead
                if not raw_value_str:
                    continue
                    
                try:
                    raw_value = float(raw_value_str)
                except ValueError:
                    continue # Skip if the cell contains non-numeric text

                # Unit conversion to meters
                value_in_m = raw_value / 100.0 if unit == "CM" else raw_value

                # Diameter -> radius if needed
                final_row[output_col] = (value_in_m / 2.0) if is_diameter else value_in_m

            # Add the ID and reorder columns for the final output row
            use_id = row_id if row_id is not None else row_counter
            processed_row = [use_id] + [final_row.get(col, "") for col in output_column_names[1:]]
            tree_data.append(processed_row)
            row_counter += 1

        # Ensure output directory exists
        output_csv_path.parent.mkdir(parents=True, exist_ok=True)

        with open(output_csv_path, "w", newline="") as csvfile:
            writer = csv.writer(csvfile)
            writer.writerow(output_column_names)
            writer.writerows(tree_data)

        print(f"  Converted {len(tree_data)} trees from {treelist_path.name} to {output_csv_path}")
        print(f"  Output columns: {', '.join(output_column_names)}")
    else:
        COLUMN_MAPPING = {
            "X_M": 1,
            "Y_M": 2,
            "TreeHeight_M": 3,
            "HeightToCanopyBase_M": 4,
            "CanopyDiameter": 5, # Needed to calculate TreeRadius_M
            "CanopyFuelRadius_M": 5,
        }
        tree_data = []
        with open(treelist_path, 'r') as f_in:
            # Use enumerate to generate a zero-based ID for each tree
            for index, line in enumerate(f_in):
                values = line.strip().split()
                if not values:  # Skip empty lines
                    continue
                
                # Ensure the line has enough data to extract from
                if len(values) < 10:
                    # print(f"Warning: Skipping malformed line with insufficient columns: {line.strip()}")
                    continue
                    
                try:
                    # 2. Extract source values and calculate the new 'TreeRadius_M'
                    x_m = float(values[COLUMN_MAPPING["X_M"]])
                    y_m = float(values[COLUMN_MAPPING["Y_M"]])
                    tree_height_m = float(values[COLUMN_MAPPING["TreeHeight_M"]])
                    height_to_canopy_base_m = float(values[COLUMN_MAPPING["HeightToCanopyBase_M"]])
                    canopy_fuel_radius_m = float(values[COLUMN_MAPPING["CanopyFuelRadius_M"]])
                    
                    # Calculate TreeRadius from CanopyDiameter (Radius = Diameter / 4)
                    canopy_diameter = float(values[COLUMN_MAPPING["CanopyDiameter"]])
                    tree_radius_m = canopy_diameter / 4.0
                    
                    # 3. Assemble the row with only the required data
                    processed_row = [
                        index, # The new "ID"
                        x_m,
                        y_m,
                        tree_height_m,
                        height_to_canopy_base_m,
                        canopy_fuel_radius_m,
                        tree_radius_m,
                    ]
                    tree_data.append(processed_row)
                
                except (ValueError, IndexError) as e:
                    # print(f"Warning: Could not process line due to error '{e}': {line.strip()}")
                    continue

        # Ensure the output directory exists
        output_csv_path.parent.mkdir(parents=True, exist_ok=True)

        # Write the filtered and processed data to the new CSV
        with open(output_csv_path, 'w', newline='') as f_out:
            writer = csv.writer(f_out)
            writer.writerow(output_column_names)
            writer.writerows(tree_data)

        print(f"✅ Converted {len(tree_data)} trees from {treelist_path.name} to {output_csv_path}")


    # ----------------------------------------------------------------------
    # Summary of Mapped Columns
    # ----------------------------------------------------------------------
    print("\n--- Column Mapping Summary ---")
    if has_header:
        inverse_mapping = {}
        for output_col, details in column_mapping.items():
            input_idx, unit, is_diameter = details
            if input_idx is not None and 0 <= input_idx < len(input_headers):
                input_header = input_headers[input_idx]
                inverse_mapping[output_col] = (input_header, unit, is_diameter)

        for output_col in output_column_names[1:]:
            if output_col in inverse_mapping:
                input_header, unit, is_diameter = inverse_mapping[output_col]
                idx_print = input_headers.index(input_header) if input_header in input_headers else "?"
                if is_diameter:
                    print(
                        f"  '{input_header}' (index {idx_print}) was used to calculate '{output_col}' in meters."
                    )
                else:
                    print(f"  '{input_header}' (index {idx_print}) was mapped directly to '{output_col}'.")
            else:
                print(
                    f"  '{output_col}' was not mapped and will use a default value (if one exists) or be left blank."
                )
    else:
        print("  No header present; used defaults or unmapped indices where applicable.")

def parse_simparams(path: Path) -> dict:
    """
    Parses a QUIC input parameter file to extract key-value pairs.

    It looks for lines where a value is followed by a comment (e.g., '322 ! nx - ...')
    and extracts the value based on the key found in the comment.

    Args:
        path (Path): The path to the 'QU_simparams.inp' file.

    Returns:
        dict: A dictionary of the found parameters, with values as integers.
              Returns an empty dictionary if the file is not found.
    """
    params = {}
    if not path.exists():
        return params

    # Define the keys we want to find in the comment part of the lines
    param_keys = ["nx", "ny"]

    with path.open('r', encoding='utf-8') as f:
        for line in f:
            # Skip empty lines or lines that are only comments
            if not line.strip() or line.strip().startswith('!'):
                continue
            
            # Check if the line contains a parameter we are looking for
            for key in param_keys:
                # Look for 'nx -', 'ny -', etc., in a case-insensitive way
                if f" {key} " in f" {line.lower()} ":
                    try:
                        # The value is the first part of the line before the '!'
                        value_str = line.split('!')[0].strip()
                        params[key] = int(value_str)
                        break # Found a key on this line, move to the next line
                    except (ValueError, IndexError):
                        print(f"Warning: Could not parse value for key {key} from line: {line.strip()}")
    return params

# ──────────────────────────────────────────────────────────────────────────────
# Main execution block
# ──────────────────────────────────────────────────────────────────────────────
def main(args):
    """Main execution function."""
    # --- Configuration from command-line argument ---
    qf_output_dir = Path(args.qf_output_dir)
    output_subdir = qf_output_dir / "Output"

# --- Path Definitions ---
    # --- Static input paths
    simparams_path = qf_output_dir / "QU_simparams.inp"
    zip_path = output_subdir / "mburnt_integ.zip" # does not assume the existence of this file.
                                          # will still work if output_subdir contains the mburnt.bin files directly
    elevation_bin_path = output_subdir / "QF_elevation.bin"

    # --- Dynamically find the single treelist input file ---
    treelist_files = list(qf_output_dir.glob("*treelist*"))
    if len(treelist_files) == 1:
        # Success: We found exactly one file.
        treelist_input_path = treelist_files[0]
    elif len(treelist_files) == 0:
        # Error: No file was found.
        raise FileNotFoundError(f"Could not find a required treelist file in {qf_output_dir}.")
    else:
        # Error: Too many files creates ambiguity.
        CONFIG_FILE = Path(".run_config.json")
        
        # Read the config from the JSON file
        if not CONFIG_FILE.exists():
            raise FileNotFoundError(f"Config file '{CONFIG_FILE}' not found. Please run the starter script first.")
        
        with CONFIG_FILE.open("r", encoding="utf-8") as f:
            run_config = json.load(f)
        
        # Pull the treelist path from the dictionary using its key
        treelist_input_path = Path(run_config["treelist_path"])

    # --- Static output paths ---
    burn_log_path = Path("public/data/fire/fire_logs")
    treelist_output_path = Path("public/data/trees/treelist.csv")
    
    # --- Dynamically Read Model Parameters ---
    print(f"Reading simulation parameters from {simparams_path.name}...")
    sim_params = parse_simparams(simparams_path)
    if not sim_params or 'nx' not in sim_params or 'ny' not in sim_params:
        print(f"Error: Could not read 'nx' and 'ny' from {simparams_path}.")
        print("Please ensure the file exists and contains the required parameters.")
        sys.exit(1)

    # Set WIDTH and HEIGHT from the parsed parameters
    WIDTH = sim_params['nx']
    HEIGHT = sim_params['ny']
    print(f"  Grid dimensions set: WIDTH (nx) = {WIDTH}, HEIGHT (ny) = {HEIGHT}")

    # Add width and height to config file
    CONFIG_FILE = Path(".run_config.json")
    
    # Read the existing config data first
    with CONFIG_FILE.open("r", encoding="utf-8") as f:
        run_config = json.load(f)
    
    # Add the new width and height keys
    run_config["width"] = WIDTH
    run_config["height"] = HEIGHT
    
    # Write the updated dictionary back to the same file
    with CONFIG_FILE.open("w", encoding="utf-8") as f:
        json.dump(run_config, f, indent=4)

    # --- Other Simulation Parameters ---
    THRESHOLD = 1.0
    PCT_FULL_SNAPSHOT = 0.1

    # --- Validate Inputs ---
    if not qf_output_dir.is_dir():
        print(f"Error: Provided path {qf_output_dir} is not a valid directory.")
        sys.exit(1)
    
    # --- Step 1 & 2: Process Burn Data ---

    search_dir = zip_path.parent
    print(f"\nLooking for burn data in {search_dir}...")

    # Priority 1: Check for raw '.bin' files in the directory or a subdirectory.
    mburnt_data_path = None
    mburnt_subdir = search_dir / "mburnt_integ"

    # First, check the main search directory
    if any(search_dir.glob("mburnt_integ-*.bin")):
        mburnt_data_path = search_dir
    # If not found, check the 'mburnt_integ' subdirectory
    elif mburnt_subdir.is_dir():
        mburnt_data_path = mburnt_subdir
    
    # If a valid path was found in either location, run the processing logic
    if mburnt_data_path:
        print(f"Found 'mburnt_integ-*.bin' files in '{mburnt_data_path}'. Processing...")
        # --- Run the processing logic ---
        delta_data = generate_deltas_in_memory(mburnt_data_path, pct_of_full_snapshot=PCT_FULL_SNAPSHOT)
        make_burn_log_from_deltas(delta_data, WIDTH, HEIGHT, THRESHOLD, burn_log_path)

    # Priority 2: If no raw files, check for the zip file.
    elif zip_path.exists():
        print(f"Did not find .bin files directly. Found '{zip_path}'.")
        destination_dir = zip_path.parent
        print(f"Unzipping to '{destination_dir}'...")

        # Safely open the zip file and extract its contents.
        # This 'with' block's only job is to extract.
        with zipfile.ZipFile(zip_path, 'r') as zip_ref:
            zip_ref.extractall(destination_dir)
        
        mburnt_data_path = destination_dir
        # Check for bin files in the root of the destination folder.
        if not any(mburnt_data_path.glob("mburnt_integ-*.bin")):
            # If not found, search one level deeper for a valid subdirectory.
            found_subdir = None
            subdirs = [d for d in destination_dir.iterdir() if d.is_dir()]
            for subdir in subdirs:
                if any(subdir.glob("mburnt_integ-*.bin")):
                    found_subdir = subdir
                    break # Found a valid subdirectory, stop looking.
            
            if found_subdir:
                mburnt_data_path = found_subdir
            else:
                # If we still haven't found the files, then it's an error.
                print("Error: After unzipping, no 'mburnt_integ-*.bin' files found in the directory or its subdirectories.")
                sys.exit(1)

        # --- Run the processing logic ---
        print(f"Processing burn data from: {mburnt_data_path}")
        delta_data = generate_deltas_in_memory(mburnt_data_path, pct_of_full_snapshot=PCT_FULL_SNAPSHOT)
        make_burn_log_from_deltas(delta_data, WIDTH, HEIGHT, THRESHOLD, burn_log_path)

    # Priority 3: If neither are found, skip the process.
    else:
        print(f"\nWarning: Neither 'mburnt_integ-*.bin' files nor {zip_path} were found. Skipping burn log generation.")
    
    # --- Step 3: Process Elevation Data ---
    print("\nProcessing elevation data...")
    if elevation_bin_path.exists():
        try:
            unpack_elevation(elevation_bin_path, WIDTH, HEIGHT)
        except ValueError as e:
            print(f"Error processing elevation data: {e}")
    else:
        print(f"Warning: {elevation_bin_path} not found. Skipping elevation processing.")

    # --- Step 4: Convert Treelist to CSV ---
    print("\nProcessing treelist...")
    convert_treelist_to_csv(treelist_input_path, treelist_output_path)

if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description="Process QUIC-Fire mburnt and elevation binary data.",
        formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument(
        "qf_output_dir",
        help="Path to the QUIC-Fire output directory.\n"
             "This script expects the following structure:\n"
             "  <qf_output_dir>/\n"
             "  └── Output/\n"
             "      ├── mburnt_integ.zip\n"
             "      └── QF_elevation.bin"
    )
    
    # If no arguments are provided, print help and exit
    if len(sys.argv) == 1:
        parser.print_help(sys.stderr)
        sys.exit(1)
        
    args = parser.parse_args()
    main(args)