---
title: Block, Cylinder, Cone, Sphere
command: [block, cylinder, cone, sphere]
related: [extrude, unite, datum-plane]
---

# Block, Cylinder, Cone, Sphere

Make a box, a round bar, a cone or a ball in one step, without a sketch.

Home tab > Feature group.

![The Block dialog](shots/primitives/block-dialog.png)

## How to

1. Choose Block.
2. Leave the origin empty and type 60, 40 and 20.
3. Press OK.

## Block

| Type | You give |
|---|---|
| Origin and Edge Lengths | An origin, then Length (XC), Width (YC) and Height (ZC). |
| Two Points and Height | An origin, a Point from Origin for the opposite base corner, and Height (ZC). |
| Two Diagonal Points | An origin and a Point from Origin for the opposite corner. |

Lengths default to 100 mm. With no origin, the box starts at the WCS origin.

## Cylinder

Type: Axis, Diameter, and Height. **Axis**: a vector (ZC by default), Reverse Direction and the base centre point. **Diameter** 50 mm and **Height** 100 mm by default.

## Cone

**Axis** as for Cylinder. **Type** sets the sizes asked:

- **Diameters and Height**: Base Diameter, Top Diameter, Height.
- **Diameters and Half Angle**: Base Diameter, Top Diameter, Half Angle.
- **Base Diameter, Height, and Half Angle**.
- **Top Diameter, Height, and Half Angle**.

Defaults: Base Diameter 50 mm, Top Diameter 0, Height 25 mm, Half Angle 45 degrees. A Top Diameter of 0 gives a pointed cone.

## Sphere

Type: Center Point and Diameter. **Center Point** and **Diameter** (100 mm by default).

## Boolean

**Boolean**: None, Unite, Subtract or Intersect. **Select Body** picks the target. A part with no solid takes None.
