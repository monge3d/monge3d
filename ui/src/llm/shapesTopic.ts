// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The topic `shapes` of api_reference: faces of bodies without history, how to find them, direct
// modelling, sheets and curves.

import { CORNER_EDGES, FACE_AT_Z, SHAPE_EXAMPLES } from "./shapeExamples";

const NAMES = [
  "Names of a body without history (imported from STEP): its faces are imported:<feature>#<rank>, the rank being the order in the file, which tells nothing of the face; read them from findFaces, part.names() or describe_entities, never guess them.",
  "An edge is edge(<face>|<face>), the seam of a cylinder edge(<face>), a vertex vertex(<face>|<face>|<face>), the faces sorted. A face keeps its name through later edits: after a moveFace, the top is still imported:1#k.",
  "Finding faces and edges: part.findFaces({ surface: [\"plane\" | \"cylinder\" | \"cone\" | \"sphere\" | \"torus\" | \"other\"], radius: { min, max } }) and part.findEdges({ curve: [\"line\" | \"circle\" | \"other\"], radius: { min, max } }) answer { ids, names }: use the names, the ids change with the part. Conditions given together must all hold; a radius is that of a cylinder, cone, sphere or circle.",
  "Faces of a hole or a fillet of diameter d: findFaces({ surface: [\"cylinder\"], radius: { min: d / 2 - 0.01, max: d / 2 + 0.01 } }).",
  "By direction and place: normal: [x, y, z] keeps the planar faces looking that way (within 1 degree, or { direction, tolerance }); extreme: [x, y, z] the furthest along it of the faces or edges found; inside: { min, max } those within a box; body: a body's name.",
  "Edges by intent: direction: [x, y, z] keeps the straight edges along it either way (within 1 degree, or { direction, tolerance }), the seams of holes left out; direction: \"thickness\" along the shortest side of each body's box: the corners of a plate. faces: [names] keeps the edges bounding those faces: the rim of the top. Together: findEdges({ faces: [top], direction: [1, 0, 0] }) the two long edges of the top. part.relatedFaces(names, [\"coaxial\", \"coplanar\", \"equalRadius\", \"tangent\", ...]) answers the faces of the same body that bear a relation to them.",
];

const FEATURES = [
  "Direct modelling (any body, with or without history; body names the body when the part has several): moveFace (faces moved by a motion, the neighbours following), offsetRegion (faces offset along their normals), deleteFace (a fillet, a hole, a boss removed, the neighbours extended to close), replaceFace (faces brought onto a plane or a face), resizeBlend (a fillet's radius), resizeHole (a hole's diameter, depth or form).",
  "Sheets: boundedPlane (the face inside a closed planar section), throughCurves (a loft through sections; closed sections make a solid), thicken (a sheet into a solid), sew (sheets sharing edges joined into one), trimSheet (cut by planes or curves, the side of a point kept). A body is named by the id of the feature that made it, as a string: body: String(sheet). describe_part lists sheet bodies with their area.",
  "Curves are features: line { points: [p, q] }, arc { type: \"centre\", center, startPoint, endPoint } (counter-clockwise about the normal of its plane, XY by default), circle { center, radius, plane? }, rectangle { point, point2, plane? }, helix { diameter, pitch, turns }, bridgeCurve { curve1, curve2, continuity1?, continuity2? (\"G0\" | \"G1\" | \"G2\", G1 by default), percent1? = 100, percent2? = 0 } (a smooth curve from a place of curve1 to a place of curve2). A curve is given as { type: \"curve\", id }; a chain as a list of them. tube and sweepAlongGuide follow a smooth chain; a section is placed at the start of the guide, normal to it.",
];

const pick = (feature: string, at = 0) => SHAPE_EXAMPLES.filter((each) => each.feature === feature)[at];

/** What api_reference answers for the topic `shapes`. */
export function shapesReference(): string {
  const shown = [pick("deleteFace"), pick("moveFace"), pick("throughCurves", 1), pick("helix"), pick("tube")].filter((each) => each !== undefined);
  return [
    ...NAMES,
    "The planar face parallel to XY lying highest or lowest:",
    "```js",
    FACE_AT_Z,
    "```",
    "A plate whose four corners are chamfered, then the rim of its top (prints: corners 4, rim of the top 8):",
    "```js",
    CORNER_EDGES,
    "```",
    ...FEATURES,
    ...shown.flatMap((each) => [`example, ${each.title}:`, "```js", each.code, "```"]),
    "api_reference({feature}) gives each type's parameters and examples.",
  ].join("\n");
}
