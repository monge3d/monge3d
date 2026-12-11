---
title: Through Curve Mesh
command: through-curve-mesh
related: [through-curves, bridge, offset-surface]
---

# Through Curve Mesh

Makes a sheet through a network: two or more primary curves crossed by two or more cross curves.

Surface tab > Surface group.

![The Through Curve Mesh dialog](shots/surfacemesh/mesh-dialog.png)

## Primary Curves

In order. **Select Curve** for one primary curve, **Add New Set** for the next. A point may replace the first or last. Closed curves are allowed.

## Cross Curves

In order, picked the same way. Each must meet each primary curve within the Intersection Tolerance. With closed primary curves, repeat the first cross curve as the last to close the mesh.

## Continuity

**First Primary**, **Last Primary**, **First Cross** and **Last Cross**: **G0 (Position)**, or **G1 (Tangent)** or **G2 (Curvature)** to the face of a sheet edge. Closed primary curves take G0 only.

## Spine

**Select Curve**: optional. Keeps the cross lines in planes square to it. The first and last primary curves must lie in such planes. Not offered when a point replaces a primary curve; G0 only.

## Output Surface Options

**Emphasis**, where curves miss each other: **Both** (half way), **Primary** or **Cross**.

## Settings

**Body Type**: **Solid** closes an all-round mesh with flat end curves; anything else stays a sheet. **Sheet** always makes a sheet.

**Intersection Tolerance**: 0.01 mm by default.
