# You need to set up an api key before running this
# You can get one at https://app.fastfuels.silvxlabs.com/keys
# Then before running this file, type in the terminal: export FASTFUELS_API_KEY="your-api-key-here"
# FASTFUELS_API_KEY="13dce4e5e7894cecb744b57f2e63e35f"
def logIt (msg):
    log = open ("python.log", "a")
    log.write (msg + '\n')
    log.close()

from fastfuels_sdk.convenience import export_roi_to_quicfire
import geopandas as gpd
import pandas as pd
from pathlib import Path
import zarr
import zipfile
from os.path import join
import numpy as np
import json

def test_dolan():
    dolan = gpd.read_file("./dolan.geojson")
    print("ROI loaded:", dolan)
    export = export_roi_to_quicfire(dolan, export_path="./")
    assert export.status == "completed"
    out_path = Path(__file__).parent / "quicfire.zip"
    print("Exported file should be at:", out_path)
    assert out_path.exists()
 
test_dolan()

with open('quicfire/domain.geojson') as f:
    geojson = json.load(f)

logIt("Loaded geojson; processing data")

with zipfile.ZipFile('quicfire.zip', 'r') as zip_ref:
    zip_ref.extractall('quicfire_data')

topo_data = np.fromfile('quicfire_data/topo.dat', dtype=np.float32)  # Adjust dtype as needed
# trees_fuel_depth = np.fromfile('quicfire_data/treesfueldepth.dat', dtype=np.float32)
# trees_moisture = np.fromfile('quicfire_data/treesmoist.dat', dtype=np.float32)
trees_rhof = np.fromfile('quicfire_data/treesrhof.dat', dtype=np.float32)

try:
    topo_data = topo_data[1:]
    size = topo_data.size
    sqrt_size = int(np.sqrt(size))
    if sqrt_size * sqrt_size == size:  # Check if it can form a square
        topo_data = topo_data.reshape((sqrt_size, sqrt_size))
    else:
        # If not a perfect square, just use the data as a 1D array for further processing
        logIt("Data is not a perfect square, leaving as 1D array.")
except Exception as e:
    logIt(f"Error reshaping topo_data: {e}")

# Save topo data to CSV
logIt("Saving topo data to CSV")
np.savetxt('topo_data.csv', topo_data, delimiter=',')
logIt('Topographic data saved to topo_data.csv')

# Save tree data (fuel depth, moisture, rhof) to CSV
logIt("Saving tree data to CSV")
np.savetxt('trees_rhof.csv', trees_rhof, delimiter=',')

logIt('Tree data saved to trees_fuel_depth.csv, trees_moisture.csv, trees_rhof.csv')

# Process the DEM data (assuming it's in the topo data file or in another file)
dem_data = topo_data  # If topo is the DEM, replace this with the correct source if necessary
logIt(f"Saving DEM data to CSV")

# Save DEM data as CSV
with open("dem.csv", "a") as dem_file:
    dem_file.write(f"{dem_data.shape[0]}\n")
    np.savetxt(dem_file, dem_data, delimiter=",", newline='\n')

logIt('DEM saved to dem.csv')

# Assuming you have other data from the GeoJSON or treelist, let's save it as well
# For example, if there's tree data in the GeoJSON:
trees_data = geojson.get('features', [])
trees_df = pd.json_normalize(trees_data)  # Normalize the features into a dataframe
trees_df.to_csv("trees.csv", index=False)

logIt('Tree data saved to trees.csv')

print("Done")
