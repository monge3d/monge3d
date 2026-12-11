---
title: Ruled
command: ruled
related: [through-curves, swept, bounded-plane]
---

# Ruled

Joins two section strings with straight lines.

Surface tab > Surface group.

![The Ruled dialog](shots/surfacesections/ruled-dialog.png)

## Section String 1 and Section String 2

**Select Curve or Point**: curves or edges, or one point for either string (gives a cone). A reversed string is turned to follow the first.

## Alignment

| Method | Matches |
|---|---|
| **Parameter** | Equal fractions of each whole string. |
| **By Points** | Segments one to one, from the nearest corners. Needs the same segment count. |
| **Arc Length** | Equal fractions of length. |
| **Distance** | Equal heights along a vector. Open strings. |
| **Angle** | Equal angles about an axis. Open strings. |
| **Spine Curve** | Planes square to a spine. Open strings. |
| **Developable** | Points giving a flattenable surface. Strings without corners, both open or both closed. |

With open strings, the result spans only what both share.

## Boolean

**Boolean**: None (the default), Unite, Subtract or Intersect. **Select Body** picks the target.

## Settings

**Body Type**: **Solid** or **Sheet**. Closed strings give a solid by default.

**G0 (Position)**: how far the surface may stray from the strings, 0.01 mm by default. For Arc Length, Distance, Angle, Spine Curve and Developable.
