---
title: Auto Constrain and relations found
command: [auto-constrain, relation-finder-settings, display-persistent-relations, create-persistent-relations]
related: [geometric-constraints, relax-dimensions, ignore-relation, sketch]
---

# Auto Constrain and relations found

**Persistent** relations are stored with the sketch. **Found** relations are found again in the geometry before each edit, such as a horizontal line, and held unless you relax them.

![The Auto Constrain dialog](shots/sketchderived/auto-constrain-dialog.png)

## Auto Constrain

Sketch ribbon > Constraints group. Stores the relations found between the selected curves.

- **Curves to Constrain**: the curves to search.
- **Constraints to Apply**: Coincident, Point on Curve, Horizontal, Vertical, Parallel, Perpendicular, Collinear, Tangent, Equal Radius. **Set All** and **Clear All**.
- **Settings**: **Distance Tolerance** (default 0.1) and **Angle Tolerance** (default 1 degree).

## Relation Finder Settings

Solve group. Sets which relations are found while you edit.

- **Relations to Find**: the same list plus Symmetric about the Sketch Axes, with **Set All** and **Clear All**.
- **Inferred while Sketching**: **Infer Equal Length** and **Infer Equal Radius** let a new curve take another's length or radius.

## Create Persistent Relations

Solve group, off by default. On, relations inferred while drawing are stored.

## Display Persistent Relations

Solve group, on by default. Shows the symbols of persistent relations.
