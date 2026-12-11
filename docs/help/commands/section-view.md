---
title: Section View
command: section-view
related: [base-view, projected-view, quick-dimension]
---

# Section View

Cuts the part along a section line drawn on a parent view and shows the hatched cut, aligned with the line.

In a drawing: Home tab > View group. Needs a base view. Choose it on an existing section view to edit it.

![A section view being placed](shots/drawingsection/section-placing.png)

## How to

1. Place a front view with [Base View](base-view.md).
2. Choose Section View and click the front view.
3. Keep Simple and click the point the cut passes through.
4. Move to the side and click to place the view.

## Section Line

**Definition**: Dynamic. **Method**:

| Method | Cut |
|---|---|
| Simple | Straight, through one point. |
| Stepped | With steps, through several points. |
| Half | One half only. **Sectioned Half**: Left or Lower, or Right or Upper. |
| Revolved | Two legs about a rotation point, laid flat. |
| Point to Point | Through the points you pick. |

## Hinge Line

**Orientation**: Inferred from the cursor. **Reverse Cut Direction** looks from the other side.

## Section Line Segments

**Specify Location** picks the points on the parent view. **Remove Last Point** takes back the last one. When you edit a Simple or Stepped view, **Segments**: Move, Add Segment or Delete Segment, with the handles of the line.

## Parent View

**Select View**: click the parent view on the sheet.

## View Origin

Pick the Cut Point, Cut Points (stepped), Bend Point (half) or Rotation Point (revolved), then place the view. An edited view keeps its place.

## Tips

- An error under the groups says why a cut fails, for example when it misses the part.
- Dimension it like any view, with [Dimensions](quick-dimension.md).
