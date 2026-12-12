# Picking a datum plane by its outline

Report: a plane of DCS (0) was taken for a sketch only by clicking inside it, not on its outline.

## Before
- The outline of a coordinate system's plane counted as thin (designated from anywhere in the 9 px pick
  window) only where drawing it in front changed the pixel. Over a face it did; over the empty background
  the plane had already been drawn there in the first pass, so it never did.
- Measured with the new `dcsplaneoutline` scenario on an empty part in Create Sketch, default view:
  69 positions on or within 3 px of the outer sides and corners of the three planes, 26 designated
  nothing, including the outer corner of each plane.
- Datum planes of the part had no outline in the pick window at all: seen edge-on, nothing to pick.
- Axes the step refuses (Create Sketch takes no axis) still owned their pixels, hiding an edge-on plane.

## Now
- `picking.ts`: bit 31 of a pick code marks outline pixels; `resolvePick` treats them as thin, as edges;
  `pickCandidates` lists a plane once (outline and inside share the masked code). The `beforeFront`
  comparison and `borderPixels` are gone.
- `ViewportScene.ts`: outlines of coordinate system planes and of datum plane features carry the bit;
  axis grips the filter refuses are hidden while the pick window is drawn; QuickPick adds the planes of
  coordinate systems whose outline passes within the window, measured on screen (`systemOutlinesAt`),
  since coincident outlines keep one pixel owner (edge-on XY of DCS (0) in the front view lies on the
  side of XZ).
- The inside is unchanged (decision 243). Docs: new `## NNN.` entry in docs/DECISIONS.md.

## Checks
- Unit tests in `picking.test.ts`: outline beats the face under the cursor, edge-on line designated
  from the window, filter, outline and axis nearest wins, candidate listed once, code round trip.
- `dcsplaneoutline`: trimetric (every outline sample designates a plane, exact corner its own),
  Top/Right/Front with each plane facing (all 23 samples per plane strict, inside included), Pick List
  offering the edge-on XY plane with XZ and taking it, a datum plane edge-on picked 0 and 3 px off its line.
- Captures passed: dcsplaneoutline, bridgecurve, curvesection, sketchpicking, csyspieces,
  csysperspective, componentdatums. Lint --changed green; full test green (engine 1720, ui 3264).
- the Windows bench was unreachable (exit 5); runs went to the local benches (local, localui).

## Not done
- Two datum planes of the part whose outlines coincide are told apart in QuickPick only where their
  insides differ (the screen-space test covers coordinate systems only).
