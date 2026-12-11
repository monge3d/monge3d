---
title: Add Component
command: add-component
related: [assembly-constraints, measure]
---

# Add Component

Places a part in the displayed assembly: a part open in the session, a part file, or a new empty part.

Assemblies tab > Component group. Create the assembly first with File > **New**, template **Assembly**.

**OK** adds and closes. **Apply** adds and keeps the dialog open. One Apply is one undo step.

![Adding the casing to an assembly](shots/assembly/add-component-casing.png)

## Part to Place

**Source**:

- **Loaded Parts**: pick in the list of parts open in the session. Ctrl and Shift pick several. **Part File** > **Open…** loads `.mprt` files into the list.
- **New Part**: type its **Part Name**.

**Count** repeats each part, 1 by default, at most 100. The copies line up along +X.

## Location

**Assembly Location**:

- **Snap**: click a point. Without a click, the component goes to the absolute origin.
- **Absolute - Work Part**: at the origin of the work part.
- **Absolute - Displayed Part**: at the origin of the displayed part.
- **WCS**: at the WCS.

With Snap, the **Cycle Orientation** buttons turn the component:

- **Reverse Z Direction**
- **Rotate 90 Degrees from X to Y**
- **Reset to Snapped Orientation**
- **Align to WCS**

![Placed by snapping, with the Z direction reversed](shots/assemblynew/add-snap-reversed.png)

## Placement

**Placement**, applied on OK:

- **Location Only** (default): the component stays where Location puts it. The first component of an assembly is offered a Fix constraint.
- **Move**: opens [Move Component](move-component.md) on the added components.
- **Constrain**: opens [Assembly Constraints](assembly-constraints.md), its first object to pick on the added components.

## Settings

- **Reference Set**: **Model** (default), **Entire Part**, **Empty**, or a reference set of the part.
- **Component Name**: editable when one part is added once. Otherwise each takes its part's name.

## Tips

- Position the component with [Assembly Constraints](assembly-constraints.md).
- A part file dropped on the Assembly Navigator is loaded and listed here.
