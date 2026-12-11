---
title: Arc/Circle
command: arc-circle
related: [line, point, helix]
---

# Arc/Circle

Makes an arc or a circle in space, as a curve of the part. In a sketch, use [Arc](arc.md) and [Circle](circle.md).

Curve tab > Curve group.

![A point, a line and a circle made in space](shots/wireframe/point-line-circle.png)

## Type

| Type | You give |
|---|---|
| Three Point Arc | Start Point, End Point, and a Mid Point on the arc |
| Arc/Circle from Center | Center Point, Through Point where the arc starts, End Point |
| Center and Radius | Center Point (optional) and **Radius** (25 mm by default), on a **Support Plane** |

## Support Plane

For Center and Radius. **Select Plane** gives the plane the curve lies parallel to.

## Limits

- **Full Circle** closes the arc. It is on by default for Center and Radius.
- **Start Angle** and **End Angle** bound a Center and Radius arc (0 and 90 degrees by default).
- **Complement Arc** takes the other part of the circle.

## Preview

**Preview** shows the result.
