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
from fastfuels_sdk.grids import Grids
from pathlib import Path

# Configure the API key
api.set_api_key("13dce4e5e7894cecb744b57f2e63e35f")

# Region of Interest
coordinates = [
    # [-121.451234, 36.007890],
    # [-121.450456, 36.007891],
    # [-121.450457, 36.008223],
    # [-121.451235, 36.008222],
    # [-121.451234, 36.007890],
    # [ -121.450351362112102, 36.007544967893743 ],
    # [ -121.450943816991796, 36.009267279860559 ],
    # [ -121.448784685772992, 36.009739867043372 ],
    # [ -121.448192276254005, 36.008017544933423 ],
    # [ -121.450351362112102, 36.007544967893743 ][
    [ -121.450946, 36.007526 ],
  [ -121.450946, 36.009758 ],
  [ -121.448190, 36.009758 ],
  [ -121.448190, 36.007526 ],
  [ -121.450946, 36.007526 ] 
]
polygon = Polygon(coordinates)
roi = gpd.GeoDataFrame(
    geometry=[polygon],
    crs="EPSG:4326"  # WGS 84 coordinate system
)

domain = Domain.from_geodataframe(
    geodataframe=roi,
    name="Expanded",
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
export.to_file("../public/tests/api_trees.csv")

# Create the export
export = Grids.from_domain_id(domain.id).create_export("zarr")
export.wait_until_completed()
export.to_file("quicfire_export.zip")