import sys
import os
import json
import subprocess
import shutil
from pathlib import Path

MANIFEST_PATH = Path("data_manifest.json")

def file_sig(path: Path):
    st = path.stat()
    return {
        "path": str(path),
        "size": st.st_size,
        "mtimeMs": int(st.st_mtime_ns // 1_000_000),
    }

def collect_path_sig(path: Path):
    if not path.exists():
        return {str(path): {"path": str(path), "missing": True}}

    if path.is_file():
        return {str(path): file_sig(path)}

    out = {}
    out[str(path)] = {
        "path": str(path),
        "dir": True,
        "mtimeMs": int(path.stat().st_mtime_ns // 1_000_000),
    }
    for p in sorted(path.rglob("*")):
        if p.is_file():
            out[str(p)] = file_sig(p)
    return out

def quic_inputs(folder: str):
    base = Path(folder)
    output_dir = base / "Output"
    sigs = {}
    CONFIG_FILE = Path(".run_config.json")
    run_config = {}

    # --- 1. Handle files with static, predictable names ---
    static_files = [
        output_dir / "QF_elevation.bin",
        base / "QU_simparams.inp",
    ]
    for f in static_files:
        if not f.exists():
            raise FileNotFoundError(f"Missing required input file: {f}")
        sigs[str(f)] = file_sig(f)

# --- 2. Dynamically find the treelist file ---
    # Search for any file in the base folder containing "treelist".
    treelist_files = list(base.glob("*treelist*"))
    
    # This variable will hold the final chosen path.
    treelist_path = None

    if len(treelist_files) == 1:
        # Case 1: Exactly one file found. Perfect.
        treelist_path = treelist_files[0]

    elif len(treelist_files) == 0:
        # Case 2: No files found. This is an error.
        raise FileNotFoundError(f"Required treelist file not found in {base}")
        
    else:
        # Case 3: Multiple files found. We need to handle this.
        if len(treelist_files) > 5:
            # If there are too many files, it's better to stop.
            raise ValueError(f"Ambiguous input: Found {len(treelist_files)} treelist files in {base}. Please clean up the directory or be more specific.")
        
        # If there's a manageable number, prompt the user to choose.
        print("\nAmbiguous input: Found multiple treelist files.")
        for i, file_path in enumerate(treelist_files, 1):
            print(f"  {i}: {file_path.name}")

        # Loop until the user provides a valid choice.
        while True:
            try:
                choice = input("Please select the file to use (e.g., 1): ")
                selection_index = int(choice) - 1
                if 0 <= selection_index < len(treelist_files):
                    treelist_path = treelist_files[selection_index]
                    break  # Exit the loop on valid selection.
                else:
                    print("Invalid number. Please try again.")
            except ValueError:
                print("Invalid input. Please enter a number.")
    
    if treelist_path:
        print(f"Using treelist: {treelist_path.name}")
        # Add the single choice to our config dictionary
        run_config["treelist_path"] = str(treelist_path)
        
        # Add its signature for the manifest
        sigs[str(treelist_path)] = file_sig(treelist_path)
    else:
        raise RuntimeError("Could not determine a valid treelist path.")
    
    # Write the dictionary containing only the treelist path to the JSON file
    with CONFIG_FILE.open("w", encoding="utf-8") as f:
        json.dump(run_config, f, indent=4)

    # After a valid path has been determined, add its signature.
    if treelist_path:
        sigs[str(treelist_path)] = file_sig(treelist_path)
    else:
        # This case should not be reached if logic is correct, but it's safe to have.
        raise RuntimeError("Could not determine a valid treelist path.")

    # --- 3. Dynamically find the burn data (raw .bin files or .zip) ---
    # Priority 1: Look for individual .bin files.
    burn_bin_files = list(output_dir.glob("mburnt_integ-*.bin"))

    if burn_bin_files:
        # If we found any .bin files, add a signature for each one.
        for f in burn_bin_files:
            sigs[str(f)] = file_sig(f)
    else:
        # Priority 2: If no .bin files, look for the zip archive.
        burn_zip_file = output_dir / "mburnt_integ.zip"
        if burn_zip_file.exists():
            sigs[str(burn_zip_file)] = file_sig(burn_zip_file)
        else:
            # If neither is found, it's an error.
            raise FileNotFoundError(f"Required burn data not found in {output_dir}. Expecting either 'mburnt_integ-*.bin' files or 'mburnt_integ.zip'.")

    return sigs

def quic_outputs():
    out_base = Path("public") / "data" 
    items = [ 
        out_base / "terrain" / "dem.csv",
        out_base / "trees" / "treelist.csv",
        out_base / "fire" / "fire_logs",
    ]
    sigs = {}
    for item in items:
        sigs.update(collect_path_sig(item))
    return sigs

def load_manifest():
    if MANIFEST_PATH.exists():
        try:
            with MANIFEST_PATH.open("r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                return data
        except Exception:
            pass
    return {}

def save_manifest(manifest):
    tmp = MANIFEST_PATH.with_suffix(".json.tmp")
    with tmp.open("w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, sort_keys=True)
    tmp.replace(MANIFEST_PATH)

def main():
    if len(sys.argv) != 2:
        print("usage: python starter.py <FOLDER>")
        sys.exit(2)

    folder = sys.argv[1]
    proc_path = Path("read_quic_output.py")

    # current signatures (pre-run)
    try:
        inputs_sig = quic_inputs(folder)
    except FileNotFoundError as e:
        print(f"missing required input: {e}")
        sys.exit(1)

    outputs_sig_pre = quic_outputs()

    pre_sig = {
        "inputs": inputs_sig,
        "outputs": outputs_sig_pre,
    }

    manifest = load_manifest()
    prev_sig = manifest.get(folder)

    need_python = prev_sig != pre_sig

    if need_python: #inputs changed
        print(f"inputs changed. running {proc_path}...")
        try:
            subprocess.run([sys.executable, str(proc_path), folder], check=True)
        except FileNotFoundError:
            print("read_quic_output.py not found")
            sys.exit(127)
        except subprocess.CalledProcessError as e:
            print(f"processor exited with code {e.returncode}")
            sys.exit(e.returncode)
    else: print(f"inputs unchanged. skipping preprocessing...")

    # write manifest after python (or skip)
    outputs_sig_post = quic_outputs()
    final_sig = {
        "inputs": inputs_sig,
        "outputs": outputs_sig_post,
    }
    manifest[folder] = final_sig
    save_manifest(manifest)

    pnpm = shutil.which("pnpm")
    if not pnpm:
        print("pnpm not found on PATH")
        sys.exit(127)

    os.execv(pnpm, ["pnpm", "vite"])

if __name__ == "__main__":
    main()
