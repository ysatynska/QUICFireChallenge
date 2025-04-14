import zipfile
import zarr
import numpy as np
from pyproj import Transformer

# 1. Unzip the archive
with zipfile.ZipFile("quicfire_export.zip", "r") as zip_ref:
    zip_ref.extractall("quicfire_export")

# 2. Open the extracted Zarr group directly
zroot = zarr.open("quicfire_export", mode="r")

# 3. Access the DEM array directly (no copying needed)
dem_data = np.array(zroot["topography"]["elevation"])
print("DEM shape:", dem_data.shape)

# 4. Write to CSV without decimal points
with open("../public/tests/dem.csv", "w") as f:
    f.write(f"{dem_data.shape[0]} {dem_data.shape[1]}\n")
    np.savetxt(f, dem_data, delimiter=",")

print("DEM export complete ✅")

# Set up transformer from lat/lon to UTM zone 10N (EPSG:32610)
transformer = Transformer.from_crs("EPSG:4326", "EPSG:32610", always_xy=True)

# SW corner of your bounding box (in degrees)
sw_lon = -121.450946
sw_lat = 36.007526

# Convert to UTM (in meters)
x0, y0 = transformer.transform(sw_lon, sw_lat)

with open("../public/tests/sw_corner_utm.txt", "w") as f:
    f.write(f"{x0}, {y0}\n")

print("Coordinates written to sw_corner_utm.txt")