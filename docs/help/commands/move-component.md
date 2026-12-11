---
title: Move Component
command: [move-component, move, spacemouse-move]
related: [assembly-constraints, explode, add-component]
---

# Move Component

Moves or turns components without constraining them. Assembly constraints limit the move.

Assemblies tab > Component Position group. Also **Move** in a component's menu.

![Move Component with its handles](shots/assembly/move-dynamic-handles.png)

## How to

1. Choose Move Component and select a component.
2. Set Motion to Distance, pick the X axis and type 30.
3. Press Apply to see the move, or OK to finish.

## Components to Move

**Select Components**: in the graphics window or the Assembly Navigator.

## Transform

**Motion**:

| Motion | Fields |
|---|---|
| Dynamic | Drag a handle. **Move Handles Only** moves the handles alone, to set the pivot. |
| Distance | **Specify Vector** and **Distance**. |
| Angle | A vector, **Axis Point** (component origin by default) and **Angle** in degrees. |
| Point to Point | **From** and **To** points. |
| Rotate by Three Points | **Pivot Point**, **Start Point**, **End Point** and a vector. |
| Align Axis to Vector | **From Vector**, **To Vector**, optional **Pivot Point**. |
| CSYS to CSYS | **From CSYS** (the component's by default) and **To CSYS**. |
| Delta XYZ | **Reference** (Absolute - Displayed Part or WCS - Displayed Part) and **XC**, **YC**, **ZC**. |

## Copy

**Mode**: No Copy or Copy. **Number of Copies** sets how many new instances.

## Collision Detection

**Collision Action**: None, Highlight Collisions or Stop Before Collision. Checked on Apply, OK and while dragging. Not shown with Copy.

## SpaceMouse Move

A check box under Transform, shown only with a SpaceMouse connected. The cap moves the selected component instead of the view. Esc gives the cap back to the view.

## Tips

- With an explosion shown, the dialog is Edit Explosion and offers Dynamic, Distance, Angle and Delta XYZ only. See [Explode](explode.md).
