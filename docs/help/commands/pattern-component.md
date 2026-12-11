---
title: Pattern Component and Mirror Assembly
command: [pattern-component, edit-component-pattern, mirror-assembly]
related: [add-component, pattern-feature, assembly-constraints]
---

# Pattern Component and Mirror Assembly

Pattern Component copies a component in a row, a grid, a circle, or onto a feature pattern. Mirror Assembly places components on the other side of a plane.

Assemblies tab > Component group. Make the displayed assembly the work part.

![Pattern Component, linear](shots/componentpattern/linear-dialog.png)

## Component to Pattern

The component to copy. If it is already in a pattern, **Repeat** copies the whole pattern.

## Pattern Definition

**Layout**:

- **Linear**: **Direction 1** (a **Vector**, edge or datum) with **Reverse Direction 1**. **Spacing**: Count and Pitch (**Count**, **Pitch Distance**) or Count and Span (**Count**, **Span Distance**). **Use Direction 2** makes a grid.
- **Circular**: **Rotation Axis Vector**, **Point** and angular **Spacing**.
- **Reference**: one copy per instance of a feature pattern, picked in **Pattern Features**.

To edit, double-click the pattern in the Component Patterns folder, or choose **Edit Component Pattern** in a component's menu.

## Mirror Assembly

- **Select Components**.
- **Select Plane**: a planar face or datum plane.
- **Naming Policy** > **Add as Prefix**: "mirror_" by default.
- **Mirror Setup**, per component: **Reuse and Reposition** (same part), **Associative Mirror** (a mirrored part that follows the original), **Non Associative Mirror** (a mirrored part that does not follow it) or **Exclude**.
