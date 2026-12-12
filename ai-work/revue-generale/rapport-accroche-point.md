# Hole at the centre of a gear: the snap took every point of the sketch

## Seen

Sketch, Gear (18 teeth about the origin), Finish, Extrude, Hole, pointer near the centre. Reproduced
by `ui/dev/scenarios/holegearcentre.js` before the fix: under the pointer `sketch:1:point:10` (the
gear's centre point), and the preselection drew every pole of every tooth flank (highlight bounds
-19.5..20 on both axes, capture `02-hole-hover-centre` of the first run). A click would have stored
the rule All Points of Sketch, not one point.

## Cause

Two faults together, both in the interface:

1. The Position step of Hole starts on the Point Rule All Points of Sketch. `byRule` turned any sketch
   point picked, including one the rule does not take (the centre of the gear's arcs), into that rule
   for its whole sketch. The snap goes through the same `interpret`, so the snap point under the
   cursor became the rule: preview and click both.
2. `rules.freePoints` (what the interface shows and counts for that rule) did not count the defining
   points of a spline as used, while the engine's `freePoints` does. A gear's flanks are splines by
   poles, so the interface showed every pole as a point of the rule: "all the points of the gear".

Not: a far vertex preferred over the origin; the snap found the centre.

## Fix

- `freePoints` counts a spline's `points` as used, as the engine does.
- `seedsSketchPoints`: under All Points of Sketch (or Points of Feature on a sketch), only a point the
  rule takes stands for them all; any other sketch point is taken alone. A free point still takes
  every free point (the `intent` scenario keeps its two holes from one pick).
- Unit test in `ui/src/sketch/gear.test.ts` on a real 18 tooth gear: no pole free, three free points,
  the centre and a pole taken alone, a free point taking the rule.
- Scenario `holegearcentre`: the hover previews the centre alone (highlight bounds at 0), one click
  gives `Specify Point (1)` and `1 hole`, OK drills a bore of 8 through the 10 of the gear.

## Left

- The gear puts a free point on each of its base, tip and root circles (`pointOnCircle` helpers, not
  construction): All Points of Sketch picked on one of them drills three holes there. They should
  probably be construction points; not changed here (gear data, engine side too).
- No decision written: the rule's meaning is unchanged, only its seed is narrowed.
