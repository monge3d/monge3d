---
title: New Component and Component Edits
command: [new-component, new-parent, make-unique, replace-component, edit-criteria, deform-component, component-properties, pack]
related: [add-component, make-work-part, part-families]
---

# New Component and Component Edits

Create components, change the part a component uses, and set its properties.

Assemblies tab > Component group (New Component, New Parent) and its More menu (Replace Component, Make Unique). The others are in a component's menu.

![The New Component dialog](shots/assemblynew/new-component-dialog.png)

## New Component

Adds a new empty part to the assembly, to design in place.

- **Name**: the new part file.
- **Object**: optional. Selected bodies of the work part move into it.
- **Component Name**: the file name by default.
- **Settings** > **Component Origin**: WCS or Absolute.
- **Delete Original Objects**: when bodies were selected.

## New Parent

Makes a new assembly holding the displayed one. **Name**: its file.

## Replace Component

- **Components To Replace**.
- **Replacement Part**: from **Loaded Parts** or a **Part File**.
- **Settings** > **Maintain Relationships**: keeps constraints where it can.
- **Replace All Occurrences in Assembly**.
- **Component Name**: Maintain, or As Specified with a **Name**.
- **Reference Set**: Maintain, Model, Entire Part or Empty.

**Edit Criteria**, on a part family member, opens Replace Component to pick another member.

## Make Unique

Gives the selected components their own copy of the part. **Name Unique Parts** names each copy.

## Deform Component

Opens the **Deform** tab of Component Properties: expression values for this component only, such as a spring at two lengths.

## Component Properties

Tabs **General**, **Assembly**, **Parameters**, **Deform**, **Part File**, **Attributes** and **Weight**.

- General: **Component Name**, **Reference Only**, **Non-Sectioned**, **Color Override**, **Translucency**.
- Parameters: suppression.
- Weight: mass, volume, area and centroid.

## Pack

**Pack** shows identical components as one line with a count. **Unpack** lists them again.
