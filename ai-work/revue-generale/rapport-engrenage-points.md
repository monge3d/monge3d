# Gear helper points are construction points

- `placeGear` (ui/src/sketch/gear.ts) now makes the helper point on each non-pitch circle (bore or rim, base, tip, root) a construction point.
- `freePoints` (ui/src/app/rules.ts) did not count spline `points` as used, unlike the engine's `freePoints`; every spline joint and pole of a gear was a free point. Both now agree.
- Test: gear.test.ts, a gear with a bore yields four construction helpers and no free point.
- No scenario `holegearcentre` exists; `sketchgear` captured and checked (gear placed, circles dashed).
- Gates: lint --changed ok, full test GREEN (engine 1720, ui 3262), capture sketchgear ok.
