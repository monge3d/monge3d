---
title: Face Blend
command: face-blend
related: [edge-blend, chamfer]
---

# Face Blend

Rolls a ball between two sets of faces, which need not share an edge, and makes the rounded face.

Home tab > Feature group > **More** gallery.

![The Face Blend dialog](shots/faceblend/face-blend-dialog.png)

## How to

1. Choose More, then Face Blend.
2. Pick the first face, then the second.
3. Type a radius and check the preview, then OK.

## Type

Two-face.

## Faces

Pick the first set of faces, then the second. Each has a **Reverse Direction** to put the ball on its other side.

## Cross Section

Orientation is Rolling Ball. **Shape**:

- **Circular**: a constant **Radius** (5 mm by default).
- **Tangent Symmetric**: a conic. **Conic Method**: Boundary and Center, Boundary and Rho, or Center and Rho, with the matching **Boundary Radius**, **Center Radius** and **Rho**.
- **Tangent Asymmetric**: a conic set by **Offset 1** from the first set, **Offset 2** from the second, and **Rho**.
- **Curvature Symmetric**: meets both faces with their curvature, from a **Boundary Radius** and a **Depth**, between 0 and 1 (0.5 by default).
- **Curvature Asymmetric**: the same from **Offset 1**, **Offset 2** and a **Depth**.

For Boundary and Rho and for Tangent Asymmetric, **Rho Method** is Constant or Variable. Variable takes a **Law Type**: Linear or Cubic from a Start to an End value, By Equation, By Law Curve, or Multi-transition. The law runs from the end of least X, and the result must be in one piece.

Rho stays strictly between 0 and 1. 0.5 is a parabola.

## Trim

**Trim Input Faces to Blend Faces and Sew** (on by default) cuts the faces where the ball touches and joins them into one body. Off, the result is a separate sheet.
