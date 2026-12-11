---
title: Sketch
command: [sketch, create-sketch, finish-sketch, orient-to-sketch, exit-sketch, sketch-delete]
related: [extrude, revolve, hole]
---

# Sketch

2D curves on a plane, used as sections by Extrude and Revolve and as points by Hole. Fully constrained curves turn black, or white in the dark theme.

Home tab > Direct Sketch group > **Sketch**. After OK, the sketch ribbon replaces the tabs and holds curves, constraints and dimensions.

![Create Sketch dialog](shots/feedback/create-sketch-options.png)

## Sketch Plane

**Select Planar Face or Plane**: a planar face or datum plane. **Reverse Plane Normal** flips it.

## Sketch Orientation

**Reference**: Horizontal or Vertical. **Select Reference** (optional): an edge, axis, face or plane. **Reverse Reference Direction** then flips it.

## Sketch Origin

**Origin Method**:

- **Inferred from Selection**: the face corner nearest the pick, or the part origin.
- **Work Part Origin**.
- **Specify Point**: a vertex, end, midpoint or center of an edge, or a point.

## Drawing in the sketch

Choose a curve command and click its points. Keys: `Z` Profile, `R` Rectangle, `L` Line. Escape ends a command.

![A rectangle drawn in a sketch](shots/firstpart/rectangle-drawn.png)

## Leaving the sketch

Sketch group:

- **Finish Sketch** (Ctrl+Q): keeps the sketch.
- **Exit Sketch**: discards the changes, after confirming.
- **Orient to Sketch** (Shift+F8): views the sketch plane square on.

**Delete** (Ctrl+D), Constraints group, deletes the selection.

## Tips

- **Sketch Section** in Extrude and Hole opens Create Sketch and brings you back.
- A sketch added while editing a feature goes just before it in the history.
- See [Extrude](extrude.md) to turn a sketch into a solid.
