# QUIC-Fire Visualization Tool

This tool visualizes fire spread data from QUIC-Fire outputs using A-Frame, a web framework for building virtual reality experiences. The process involves a Python script to preprocess data and a web server to render the visualization.

---

### Prerequisites

To run this tool, you must have the following software installed on your system:

-   **Python:** The Python script has been tested with versions **3.12.9** and **3.13.4**. It is recommended to use a Python version within this range. The project was developed using a **conda interpreter**.
-   **pnpm:** This package manager is required to install the necessary Node.js dependencies. You can install pnpm by following the instructions on the official [pnpm website](https://pnpm.io/installation).
---

### Getting Started

This guide will walk you through setting up and running the QUIC-Fire visualization.

---

### Step 1: Install Dependencies

First, install the required project packages. Navigate to the root directory of this repository in your terminal and run the following command:

```
pnpm i
```
This command installs all the necessary dependencies listed in the package.json file, placing them into a node_modules directory.

### Step 2: Run the Program

Once the dependencies are installed, you can process your QUIC-Fire data and launch the visualization with a single command.

```
pnpm start <relative path to your QUIC-Fire output directory>
```
For example, if your output files are in a directory named QFOutput, which is stored inside the repo, you would run:

```
pnpm start QFOutput
```
This command will:

* Read your QUIC-Fire output files.
* Process and convert them into the format required for the A-Frame visualization.
* Start a local development server.

A URL (e.g., http://localhost:5173) will appear in your terminal. Open this link in your web browser to view the visualization.

### Required QUIC-Fire Files

For the processing script to work correctly, the QUIC-Fire output directory you provide must contain the necessary data files for elevation, fuel, and fire spread. These are:

* Output/QF_elevation.bin
* Output/mburnt_integ.zip
* QU_simparams.inp
* final_treelist.txt