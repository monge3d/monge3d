---
title: STL Export
command: [export-stl, stl, stl-export]
related: [add-component, measure]
---

# STL Export

Writes the bodies of a part or assembly as triangles, for 3D printing or another program.

File tab > Export menu.

![The STL Export options](shots/stlimport/stl-export-options.png)

## Export To

**File Name**.

## Objects to Export

**Every solid body** of a part, or **Every component** of an assembly, unless you select some. Hidden components are left out. Components export their reference set only.

## Options

- **Output File Type**: Binary (default) or Text.
- **Chordal Tolerance**: largest gap between triangles and surface, over 0. Default 0.08 mm (0.003 in). Smaller gives more triangles.
- **Angular Tolerance**: largest angle between neighbouring triangles, over 0 and at most 90 degrees. Default 30.
- **Adjacency Tolerance**: distance within which open edges are welded, 0 or more. Default 0.
- **Units**: Millimeters, Inches or Meters.
- **Write Facet Normals**: checked by default.

Part with several bodies: **One File per Body**.

Assembly:

- **Output**: **One File**, or **One File per Component**, named `<name>-<component>.stl` (repeats numbered `-2`, `-3`). Bodies of the assembly itself go in `<name>.stl`.
- **Coordinates** (One File per Component): **Assembly** (placed as assembled, files load back together) or **Part** (as in each part, for printing).

## Tips

- A mesh body opened from STL exports every triangle, even if drawn simplified.
