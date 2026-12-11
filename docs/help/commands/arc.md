---
title: Arc
command: arc
related: [line, circle, fillet, quick-dimension]
---

# Arc

Draws a circular arc. Type values in the fields near the cursor instead of clicking.

Sketch ribbon > Curve group. Key `A`.

![An arc by three points](shots/curves/arc-by-three-points.png)

## How to

1. Choose Arc and keep Arc by 3 Points.
2. Click the start and the end.
3. Click a third point to set the bulge.

## Arc Method

- **Arc by 3 Points**: start point, end point, then a third point or a **Radius**. Three aligned points are refused ("The three points of an arc cannot be aligned"), and so is a radius too small for the end points.
- **Arc by Center and Endpoints**: center, start point (the **Radius**), then end point or **Sweep Angle**. A zero sweep or radius is refused.

## Tips

- In Profile, set Object Type to Arc to continue a chain with an arc.
- [Fillet](fillet.md) rounds the corner between two curves with an arc.
