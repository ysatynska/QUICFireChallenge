import pandas as pd

# Read the CSV file
df = pd.read_csv('api_exports/api_trees.csv')

# Calculate min/max for X and Y
x_min = df['X'].min()
x_max = df['X'].max()
y_min = df['Y'].min()
y_max = df['Y'].max()

# Output the results
print(f"X min: {x_min}")
print(f"X max: {x_max}")
print(f"Y min: {y_min}")
print(f"Y max: {y_max}")
