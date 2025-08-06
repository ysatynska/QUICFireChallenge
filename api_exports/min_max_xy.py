import csv
import math

csv_path = "api_trees.csv"   # <- change if your file has a different name/path

min_x = math.inf
max_x = -math.inf
min_y = math.inf
max_y = -math.inf

with open(csv_path, newline="") as f:
    reader = csv.DictReader(f)
    for row in reader:
        try:
            x = float(row["X_m"])
            y = float(row["Y_m"])
        except (KeyError, ValueError):
            # skip rows with missing or non-numeric coords
            continue

        if x < min_x: min_x = x
        if x > max_x: max_x = x
        if y < min_y: min_y = y
        if y > max_y: max_y = y

print(f"min_y: {min_y}")
print(f"max_y: {max_y}")
print(f"min_x: {min_x}")
print(f"max_x: {max_x}")
print(f"y range: {max_y - min_y}")
print(f"x range: {max_x - min_x}")
