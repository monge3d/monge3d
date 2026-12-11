---
title: Import DXF
command: import-dxf
related: [project-curve, import-step, sketch]
---

# Import DXF

Adds the curves of a DXF file to the sketch being edited.

Sketch ribbon > Include group. Only inside a sketch.

![The Import DXF dialog listing two layers](shots/sketchderived/import-dxf-dialog.png)

Choose the command, then the file. Binary DXF is refused: save as ASCII DXF first.

## File

**File Name**: the file. **Units**: the unit of the file, read from it or millimetres by default. A file in inches read as millimetres comes in 25.4 times too small.

## Layers

Only checked layers are taken. All start checked. Each shows its number of curves.

## What is read

- Read: lines, arcs, circles, ellipses, polylines with bulges, splines, points, and blocks (exploded).
- Left out: texts, hatches, dimensions, and curves out of the sketch plane.

Ends within 0.0001 mm are joined, so a closed outline extrudes. The status line reports curves, loops, open ends and what was left out.
