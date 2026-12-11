---
title: New Study
command: new-study
related: [3d-tetrahedral-mesh, fixed-constraint, solve]
---

# New Study

Makes a study: one analysis of a part with its bodies, materials, mesh, constraints, loads and results. A part can hold several.

Application > Simulation, then Home tab > Study group. Needs a solid body.

The Simulation Navigator lists the steps: Material, Mesh, Constraints, Loads, Solution and Results. Click a missing step to open its command. The choice at the top switches studies.

![New Study for vibration modes](shots/simulation-modal/new-study-modes.png)

## How to

1. Open Application > Simulation.
2. Choose Assign Materials in the Home tab and give the body a material.
3. Make the mesh, the constraints and the loads, then Solve. See the related pages.

## Bodies to Use

**Bodies to Use**: All Visible, or Select with **Select Body**.

## Analysis

**Analysis Type**:

- **Linear Statics**: small displacements, linear material.
- **Vibration Modes**: natural frequencies and shapes. See [Vibration Modes](vibration-modes.md).
- **Thermal**: steady temperature. See [Thermal Analysis](temperature.md).
- **Thermal-Structural**: stresses from a Temperature Load.

Elements are 10-node parabolic tetrahedra. The Analysis Type of a study cannot be changed once it is made.

## Temperature

Thermal-Structural. **Reference Temperature**: 20 °C by default, 68 °F in an inch part.

## Eigenvalue Method

Vibration Modes. **Method**: Lanczos.

- **Number of Desired Modes**: 6 by default, 1 to 200. Rigid modes of a free part count.
- **Frequency Range**: keeps modes between **Lower Frequency (Hz)** (0 by default) and **Upper Frequency (Hz)** (1000 by default). Upper must be above lower.

## Tips

- A constraint or load made with no study creates "Study 1" on every solid body.
- The mesh and results are not saved with the part. They are made again when the shape, the mesh settings or a material change.
- Out of date results stay listed, with "Solve again" in the navigator and "Out of date" in the legend.
