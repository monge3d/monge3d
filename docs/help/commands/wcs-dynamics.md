---
title: Work Coordinate System
command: [wcs-dynamics, wcs-orient, wcs-origin, rotate-wcs, set-wcs-to-absolute, display-wcs]
related: [dcs, fit, sketch]
---

# Work Coordinate System

The frame (axes XC, YC, ZC) that typed coordinates refer to. Moving it moves nothing already made.

Tools tab > WCS group.

![WCS Dynamics with its handles](shots/wcsdynamics/ball-dragged.png)

## WCS Dynamics

Drag an arrow or type **Distance XC**, **YC** or **ZC** to move; drag a ball or type **Angle XC**, **YC** or **ZC** to turn. **Snap** (1 mm) and **Angle Snap** (45 degrees) round the drag. **Specify Origin** moves the origin to a point.

## WCS Orient

**Type**:

- **Origin, X-Point, Y-Point**: origin, a point on XC, a point toward YC.
- **X-Axis, Y-Axis, Origin**: two vectors, each with Reverse, and the origin.
- **Plane or Planar Face**: **Select Planar Object**, with **Reverse Normal**.
- **CSYS of Object**: **Select CSYS**.
- **Absolute CSYS**.

## WCS Origin

Moves the origin to a point, axes unchanged.

## Rotate WCS

Turns **About** one of its axes by an **Angle**.

## Set WCS to Absolute and Display WCS

**Set WCS to Absolute** resets it. **Display WCS** (W) shows or hides it.
