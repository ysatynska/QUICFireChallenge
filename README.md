# 🔥 QUIC-Fire Visualization Tool

This tool visualizes fire spread data from QUIC-Fire outputs using A-Frame, a web framework for building virtual reality experiences. The process involves a Python script to preprocess data and a web server to render the visualization.

---

### Prerequisites

To run this tool, you must have the following software installed on your system:

-   **Python:** The Python script has been tested with versions **3.12.9** and **3.13.4**. It is recommended to use a Python version within this range. The project was developed using a **conda interpreter**.
-   **pnpm:** This package manager is required to install the necessary Node.js dependencies. You can install pnpm by following the instructions on the official [pnpm website](https://pnpm.io/installation).
-   **Vite:** Vite is a build tool that provides a fast development server for A-Frame. It will be installed as a dependency, but you should ensure you have a compatible environment.

---

### Getting Started

#### Step 1: Add QUIC-Fire Output Files

Place all of your QUIC-Fire output files directly into the root directory of this repository.

#### Step 2: Process the Data

Navigate to the root directory in your terminal and run the Python script to convert the output data into the correct format for the visualization.

```bash
python read_quic_output.py
```

This script will read the elevation, tree, and fire spread data, then save it to the appropriate subdirectories for the A-Frame visualization.

#### Step 3: Install Dependencies
After the data has been processed, install the project's web dependencies.

```bash
pnpm i
```
This command will install the required node_modules.

#### Step 4: Run the Visualization
Once the dependencies are installed, you can start the development server to view the visualization.

```bash
pnpm vite
```
This will launch a local server, and a URL will be provided in your terminal. Open this URL in your web browser to see the fire spread visualization.