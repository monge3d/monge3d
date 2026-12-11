---
title: Dimensions
command: [quick-dimension, linear-dimension, radial-dimension, angular-dimension, ordinate-dimension, chamfer-dimension, thickness-dimension, arc-length-dimension, rapid-dimension]
related: [sketch, geometric-constraints, base-view]
---

# Dimensions

Give a size to geometry.

- **In a sketch**, a dimension drives the curves. Sketch ribbon > Constraints group. Quick Dimension `D`.
- **On a drawing**, a dimension measures a view and follows the part. It drives nothing. Home tab > Dimension group.

**Quick Dimension** infers the kind from what you pick. There are also **Linear Dimension**, **Radial Dimension** and **Angular Dimension**. Drawings add Ordinate, Chamfer, Thickness and Arc Length in the More Dimensions menu.

![A dimension being placed in a sketch](shots/modeling/placing-a-dimension.png)

## How to

1. In a sketch, choose Quick Dimension and click a line.
2. Click to place the text, type the value and press Enter.
3. When the sketch is fully constrained, the curves turn dark green.

On a drawing, choose Quick Dimension, click an edge of a view, then click to place the text.

## References

Pick the objects to measure. On a drawing: **Select First Object** and **Select Second Object**, each an end point, a centre or a whole curve. Chamfer, Thickness and Arc Length take whole curves only: Chamfer takes **Select Chamfer** and an optional **Select Reference Line**, Arc Length one arc. Ordinate takes **Origin and Points**: an origin, then the points. A dimension set takes up to 64 points.

## Measurement

**Method**:

| Command | Methods |
|---|---|
| Quick Dimension | Inferred, Horizontal, Vertical, Point-to-Point, Perpendicular, Cylindrical (drawing only), Angular, Radial, Diametral |
| Linear | Inferred (sketch only), Horizontal, Vertical, Point-to-Point, Perpendicular, Cylindrical (drawing only) |
| Radial | Inferred (sketch only), Radial, Diametral |
| Angular | Angular |
| Ordinate | Horizontal, Vertical |

## Driving

Sketch only. **Reference** shows the value without driving the sketch.

## Dimension Set

Drawing, Linear Dimension only. **Method**: None, Chain (each starts where the last ended) or Baseline (all from the first point). References then becomes **Points**, and **Method** in Measurement offers Horizontal or Vertical only.

## Origin

Drawing only. **Specify Location**: click to place the text.

## Settings

Sketch only. **Dimension Label**: Expression, Name or Value.

## Tips

- Use Linear Dimension with a Chain set for a row of holes.
