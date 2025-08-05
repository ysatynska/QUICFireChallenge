import pandas as pd

path = "treelist_Dolan_defaultTrees.csv"

# Read and coerce to numeric (handles blanks)
df = pd.read_csv(path)
df["X_m"] = pd.to_numeric(df["X_m"], errors="coerce")
df["Y_m"] = pd.to_numeric(df["Y_m"], errors="coerce")
df = df.dropna(subset=["X_m", "Y_m"])

min_x = df["X_m"].min()
max_x = df["X_m"].max()
min_y = df["Y_m"].min()
max_y = df["Y_m"].max()

print(f"min_x: {min_x}")
print(f"max_x: {max_x}")
print(f"min_y: {min_y}")
print(f"max_y: {max_y}")
print("diff y: ", max_y - min_y)
print("diff x: ", max_x - min_x)
