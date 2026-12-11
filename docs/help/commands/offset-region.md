---
title: Offset Region
command: offset-region
related: [move-face, shell]
---

# Offset Region

Moves faces along their normals: a wall gets thicker, a hole wider or narrower. The faces around follow.

Home tab > Direct Modeling group. Needs a solid body.

![Offset Region on a face of a block](shots/synchronous/offset-region.png)

## How to

1. Choose Offset Region.
2. Pick the wall of a hole.
3. Type 1 and press Reverse Direction if the preview shows the hole grow the wrong way, then OK.

## Face

**Select Face**: the faces to offset.

## Face Finder

**Results** lists the faces found. In **Settings**, **Use Face Finder** is on by default. Check the relations to use: Coaxial, Tangent, Coplanar, Coplanar Axes, Equal Radius, Symmetric and Offset (none by default). **Reference** sets the frame for Symmetric: Absolute - Work Part or WCS - Work Part.

## Offset

**Distance**: 2 mm by default, not 0. Positive moves out of the body. **Reverse Direction** moves in.

## Preview

**Preview** shows the result. **Show Result** applies it without closing the dialog.
