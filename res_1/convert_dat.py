import zipfile
import numpy as np

with zipfile.ZipFile('quicfire_export.zip', 'r') as zip_ref:
    zip_ref.extractall('quicfire_data')

topo_data = np.fromfile('quicfire_data/topo.dat', dtype=np.float32)  # Adjust dtype as needed
# trees_fuel_depth = np.fromfile('quicfire_data/treesfueldepth.dat', dtype=np.float32)
# trees_moisture = np.fromfile('quicfire_data/treesmoist.dat', dtype=np.float32)
trees_rhof = np.fromfile('quicfire_data/treesrhof.dat', dtype=np.float32)

print(topo_data[:10])
try:
  topo_data = topo_data[1:]
  size = topo_data.size
  sqrt_size = int(np.sqrt(size))
  if sqrt_size * sqrt_size == size:  # Check if it can form a square
      topo_data = topo_data.reshape((sqrt_size, sqrt_size))
  else:
      # If not a perfect square, just use the data as a 1D array for further processing
      print("Data is not a perfect square, leaving as 1D array.")
except Exception as e:
  print(f"Error reshaping topo_data: {e}")

# Save topo data to CSV
print("Saving topo data to CSV")
np.savetxt('topo_data.csv', topo_data, delimiter=',')
print('Topographic data saved to topo_data.csv')

# # Save tree data (fuel depth, moisture, rhof) to CSV
# print("Saving tree data to CSV")
# np.savetxt('trees_rhof.csv', trees_rhof, delimiter=',')

print("Done")
