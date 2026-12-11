---
title: Draft
command: draft
related: [shell, extrude, edge-blend]
---

# Draft

Tilts faces by an angle from a draw direction, so a molded or cast part leaves its tool.

Home tab > Feature group. Needs a solid body.

![Draft previewed on a block](shots/detail/draft-preview.png)

## How to

1. Choose Draft.
2. Pick the bottom face of a block as the stationary face.
3. Pick the four side faces.
4. Type an angle such as 3 and press OK.

## Type

- **Face**: each face turns about the line where it meets a stationary face.
- **Edge**: each picked edge stays in place and the face rising from it turns about it.

## Draw Direction

Leave **Specify Vector** empty to use the normal of the stationary face (ZC for the Edge type). **Reverse Direction** flips it.

## Stationary Edges

Edge type only, in place of the two groups below. **Select Edge** picks the edges of the current set, with its **Angle 1**, **Angle 2**... and **Add New Set**, as in Faces to Draft.

## Draft References

**Select Stationary Face**: a planar face or datum plane. The faces pivot where they meet it.

## Faces to Draft

- **Select Face**: the faces to tilt. Tangent faces come along.
- **Angle 1**, **Angle 2**...: the angle of the current set, in degrees, not zero, 10 by default.
- **Add New Set** gives other faces another angle. The **List** shows each set with its angle and face count.

A face cannot be in two sets.

## Preview

**Preview** shows the result. **Show Result** applies it without closing the dialog.

## Tips

- Draft before you round edges.
- If the sides lean the wrong way, use Reverse Direction.
