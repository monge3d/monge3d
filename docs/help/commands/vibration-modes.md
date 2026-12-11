---
title: Vibration Modes
command: [vibration-modes, next-mode, previous-mode]
related: [new-study, results, solve, fixed-constraint]
---

# Vibration Modes

Finds the natural frequencies of a part and its shape at each. Choose **Vibration Modes** as the Analysis Type in [New Study](new-study.md). Every body needs a material.

No loads. Constraints are optional: an unconstrained part gives its rigid motions first, marked **rigid**. An Enforced Displacement holds its components at zero.

![The first vibration mode](shots/simulation-modal/mode-1.png)

## How to

1. Choose New Study, set Analysis Type to Vibration Modes and give the body a material.
2. Make the mesh and, if the part is held, its constraints.
3. Choose Solve, then step through the modes in the Results tab.

## Eigenvalue Method

Set in [New Study](new-study.md): **Number of Desired Modes** (6 by default, at most 200) and **Frequency Range**.

## Solve

The Solution node names the free bodies and counts the rigid modes. A model too large for memory is refused.

## Mode

Results tab:

- **Mode**: the mode shown, for example "Mode 2, 835.4 Hz". **Previous Mode** and **Next Mode** step through.
- **Set Result**: displacement magnitude, X, Y or Z, scaled to a maximum of 1. No stress.
- **Animate** swings the shape.

## Frequency table

The Results node lists each mode with its frequency in Hz and effective mass share along X, Y and Z, with a total row. Click a row to show that mode. A large share along an axis means a motion along it excites the mode easily.

## Tips

- To change the number of modes, use Edit Solution Attributes on the Solution line.
