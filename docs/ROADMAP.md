# Roadmap

Each phase ends with a human review. A phase is not started before the previous one is accepted.

## Phase 0: environment (done)

Container image, isolation, test and lint entry points, targeted purge, and a proof of the toolchain: a box built, measured, meshed and round-tripped through STEP by the engine; a Three.js scene served by the UI.

Accepted when: `scripts/test`, `scripts/lint`, `scripts/check-env` and `scripts/purge-rehearsal.sh` pass, and the scene is seen in a browser through an SSH tunnel.

## Change of course

Phases 1 to 4 below were planned as separate steps, each with its own review. They were merged at the request of the project owner: nothing can be judged before a Modeling and Sketch workbench exists as a whole. What follows records where that single effort stands.

## Workbench: Modeling and Sketch for one part (in progress)

Done, by theme (the numbers refer to `DECISIONS.md`):

- Sketch: points, lines, arcs, circles, conics and splines; trim, extend, fillet between lines, arcs and circles with Delete Third Curve and the alternate fillet (227), chamfer, mirror, Project Curve, associative (227), and associative offset and pattern (166); geometric constraints and dimensions with expressions; found and persistent relations, relaxing, single-letter constraint keys (55, 117, 119, 121); angular sectors; state colours and shaded regions (118); picking by priority (124); projection of face edges; Control Point, Intersection and Tangent Point snaps and snapping steps of points (111, 120, 126).
- Modeling: extrude and revolve, open profiles as sheets, hole, edge blend, chamfer, shell, draft, offset face, patterns and mirrors of features, rib and rib networks with cap and draft, face blend, sweeps, sections and surface fill, bridge and mesh, Boolean operations, several bodies, synchronous face edits, sets with values of their own (106 to 109, 133, 134, 136, 181); datum planes, axes and coordinate systems with embedded objects (35, 42); WCS dynamics handles (130).
- Assemblies: components, constraints with our own solver, patterns and mirrors that compose, exploded views, design in context, interpart expressions, WAVE links, replace and make unique, cut, copy and paste of components, clipboard and navigator at depth (23 to 47, 97 to 105, 143 to 148).
- Drafting: sheets with frames and title blocks, projected, section, detail, auxiliary and broken views, dimensions, GD&T, notes, hole tables, parts lists, balloons, centerlines, hatching, export to PDF, SVG and DXF (51 to 82).
- Interface: ribbon, navigators, Command Finder, shortcut toolbar, selection priority, four themes, SpaceMouse, view layouts, tabbed part windows, rotation reference (43, 110, 115, 127, 128, 151).
- Files: save and reopen with facets, work folder with one file per part, STEP import and export, autosave, restart of a lost engine, parts in millimetres or inches, materials (83, 94 to 96, 116, 149, 152, 154, 155).
- Analysis: measure, measure body, interference and clearance, curvature comb of curves and edges with inflections, curvature colouring of faces with a fixed or found range, and reflection lines, kept as analysis objects saved with the part in the Part Navigator (164).
- Desktop program: Electron shell around the same page and engine (153), a Windows test archive (78) and installer with the `.mprt` association and thumbnails (232), a Debian 12 package (237), build number and date shown (150).
- Visual bench: one scenario for each area above, all replayed before an interface change is accepted.

Known gaps, in rough order of importance:

- Mechanism Mode in sketches.
- The frame probe (329) counts draw calls, triangles and JS frame time under software rendering; a frame rate on a real GPU is still not measured.

## 3D tolerances and annotations (PMI): next, in order (audit of decision 360)

- Done: an application with its tab and navigator; linear and radial dimensions; feature control frames with every modifier and their stacked or composite rows; datum feature symbols; datum targets; notes and labels; surface finish symbols; placement, drag and readability; retained PMI and Reassociate; inheritance into drawing views; STEP AP242 export and import of dimensions, datums and tolerances with their modifiers; datum targets picked on their face, angular, chamfer, thickness, arc length and ordinate dimensions, hole and thread callouts, user model views; Specify Plane, the candidate planes drawn dashed, Edit Annotation Plane, PMI Preferences (203 to 208, 261, 360, 382, 482).
- Edit Annotation Plane on several PMI at once, Project onto Plane, the plane constructor in Specify Plane.
- Balloons and weld symbols in PMI.
- Inherited PMI in the drawing's lettering height, in section and detail views, tracked with a view's update.
- PMI section views and regions; Find PMI Associated to Geometry.
- STEP: datum targets, composite frames, UZ and projected zones, notes and surface finish, model views.

## Assemblies: next, in order

- Load states: done (decisions 157, 192, 338); `assembly.describe` made faster (decision 475), what is left is listed there.
- One file per part: done (decisions 154, 192, 193, 479); left: Save As of an assembly asking about its modified components, the Load Options files (Save to File, Open from File).
- Deformable components: done (decision 183), what is left is listed there.
- Sketch in Drafting, what is left (decisions 160, 202, 288 and 309): the live layout of a sketch dimension while its text is dragged, the drag of a point across the span a view break takes away, a break-out boundary that follows a referenced edge moved by the part.

## Then

- Built-in documentation (agreed 2026-11-08, first): English only; F1 and a ? in every dialog open the page of the command at its paragraph; a searchable help panel, offline, versioned with the build; one Markdown page per command in the repository; screenshots made by the visual bench scenarios; getting-started tutorials with Show Me. The developer reference follows with the API. The panel, F1, the ? button, the search and the shot copy are done with the first pages (decision 233) and the pages of the most used sketch, modeling, assembly, drafting and simulation commands (decision 251); Import DXF and Find Missing Parts have their pages (the pages of every command of the ribbon, the menus and the Command Finder are tested). Left: a page for Work Folders (File tab, desktop), and Show Me.
- Developer mode and macros (agreed 2026-11-08, after the documentation): JavaScript scripts in a sandbox, a typed API generated from the engine protocol; Record writes a readable script per command (not clicks); an editor with completion, console and step by step; macros as ribbon, shortcut bar or menu buttons with their own dialog; batch runs without interface on the desktop. Python may come later. Done (decision 309): the typed API on the feature, expression, name, measure and save requests, the worker sandbox with its time and step limits and Stop, Record per command, the Journal Editor with Run, Stop, Open and Save, and a run as one step of Undo; macros as ribbon, shortcut bar and menu buttons with their own dialog, and batch runs on the desktop (decision 346); completion, a console and step by step in the Journal Editor (decision 349); Python journals and stepping into async functions (decision 369); colours, Python stepped, plain functions stepped on the desktop, numpy (decision 388); plain Python functions stepped on the desktop (decision 478).
- Simulation module (asked 2026-11-08, scope agreed): finite element analysis computed in our engine on all cores (mesh by a free library reading the geometry directly, parallel solver), a simple guided study with the reference's command names, on the desktop and on the site (a personal site: no users, no load management). First: linear static analysis of one part (material, constraints, loads, automatic mesh, von Mises, displacement, factor of safety, deformed shape, probes, report), checked against exact solutions and NAFEMS benchmarks. Then normal modes and steady-state heat transfer (asked 2026-11-08), then assemblies (bonded contact), then contact and nonlinear.
- Through Curves: done (decisions 226, 295, 373, 480); left only the Section Template picked in the graphics window rather than from its list.
- Advanced surfaces, what is left (approved 2026-11-12; decisions 91, 106 to 109, 220, 226, 295, 317, 318, 376, 381, 481, 483, 484, 485, 489, 493, 494, 495, 497, 499, 500, 504, 508), in order of use for mechanical parts: Bridge Surface Flow Direction Adjacent Edges; N-Sided Surface Flow Direction; Law Extension Angular Correction, Spine and Miter Methods; Face Blend Automatic Ellipse, variable offsets, Skew and a spine; Variable Offset Face (Pad, Offset as Solid, several faces, planes and surfaces as boundaries, Along Vector; Variable Offset done, decision 499, without its point handles; Panel done, decision 508); surface analysis (Surface Continuity and Deviation Gauge done, decision 504): Edge to Edge and Edge to Face continuity, G3, deviation of curves, needles and labels, Highlight Lines projection and isocline; Studio Surface, Match Edge and X-Form last.
- Raster Image (asked 2026-11-08, decisions 224 and 501): an image placed on a plane of the part, sized, transparent, kept in the part file, to draw over it, set to true size by two points picked on it. Left: Orient View to Image, dragging the image or its handles, three reference points with the aspect unlocked.
- Part families (agreed 2026-11-08, before the fastener library): a template part and a table of member values, each member a read-only part generated on demand, placed and swapped like any component, named in the parts list. Done (decisions 217, 235, 380, 496): the table of expression and feature columns, members made on demand and again when missing, Choose Family Member with criteria kept on the component, Replace Component, Part Family Update and Family Report; left: Mirror, Material, Density, Attributes and Components columns, criteria on feature columns, Apply Values, locked rows, Fix Orphan Parts.
- Fastener library (asked 2026-11-08, after part families): screws, nuts, washers and pins shipped with the program, each a template part driven by a table of standard sizes (part families: a member is a row, read-only and generated), placed from a library palette and changed to another size or length from the component's menu; the parts list names the member. Geometry drawn by us from the dimensions of the standards, no vendor model, shipped under the software's licence. Templates read-only with the program; generated members in one common folder of the user, regenerated when missing. An assembly exports to a self-contained folder with its library members copied; a member opened from such a folder is recognised by identity and the interface offers to link it to the common folder and remove the duplicate.
- Advanced selection, what decisions 175, 359 and 360 left: Select Chain of sketch and wire curves, Chain Between with a start and an end pick, the Detailed Filtering tabs other than Types, Stop at Intersection and Follow Fillet.
- Animation module (asked 2026-11-05): expressions driven in sequence or in parallel on a timeline, frames computed once then played from a cache, video export. Done (decisions 172, 186, 310, 356): tracks with easing, camera keys, move and translucency effects of components, a timeline that drags and scrubs, the cache dropped by an edit of the model; left: effects on bodies of a part, colour and section effects, motion along a path, choosing among several studies.
- Rendering module (asked 2026-11-05): Studio, image capture, movies, progressive ray tracing, the scene palette, user lights and a guided denoiser, ray traced movies and ray traced section views are in (decisions 170, 176, 186, 188, 288, 301, 308).
- The Atelier look on the whole interface (decided 2026-11-04): dense ribbon in small capitals, the selected row in orange and the back bar in blue in the navigators, the dialog palettes per theme reused.
- Opening a big STEP faster: 1500 distinct parts take 25 to 45 s to a first assembly state under the sanitizers, most of it in the library's transfer, which grows faster than the parts (decision 498).
- Sheet metal, what is left after decisions 209 to 222, 360 and 381, in order: Normal Cutout across bends in the formed state; bend tables and Bend Allowance or Deduction formulas from a material standards file (sourced values); hem types Closed, S-Type, Curl and loops, Miter Hem; several edges and sets for Flange, Miter and Match Face; Convert to Sheet Metal with Rip, and Sheet Metal from Solid; punch features (Dimple, Louver, Drawn Cutout, Bead, Gusset, Solid Punch) kept formed in the flat solid; Lofted Flange; Closed Corner of bends at other angles or radii, Miter Corner and its Closed treatment; Three Bend Corner, Bend Taper; Bend List, nesting, tool tables.
- Order agreed with the maintainer: STEP, assembly, drafting, sketch, modeling; then 3D tolerances and annotations, sheet metal, advanced surfaces.
