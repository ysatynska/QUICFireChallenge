# 2x2x2wind.py
import os
import re
import json
import struct
import argparse
from pathlib import Path

COUNT_SIZE = 4            # uint32 header
RECORD_SIZE = 10          # <HHhhh> for each (x,y,u,v,w)
TIMEFILE = re.compile(r"^z(\d{3})\.index\.json$")

# ------------------------- IO helpers -------------------------

def parse_dem_shape(dem_path: Path):
    """
    Fallback DEM shape parser: infer W,H by counting numeric columns/rows.
    Works for CSV or whitespace-separated numeric grids with or without a header row.
    """
    try:
        txt = dem_path.read_text()
    except Exception:
        return None
    rows = [r for r in txt.splitlines() if r.strip()]
    if not rows:
        return None

    # Try both: with and without header
    def count_cols(lines):
        best = 0
        for r in lines:
            if "," in r:
                parts = [p for p in r.split(",") if p.strip()]
            else:
                parts = r.split()
            # only count numeric-looking entries
            num = 0
            for p in parts:
                try:
                    float(p)
                    num += 1
                except Exception:
                    pass
            if num > 0:
                best = max(best, num)
        return best

    # First attempt: assume entire file is numeric grid
    W = count_cols(rows)
    H = sum(1 for r in rows if ("," in r and any(p.strip() for p in r.split(",")))
                          or (" " in r and any(p.strip() for p in r.split())))
    if W > 0 and H > 0:
        return (W, H)

    # If that fails, try skipping one potential header line
    if len(rows) > 1:
        W = count_cols(rows[1:])
        H = len(rows) - 1
        if W > 0 and H > 0:
            return (W, H)

    return None

def load_index(idx_path: Path):
    """
    Robust index loader that coerces numeric fields to ints.
    """
    idx = json.loads(idx_path.read_text())
    for rec in idx.get("times", []):
        rec["t"]      = int(rec["t"])
        rec["offset"] = int(rec["offset"])
        rec["length"] = int(rec["length"])
        rec["count"]  = int(rec["count"])
    return idx

def read_time_block(bin_path: Path, offset: int, expected_length: int, max_cells_hint: int | None):
    """
    Read one timestep safely:
      [4 bytes little-endian count] + count * 10-byte records (<HHhhh)
    If the header count looks wrong, fall back to expected_length from index.
    Returns (raw_records_bytes, count).
    """
    with bin_path.open("rb") as f:
        f.seek(0, os.SEEK_END)
        file_size = f.tell()
        if offset + COUNT_SIZE > file_size:
            raise IOError(f"Offset {offset} beyond end of {bin_path} (size={file_size})")

        f.seek(offset)
        hdr = f.read(COUNT_SIZE)
        if len(hdr) != COUNT_SIZE:
            raise IOError(f"Short read (header) at {offset} in {bin_path}")

        (count_le,) = struct.unpack("<I", hdr)

        # Guardrail using index-provided length
        max_from_index = max(0, (int(expected_length) - COUNT_SIZE) // RECORD_SIZE)

        sane = True
        if count_le <= 0:
            sane = False
        if max_cells_hint is not None and count_le > max_cells_hint:
            sane = False
        if count_le > max_from_index:
            sane = False
        if offset + COUNT_SIZE + count_le * RECORD_SIZE > file_size:
            sane = False

        count = count_le if sane else max_from_index
        want_bytes = count * RECORD_SIZE
        data = f.read(want_bytes)
        if len(data) != want_bytes:
            raise IOError(
                f"Short read (records) at {offset} in {bin_path} "
                f"(want {want_bytes}, got {len(data)})"
            )
        return data, count

def iter_records(raw_bytes: bytes):
    """
    Iterate (x, y, u, v, w) as ints (u,v,w are quantized). Caller applies uvw_scale.
    """
    unpack = struct.iter_unpack("<HHhhh", raw_bytes)
    for (x, y, u, v, w) in unpack:
        yield (x, y, u, v, w)

# ------------------------- shape discovery -------------------------

def discover_shape_from_data(in_dir: Path, z_indices: dict[int, Path], sample_steps=5):
    """
    Scan a few timesteps across a couple of layers to determine max x/y seen.
    Returns (W_est, H_est) or (None, None) if nothing could be read.
    """
    zs = sorted(z_indices.keys())
    if not zs:
        return (None, None)

    xmax = -1
    ymax = -1

    checked = 0
    for z in zs[: min(3, len(zs))]:  # first up to 3 layers
        idx = load_index(z_indices[z])
        bin_path = in_dir / f"z{z:03d}.stream.bin"
        if not bin_path.exists():
            continue
        times = sorted(rec["t"] for rec in idx.get("times", []))
        for t in times[: sample_steps]:
            rec = next((r for r in idx["times"] if r["t"] == t), None)
            if not rec:
                continue
            try:
                raw, cnt = read_time_block(bin_path, rec["offset"], rec["length"], None)
            except Exception:
                continue
            for (x, y, *_rest) in iter_records(raw):
                if x > xmax: xmax = x
                if y > ymax: ymax = y
            checked += 1

    if xmax >= 0 and ymax >= 0:
        # x,y are 0-based indices → width/height are max+1
        return (xmax + 1, ymax + 1)
    return (None, None)

# ------------------------- Coarsening -------------------------

def coarsen_2x2x2_for_timestep(W, H, stride_xy, uvw_scale,
                               block0_bytes, n0,
                               block1_bytes, n1):
    """
    Build 2x2x2 bins in XY and Z (Z uses up to 2 layers: z-1 and z+1).
    Returns a list of (x, y, u_ms, v_ms, w_ms) with x,y at bin centers,
    and u,v,w averaged in *quantized* space then rescaled by uvw_scale.
    """
    bx_count = max(0, W // stride_xy)
    by_count = max(0, H // stride_xy)

    acc_u = [0] * (bx_count * by_count)
    acc_v = [0] * (bx_count * by_count)
    acc_w = [0] * (bx_count * by_count)
    acc_n = [0] * (bx_count * by_count)

    def add_layer(raw_bytes, nrec):
        if not raw_bytes or not nrec:
            return
        for (x, y, u, v, w) in iter_records(raw_bytes):
            bx = x // stride_xy
            by = y // stride_xy
            if bx < 0 or by < 0 or bx >= bx_count or by >= by_count:
                continue
            idx = by * bx_count + bx
            acc_u[idx] += u
            acc_v[idx] += v
            acc_w[idx] += w
            acc_n[idx] += 1

    add_layer(block0_bytes, n0)  # z-1
    add_layer(block1_bytes, n1)  # z+1

    out = []
    half = stride_xy / 2.0
    for by in range(by_count):
        for bx in range(bx_count):
            idx = by * bx_count + bx
            n = acc_n[idx]
            if n == 0:
                continue
            su = acc_u[idx] / n
            sv = acc_v[idx] / n
            sw = acc_w[idx] / n

            # center of the bin (keep integers for renderer indexing)
            cx = int(round(bx * stride_xy + half))
            cy = int(round(by * stride_xy + half))

            out.append((cx, cy, su * uvw_scale, sv * uvw_scale, sw * uvw_scale))
    return out

def clamp_int16(x):
    return max(-32768, min(32767, int(round(x))))

def write_packed_stream(out_dir: Path, z_name: str, uvw_scale: float, x_scale: float, times_to_records):
    """
    Write {z}.stream.bin and {z}.index.json from times_to_records:
      dict[t] -> list[(x,y,u_ms,v_ms,w_ms)]
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    bin_path = out_dir / f"{z_name}.stream.bin"
    idx_path = out_dir / f"{z_name}.index.json"

    times_sorted = sorted(times_to_records.keys())

    offset = 0
    times_index = []
    with bin_path.open("wb") as f:
        for t in times_sorted:
            recs = times_to_records[t]
            count = len(recs)

            f.write(struct.pack("<I", count))
            written = COUNT_SIZE

            for (x, y, u_ms, v_ms, w_ms) in recs:
                u_i = clamp_int16(u_ms / uvw_scale)
                v_i = clamp_int16(v_ms / uvw_scale)
                w_i = clamp_int16(w_ms / uvw_scale)
                f.write(struct.pack("<HHhhh", int(x), int(y), u_i, v_i, w_i))
                written += RECORD_SIZE

            times_index.append({
                "t": int(t),
                "offset": int(offset),
                "length": int(written),
                "count": int(count)
            })
            offset += written

    idx = {
        "z": int(z_name[1:]),
        "W": None,                # filled by caller if desired
        "H": None,
        "yFlip": True,
        "xScale": float(x_scale),
        "uvwScale": float(uvw_scale),
        "times": times_index
    }
    idx_path.write_text(json.dumps(idx, indent=2))

# ------------------------- Main -------------------------

def main():
    ap = argparse.ArgumentParser(description="Coarsen wind streams into 2x2x2 cubes.")
    ap.add_argument("--in", dest="in_dir", required=True, help="Input dir with z###.stream.bin / .index.json")
    ap.add_argument("--out", dest="out_dir", required=True, help="Output dir for coarsened streams")
    ap.add_argument("--dem", dest="dem_csv", default=None, help="(Optional) DEM CSV for fallback W,H")
    ap.add_argument("--stride", dest="stride_xy", type=int, default=2, help="XY stride (bin size), default 2")
    ap.add_argument("--z-start", dest="z_start", type=int, default=2, help="First target Z center, default 2")
    ap.add_argument("--z-stride", dest="z_stride", type=int, default=3, help="Step between Z centers, default 3")
    ap.add_argument("--max-z", dest="z_max", type=int, default=None, help="Optional hard max Z center to generate")
    args = ap.parse_args()

    IN_DIR  = Path(args.in_dir)
    OUT_DIR = Path(args.out_dir)
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    # Discover available z layers (indices)
    z_indices = {}
    for name in os.listdir(IN_DIR):
        m = TIMEFILE.match(name)
        if not m:
            continue
        zint = int(m.group(1))
        z_indices[zint] = IN_DIR / name

    if not z_indices:
        raise SystemExit("No z###.index.json files found.")

    z_all = sorted(z_indices.keys())
    z_min, z_max_avail = z_all[0], z_all[-1]

    # Resolve W,H from the data (robust) or DEM fallback
    W_est, H_est = discover_shape_from_data(IN_DIR, z_indices, sample_steps=5)
    if (W_est is None or H_est is None) and args.dem_csv:
        dem_shape = parse_dem_shape(Path(args.dem_csv))
        if dem_shape:
            W_est, H_est = dem_shape
    if W_est is None or H_est is None:
        raise SystemExit("Could not determine W/H from data or DEM; please provide a valid DEM or data with readable blocks.")

    print(f"[Grid] using W={W_est}, H={H_est} (discovered from data{' with DEM fallback' if args.dem_csv else ''})")
    max_cells_hint = W_est * H_est

    # Decide target centers: zc = z_start, z_start+z_stride, ...
    if args.z_max is not None:
        hard_max = args.z_max
    else:
        hard_max = z_max_avail - 1  # need zc+1 to exist

    targets = []
    zc = args.z_start
    while zc <= hard_max:
        if (zc-1) in z_indices and (zc+1) in z_indices:
            targets.append(zc)
        zc += args.z_stride

    if not targets:
        raise SystemExit("No valid target Z centers found (need z-1 and z+1 available).")

    print("Targets:", ", ".join(f"z{z:03d}" for z in targets))

    # Preload index + scales per z
    idx_by_z = {}
    uvw_scale_by_z = {}
    x_scale_by_z = {}
    for z, idx_path in z_indices.items():
        idx = load_index(idx_path)
        idx_by_z[z] = idx
        uvw_scale_by_z[z] = float(idx.get("uvwScale", 0.01))
        x_scale_by_z[z]   = float(idx.get("xScale", 1.0))

    for zc in targets:
        z0 = zc - 1
        z1 = zc + 1
        z0_name = f"z{z0:03d}"
        z1_name = f"z{z1:03d}"
        zc_name = f"z{zc:03d}"

        z0_bin = IN_DIR / f"{z0_name}.stream.bin"
        z1_bin = IN_DIR / f"{z1_name}.stream.bin"
        if not z0_bin.exists():
            print(f"[{zc_name}] missing {z0_bin}, skipping this center.")
            continue
        if not z1_bin.exists():
            print(f"[{zc_name}] missing {z1_bin}, skipping this center.")
            continue

        print(f"[{zc_name}] sources: {z0_name}, {z1_name}")

        idx0 = idx_by_z[z0]
        idx1 = idx_by_z[z1]
        uvw_scale = uvw_scale_by_z[z0]
        x_scale   = x_scale_by_z[z0]

        times0 = {rec["t"]: rec for rec in idx0.get("times", [])}
        times1 = {rec["t"]: rec for rec in idx1.get("times", [])}
        all_times = sorted(set(times0.keys()) | set(times1.keys()))
        print(f"[{zc_name}] timesteps to process: {len(all_times)}")

        out_times = {}
        stride_xy = max(1, int(args.stride_xy))

        for i, t in enumerate(all_times):
            if i == 0 or i % 50 == 0:
                print(f"[{zc_name}] {i}/{len(all_times)} timesteps …", end="")

            b0 = n0 = b1 = n1 = None

            r0 = times0.get(t)
            if r0 is not None:
                try:
                    b0, n0 = read_time_block(z0_bin, r0["offset"], r0["length"], max_cells_hint)
                except Exception as e:
                    print(f"\n[{zc_name}] t={t} read error (z-1): {e}; continuing with z+1 only.")

            r1 = times1.get(t)
            if r1 is not None:
                try:
                    b1, n1 = read_time_block(z1_bin, r1["offset"], r1["length"], max_cells_hint)
                except Exception as e:
                    print(f"\n[{zc_name}] t={t} read error (z+1): {e}; continuing with z-1 only.")

            if (b0 is None and b1 is None):
                continue

            recs = coarsen_2x2x2_for_timestep(
                W_est, H_est, stride_xy, uvw_scale,
                b0, n0, b1, n1
            )
            out_times[t] = recs

            if i % 50 == 0:
                print(f" last count={len(recs)}")

        # write coarsened stream
        write_packed_stream(OUT_DIR, zc_name, uvw_scale, x_scale, out_times)

        # stamp W/H in index for sanity
        idx_path = OUT_DIR / f"{zc_name}.index.json"
        idx_json = json.loads(idx_path.read_text())
        idx_json["W"] = W_est
        idx_json["H"] = H_est
        idx_path.write_text(json.dumps(idx_json, indent=2))

        print(f"[{zc_name}] wrote {len(out_times)} timesteps to {OUT_DIR}")

if __name__ == "__main__":
    main()
