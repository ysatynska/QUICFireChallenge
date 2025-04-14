import requests
import time

headers = {
    "accept": "application/json",
    "api-key": "13dce4e5e7894cecb744b57f2e63e35f",
    "Content-Type": "application/json",
}

def wait_until_completed (wait_url, name):
  while True:
    response = requests.get(wait_url, headers=headers)
    if response.status_code != 200:
      print("Error checking status:", response.status_code, response.text)
      break

    data = response.json()
    status = data.get("status")
    print("Current status:", status)
    if status == "completed":
      print(f"{name} is ready to use!")
      break
    elif status in ["pending", "running"]:
      print(f"Still processing {name}... waiting 5 seconds.")
      time.sleep(5)
    else:
      print("Unexpected status:", status)
      print(response.json())
      break


# Domain
domain_url = "https://api.fastfuels.silvxlabs.com/v1/domains"
domain_data = {
    "type": "FeatureCollection",
    "features": [
      {
        "type": "Feature",
        "properties": {},
        "geometry": {
            "coordinates": [
              [
                [-114.09957018646286, 46.82933208815811],
                [-114.10141707482919, 46.828370407248826],
                [-114.10010954324228, 46.82690548814563],
                [-114.09560673134018, 46.8271123684554],
                [-114.09592544216444, 46.829058122675065],
                [-114.09957018646286, 46.82933208815811]
              ]
            ],
            "type": "Polygon",
        },
      }
    ],
    "name": "Example",
    "description": "This is an example domain.",
    "horizontalResolution": 2,
    "verticalResolution": 1,
}
response_domain = requests.post(domain_url, headers=headers, json=domain_data)
domain_id = response_domain.json()["id"]
print(domain_id)

# Road and Water
road_url = f"https://api.fastfuels.silvxlabs.com/v1/domains/{domain_id}/features/road"
road_data = {"sources": ["OSM"]}
response_road = requests.post(road_url, headers=headers, json=road_data)
wait_until_completed(road_url, "road")

water_url = f"https://api.fastfuels.silvxlabs.com/v1/domains/{domain_id}/features/water"
water_data = {"sources": ["OSM"]}
response_water = requests.post(water_url, headers=headers, json=water_data)
wait_until_completed(water_url, "water")
  
# Tree Inventory
tree_url = f"https://api.fastfuels.silvxlabs.com/v1/domains/{domain_id}/inventories/tree"
tree_data = {"sources": ["TreeMap"], "featureMasks": ["road", "water"]}
response = requests.post(tree_url, headers=headers, json=tree_data)
wait_until_completed(tree_url, "trees")

# Tree Grid
grid_url = f"https://api.fastfuels.silvxlabs.com/v1/domains/{domain_id}/grids/tree"
grid_data = {
    "attributes": ["bulkDensity", "fuelMoisture"],
    "fuelMoisture": {"source": "uniform", "value": 100},
}
response = requests.post(grid_url, headers=headers, json=grid_data)
wait_until_completed(grid_url, "tree grid")

# Surface Grid
surface_url = f"https://api.fastfuels.silvxlabs.com/v1/domains/{domain_id}/grids/surface"
surface_data = {
    "attributes": ["fuelLoad", "fuelDepth", "fuelMoisture"],
    "fuelLoad": {
        "source": "LANDFIRE",
        "product": "FBFM40",
        "version": "2022",
        "interpolationMethod": "linear",
        "curingLiveHerbaceous": 0.5,
        "curingLiveWoody": 0.05,
        "groups": ["oneHour"],
        "featureMasks": ["road", "water"],
        "removeNonBurnable": ["NB1", "NB8"],
    },
    "fuelDepth": {
        "source": "LANDFIRE",
        "product": "FBFM40",
        "version": "2022",
        "interpolationMethod": "linear",
        "featureMasks": ["road", "water"],
        "removeNonBurnable": ["NB1", "NB8"],
    },
    "fuelMoisture": {
        "source": "uniformBySizeClass",
        "oneHour": 0.15,
        "groups": ["oneHour"],
    },
}
response = requests.post(surface_url, headers=headers, json=surface_data)
wait_until_completed(surface_url, "sufrace grid")

# Topography Grid
topography_url = f"https://api.fastfuels.silvxlabs.com/v1/domains/{domain_id}/grids/topography"
topography_data = {"attributes": ["elevation"]}
response = requests.post(topography_url, headers=headers, json=topography_data)
wait_until_completed(topography_url, "topography grid")

# Export to Quicfire
export_url = f"https://api.fastfuels.silvxlabs.com/v1/domains/{domain_id}/grids/exports/QUIC-Fire"
export_headers = {"accept": "application/json", "api-key": "13dce4e5e7894cecb744b57f2e63e35f"}
response = requests.post(export_url, headers=export_headers)
wait_until_completed(export_url, "export")

# Download
download_url = response.json()["signedUrl"]
if download_url:
  file_response = requests.get(download_url)
  with open("quic_fire_input.zip", "wb") as f:
    f.write(file_response.content)
  print("QUIC-Fire input file downloaded as quic_fire_input.zip")