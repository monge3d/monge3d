---
title: Bridge and Law Extension
command: [bridge, law-extension]
related: [bounded-plane, extend-sheet, through-curve-mesh]
---

# Bridge and Law Extension

Both make a sheet from sheet edges or curves.

Surface tab > Surface group.

![The Bridge Surface dialog](shots/surfacefill/bridge-dialog.png)

## Bridge

Joins two edges or curves with a sheet.

- **Edges**: **Select Edge 1** and **Select Edge 2**. **Reverse Edge 2** runs the second edge the other way.
- **Shape**: **Edge 1 Continuity** and **Edge 2 Continuity**: **G0 (Position)**, **G1 (Tangent)** (default) or **G2 (Curvature)**.
- **Flow Direction** (G1 or G2): **Perpendicular** to the edge (default), **Isoparametric** along the face's parameter line, or **Not Specified**, toward the other edge. Not Specified is refused when the other edge is behind or beside the face.
- **Tangent Control** (G1 or G2): **Constant**, one magnitude per edge (**Edge 1 Constant**, **Edge 2 Constant**, 1 by default), or **Linear**, a start and an end value (**Edge 1 Start**, **Edge 1 End**, and the same for edge 2).
- **Edge Limit**: **Edge 1 Start %**, **Edge 1 End %**, **Edge 2 Start %**, **Edge 2 End %** (0% and 100% by default).
- **Offset**: **Edge 1 Offset %** and **Edge 2 Offset %** shift the bridged part along each edge, in percent of its length. What goes past the end is cut.

## Law Extension

Makes a ruled sheet from a curve or sheet edges.

- **Type**: **Face** measures the angle from the edge's face (0 continues it, 90 is normal to it); **Vector** from a vector.
- **Base Curve**: **Select Curve**.
- **Face** (Face type): **Select Face** sets the face the angle is measured from, when an edge joins two faces or for a curve on a face.
- **Reference Vector** (Vector type), with **Reverse Direction**.
- **Length Law** and **Angle Law**: run from 0 at the start of the curve to 1 at its end. Defaults: 10 mm and 0.
- **Side**: **Extension Side** is **One-sided**, **Symmetric**, or **Asymmetric** with an **Other Side Length Law**.

**Law Type**:

- **Constant**: one **Value**.
- **Linear**: **Start** to **End**.
- **Cubic**: **Start** to **End**, flat at both ends.
- **By Equation**: a **Function** of the **Parameter** (t by default, 0 to 1), such as `10 + 5 * sin(180 * t)`. Part expressions can be used.
- **By Law Curve**: the distance of the curve picked by **Select Law Curve** from the line picked by **Select Base Line**. **Reverse Direction** starts from the line's end. The curve must cover the whole line once.
- **Multi-transition**: **Points** along the curve (2 to 9, 3 by default), each at a **Location** in percent, with a **Transition** to the next: **Constant**, **Linear**, **Blend** or **Minimum/Maximum**.

A length that falls to 0 or below is refused, naming where.
