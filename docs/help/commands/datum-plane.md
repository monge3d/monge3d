---
title: Datum Plane
command: datum-plane
related: [datum-axis, dcs, mirror-feature, sketch]
---

# Datum Plane

Makes a reference plane to sketch on, mirror about, use as a limit or place components against. It follows what defines it.

Home tab > Feature group.

![Datum planes](shots/datums/datum-planes.png)

## How to

1. Choose Datum Plane.
2. Pick a planar face. The type becomes an offset.
3. Type a distance and press OK.
4. Sketch on the new plane.

## Type

Inferred (default), At Distance, At Angle, Bisector, Curves and Points, Tangent, Two Lines, Through Object, Point and Direction, On Curve, YC-ZC Plane, XC-ZC Plane, XC-YC Plane, By Equation.

## Objects to Define Plane

Inferred only. **Select Object**: faces, planes, edges, axes, curves and points. The dialog says what it inferred, and shows an Offset or Angle group when needed.

## Other groups, by type

- **At Distance**: **Planar Reference**, then **Offset** with a **Distance**.
- **At Angle**: **Planar Reference**, **Through Axis**, then **Angle** in degrees.
- **Bisector**: **First Planar Object**, **Second Planar Object**, then **Settings**: **Alternate Solution** and **% Between Parallel Planes**.
- **Curves and Points**: **Subtype** Three Points, Two Points, Point and Curve/Axis, or Point and Plane/Face.
- **Tangent**: **Subtype** Angle to Plane, One Face, Through Point or Through Line, on a cylindrical or spherical face.
- **Two Lines**: **First Line** and **Second Line**.
- **Through Object**: a planar face, plane or planar curve, or a linear object the plane is normal to.
- **Point and Direction**: **Through Point** and **Normal**.
- **On Curve**: **Curve**, **Location on Curve** (% Arc Length, Arc Length, Parameter Percent or Through Point) and **Orientation on Curve**.
- **YC-ZC Plane**, **XC-ZC Plane**, **XC-YC Plane**: the planes of the work coordinate system, with an **Offset** group and its **Distance**.
- **By Equation**: **Coefficients** a, b, c, d of a X + b Y + c Z = d.

## Plane Orientation

**Reverse Direction** flips the normal.

## Preview

**Preview** shows the plane.
