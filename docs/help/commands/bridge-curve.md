---
title: Bridge Curve
command: [bridge-curve]
related: [arc-circle, spline, swept]
---

# Bridge Curve

Joins a point on one curve to a point on another with a smooth curve.

Curve tab > Derived Curve group.

![The Bridge Curve dialog and its preview](shots/bridgecurve/bridge-preview.png)

## Start Object and End Object

**Select Curve** in each takes the curve or chain to start from and to end on.

## Connectivity

**Specify Constraint** switches between the **Start** and the **End**.

- **Continuity**: **G0 (Position)**, **G1 (Tangent)** (default) or **G2 (Curvature)**.
- **Position**: **% Arc Length**, **Arc Length** or **Parameter** from the curve's start. Opens at 100% on the start object and 0% on the end object.
- **Reverse Direction** leaves or enters the curve the other way.

## Shape Control

**Method**: **Tangent Magnitude**. **Start** and **End** (1 by default): larger gives a fuller curve.
