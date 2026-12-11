---
title: Extend Sheet and Trim and Extend
command: [extend-sheet, trim-and-extend]
related: [trim-sheet, bridge, sew]
---

# Extend Sheet and Trim and Extend

Both grow a sheet past its edges.

Surface tab > Surface Operations group (**Extend Sheet**) and Combine group (**Trim and Extend**).

![The Extend Sheet dialog](shots/surfaceedit/extend-sheet-dialog.png)

## Extend Sheet

Grows a sheet past boundary edges. Each edge must be a parameter-line side of a face, or a straight edge of a planar face.

- **Edge**: the edges to extend.
- **Limit**: **Offset** by a **Distance** (5 mm by default), or **Until Selected** to a face or plane.
- **Settings**: **Surface Extension Shape**, **Natural Curvature** or **Tangent**.
- **Edge Extension Shape**, also in Settings: how the neighbouring boundaries continue.
- **Automatic**: they follow their own lines; on a planar face they must be straight.
- **Tangent**: they continue along their tangent. Refused if one leaves along the extended edge.
- **Orthogonal**: the extension leaves square to the edge. Refused on a curved face where the parameter lines are not square to it.

## Trim and Extend

- **Type**: **Until Selected** extends the target's edges to the tool and trims there. **Make Corner** extends and trims two sheets where they cross and sews them.
- **Target**: **Select Face or Edge**. Picked edges keep the target side away from them. With Make Corner, **Reverse Direction** flips it.
- **Tool**: a face or an edge, or a plane with Until Selected. **Reverse Direction** keeps the other side.
- **Settings**: **Surface Extension Shape**, Natural Curvature or Tangent.
