---
title: Export PDF, DXF, SVG and Images
command: [export-pdf, export-dxf, export-svg, export-image, high-resolution-image]
related: [import-step, base-view, ray-traced-studio]
---

# Export PDF, DXF, SVG and Images

Write a drawing sheet or the graphics window to a file.

![The Export Image dialog](shots/exportimage/image-dialog.png)

## Drawing sheet

In a drawing, File > Export > **Drawing Sheet** writes the displayed sheet as **PDF**, **AutoCAD DXF** or **SVG**. It needs a drawing (File > New, Drawing tab).

## Export Image

File > Export > **Image** saves the graphics window as a picture.

- **Export To**: **File Name** and **File Type**, PNG or JPEG.
- **Options**: **Image Size** (Graphics Window, 2 x Window, 4 x Window or a Custom Width, 1920 px by default), **Background** (Current, White, or Transparent for a PNG), **Smooth Edges**, **Include Datums and Coordinate Systems**.

## High Resolution Image

Render tab > Image group. Renders the Studio scene larger than the window.

- **Export To**: **File Name** and **Format**, PNG or JPEG.
- **Image**: **Rendering** (Current Style or Ray Traced Studio), **Image Size** (Graphics Window, 2 x Window, 4 x Window, or Width and Height), then **Background**, **Smooth Edges** and **Include Datums and Coordinate Systems** as in Export Image.
- With Width and Height: **Units** (Pixels, Millimeters or Inches), **Sheet Size** (A4 to A0, ANSI A to D) and **Dots per Inch** (72, 150 or 400).

With **Rendering** on Ray Traced Studio, the image is path traced, **Quality** sets the samples, and the dialog counts them. **Smooth Edges** and **Include Datums and Coordinate Systems** are then hidden.
