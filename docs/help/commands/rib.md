---
title: Rib
command: rib
related: [extrude, shell, draft]
---

# Rib

Adds a thin wall to a solid from planar curves. Open ends extend along their tangents to the target faces.

Home tab > Feature group > **More** gallery.

![The Rib dialog](shots/rib/rib-dialog.png)

## How to

1. Sketch a line across the inside of a shelled box.
2. Choose Rib and pick the line.
3. Choose Parallel to Section Plane, type a thickness, then OK.

## Target

**Select Body**: optional when the section finds the body itself.

## Section

**Select Curve**: a sketch, curves or edges in one plane. **Reverse Direction** flips the side the wall grows to.

## Walls

- **Walls**: **Perpendicular to Section Plane** grows out of the plane; **Parallel to Section Plane** fills the plane up to the body, as a gusset.
- **Dimension**: **Symmetric** centres the thickness on the curve; **Asymmetric** puts it on one side, flipped by **Reverse Rib Side**.
- **Thickness**: 3 mm by default.
- **Combine Rib with Target** (on by default) unites the rib with the body.

## Cap

Perpendicular walls only. **Geometry**: From Section (the section plane) or From Selected (a parallel plane you pick). **Offset** moves the start toward the body.

## Draft

Perpendicular walls only. **Draft**: None, or Use Cap: thickness held at the cap, sides lean outward by **Angle**, 2 degrees by default.
