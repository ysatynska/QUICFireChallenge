# You need to set up an api key before running this
# You can get one at https://app.fastfuels.silvxlabs.com/keys
# Then before running this file, type in the terminal: export FASTFUELS_API_KEY="your-api-key-here"

from fastfuels_sdk.convenience import export_roi_to_quicfire
import geopandas as gpd
from pathlib import Path

def test_blue_mountain():
    blue_mountain = gpd.read_file("dolan.geojson")
    print("ROI loaded:", blue_mountain)
    export = export_roi_to_quicfire(blue_mountain, export_path="./")
    assert export.status == "completed"
    out_path = Path(__file__).parent / "quicfire.zip"
    print("Exported file should be at:", out_path)
    assert out_path.exists()

test_blue_mountain()