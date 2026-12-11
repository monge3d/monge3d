---
title: Solve
command: [solve, model-setup-check, create-report, clone, edit-solution-attributes]
related: [new-study, results, fixed-constraint]
---

# Solve

Runs the active study.

Simulation application, Home tab > Solution group.

![Von Mises stress after Solve](shots/simulation/von-mises.png)

## What it does

1. Checks the model. Problems are listed in the Solution node of the navigator, and nothing is solved.
2. Meshes the bodies not yet meshed.
3. Solves the study by its analysis type: Linear Statics, Vibration Modes, Thermal or Thermal-Structural.

The stages show a **Stop** button, which leaves the mesh and results as they were.

## Model Setup Check

Checks and Information group. Checks only: missing material, a body free to move, conflicting constraints. Results in the navigator and status line.

## Create Report

Solution group, and the menu of the Solution line. One HTML page, printable to PDF: materials and yield, mesh, constraints and loads, result ranges and where the maximum is, peak stress against yield, reactions, pictures of displacement and stress.

## Clone and Edit Solution Attributes

Menu of the Solution line. Clone copies the study with its mesh settings, constraints and loads. Edit Solution Attributes, or a double-click on Solution, changes the bodies and modes; the analysis type stays.

## After solving

Open the Results tab. See [Results](results.md).

## Tips

- A body with no constraint is refused, with the free motions named.
- A direct solver is used up to 300 000 unknowns, an iterative one above.
- There is no factor of safety. The von Mises legend marks the yield and says when the peak passes it.
