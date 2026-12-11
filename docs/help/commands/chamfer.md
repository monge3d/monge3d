---
title: Chamfer
command: chamfer
related: [edge-blend, hole, extrude]
---

# Chamfer

Bevels edges by one distance, two distances, or a distance and an angle. Each set of edges has its own values.

Home tab > Feature group. Needs a solid body.

![Chamfer with two distances](shots/detail/chamfer-asymmetric.png)

## Edge

**Select Edge** picks the edges of the current set. Shift+click deselects. The Tangent Curves rule takes the whole tangent chain.

**Cross Section**:

| Cross Section | Fields |
|---|---|
| Symmetric | Distance |
| Asymmetric | Distance 1 and Distance 2 |
| Offset and Angle | Distance and Angle |

Defaults: 2 mm, second distance 4 mm, angle 45 degrees. All values must be greater than 0. **Reverse Direction** swaps the sides of an Asymmetric or Offset and Angle chamfer.

**Add New Set** starts another set once the current one has edges. With two or more sets, a **List** shows each with its values and edge count. Click a set to edit it. The Cross Section applies to every set.

All edges of one Chamfer must be on one body. A chamfer wider than a face beside its edge is refused.

## Settings

**Offset Method**: Offset Edges along Faces.

## Preview

**Preview** shows the result. **Show Result** applies it without closing the dialog.
