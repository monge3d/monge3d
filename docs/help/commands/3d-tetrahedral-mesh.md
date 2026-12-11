---
title: 3D Tetrahedral Mesh
command: 3d-tetrahedral-mesh
related: [new-study, solve, fixed-constraint]
---

# 3D Tetrahedral Mesh

Cuts each solid body of the study into tetrahedra, the elements on which stresses are computed.

Simulation application, Home tab > Mesh group.

**OK** keeps the settings and meshes at once. **Stop** keeps the settings and the bodies already meshed.

![The 3D Tetrahedral Mesh dialog](shots/simulation/mesh-dialog.png)

## How to

1. Choose 3D Tetrahedral Mesh.
2. Keep Automatic Element Size and press OK.
3. Look at the Mesh node of the navigator: it gives the statistics and any failed body.

## Element Properties

**Type**: Parabolic tetrahedra, 10 nodes.

## Mesh Parameters

- **Automatic Element Size**: the diagonal of a box round all bodies of the study, over 20. A thin body gets a smaller size, shown in the field.
- **Element Size**: your own size, in the part's length unit, when Automatic is off. The least element size is one hundredth of it.
- **Span Angle Center**: Coarse (default), Medium or Fine. Each element spans about 75, 50 or 24 degrees of a curve.
- **Growth Rate**: size ratio of two successive layers, above 1 and at most 2. Default 1.85.

## Mesh Control

Refines the mesh in chosen places:

- **Select Face** and **Size on Face**.
- **Select Edge** and **Size on Edge**.

One face size and one edge size per dialog. An assembly study has no edge size.

## Tips

- Smaller elements give more exact stresses but take longer and need more memory.
- The status line counts bodies, such as Meshing body 3 of 12.
- A body that fails is named in the Mesh node of the navigator. The study will not solve until it is meshed.
- Double-click the Mesh node to edit the settings.
