---
title: Move Face
command: move-face
related: [offset-region, delete-face, replace-face, resize-blend]
---

# Move Face

Moves or turns faces of a solid, whatever features made them. The faces around are extended or trimmed to follow. Works on imported bodies.

Home tab > Direct Modeling group. Needs a solid body.

![Move Face moving a face by a distance](shots/synchronous/move-face.png)

## How to

1. Choose Move Face.
2. Pick the top face of a block.
3. Type a distance of 10, then OK. The block is 10 mm taller.

## Face

**Select Face**: the faces to move.

## Face Finder

**Find Related Face** (off by default) adds faces related to those picked. The **Settings** tab lists the relations: Coaxial, Tangent, Coplanar, Coplanar Axes, Equal Radius, Symmetric and Offset. **Found** lists the faces added. **Reference** sets the frame for Symmetric: Absolute - Work Part or WCS - Work Part.

## Transform

**Motion**. An inferred vector or axis is the normal, or the axis, of the first face.

| Motion | Fields |
|---|---|
| Distance-Angle | A vector, optional pivot, Distance and Angle. Default. |
| Distance | A vector and Distance. |
| Angle | An axis, optional pivot and Angle. |
| Distance between Points | A vector, an origin point and a measure point. |
| Radial Distance | An axis, optional pivot, an origin point and a measure point: moves the origin to the radius of the measure point. |
| Point to Point | From and To points. |
| Rotate by Three Points | An axis, optional pivot, start and end points. |
| Align Axis to Vector | From vector, optional pivot and To vector. |
| CSYS to CSYS | From CSYS and To CSYS. |
| Delta XYZ | DX, DY and DZ. |

Distance defaults to 5 mm. You can also drag the handle.

## Settings

**Move Behavior**:

- **Move and Adapt**: the faces stay in the body and their neighbours adapt.
- **Cut and Paste**: the faces are lifted off as a pocket or boss, the body is healed, and they are put back at the new place.

## When it is refused

A motion that moves nothing, or that the neighbours cannot close, is refused. The faces at fault are named and highlighted.
