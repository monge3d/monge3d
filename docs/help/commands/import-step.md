---
title: Import and Export
command: [import-step, import-iges, import-stl, export-step, export-iges, export-3mf, export-assembly]
related: [new, stl-export, export-pdf]
---

# Import and Export

Reads STEP, IGES and STL. Writes STEP, IGES, 3MF and STL.

File tab. Exports are under **Export**. You can also drop a STEP or IGES file on the window.

![A STEP file imported as a body](shots/openstep/open-step.png)

## Import STEP

**Import STEP**: a .step or .stp file. Each solid becomes a body without history.

- **Import To**: Work Part or New Part. Asked only when the part already holds something.
- Into the work part, an assembly is flattened into bodies. Into an empty part or a New Part, an assembly opens as an assembly of new parts.

## Import IGES

**Import IGES**: a .igs or .iges file, with colours. Same dialog as Import STEP. Closed shells become solids; open sheets are left out.

## Import STL

**Import STL**: triangles as a facet body.

- **File Name** and **Units**: Millimeters, Inches or Meters.
- **Convert to Solid when Closed**: a closed mesh becomes a solid body.
- **Feature Angle**: 30 degrees by default, when not converted to a solid.
- **Import To**, as for Import STEP.

## Export STEP

- **File Name**.
- **Export To** > **Objects to Export**: every solid body, every component, or the objects you select.
- **Options** > **Export As**: AP214 or AP242. AP242 by default when the part has PMI.
- **Include PMI**: AP242 only, when the part has PMI or is an assembly.

## Export IGES

**Export IGES**: the solid bodies to an .igs file. **File Name** and **Objects to Export** only.

## Export 3MF

**3MF Export**: the bodies with names and colours, for 3D printing. **Chordal Tolerance** (0.08 mm), **Angular Tolerance** (30 degrees), **Units**: Millimeters, Inches or Meters.

## Export Assembly

**Export Assembly**: copies the displayed assembly and all its parts, library members included, into one folder that opens anywhere.

## Tips

- For STL export, see [STL Export](stl-export.md). For a drawing sheet, see [Export PDF, DXF and SVG](export-pdf.md).
