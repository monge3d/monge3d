---
title: Monge3D help
command: [help, shortcut-keys]
related: [sketch, extrude, add-component]
---

# Monge3D help

Press **F1** for the page of the dialog you are in, at the group you are working in, or of the button under the pointer. The **?** of a dialog's title bar does the same. The field at the top searches every page.

**Shortcut Keys**, in the Help group of the Tools tab, lists every command that has a key; type a word to filter the list.

![The help beside the Edge Blend dialog](shots/help/edge-blend-at-group.png)

## Getting started

- [Your first part](getting-started/first-part.md): sketch a rectangle, extrude it, drill a hole, round an edge and save.
- [Your first assembly](getting-started/first-assembly.md): place parts in an assembly and constrain them.

## Files and applications

- [New, Open, Save and Close](commands/new.md): new parts, assemblies and drawings, saving, closing, Preferences.
- [Import and Export](commands/import-step.md): STEP and STL in, STEP, IGES and whole assemblies out.
- [Export PDF, DXF, SVG and Images](commands/export-pdf.md): a drawing sheet as a document, the window as a picture, High Resolution Image.
- [STL Export](commands/stl-export.md): triangles of a part or an assembly, in one file or one per component.
- [Recover Session](commands/recover-session.md): reopen the unsaved work of the previous start.
- [Applications](commands/modeling.md): Modeling, Drafting, Assemblies and Simulation.
- [Undo, Redo and Repeat Command](commands/undo.md): the Quick Access commands.

## Sketch

- [Sketch](commands/sketch.md): Create Sketch, drawing in the sketch, Finish Sketch.
- Curves: [Line and Profile](commands/line.md), [Arc](commands/arc.md), [Circle](commands/circle.md), [Rectangle](commands/rectangle.md), [Polygon](commands/polygon.md), [Ellipse](commands/ellipse.md), [Studio Spline](commands/studio-spline.md), [Gear](commands/gear.md), [Point](commands/point.md).
- Edit curves: [Fillet](commands/fillet.md), [Sketch Chamfer](commands/sketch-chamfer.md), [Quick Trim, Quick Extend, Make Corner](commands/quick-trim.md), [Offset Curve](commands/offset-curve.md), [Mirror Curve](commands/mirror-curve.md), [Pattern Curve](commands/pattern-curve.md), [Derived Lines](commands/derived-lines.md).
- Include: [Intersection Curve and Intersection Point](commands/intersection-curve.md).
- Constraints: [Dimensions](commands/quick-dimension.md), [Geometric Constraints](commands/geometric-constraints.md), [Auto Constrain and relations found](commands/auto-constrain.md), [Convert To/From Reference and Show/Remove Constraints](commands/convert-to-from-reference.md), [Ignore Relation](commands/ignore-relation.md).
- Solve: [Relax, Mechanism Mode and Animate Dimension](commands/relax-dimensions.md).
- [Snap Point](commands/snap-point.md): the points the cursor sticks to, in a sketch and in the model.

## Features

| Command | What it makes |
|---|---|
| [Extrude](commands/extrude.md) | A solid or a sheet swept from a section along a direction. |
| [Revolve](commands/revolve.md) | A solid or a sheet turned from a section about an axis. |
| [Hole](commands/hole.md) | Simple, counterbored, countersunk or tapered holes at the points of a sketch. |
| [Block, Cylinder, Cone, Sphere](commands/block.md) | A box, a round bar, a cone or a ball in one step, without a sketch. |
| [Boss, Pocket, Pad, Slot, Groove](commands/boss.md) | Standard shapes added to or cut from a face without a sketch. |
| [Rib](commands/rib.md) | A thin wall or gusset from curves of one plane. |
| [Edge Blend](commands/edge-blend.md) | Rounded edges of a constant or variable radius. |
| [Face Blend](commands/face-blend.md) | A rounded face rolled between two sets of faces. |
| [Chamfer](commands/chamfer.md) | Bevelled edges. |
| [Thread](commands/thread.md) | Symbolic or detailed screw threads on cylindrical faces. |
| [Shell](commands/shell.md) | A hollow body of a given wall thickness. |
| [Draft](commands/draft.md) | Faces leaned by an angle for molding. |
| [Pattern Feature](commands/pattern-feature.md) | Features repeated along directions, about an axis, to points or along a path. |
| [Mirror Feature](commands/mirror-feature.md) | Features rebuilt on the other side of a plane. |
| [Mirror Geometry, Pattern Geometry](commands/mirror-geometry.md) | Whole bodies copied through a plane or repeated. |
| [Move Object, Scale Body](commands/move-object.md) | Bodies moved, copied or scaled. |
| [Unite, Subtract, Intersect](commands/unite.md) | Bodies combined. |
| [Trim Body, Split Body](commands/trim-body.md) | A body cut by a face, a plane or a swept section. |
| [Delete Body](commands/delete-body.md) | Helper bodies taken out of the part, the history kept. |
| [Datum Plane](commands/datum-plane.md) | A reference plane. |
| [Datum Axis](commands/datum-axis.md) | A reference axis. |
| [DCS](commands/dcs.md) | A datum coordinate system. |

- [Editing features](commands/edit-parameters.md): Edit Parameters, Edit with Rollback, Suppress, Reorder, Make Current Feature, Select Whole Branch, Feature Group, Break Link.
- [Delete, Rename, Copy, Cut, Paste, Information](commands/delete.md): what the right-click menus of features, bodies and components do.

## Direct modeling

- [Move Face](commands/move-face.md): move or turn faces of a solid, its neighbours following.
- [Delete Face](commands/delete-face.md): remove holes, blends and bosses and heal the body.
- [Offset Region](commands/offset-region.md): faces moved along their normals by a distance.
- [Replace Face](commands/replace-face.md): faces made flush with a plane or another face.
- [Resize Blend, Resize Hole](commands/resize-blend.md): change the radius of a blend or the sizes and form of a hole.
- [Pattern Face](commands/pattern-face.md): a pocket, hole or boss copied as faces to other places on the body.
- [Mirror Face](commands/mirror-face.md): a pocket, hole or boss reflected as faces in a plane onto the body.

## Curves and surfaces

- Curves: [Arc/Circle](commands/arc-circle.md), [Helix](commands/helix.md), [Spline](commands/spline.md), [Project Curve and Composite Curve](commands/project-curve.md), [Bridge Curve](commands/bridge-curve.md).
- [Through Curves](commands/through-curves.md): a surface or solid through sections.
- [Ruled](commands/ruled.md): a surface or solid of straight lines between two section strings.
- [Through Curve Mesh](commands/through-curve-mesh.md): a sheet through a network of primary and cross curves.
- [Swept, Sweep along Guide and Tube](commands/swept.md): sections moved along guides, a section along a path, a tube.
- [Bounded Plane, Fill Surface, N-Sided Surface and Patch Openings](commands/bounded-plane.md): sheets that cover a closed loop or the holes of a sheet.
- [Bridge and Law Extension](commands/bridge.md): a sheet between two edges, or rulings from a curve.
- [Extend Sheet and Trim and Extend](commands/extend-sheet.md): sheets grown past their edges, trimmed to a tool.
- [Global Shaping](commands/global-shaping.md): a whole body carried from a base curve onto a control curve, bent, offset, compressed or twisted.
- [Trim Sheet and Untrim](commands/trim-sheet.md): a sheet cut by curves, faces or planes, or a face given back its whole surface.
- [Sew, Unsew and Patch](commands/sew.md): sheets joined, bodies taken apart, a region replaced by a sheet.
- [Offset Surface, Thicken and Offset Face](commands/offset-surface.md): faces copied or moved along their normals, a sheet made solid.

## Sheet metal

- [Tab, Flange and Contour Flange](commands/tab.md): the plate, its flanges and the Sheet Metal Preferences.
- [Bend, Jog, Unbend, Rebend and Hem Flange](commands/bend.md): fold along sketch lines, unfold for a while, fold an edge back.
- [Closed Corner and Break Corner](commands/closed-corner.md): close and relieve corners, round or bevel the outline.
- [Flat Pattern and Flat Solid](commands/flat-pattern.md): the blank as a body or as curves, exported to DXF.

## Assemblies

- [Add Component](commands/add-component.md): place parts in the assembly.
- [Assembly Constraints](commands/assembly-constraints.md): position components against each other.
- [Move Component](commands/move-component.md): move or turn components without constraining them.
- [Explode](commands/explode.md): exploded views, made by hand or automatically.
- [Assembly Clearance](commands/assembly-clearance.md): interference, touching and clearance between components.
- [Work Part and Displayed Part](commands/make-work-part.md): edit a component in place, open it alone, go back up.
- [New Component and Component Edits](commands/new-component.md): new components and parents, Replace Component, Make Unique, Deform Component, Component Properties.
- [Pattern Component and Mirror Assembly](commands/pattern-component.md): copies of components in rows, circles, on feature patterns or mirrored.
- [Load States and Suppression](commands/show-exact.md): Exact and Lightweight components, Assembly Load Options, suppressed components.
- [Arrangements and Display Sets](commands/arrangements.md): several sets of positions of one assembly, and what each component shows.
- [Geometry Linker and Assembly Features](commands/geometry-linker.md): geometry copied across parts, Promote Body, Assembly Cut.
- [Part Families](commands/part-families.md): many parts from one template and a table.
- [Reuse Library](commands/reuse-library.md): standard screws, nuts, washers and pins.
- [Insert Fastener](commands/insert-fastener.md): a screw, washer and nut in a hole, constrained.
- [Edit Reusable Component](commands/edit-reusable-component.md): change the size or length of a library part in place.

## PMI

- [PMI Dimensions](commands/pmi.md): the PMI application, and dimensions with tolerances on the model.
- [PMI Annotations](commands/feature-control-frame.md): feature control frames, datums, notes and surface finish symbols.

## Drawings

- [Base View](commands/base-view.md): the first view of a part on a drawing sheet.
- [Projected View](commands/projected-view.md): views projected from a parent view.
- [Section View](commands/section-view.md): a cut along a section line, hatched.
- [Dimensions](commands/quick-dimension.md): sizes on a drawing or in a sketch.

## Simulation

- [New Study](commands/new-study.md): a stress, vibration or thermal analysis of a part.
- [Vibration Modes](commands/vibration-modes.md): natural frequencies and shapes.
- [Thermal Analysis](commands/temperature.md): steady temperature, convection and heat flux.
- [3D Tetrahedral Mesh](commands/3d-tetrahedral-mesh.md): the elements.
- [Constraints](commands/fixed-constraint.md): Fixed, Pinned, Simply Supported, User Defined and Enforced Displacement.
- [Loads](commands/force.md): Force, Pressure, Torque, Bearing and Gravity.
- [Contacts](commands/contacts.md): how the components of an assembly study hold together.
- [Solve](commands/solve.md): check the model and solve.
- [Results](commands/results.md): contours, deformation and probing.

## Analysis

- [Measure](commands/measure.md): distances, angles, radii, lengths and areas, with expressions.
- [Measure Body](commands/measure-body.md): volume, mass and center of mass of one or several bodies.
- [Shape Analysis](commands/face-curvature.md): curvature, reflection, draft and section analysis.

## View

- [Orient View and Named Views](commands/named-views.md): standard views, Snap View, saved views, rotation reference.
- [Fit, Zoom and Pan](commands/fit.md): framing the view, perspective.
- [Rendering Style and Background](commands/shaded-with-edges.md): shaded and wireframe styles, background, Face Analysis.
- [Show and Hide](commands/show-and-hide.md): hide objects, by selection or by type.
- [Layers](commands/layer-settings.md): Layer Settings and Move to Layer.
- [Edit Object Display](commands/edit-object-display.md): colour, lines, translucency, CSYS Display, Emphasize Work Part.
- [Edit Section and Clip Section](commands/clip-section.md): cut the view to see inside.
- [Windows and Layouts](commands/window-layout.md): windows in tabbed groups, one window split into views.
- [Advanced Selection](commands/advanced-selection.md): find objects by type, name, attribute, colour, layer or size.
- [Ribbon Groups](commands/ribbon-groups.md): how the ribbon fits a narrow window, and More Groups.

## Tools

- [Expressions](commands/expressions.md): named values and formulas.
- [Raster Image](commands/raster-image.md): a picture on a plane to sketch over.
- [Materials](commands/assign-materials.md): Assign Materials, Manage Materials, Visual Material.
- [Work Coordinate System](commands/wcs-dynamics.md): move, orient and show the WCS.
- [Animation](commands/animation.md): drive expressions and constraints over time, Animation Movie.
- [Journals and Movies](commands/record.md): record and edit journals, record the window, Turntable.

## Journals

- [Journals](journals/index.md): record, edit, run and step through JavaScript and Python journals; the [API reference](journals/api.md), the [feature types](journals/features.md) and [examples](journals/examples.md).
- [Monge3D as an MCP server](journals/mcp.md): a language model client drives a part, with or without the window.

## Rendering

- [Scene and Lights](commands/lights.md): ready-made scenes and lights of your own.
- [Ray Traced Studio](commands/ray-traced-studio.md): the Studio scene path traced in the graphics window, its preferences and the graphics card.

## Mouse and keys

| Action | How |
|---|---|
| Rotate the view | Middle button drag |
| Pan | Shift and middle button drag |
| Zoom | Wheel, or Ctrl and middle button drag |
| OK in a dialog | Middle button click, or Enter |
| Cancel a dialog | Esc |
| Repeat the last command | F4 |
| Find a command by name | Command Finder in the ribbon |
