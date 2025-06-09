from pyproj import Transformer

# Create a transformer: from EPSG:4326 (WGS84) to EPSG:32610 (UTM Zone 10N)
transformer = Transformer.from_crs("EPSG:4326", "EPSG:32610", always_xy=True)

# Your point in lon, lat
lon, lat = -121.450946,  36.007526

# Perform the transformation
easting, northing = transformer.transform(lon, lat)

print(f"Easting:  {easting:.2f} m")
print(f"Northing: {northing:.2f} m")
