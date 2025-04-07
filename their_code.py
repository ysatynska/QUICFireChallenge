from fastfuels_sdk import api

# Configure the API key
api.set_api_key("13dce4e5e7894cecb744b57f2e63e35f")

import geopandas as gpd
from shapely.geometry import Polygon

# Define the polygon coordinates for Blue Mountain area
coordinates = [
  [-114.09957018646286, 46.82933208815811],
  [-114.10141707482919, 46.828370407248826],
  [-114.10010954324228, 46.82690548814563],
  [-114.09560673134018, 46.8271123684554],
  [-114.09592544216444, 46.829058122675065],
  [-114.09957018646286, 46.82933208815811]
]

# Create a GeoDataFrame
polygon = Polygon(coordinates)
roi = gpd.GeoDataFrame(
    geometry=[polygon],
    crs="EPSG:4326"  # WGS 84 coordinate system
)

from fastfuels_sdk.domains import Domain

domain = Domain.from_geodataframe(
    geodataframe=roi,
    name="Blue Mountain ROI",
    description="Test area in Blue Mountain Recreation Area",
    horizontal_resolution=2.0,  # 2-meter horizontal resolution
    vertical_resolution=1.0     # 1-meter vertical resolution
)

print(f"Created domain with ID: {domain.id}")

from fastfuels_sdk.features import Features

# Initialize Features for our domain
features = Features.from_domain_id(domain.id)

# Create features from OpenStreetMap
road_feature = features.create_road_feature_from_osm()
water_feature = features.create_water_feature_from_osm()

# Wait for features to be ready
road_feature.wait_until_completed()
water_feature.wait_until_completed()

from fastfuels_sdk.grids import Grids

# Create feature grid
feature_grid = (
    Grids.from_domain_id(domain.id)
    .create_feature_grid(
        attributes=["road", "water"],
    )
)

feature_grid.wait_until_completed()

from fastfuels_sdk.grids import TopographyGridBuilder

topography_grid = (
    TopographyGridBuilder(domain_id=domain.id)
    .with_elevation_from_3dep(interpolation_method="linear")
    .build()
)

topography_grid.wait_until_completed()

from fastfuels_sdk.inventories import Inventories
from fastfuels_sdk.grids import TreeGridBuilder

# Create tree inventory
tree_inventory = Inventories.from_domain_id(
    domain.id
).create_tree_inventory_from_treemap(
    feature_masks=["road", "water"]
)
tree_inventory.wait_until_completed()

# Create tree grid
tree_grid = (
    TreeGridBuilder(domain_id=domain.id)
    .with_bulk_density_from_tree_inventory()
    .build()
)
tree_grid.wait_until_completed()

from fastfuels_sdk.grids import SurfaceGridBuilder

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

from fastfuels_sdk.grids import Grids
from pathlib import Path

# Create the export
export = Grids.from_domain_id(domain.id).create_export("QUIC-Fire")
export.wait_until_completed()

# Download to a local directory
export_path = Path("quicfire_export")
export.to_file(export_path)