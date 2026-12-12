# Drawn vector of a dialog (decision 680)

Reported: an edge picked as an inferred vector (Move Face, a simulation load) only lit the edge.

## Done
- `syncHandles` (ui/src/app/controller.ts) now adds, after each dialog's own handles, a gold conehead
  arrow per resolved Specify Vector row (`vectorArrows`, ids 71-79). The reference is the one the
  feature gets (`Getter.axis`), evaluated by the engine without its reverse (`engineAxisOf`, cached),
  so Reverse Direction turns the arrow at once.
- Placement: middle of the picked edge, centre of the picked face, else the first face of the dialog
  (the loaded face of a Force on -ZC), else the engine's point of the axis.
- No double drawing: `drawnAlong` skips the arrow when a handle of the dialog already stands at the
  same point along the same line (Move Face's Distance handle on the inferred face, Extrude limits).
- Double-click reverses through `handleReverse` when the row has its `<id>.reverse` toggle; hover
  status reads "Vector: double-click to reverse it". The arrow cannot be dragged.
- `data-handle-arrows` on the viewport gives each manipulator arrow's place and direction.
- Unit tests: `vectorPlacement` (edge middle, reversed, fallback, degenerate) and `drawnAlong` in
  ui/src/viewport/handles.test.ts. Scenario `vectorarrow` (Move Face edge, reverse by double-click,
  Force -ZC on its face, Force along an edge reversed, arrows gone on Cancel); images looked at.

## Commands covered
Every dialog with a `vector` row: Move Face, Move Object, Extrude (picked vector), Revolve axis, Hole
Along Vector, Draft, Datum Axis/Plane/CSYS, Block, Scale Body, Line, Helix, Project Curve, Swept,
Through Curves, Law Extension, Patch, Patch Openings, Thread, Trim Sheet, Orient WCS; simulation
Force, Bearing, Enforced Displacement. Pressure has no vector row (normal to the face).

## Left
- Assembly dialogs (Move Component) keep their own handles, no vector arrow.
- No drag of the arrow to orient the vector.
- Hover status texts of handles are English only, as the existing ones.
