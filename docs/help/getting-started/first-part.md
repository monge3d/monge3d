---
title: Your first part
related: [sketch, extrude, hole, edge-blend, chamfer]
---

# Your first part

Sketch a rectangle, extrude it, drill a hole, blend an edge and save.

## 1. Start a sketch

In the Home tab, press **Sketch**, click a datum plane such as XY, and press **OK**. **Finish Sketch** replaces Sketch. See [Sketch](../commands/sketch.md).

## 2. Draw a rectangle

Press **Rectangle**, click one corner, then the opposite one. Press Esc.

![A rectangle drawn in the sketch](shots/firstpart/rectangle-drawn.png)

## 3. Finish the sketch

Press **Finish Sketch** (Ctrl+Q). The Part Navigator lists Sketch (1).

![The sketch after leaving it](shots/firstpart/sketch-left.png)

## 4. Extrude

Press **Extrude** and click a curve of the rectangle. Set the limits and press **OK**. See [Extrude](../commands/extrude.md).

![The section picked](shots/firstpart/section-picked.png)

![The extruded solid](shots/firstpart/extruded.png)

## 5. Add a hole

1. Sketch a point on the top face: **Sketch**, click the face, **OK**, **Point**, **Finish Sketch**.
2. Select the point and press **Hole**.
3. Choose the type, the size and the depth, and press **OK**.

See [Hole](../commands/hole.md).

![A new sketch on the top face](shots/firstpart/a-new-sketch.png)

## 6. Round an edge

Press **Edge Blend**, click an edge, type a **Radius** such as 5 and press **OK**. See [Edge Blend](../commands/edge-blend.md). For a flat bevel instead of a blend, use [Chamfer](../commands/chamfer.md).

## 7. Save

File tab > **Save** (Ctrl+S). The part is saved as a `.mprt` file.

## If you change your mind

Double-click Sketch (1) in the Part Navigator to edit it. The solid follows when you finish the sketch.

![Editing the first sketch again](shots/firstpart/editing-the-sketch-again.png)
