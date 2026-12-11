---
title: Datum Axis
command: datum-axis
related: [datum-plane, dcs, revolve]
---

# Datum Axis

Makes a reference axis to revolve about, pattern about, or place components on.

Home tab > Feature group.

![A datum axis normal to a face](shots/datums/axis-normal-to-face-preview.png)

## How to

1. Choose Datum Axis.
2. Pick a cylindrical face. The axis runs along its center line.
3. Press OK.

## Type

Inferred (default), Intersection, Curve/Face Axis, On Curve Vector, XC-Axis, YC-Axis, ZC-Axis, Point and Direction, Point and Perpendicular Line, Point and Normal to Face, Two Points.

## Objects to Define Axis

Inferred only. **Select Object**: points, planes, edges, faces and curves. The dialog says what it inferred, or "No axis defined".

## Other groups, by type

- **Intersection**: **Objects to Intersect**, two planes.
- **Curve/Face Axis**: **Curve or Face**, a line, arc, circular edge, or cylindrical or conical face.
- **On Curve Vector**: **Curve**, **Location on Curve** and **Orientation on Curve**.
- **Point and Direction**: **Through Point** and **Direction**.
- **Point and Perpendicular Line**: **Through Point** and **Perpendicular to** a line.
- **Point and Normal to Face**: **Through Point** and **Normal to** a face or plane.
- **Two Points**: **Through Points**, exactly two.
- **XC-Axis**, **YC-Axis**, **ZC-Axis**: the work coordinate system axes, nothing more.

## Axis Orientation

**Reverse Direction** flips the axis.
