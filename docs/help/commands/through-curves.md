---
title: Through Curves
command: through-curves
related: [extrude, revolve, sketch]
---

# Through Curves

Makes a surface or solid through a series of sections.

Surface tab > Surface group.

![The Through Curves dialog](shots/surfacesections/through-curves-dialog.png)

## Sections

Pick the curves of each section, then start the next. The list shows them in order.

- **Specify Origin Curve (Section 1, 2...)** (optional, closed sections): the section starts at the picked curve. Later sections without one start at the corner nearest the previous start.
- A point may replace the first or the last section.

## Continuity

Shown when the end sections are free. Continuity at the first and last section.

## Alignment

How sections are matched along the surface.

## Output Surface Options

- **Patch Type**: Multiple, Single or Match String.
- **Closed in V**: joins the last section to the first.
- **Ruled**: straight between sections.
- **Normal to End Sections**: not with Ruled.
- **Construction**: Normal, Spline Points or Simple (fewest spans).
- **Section Template** (Simple): the chosen section sets the spans. A smooth template may pull other sections beyond the G0 tolerance; on a solid, the end sections always stay within it.

## Boolean

Joins a solid result with an existing body.

## Settings

- **Body Type**: Solid or Sheet.
- **Split Output along Boundary Curves**: one face per span; the shape is unchanged.
- **Rebuild**: None, Degree and Tolerance (with **Degree**), or Auto Fit.
- **Maximum Degree** (1 to 9) and **Maximum Segments** (1 to 200), for Auto Fit: lowest degree that fits the G0 tolerance. Refused if none fits.
- **G0 (Position)** and **G1 (Tangent)**: the tolerances.

## Preview

**Preview** shows the result. **Show Result** applies it without closing the dialog.
