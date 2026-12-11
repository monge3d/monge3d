---
title: Boss, Pocket, Pad, Slot, Groove
command: [boss, pocket, pad, slot, groove]
related: [hole, extrude, thread]
---

# Boss, Pocket, Pad, Slot, Groove

Add or remove a standard shape without a sketch: a round boss, a round or rectangular pocket, a pad or a slot on a planar face, a groove in a cylinder.

Home tab > Feature group > **More** gallery. Needs a solid body.

![A boss, a pad, a pocket, a slot and a groove on a plate](shots/forms/form-features.png)

## How to

1. Choose More, then Boss.
2. Pick the top face of a plate.
3. Type the diameter and the height, then OK.

## Placement

Boss, Pocket, Pad and Slot:

- **Select Placement Face**: a planar face.
- **Specify Location**: the centre. Empty, it is the face centroid.
- **Horizontal Reference**: an edge or axis the length runs along.

Groove: **Select Placement Face** takes a cylindrical face, **Specify Location** the middle of the groove along its axis.

## Dimensions

| Feature | Type | Fields |
|---|---|---|
| Boss | | Diameter, Height, Taper Angle |
| Pocket | Cylindrical or Rectangular | Diameter (cylindrical) or Length, Width and Corner Radius (rectangular); Depth, Floor Radius, Taper Angle |
| Pad | Rectangular | Length, Width, Height, Corner Radius, Taper Angle |
| Slot | Rectangular, Ball-End or U-Slot | Width, Depth, Length; Corner Radius for U-Slot |
| Groove | Rectangular, Ball End or U Groove | Groove Diameter, Width; Corner Radius for U Groove |

Defaults: boss 20 mm across and 10 mm high; slot 40 mm long, 10 mm wide, 8 mm deep.

A Ball-End slot must be deeper than half its width.
