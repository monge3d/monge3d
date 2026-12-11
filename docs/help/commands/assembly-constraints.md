---
title: Assembly Constraints
command: [assembly-constraints, show-degrees-of-freedom, show-and-hide-constraints]
related: [add-component, measure]
---

# Assembly Constraints

Positions components relative to each other.

Assemblies tab > Component Position group.

Pick both objects, then press **Apply** or **OK**: the components move then. Each constraint is one undo step.

![A Touch Align constraint picked on two faces](shots/assemblyconstraints/touch-picked.png)

## Constraint Type

Touch Align (default), Concentric, Distance, Fix, Parallel, Perpendicular, Align/Lock, Fit, Bond, Center and Angle.

Fix takes one component, Bond two or more components. The others take two picks, or one pick and a datum. The type of an existing constraint cannot change.

![A concentric constraint](shots/assemblyconstraints/concentric.png)

## Geometry to Constrain

- **Orientation** (Touch Align): Prefer Touch, Touch, Align or Infer Center/Axis.
- **Subtype** (Center): 1 to 2, 2 to 1 or 2 to 2 objects. **Subtype** (Angle): 3D Angle or Orient Angle.
- **Select steps**: first object, then second. Click a step to make it active.
- **Datum**: datum planes and axes of the assembly and its components.
- **Distance** or **Angle**: in mm or degrees.
- **Reverse Last Constraint**: flips the last constraint.
- **Cycle Last Constraint**: next solution of the same constraint.
- **Show Degrees of Freedom**: arrows for the motions still free.

## Settings

- **Arrangements**: Use Component Properties, or Apply to Used.
- **Associative**: on keeps the constraint; off positions the components once.
- **Animate Component Motion**: animates the move.

## Show Degrees of Freedom

Component Position group, or a component's menu: arrows and arcs show how it can still move and turn. Hide Degrees of Freedom clears them.

## Show and Hide Constraints

Component Position group. **Components or Constraints**: pick components, or constraints in the Constraint Navigator. In **Settings**:

- **Visible Constraints**: Between Components or Connected to Components.
- **Change Component Visibility**: also hides components the shown constraints do not hold.
- **Show All** and **Hide All** act on every constraint.

## Tips

- Add the parts first with [Add Component](add-component.md).
- Constraints are listed in the Constraints folder of the Assembly Navigator.
