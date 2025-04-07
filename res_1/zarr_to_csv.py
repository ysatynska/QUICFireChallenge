import zipfile
import zarr
import numpy as np

# 1. Unzip the archive
with zipfile.ZipFile("quicfire_export.zip", "r") as zip_ref:
    zip_ref.extractall("quicfire_export")

# 2. Open the extracted Zarr group directly
zroot = zarr.open("quicfire_export", mode="r")

# 3. Access the DEM array directly (no copying needed)
dem_data = np.array(zroot["topography"]["elevation"])
print("DEM shape:", dem_data.shape)

# 4. Write to CSV without decimal points
with open("dem.csv", "w") as f:
    f.write(f"{dem_data.shape[0]} {dem_data.shape[1]}\n")
    np.savetxt(f, dem_data, delimiter=",")

print("DEM export complete ✅")
