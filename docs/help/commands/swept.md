---
title: Swept, Sweep along Guide and Tube
command: [swept, sweep-along-guide, tube]
related: [helix, through-curves, extrude]
---

# Swept, Sweep along Guide and Tube

Move a section along a path.

**Swept**: Surface tab > Surface group. **Sweep along Guide** and **Tube**: Home tab > Feature group > More menu.

![The Swept dialog](shots/surfacesections/swept-dialog.png)

## Swept

Moves sections along up to three guides.

- **Sections**: the section curves.
- **Guides (3 Maximum)**: **Select Curve (Guide 1)**, then optional guides 2 and 3. A second guide orients and scales; a third shears.
- **Spine** (optional, with two or more guides): a curve the section planes stay square to.
- **Section Options** (one section): **Section Location** is **Anywhere along Guides** or **Ends of Guides**.
- **Orientation Method** (one guide): **Fixed**, **Face Normals**, **Vector Direction**, **Another Curve**, **A Point**, **Angular Law** (**Law Type** Constant or Linear) or **Forced Direction**.
- **Scaling Method** (one guide): **Constant** (**Scale Factor**), **Blending Function** (**Linear** or **Cubic**, **Start** to **End**), **Another Curve**, **A Point**, **Area Law** or **Perimeter Law**. Two guides: **Uniform** or **Lateral**.
- **Boolean**: None, Unite, Subtract or Intersect.
- **Settings**: **Body Type** Solid or Sheet.

## Sweep along Guide

Sweeps a section along one chain of curves, keeping its place relative to the guide start.

- **Section**: a sketch or curves.
- **Guide**: **Select Curve**.
- **Offsets**: **First Offset** and **Second Offset** make a wall from a sketch section. They must differ; both 0 sweeps the section itself.
- **Boolean**: None, Unite, Subtract or Intersect.

## Tube

Sweeps a circle along a smooth path.

- **Path**: **Select Curve**, one smooth chain.
- **Cross Section**: **Outer Diameter** (10 mm) and **Inner Diameter** (0, solid). Inner must be less than outer.
- **Boolean**: None, Unite, Subtract or Intersect.
