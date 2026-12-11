---
title: Snap Point
command: [snap-point, enable-snap-point, clear-snap-point, end-point, mid-point, control-point, arc-center, quadrant-point, intersection, existing-point, tangent-point, point-on-face]
related: [sketch, point, line]
---

# Snap Point

Sets which points the cursor sticks to when you give a point. A glyph beside the cursor names the point found.

In a sketch: the **Snap Point** group of the sketch ribbon. In the model: a bar at the top of the graphics window when a dialog waits for a point.

![The Snap Point bar while a dialog waits for a point](shots/snappoints/snap-bar.png)

## Options

- **Enable Snap Point**: off, the point is where you click.
- **Clear Snap Point** (model bar): turns every type off.

| Type | Sticks to |
|---|---|
| End Point | ends of curves and edges |
| Mid Point | middles of curves and edges |
| Control Point | defining points of a curve; off by default |
| Intersection | where two curves cross |
| Arc Center | centre of an arc or circle |
| Quadrant Point | circle points at 0, 90, 180 and 270 degrees |
| Existing Point | existing points |
| Tangent Point | tangent point on an arc from the last point; sketch only |
| Point on Curve | any point of a curve |
| Point on Face | any point of a face; model only |
