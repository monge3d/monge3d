---
title: Edge Blend
command: edge-blend
related: [chamfer, hole, extrude]
---

# Edge Blend

Rounds edges with a circular or conic blend, tangent (G1) to the faces on each side. Each set of edges has its own radius, and a circular blend can vary its radius along an edge.

Home tab > Feature group. Needs a solid body.

![Edge Blend with two sets](shots/detail/edge-blend-two-sets.png)

## Edge

**Shape**: Circular or Conic.

A conic blend touches the faces where a circular blend of the **Boundary Radius** would. **Conic Method**: **Boundary and Rho**, **Boundary and Center**, or **Center and Rho**.

- **Rho**, between 0 and 1: small is flat, near 1 hugs the corner, 0.5 is a parabola.
- **Center Radius**: the circular blend whose middle the conic passes through. Equal to the Boundary Radius, it gives a circle.

A conic blend runs only along straight edges between planes or circles about an axis, ends on planar faces or another conic blend, and takes no variable radius.

**Select Edge** picks the edges of the current set. Shift+click deselects. The Tangent Curves rule takes the whole tangent chain.

**Radius 1**, **Radius 2**...: the radius of the current set, greater than 0, 3 mm by default.

**Add New Set** starts another set once the current one has edges. With two or more sets, a **List** shows each with its radius and edge count. Click a set to edit it, or remove it.

All edges of one Edge Blend must be on one body.

## Overflow

A blend wider than a face beside it rolls onto that face's far edge when the edge is straight between planar faces with square end faces. Overlapping blends, such as both edges of a narrow slot, trim each other. Other blends wider than a face are refused.

## Variable Radius

**Specify New Location** picks a point on an edge of the set. Give each point a **V Radius 1**, **V Radius 2**... and a **% Arc Length 1**, **% Arc Length 2**... along its edge.

## Preview

**Preview** shows the blend. **Show Result** applies it without closing the dialog.
