---
title: DCS
command: [dcs, datum-csys]
related: [datum-plane, datum-axis]
---

# DCS

Makes a datum coordinate system: an origin, three axes and three planes, each selectable later.

Home tab > Feature group.

![Datum coordinate systems](shots/datums/datum-systems.png)

## How to

1. Choose DCS and keep Offset CSYS.
2. Type a translation, for example X 50.
3. Press OK.

## Type

Offset CSYS; Origin, X-Point, Y-Point; X-Axis, Y-Axis, Origin; Z-Axis, X-Axis, Origin; Z-Axis, Y-Axis, Origin; Plane, X-Axis, Point; Plane, Y-Axis, Point; Three Planes; Absolute CSYS; At the WCS.

## Other groups, by type

- **Offset CSYS**: **Reference CSYS** (Absolute - Displayed Part, or Selected CSYS and pick it), **Translation** (X, Y, Z) and **Rotation** (Angle X, Y, Z in degrees).
- **Origin, X-Point, Y-Point**: **Origin**, **X-Axis Point**, **Point on XY Plane**.
- **X-Axis, Y-Axis, Origin** and the two Z-Axis types: one group per axis, each with its Reverse box, then an optional **Origin**. The second axis is made perpendicular to the first.
- **Plane, X-Axis, Point** and **Plane, Y-Axis, Point**: **Plane**, the axis, and **Origin**, a point projected on the plane.
- **Three Planes**: **Planes**, X-Plane, Y-Plane and Z-Plane. The origin is where they meet.
- **Absolute CSYS** and **At the WCS**: nothing more.

## Tips

- CSYS Display in the View tab changes how it is drawn.
