---
title: Thermal Analysis
command: [temperature, convection, heat-flux, heat-generation, temperature-load]
related: [new-study, solve, results, fixed-constraint]
---

# Thermal Analysis

Finds the steady temperature of a part. Choose **Thermal** as the Analysis Type in [New Study](new-study.md).

Simulation application, Home tab > Loads and Conditions group. Thermal studies only.

A face with no condition is insulated. The study needs at least one Temperature or Convection. Temperatures are in degrees Celsius (Fahrenheit in an inch part); other units follow the part.

![The Temperature dialog](shots/simulation-thermal/temperature-dialog.png)

## How to

1. Choose Thermal in New Study and give the body a material.
2. Make the mesh.
3. Choose Temperature and pick the hot face, then Convection and pick the cooled faces.
4. Choose Solve.

## Model Objects

Temperature, Convection and Heat Flux. **Select Face**: the faces the condition acts on.

## Magnitude

- **Temperature**: holds the faces at that value.
- **Heat Flux**: in W/m2, positive heats the part. Zero is refused.

## Properties

Convection only. **Convection Coefficient** (W/(m2 K), over 0) and **Ambient Temperature**.

## Bodies

Heat Generation only. **Bodies**: All Bodies of the Study, or Select with **Select Body**. Under **Magnitude**, **Heat Generation** in W/m3. Zero is refused.

## Temperature Load

Thermal-structural studies. **Temperature Load** holds bodies at a **Temperature** so they expand. **Bodies**: All Bodies of the Study or Select. Default 100 degrees Celsius.

## Material

Each body needs a material with a thermal conductivity. Library materials have one.

## Results

**Set Result**: Temperature - Nodal, Heat Flux - Nodal (Magnitude, X, Y, Z). **Flux Vectors** draws arrows. Deformation, Undeformed and Animate are unavailable.

The Results node of the navigator gives the temperature range, the largest flux, and the heat each condition brings in, in W. **Balance**, their sum, should be close to 0.

## Tips

- Where two Temperature conditions meet, the shared nodes take the average.
- A body held by no Temperature or Convection is refused.
- No radiation or transient heat. For thermal stresses, use a Thermal-Structural study.
