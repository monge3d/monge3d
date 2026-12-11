---
title: Constraints
command: [fixed, fixed-constraint, pinned-constraint, symmetric-constraint, symmetric, user-defined-constraint, user-defined, pinned, enforced-displacement-constraint, enforced-displacement, simply-supported, simply-supported-constraint]
related: [force, new-study, solve]
---

# Constraints

Hold faces of the part. A study with no constraint does not solve.

Simulation application, Home tab > Loads and Conditions group.

![A fixed face and a force on a block](shots/simulation/constraint-and-force.png)

## How to

1. Choose Fixed Constraint.
2. Pick the face that is bolted down and press OK.
3. The constraint is listed under Constraints in the navigator and drawn as small hatched triangles.

## Model Objects

**Select Face**: the faces the constraint acts on. Fixed, User Defined and Enforced Displacement take **Select Object**: faces or bodies.

## Fixed Constraint

The three displacements are zero.

## Pinned Constraint

Pick cylindrical faces. They are held radially and along the axis, and free to turn.

## Symmetric Constraint

Pick planar faces on a plane of symmetry. Each is held along its normal and free in its plane, so you can solve half or a quarter of a symmetric part.

## Simply Supported Constraint

Pick the faces that rest on a support. Each point is held along its face normal and free to slide across it.

## Degrees of Freedom

User Defined Constraint. Set **DOF1 (X)**, **DOF2 (Y)** and **DOF3 (Z)** to Fixed (default), Free or Displacement, given in **X Displacement**, **Y Displacement** or **Z Displacement**. Hold at least one.

## Displacement

Enforced Displacement Constraint.

- **Type**: Magnitude and Direction, Normal or Components.
- Magnitude and Direction: **Magnitude** (1 mm by default), **Specify Vector** (ZC by default) and **Reverse Direction**.
- Normal: **Magnitude** along the face normal.
- Components: Free or Displacement per axis (Z Displacement 1 mm by default). Give at least one.

## Tips

- Double-click a constraint in the navigator to edit it.
- Two constraints that hold the same node differently are refused. So is a body left free to move as a rigid body.
