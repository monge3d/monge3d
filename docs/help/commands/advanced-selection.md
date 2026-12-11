---
title: Advanced Selection
command: [advanced-selection]
related: [show-and-hide, undo]
---

# Advanced Selection

Finds objects by type, name, attribute, colour, layer, material or size.

Top Border Bar > Quick Access group.

![Faces found by type](shots/advancedselection/class-selection-faces.png)

## Type

**Object Type**: Component (in an assembly), Solid Body, Face, Edge, Feature, Sketch, Datums, Point or Curve.

## Scope

Shown in an assembly. **Search In**: Entire Assembly, Within Work Part, or Chosen Subassembly with **Use Selected**. **Depth** limits the levels; **All Levels** searches them all.

## Criteria

**Combine**: Match All (and) or Match Any (or). **Add Criterion** adds a test:

- Name: Contains, Begins With, Exactly, Wildcard (* ?) or Regular Expression. **Aa** matches the case.
- Attribute: Exists, or compared to a value (=, ≠, Contains, <, ≤, >, ≥).
- Colour: Equal, Close or Similar.
- Layer or layer list, such as 1, 5-10.
- Material, State, Radius from and to (mm).
- Face type: Planar, Cylindrical, Conical, Spherical, Toroidal, Other.
- Edge type: Linear, Circular, Other.

## Found

Counts and lists the objects found. The buttons at the bottom act on them: **Select** selects only them, **Add** adds them to the selection, **Remove** deselects them, **Invert** inverts their selection.

## Other Selection Methods

- **Chain**: Tangent Curves or Connected Curves, then **Select Chain**.
- **Components**: **Up One Level** selects the assembly above.

## Selection Sets

**Save Selection** stores the selection under a **Name**. Pick a set in the list, then **Select**, **Add**, **Remove**, **Rename** or **Delete**. Double-click a set to select it.

## Saved Queries

**Load** picks a saved query. Type a **Name**, then **Save** or **Delete**.
