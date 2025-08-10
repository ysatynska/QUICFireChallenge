# Minimal "trees-only" FastFuels script with progress prints 
import geopandas as gpd

from fastfuels_sdk import api
from fastfuels_sdk.domains import Domain
from fastfuels_sdk.features import Features
from fastfuels_sdk.inventories import Inventories


def p(msg):
    print(f"[fastfuels] {msg}")

#API_KEY = api key goes here
api.set_api_key(API_KEY)
p("api key configured")

# --- ROI polygon (your coords) ---
coordinates = [
    [ -121.447457786439955, 36.007703938150144 ], 
    [ -121.448358230456861, 36.010321871888493 ], 
    [ -121.451640128508046, 36.009603535894115 ], 
    [ -121.450739579689682, 36.006985625590431 ], 
    [ -121.447457786439955, 36.007703938150144 ]
]
roi = gpd.GeoDataFrame(geometry=[Polygon(coordinates)], crs="EPSG:4326")
p("roi polygon created (EPSG:4326)")

# --- Domain ---
p("creating domain...")
domain = Domain.from_geodataframe(
    geodataframe=roi,
    name="TreesOnly",
    description="Minimal inventory export",
    horizontal_resolution=1.0,
)
p(f"domain created with id: {domain.id}")

# --- Optional OSM feature masks (roads and water) ---
p("creating OSM features for masks (roads, water)...")
features = Features.from_domain_id(domain.id)

road_job = features.create_road_feature_from_osm()
water_job = features.create_water_feature_from_osm()
p("requested OSM features, waiting for completion...")

road_job.wait_until_completed()
p("road feature ready")
water_job.wait_until_completed()
p("water feature ready")

# --- Tree inventory (TreeMap) ---
p("creating tree inventory from TreeMap with masks...")
inventories = Inventories.from_domain_id(domain.id)
tree_inventory = inventories.create_tree_inventory_from_treemap(
    seed=42,
    canopy_height_map_source="Meta2024",
    feature_masks=["road", "water"],  # exclude roads and water
)
p("tree inventory job submitted, waiting for completion...")
tree_inventory.wait_until_completed()
p("tree inventory ready")

# --- Export the inventory as CSV (or parquet/geojson) ---
p("exporting tree inventory to CSV...")
export = tree_inventory.create_export("csv")
p("waiting for export to finish...")
export.wait_until_completed()

out_path = "trees.csv"
export.to_file(out_path)
p(f"done. wrote {out_path}")
