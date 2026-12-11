---
title: Files
command: [new, open, save, save-as, save-work-part-only, save-all, save-parts, close, close-all, save-and-close, save-all-and-close, close-part, close-all-parts, preferences]
related: [import-step, recover-session, window-layout]
---

# Files

Create, open, save and close parts, assemblies and drawings. Each open part has a tab above the graphics window.

File tab.

![The New dialog on its Model tab](shots/newdialog/model-tab.png)

## New

**New** (Ctrl+N):

- **Model** tab: Model (a part), Assembly and Sheet Metal, with **Units**: Millimeters or Inches.
- **Drawing** tab: A0 to A3 landscape and A4 portrait. A3 is selected first.
- **Properties** and **Preview**: the selected template.
- **Name**: the new file, under **New File Name**.
- **Part to create a drawing of**: the part the sheet shows. **Reference Existing Part** takes an open one.

## Open

**Open** reads a part file. You can also drop it on the window. Assemblies load as Assembly Load Options says.

## Save

- **Save** (Ctrl+S): the displayed part.
- **Save As** (Ctrl+Shift+A): under a new **Name**.
- **Save Work Part Only**: the work part, not the assemblies above it.
- **Save All**: every changed part.
- **Save Parts**: check the changed files to write.

## Close

**Close** closes the displayed part, **Close All** every part. With changes, you choose: **Save and Close**, **Close Without Saving** or **Cancel**.

Under the Close arrow, without asking:

- **Save and Close**: saves the displayed part's changed files, then closes it.
- **Save All and Close**: saves everything, then closes everything.

A part's tab menu also has **Close**, **Close All** and **Close All Others**.

## Preferences

Kept in the browser.

- **User Interface**: **Language** (Automatic, English or Français) and **Theme**: Dark, Light, Prussian Blue or Drafting Paper.
- **Mouse** > **Zoom In**: Wheel Away from You or Wheel Toward You. **Ctrl+double-click fits the view**.
- **Assemblies**: **Emphasize Work Part** and **Display As Entire Part**.
- **Resource Bar**: the docking side.
- **Names / Borders**: **Show Model View Names**.
- **Dialogs** > **Dialog Places** > **Reset**: dialogs open again at the top left of the graphics window.
- **3D Mouse (SpaceMouse)**: sensitivity, pan, zoom, rotation, dominant axis and rotation center.

## Tips

- Unsaved work comes back after a crash: see [Recover Session](recover-session.md).
