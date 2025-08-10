# starter.py
#!/usr/bin/env python3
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
    files = [
        base / "Output" / "QF_elevation.bin",
        base / "Output" / "mburnt_integ.zip",
        base / "QU_simparams.inp",
        base / "final_treelist.txt",
    ]
    sigs = {}
    for f in files:
        if not f.exists():
            raise FileNotFoundError(str(f))
        sigs[str(f)] = file_sig(f)
    return sigs

def quic_outputs(folder: str):
    out_base = Path("public") / "data" / folder
    items = [
        out_base / "dem.csv",
        out_base / "treelist.csv",
        out_base / "fire_logs",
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

    outputs_sig_pre = quic_outputs(folder)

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
    outputs_sig_post = quic_outputs(folder)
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
