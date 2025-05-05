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

from pyproj import Proj, transform

# WGS84 coordinates (longitude, latitude)
lon, lat = -121.451506, 36.007076

# Define projections
wgs84 = Proj(proj="latlong", datum="WGS84")
utm = Proj(proj="utm", zone=10, datum="WGS84", south=False)  # Zone 10N

# Convert to UTM
easting, northing = transform(wgs84, utm, lon, lat)

with open("../public/tests/sw_corner_utm.txt", "w") as f:
    f.write(f"{easting}, {northing}\n")

print("Coordinates written to sw_corner_utm.txt")