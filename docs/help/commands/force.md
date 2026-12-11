---
title: Loads
command: [force, pressure, torque, bearing, gravity]
related: [fixed-constraint, new-study, solve]
---

# Loads

Force, Pressure, Torque and Bearing act on faces. Gravity acts on every body of the study.

Simulation application, Home tab > Loads and Conditions group.

Units follow the part: N, MPa and N·mm in a millimetre part; lbf, psi and lbf·in in an inch part. A value typed with its unit, such as `1 kN` or `5 bar`, is converted.

![The Force dialog](shots/simulation/force-dialog.png)

## How to

1. Choose Force and pick the face the load pushes on.
2. Type 1000 and choose a direction.
3. Press OK. The load is drawn as arrows over the face.

## Model Objects

**Select Face**: the faces the load acts on.

## Force

- **Type**: Magnitude and Direction, Normal or Components.
- Magnitude and Direction: **Force** (1000 N by default), **Specify Vector** (-ZC by default) and **Reverse Direction**.
- Normal: **Force** along the face normal.
- Components: **X Component**, **Y Component** and **Z Component**.

The force is spread evenly over the faces. Zero is refused.

## Magnitude

Pressure and Torque.

- **Pressure**: pushes along the face normals.
- **Torque**: turns coaxial cylindrical faces about their axis, right hand rule.

Zero is refused.

## Bearing

Pick coaxial cylindrical faces, then give **Force** and a direction across their axis (**Specify Vector**, -ZC by default). The force presses the half of the faces it points at, as P cos(theta) along their normal (**Distribution**: Sinusoidal, over 180°). Along the axis, it is refused. The force must be above zero: use **Reverse Direction** to push the other way.

## Acceleration

Gravity.

- **Type**: Magnitude and Direction, or Components.
- Magnitude and Direction: **Acceleration** (standard gravity by default), **Direction** (-ZC by default) and **Reverse Direction**.
- Components: **X Component**, **Y Component** and **Z Component**.

## Tips

- Double-click a load in the navigator to edit it.
- Suppress, in the menu of a load or constraint, leaves it out of the solve; Unsuppress brings it back.
- Changing a load or constraint after solving makes the results out of date.
