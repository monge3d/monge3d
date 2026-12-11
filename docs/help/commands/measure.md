---
title: Measure
command: measure
related: [measure-body, add-component, assembly-constraints, base-view]
---

# Measure

Reads distances, angles, radii, lengths and areas without changing the model.

Analysis tab > Measure group. Ctrl+Shift+M.

Pick objects in the graphics window. Results are listed in the dialog; the button beside a result copies its value.

![Minimum and maximum distance between two objects](shots/measuremethods/minimum-maximum.png)

## Measure What

- **Object** (default): edges, faces, bodies and points.
- **Point**: a point you specify.
- **Vector**: a straight edge, a face (normal of a plane, axis of a cylinder or cone) or a datum.
- **Object Set** and **Point Set**: several picks measured as one item. **New Set** closes the set.

The **List** shows the picks in order. Use **Remove** and **Move Up** (not with Free) on a row: the order makes the pairs. Click in empty space to clear the list.

## Measurement Method

Which items of the list are measured together:

- **Free**: one item, or two. A third pick starts again.
- **Object Pairs**: 1-2, 3-4.
- **Object Chain**: 1-2, 2-3.
- **From Reference Object**: 1-2, 1-3.

The last three take up to ten items. The method, settings and filter are kept for the session.

## Settings

- **Projection Vector**: None, Inferred Vector, Two Points, an axis of the work coordinate system (XC Axis to -ZC Axis), or By Coefficients (I, J, K).
- **Associative**: expressions made from results are measured again after every change.
- **Fix at Current Timestamp**: with Associative, later features do not change the measured value.
- **Display Annotation**: the dialog gets OK and Apply, which keep the measurement in the part, under Measurements in the Part Navigator.
- **Use Underlying Geometry**: a planar face counts as its plane, a round face as its axis, an edge as its whole line or circle.

![Underlying planes](shots/measuremethods/underlying-planes.png)

## Results Filter

Show or hide **Distance**, **Curve/Edge**, **Angle**, **Face** and **Body** results. Coordinates always show.

![Results with the angle hidden](shots/measuremethods/filter-without-angle.png)

## Results

- Two items: minimum distance, Delta X, Y and Z, maximum distance, projected distance, center distance, angle and outer angle.
- A set alone: count, total length, total area, total volume, total surface area, total mass and centroid.

A result that cannot be computed is left out, with a note.

## Create Expression

**Create Expression** beside a single number makes an expression `p1`, `p2`, ...: a length, an angle, or a number without unit for an area, a volume or a mass. With **Associative** on, its formula is locked in Expressions. If it comes to depend on itself, it keeps its last value and reads Not measured.

## Measure Body

See [Measure Body](measure-body.md).

## Tips

- Without Display Annotation or Create Expression, nothing is saved in the part.
- To position components, use [Assembly Constraints](assembly-constraints.md).
