---
title: Move Object, Scale Body
command: [move-object, scale-body]
related: [mirror-geometry, move-face]
---

# Move Object, Scale Body

Move Object moves a body, or makes copies of it, by a rigid motion. Face names are kept, so later features still find them. Scale Body enlarges or reduces a body about a point.

Home tab > Feature group > **More**.

![The Move Object dialog](shots/primitives/move-object-dialog.png)

## How to

1. Choose More, then Move Object.
2. Pick a body.
3. Choose Distance, type 50, choose Copy Original and 3 copies, then OK.

## Objects

**Select Object**: the body to move.

## Transform

**Motion**:

| Motion | Fields |
|---|---|
| Distance | A vector (ZC of the WCS if empty) and Distance (10 mm by default). |
| Angle | An axis (ZC of the WCS if empty), optional pivot and Angle (90° by default). |
| Point to Point | From and To points. |
| Rotate by Three Points | An axis, optional pivot, start and end points. |
| Align Axis to Vector | From vector, optional pivot and To vector. |
| CSYS to CSYS | From CSYS and To CSYS. |
| Delta XYZ | DX, DY and DZ. |

Each vector has Reverse Direction. You can also drag the handle.

## Result

**Result**: **Move Original** or **Copy Original** with **Number of Copies**. Each copy is one motion further than the last.

## Scale Body

Type Uniform. **Body**, **Scale Point** (the origin if empty) and **Uniform**, the factor, 1.5 by default.

## Preview

**Preview** shows the result. **Show Result** applies it without closing the dialog.
