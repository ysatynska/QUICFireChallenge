import os
os.environ["FASTFUELS_API_KEY"] = "b7690df04f7e42ecb556c4df60eb0f92"

from fastfuels_sdk import api
import geopandas as gpd
from shapely.geometry import Polygon
from fastfuels_sdk.domains import Domain
from fastfuels_sdk.features import Features
from fastfuels_sdk.grids import Grids
from fastfuels_sdk.grids import TopographyGridBuilder
from fastfuels_sdk.inventories import Inventories
from fastfuels_sdk.grids import TreeGridBuilder
from fastfuels_sdk.grids import SurfaceGridBuilder

# Configure the API key
api.set_api_key("b7690df04f7e42ecb556c4df60eb0f92")

# Region of Interest
# coordinates = [
#     # [-121.451234, 36.007890],
#     # [-121.450456, 36.007891],
#     # [-121.450457, 36.008223],
#     # [-121.451235, 36.008222],
#     # [-121.451234, 36.007890],
#     # [ -121.450351362112102, 36.007544967893743 ],
#     # [ -121.450943816991796, 36.009267279860559 ],
#     # [ -121.448784685772992, 36.009739867043372 ],
#     # [ -121.448192276254005, 36.008017544933423 ],
#     # [ -121.450351362112102, 36.007544967893743 ][
    
#     [ -121.450679, 36.007744 ],
#   [ -121.450679, 36.009539 ],
#   [ -121.448457, 36.009539 ],
#   [ -121.448457, 36.007744 ],
#   [ -121.450679, 36.007744 ]
# ]

coordinates = [ 
    [
              -80.11376423748827,
              37.27084465138474
            ],
            [
              -80.11268024283467,
              37.26952800453773
            ],
            [
              -80.11191003610688,
              37.269964997638915
            ],
            [
              -80.11302968847936,
              37.27127028660475
            ],
            [
              -80.11376423748827,
              37.27084465138474
            ]
]


# SW corner of the bounding box (in degrees)
sw_lon = -110.335090130666842
sw_lat = 31.452172652515209

polygon = Polygon(coordinates)
roi = gpd.GeoDataFrame(
    geometry=[polygon],
    crs="EPSG:4326"  # WGS 84 coordinate system
)

domain = Domain.from_geodataframe(
    geodataframe=roi,
    name="Challenge",
    description="Test area in Blue Mountain Recreation Area",
    horizontal_resolution=1.0,  # 1-meter horizontal resolution
    vertical_resolution=1.0     # 1-meter vertical resolution
)

print(f"Created domain with ID: {domain.id}")

# Initialize Features for our domain
features = Features.from_domain_id(domain.id)

# Create features from OpenStreetMap
road_feature = features.create_road_feature_from_osm()
water_feature = features.create_water_feature_from_osm()
road_feature.wait_until_completed()
water_feature.wait_until_completed()

# Create feature grid
feature_grid = (
    Grids.from_domain_id(domain.id)
    .create_feature_grid(
        attributes=["road", "water"],
    )
)
feature_grid.wait_until_completed()

topography_grid = (
    TopographyGridBuilder(domain_id=domain.id)
    .with_elevation_from_3dep(interpolation_method="linear")
    .build()
)
topography_grid.wait_until_completed()

# Create tree inventory
tree_inventory = Inventories.from_domain_id(
    domain.id
).create_tree_inventory_from_treemap(
    feature_masks=["road", "water"],
    seed=42,
    canopy_height_map_source="Meta2024"
)
tree_inventory.wait_until_completed()

# Create tree grid
tree_grid = (
    TreeGridBuilder(domain_id=domain.id)
    .with_bulk_density_from_tree_inventory()
    .build()
)
tree_grid.wait_until_completed()

# Surface Grid
surface_grid = (
    SurfaceGridBuilder(domain_id=domain.id)
    .with_fuel_load_from_landfire(
        product="FBFM40",
        version="2022",
        interpolation_method="cubic",
        curing_live_herbaceous=0.25,
        curing_live_woody=0.1,
        groups=["oneHour"],
        feature_masks=["road", "water"],
        remove_non_burnable=["NB1", "NB2"],
    )
    .with_fuel_depth_from_landfire(
        product="FBFM40",
        version="2022",
        interpolation_method="cubic",
        feature_masks=["road", "water"],
        remove_non_burnable=["NB1", "NB2"],
    )
    .with_uniform_fuel_moisture(
        value=0.15,
        feature_masks=["road", "water"]
    )
    .build()
)
surface_grid.wait_until_completed()

print("before export")


# Download trees
export = tree_inventory.create_export("csv")  # or "parquet" or "geojson"
export = export.wait_until_completed()
export.to_file("public/tests/api_trees.csv")

# Create the export
export = Grids.from_domain_id(domain.id).create_export("zarr")
export.wait_until_completed()
export.to_file("api_exports/quicfire_export.zip")

import zipfile
import zarr
import numpy as np
from pyproj import Transformer

# 1. Unzip the archive
with zipfile.ZipFile("api_exports/quicfire_export.zip", "r") as zip_ref:
    zip_ref.extractall("api_exports/quicfire_export")

# 2. Open the extracted Zarr group directly
zroot = zarr.open("api_exports/quicfire_export", mode="r")

# 3. Access the DEM array directly (no copying needed)
dem_data = np.array(zroot["topography"]["elevation"])
print("DEM shape:", dem_data.shape)

# 4. Write to CSV without decimal points
with open("public/tests/dem.csv", "w") as f:
    f.write(f"{dem_data.shape[0]} {dem_data.shape[1]}\n")
    np.savetxt(f, dem_data, delimiter=",")

print("DEM export complete ✅")

# This approximation is good but not perfect so I am adding the values to sw_corner_utm.txt manually!

# Set up transformer from lat/lon to UTM zone 10N (EPSG:32610)
transformer = Transformer.from_crs("EPSG:4326", "EPSG:32610", always_xy=True)


# Convert to UTM (in meters)
x0, y0 = transformer.transform(sw_lon, sw_lat)

with open("public/tests/sw_corner_utm.txt", "w") as f:
    f.write(f"{x0}, {y0}\n")

print("Coordinates written to sw_corner_utm.txt")