# QUIC-Fire Visualization Tool

This tool visualizes fire spread data from QUIC-Fire outputs using A-Frame, a web framework for building virtual reality experiences. The process involves a Python script to preprocess data and a web server to render the visualization.

---

## Prerequisites

To run this tool, you must have the following software installed on your system:

- **Python:** Tested with versions **3.12.9** and **3.13.4**. It is recommended to use a Python version within this range.
- **Node.js:** Instructions on the official [Node.ss website](https://nodejs.org/en/download/).
- **pnpm:** Required to install Node.js dependencies. Install pnpm by following the instructions on the official [pnpm website](https://pnpm.io/installation).

---

## Getting Started

This guide will walk you through setting up and running the QUIC-Fire visualization.

---

## Step 0: Install Python dependencies from `requirements.txt`

Skip to Step 1 if already have numpy and tqdm installed.

From the repository root, run:
```bash
pip install -r requirements.txt
```

The `requirements.txt` contains:
```
numpy>=1.26
tqdm>=4.66
```

> **Note:** You can install into your global Python environment or create a virtual environment (recommended for avoiding dependency conflicts), but it’s not required.

---

## Step 1: Install Node dependencies

From the repository root, run:
```bash
pnpm i
```
This installs all Node dependencies listed in `package.json`.

---

## Step 2: Run the program

Run:
```bash
pnpm start <relative path to your QUIC-Fire output directory>
```

Example:
```bash
pnpm start QFOutput
```

This will:
- Read QUIC-Fire output files.
- Process and convert them for the A-Frame visualization.
- Start a local dev server.

Open the URL shown in your terminal (e.g., `http://localhost:5173`) to view the visualization.

---

## Required QUIC-Fire files

The provided QUIC-Fire directory **must** contain:
- `Output/QF_elevation.bin`
- `Output/mburnt_integ.zip`
- `QU_simparams.inp`
- `final_treelist.txt` (can be named differently as long as the name contains 'treelist')

---

## Troubleshooting

- **ModuleNotFoundError** — Ensure you ran `pip install -r requirements.txt`.
- **Port in use** — Stop other dev servers or change the port if supported.

---

## Notes

- Use `requirements.txt` to ensure the installation of the correct Python dependencies.
- Using a virtual environment is optional but helps avoid dependency conflicts.
- By default, the simulation is displaying every 5th tree. You can change that on line 111 of "index.html".

