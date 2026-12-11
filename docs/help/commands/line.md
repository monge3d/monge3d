---
title: Line and Profile
command: [line, profile]
related: [sketch, rectangle, quick-dimension, geometric-constraints]
---

# Line and Profile

**Line** draws one segment. **Profile** draws a chain of lines and arcs, each starting where the last ended.

Sketch ribbon > Curve group. Keys `L` (Line) and `Z` (Profile). Esc ends.

![A line typed by its length and angle](shots/sketching/on-screen-input-length-and-angle.png)

## How to

1. Choose Line and click the first point.
2. Click the second point. Two identical points are refused.
3. Press Esc to end the command.

## Input Mode

- **Coordinate Mode**: type X and Y.
- **Parameter Mode**: after the first point, type a Length and an Angle.

Or click. Points snap, and found relations show as you move. Two identical points are refused.

## Object Type

Profile only: **Line** or **Arc** for the next segment.

## Line in the Curve tab

Curve tab > Curve group: a line outside any sketch.

## Start Point

**Specify Start Point**.

## End Point or Direction

**End Option**:

- Point: **Specify End Point**.
- Along Vector: **Specify Vector**, with **Reverse Direction**.
- Tangent: **Select Object**, the arc or circle. **Alternate Solution** takes the other tangent.
- At Angle: **Select Object**, the reference line, and **Angle** (45 degrees by default). **Support Plane** sets the plane of the angle.
- Normal: **Select Object**, the face or plane.

## Limits

**Start Limit** and **End Limit**: At Point or Value, with a **Distance**. With Along Vector, At Angle or Normal, the end is a Value, 50 mm by default.

## Preview

**Preview** shows the result.

## Tips

- Give a size with [Quick Dimension](quick-dimension.md).
