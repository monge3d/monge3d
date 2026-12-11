---
title: Ignore Relation
command: ignore-relation
related: [geometric-constraints, solve, sketch]
---

# Ignore Relation

Stops the sketch from finding a relation the geometry happens to satisfy, such as two lines being parallel.

Sketch ribbon > Solve group.

![A found relation ignored](shots/sketchrelax/ignored-relation.png)

## Ignoring

1. Select the curves.
2. Choose Ignore Relation. It stays on until Escape or another tool.
3. Click the symbol of a found relation.

Or choose **Ignore Relation** in the menu of a found relation, in the graphics window or the Sketch Navigator.

## Seeing and deleting

With the curves selected, an ignored relation shows its symbol followed by `*`. Choose **Delete** on it to find it again. The Sketch Navigator lists it with the status Ignored.

## Effects

- Auto Constrain does not create it.
- A line no longer collinear gets its own Horizontal or Vertical.
- Deleting a curve deletes its ignored relations.
