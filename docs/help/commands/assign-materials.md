---
title: Materials
command: [assign-materials, manage-materials, visual-material]
related: [measure-body, new-study, lights]
---

# Materials

A material gives a body its density, for the mass, and its properties for simulation. A visual material only sets how it looks in Studio.

Tools tab > Materials group. Visual Material: Render tab.

![Assign Materials with the library list](shots/materials/assign-library.png)

## Assign Materials

- **Type**: Select Body(s), Body(s) Without Assigned Material, All Bodies in Work Part, or Part Default Material.
- **Material List**: Library Materials or Local Materials, with **Category** and **Search**.
- **Materials**: click one; OK assigns it.
- **Remove Material** takes the material off the bodies listed.

## Manage Materials

**Create Material** makes a local material. **Edit**, **Copy**, **Delete** and **Inspect** act on the selected one. Library materials can only be inspected. Deleting a material in use asks first; its bodies go back to the part default material, or to none.

The Isotropic Material dialog:

- **Name**, **Category** and **Color**.
- **Properties**: Mass Density (RHO), Young's Modulus (E), Poisson's Ratio (NU), Yield Strength, Ultimate Tensile Strength, Thermal Expansion (A), Thermal Conductivity (K).

## Visual Material

- **Type Filter**: Component (in an assembly), Solid Body or Face.
- **Material Palette**: System Materials or Materials in Part.
- **Parameters**: **Name**, **Color**, **Roughness**, **Metallic Weight**, **Transparency**, **IOR** (index of refraction, 1 to 3, shown when Transparency is above 0), **Clearcoat Weight** and **Texture**.
