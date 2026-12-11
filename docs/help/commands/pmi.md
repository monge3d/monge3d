---
title: PMI Dimensions
command: [pmi, rapid, linear, radial, angular, thickness, arc-length, ordinate, hole-and-thread-callout, edit-annotation-plane, pmi-preferences]
related: [feature-control-frame, quick-dimension, base-view]
---

# PMI Dimensions

Puts dimensions, tolerances and notes on the 3D model. PMI is written to STEP and can be shown on a drawing.

Turn on **Application > PMI**, then PMI tab > Dimension group. The PMI Navigator lists the model views and PMI. Needs a solid body.

![A Rapid dimension placed on an edge](shots/pmi/rapid-edge.png)

- **Rapid**: the kind follows the pick. A straight edge gives a length, a cylinder its diameter.
- **Linear**: **Method** Inferred, Horizontal, Vertical or Point-to-Point.
- **Radial**: diameter (Diametral) or radius (Radial).
- **Angular**: between two edges or faces.
- **Chamfer**: a chamfer face at 45 degrees, with an optional reference face. No tolerance.
- **Thickness**: the wall from a face to the other side.
- **Arc Length**: along one arc.
- **Ordinate**: from an origin, Horizontal or Vertical.
- **Hole and Thread Callout**: size, depth and thread of a [Hole](hole.md), shown in its **Callout** group.

## How to

1. Choose **Application > PMI**.
2. Choose **Rapid** and pick an edge of the part.
3. Click where the dimension goes. Press Esc to finish.

## References

The objects measured. If they disappear, the dimension is listed as retained in the PMI Navigator, to reassociate.

## Origin

The dimension lies on an annotation plane. **Alternate Plane** cycles through the possible planes. **Lock Plane** keeps the current one. Click a dashed plane to use it. **Specify Plane** uses the plane of a planar face. Click to place.

## Edit Annotation Plane

**PMI > Display > Edit Annotation Plane**, or the PMI's menu, moves a PMI to another plane. Attachments and values are kept.

## PMI Preferences

**File > PMI Preferences**, with PMI on. Applies to new PMI only.

- **Annotation Plane Display**: All Available Planes, Active Plane Only or None.
- **Show PMI Perpendicular to View Plane**: shows PMI seen edge-on.
- **Decimal Places** and **Tolerance Type** with its deviations.
- **Datum Label Starting Letter**: the first datum letter.

## Measurement

**Method**: the inferred type for Rapid, or the command's methods. **Value**: the measured value.

## Tolerance

**Type**: No Tolerance, Equal Bilateral, Bilateral, Unilateral +, Unilateral -, Limits or Basic, with **Upper Tolerance** and **Lower Tolerance** as needed. **Decimal Places**.
