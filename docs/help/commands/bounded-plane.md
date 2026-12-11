---
title: Bounded Plane, Fill Surface, N-Sided Surface and Patch Openings
command: [bounded-plane, fill-surface, n-sided-surface, patch-openings]
related: [bridge, sew, through-curve-mesh]
---

# Bounded Plane, Fill Surface, N-Sided Surface and Patch Openings

Cover a closed loop with a sheet.

Surface tab > Surface group.

![The Fill Surface dialog](shots/surfacefill/fill-dialog.png)

## Bounded Plane

A planar sheet inside a planar loop of curves or edges. **Planar Section** takes the loop.

## Fill Surface

One sheet over a closed loop of curves and edges.

- **Boundary**: **Select Curve**. The **List** shows each item; pick one to set its own **Continuity**.
- **Constraint Faces** (optional): **Select Face** for faces the fill is tangent to. On a solid edge, pick the face to continue.
- **Shape Control** (optional): **Specify Point** the surface passes through.
- **Settings**: **Default Edge Continuity**: **G0 (Position)**, **G1 (Tangent)** or **G2 (Curvature)**. A curve on no constraint face is always G0.

## N-Sided Surface

- **Type**: **Trimmed** gives one face; **Triangular** gives one face per side, meeting at a centre point.
- **Outer Loop**: the curves or edges.
- **Constraint Faces** (optional): as in Fill Surface.
- **Shape Control**: sliders from 0 to 100, 50 by default (no change).
- **Center Flat** (Trimmed): moves the centre down or up along the normal. In Triangular, smooths the centre above 50 and sharpens it below.
- **Center Control** (Triangular): **Position** moves the centre along **X**, **Y** and **Z**; **Tilting** tilts the normal up to 45 degrees.
- **Specify Point** (optional): a point the centre passes through.
- **Continuity**: G0, G1 or G2 with the faces of sheet edges.

## Patch Openings

Fills the holes of a sheet body and sews the patches in. A closed result becomes a solid.

- **Type**: Quilted Patch.
- **Sheet**: **Select Sheet Body**.
- **Openings**: **Select Edge** on each hole to patch. With none, every hole is patched.
- **Settings**: **Continuity** G0, G1 or G2.
