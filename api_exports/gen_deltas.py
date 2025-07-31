from quicfire_tools import SimulationInputs, SimulationOutputs#, topography, utils
import matplotlib.pyplot as plt
from matplotlib.widgets import Slider
import numpy as np
import os
from tqdm import tqdm
from pathlib import Path
from math import floor
import csv
#!/usr/bin/env python3
from pathlib import Path
import struct
import numpy as np

def unpack_mburnt_1d(path: str | Path, *, verbose: bool = True) -> np.ndarray:
    """
    Read a QUIC‑Fire *mburnt*.bin file and return the data as a 1‑D float32 array.

    Parameters
    ----------
    path : str | Path
        The binary file to unpack (e.g. "mburnt_integ-01500.bin").
    verbose : bool, default True
        Print header information and basic diagnostics.

    Returns
    -------
    numpy.ndarray  (dtype float32, shape (n_cells,))
        Flat array of percentages burned (values 0–100).
    """
    path = Path(path)

    with path.open("rb") as f:
        # Fortran unformatted record: [Int32 len][data][Int32 len]
        rec_bytes, = struct.unpack("<i", f.read(4))   # leading header (bytes)
        n_cells = rec_bytes // 4                      # 4 bytes per Real*4

        if verbose:
            print(f"[{path.name}] header: {rec_bytes} bytes → {n_cells} floats")

        data = np.fromfile(f, dtype="<f4", count=n_cells)
        if data.size != n_cells:
            raise ValueError(f"Expected {n_cells} floats, got {data.size}.")

        trailer, = struct.unpack("<i", f.read(4))
        if trailer != rec_bytes:
            raise ValueError("Header/trailer length mismatch "
                             f"({rec_bytes} vs {trailer}).")

    return data  # 1‑D array


def generate_deltas_from_data(data_name: str, pct_of_full_snapshot: float = 0.01) -> bool:
        """Generate delta values from the simulation data. Outputs the results to the folder 
        "Output/deltas/[data_name]". This function will save a full snapshot every `pct_of_full_snapshot`
        of the data, and the rest will be saved as deltas. The deltas are calculated as the 
        difference between the current and previous values.

        Args:
            data_name (str): The name of the data file to process. Should be one of the following:
                - 'fire-energy_to_atmos'
                - 'fuels-dens'
                - 'groundfuelheight'
                - 'mburnt_integ'
                - 'thermalradiation'
                - 'windu'
                - 'qu_windu'
                - 'co_emissions'
        """

        # if not is_valid_data_name(data_name):
        #     return False

        data_name_delta_directory = "deltas"
        if not os.path.exists(data_name_delta_directory):
            os.makedirs(data_name_delta_directory)

        timesteps: list[int] = np.arange(0, 1500 + 1, 30)
        n_timesteps = len(timesteps)
        print("number of timesteps:", n_timesteps)
        if n_timesteps is None or n_timesteps == 0:
            print("generate_deltas_from_timesteps: No n_timesteps provided.")
            return False

        print(f"Generating deltas for {data_name}...")

        # Determine full snapshot interval
        interval = 5  # default to 1% of total timesteps

        prev_data = unpack_mburnt_1d(f"{data_name}/mburnt_integ-{timesteps[0]:05d}.bin")
        prev_snapshot_idx = 0
        # save the first full snapshot
        np.savez_compressed(f"{data_name_delta_directory}/mburnt_integ_full_t{timesteps[0]:05d}.npz", full=prev_data)

        for i in tqdm(range(1, n_timesteps)):
            cur_timestamp = timesteps[i]
            cur_data = unpack_mburnt_1d(f"{data_name}/mburnt_integ-{cur_timestamp:05d}.bin")
            # Squeeze time dimension if present
            if prev_data.ndim == 4 and prev_data.shape[0] == 1:
                prev_data_squeezed = prev_data[0]
            else:
                prev_data_squeezed = prev_data
            if cur_data.ndim == 4 and cur_data.shape[0] == 1:
                cur_data_squeezed = cur_data[0]
            else:
                cur_data_squeezed = cur_data

            # Save full snapshot every interval
            if i % interval == 0:
                np.savez_compressed(f"{data_name_delta_directory}/mburnt_integ_full_t{cur_timestamp:05d}.npz", full=cur_data)
                prev_data = cur_data
                prev_snapshot_idx = i
            else:
                diff_mask = cur_data_squeezed != prev_data_squeezed
                if np.any(diff_mask):
                    indices = np.argwhere(diff_mask)
                    values = cur_data_squeezed[diff_mask]
                else:
                    indices = np.empty((0, 3), dtype=int)
                    values = np.empty((0,), dtype=cur_data_squeezed.dtype)
                np.savez_compressed(
                    f"{data_name_delta_directory}/{data_name}_delta_{timesteps[prev_snapshot_idx]}_{cur_timestamp}.npz",
                    indices=indices,
                    values=values
                )
                prev_data = cur_data

        print(f"Deltas for {data_name} generated successfully.")

        return True


def main():
    generate_deltas_from_data(data_name="mburnt_longer_name")

if __name__ == "__main__":
    main()