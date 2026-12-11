---
title: Pattern Feature
command: pattern-feature
related: [mirror-feature, hole, extrude]
---

# Pattern Feature

Repeats features along one or two directions, about an axis, to points, or along a path. The copies follow the original.

Home tab > Feature group.

![The Pattern Feature dialog](shots/patterns/pattern-along.png)

## How to

1. Make a hole with [Hole](hole.md).
2. Choose Pattern Feature and pick the hole.
3. Keep Linear, choose a direction, Count 4, Pitch 20.
4. Press OK.

## Features to Pattern

**Select Feature**: features such as a [Hole](hole.md), in the graphics window or the Part Navigator.

## Pattern Definition

**Layout**: Linear, Circular, General or Along.

### Linear

- **Direction 1**: **Specify Vector** and **Reverse Direction**.
- **Spacing**: Count and Pitch, Count and Span, or Pitch and Span, with the matching **Count**, **Pitch Distance** and **Span Distance** fields. Count 2 and Pitch Distance 10 mm by default.
- **Symmetric**: instances on both sides of the original.
- **Use Direction 2**: a second direction, for a grid.

### Circular

- **Rotation Axis**: **Specify Vector**, **Reverse Direction** and a point on the axis.
- **Angular Direction**: Count, Pitch Angle, Span Angle in degrees. Count 4 over a Span Angle of 360 by default.

### General

- **From**: where the original stands.
- **To**: where the instances go. A sketch gives all its points.

### Along

- **Select Path**: curves or a sketch.
- **Path Method**: Translate (orientation kept) or Rigid (turns with the path).
- **% Arc Length**: spacing as a percentage of the path length.

## Instance Points

Click an instance point to leave it out. **Unsuppress All** brings them back. Copies that cannot be applied are left out and named in red here.

## Pattern Method

Simple.

## Preview

**Preview** shows the result. **Show Result** applies it without closing the dialog.

## Tips

- To pattern a body, use Pattern Geometry.
