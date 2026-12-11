// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The names models bring from other CAD programs, resolved to the feature types of the journal API.

/** The feature a name stands for, and how it is used when that is more than its type. */
interface Meaning {
  feature: string;
  how?: string;
}

const SUBTRACT = 'with boolean: "subtract"';
const UNITE = 'with boolean: "unite"';

/** Keys are names lowered with everything but letters and digits removed: "Boss-Extrude" is `bossextrude`. */
const SYNONYMS: Record<string, Meaning> = {
  extrusion: { feature: "extrude" },
  extrudeboss: { feature: "extrude" },
  bossextrude: { feature: "extrude" },
  extrudedboss: { feature: "extrude" },
  prism: { feature: "extrude" },
  protrusion: { feature: "extrude" },
  linearextrude: { feature: "extrude" },
  cut: { feature: "extrude", how: SUBTRACT },
  extrudecut: { feature: "extrude", how: SUBTRACT },
  cutextrude: { feature: "extrude", how: SUBTRACT },
  extrudedcut: { feature: "extrude", how: SUBTRACT },
  pocketextrude: { feature: "extrude", how: SUBTRACT },
  revolution: { feature: "revolve" },
  lathe: { feature: "revolve" },
  shaft: { feature: "revolve" },
  revolveboss: { feature: "revolve" },
  revolvedboss: { feature: "revolve" },
  bossrevolve: { feature: "revolve" },
  revolvecut: { feature: "revolve", how: SUBTRACT },
  revolvedcut: { feature: "revolve", how: SUBTRACT },
  cutrevolve: { feature: "revolve", how: SUBTRACT },
  hollow: { feature: "shell" },
  shelling: { feature: "shell" },
  fillet: { feature: "edgeBlend" },
  edgefillet: { feature: "edgeBlend" },
  round: { feature: "edgeBlend" },
  blend: { feature: "edgeBlend" },
  rounding: { feature: "edgeBlend" },
  bevel: { feature: "chamfer" },
  edgechamfer: { feature: "chamfer" },
  drill: { feature: "hole" },
  holewizard: { feature: "hole" },
  counterbore: { feature: "hole", how: 'with form: "counterbored"' },
  countersink: { feature: "hole", how: 'with form: "countersunk"' },
  tappedhole: { feature: "hole", how: 'with type: "threaded", size: "M6" and the like' },
  threadedhole: { feature: "hole", how: 'with type: "threaded", size: "M6" and the like' },
  taphole: { feature: "hole", how: 'with type: "threaded", size: "M6" and the like' },
  clearancehole: { feature: "hole", how: 'with type: "screwClearance", size: "M6" and the like' },
  array: { feature: "pattern" },
  linearpattern: { feature: "pattern", how: 'with layout: "linear"' },
  rectangularpattern: { feature: "pattern", how: 'with layout: "linear"' },
  linearray: { feature: "pattern", how: 'with layout: "linear"' },
  rectangulararray: { feature: "pattern", how: 'with layout: "linear"' },
  circularpattern: { feature: "pattern", how: 'with layout: "circular"' },
  polarpattern: { feature: "pattern", how: 'with layout: "circular"' },
  circulararray: { feature: "pattern", how: 'with layout: "circular"' },
  polararray: { feature: "pattern", how: 'with layout: "circular"' },
  patternfeature: { feature: "pattern" },
  mirror: { feature: "mirrorFeature" },
  symmetry: { feature: "mirrorFeature" },
  mirrorfeatures: { feature: "mirrorFeature" },
  mirrorbodies: { feature: "mirrorBody" },
  mirrorgeometry: { feature: "mirrorBody" },
  union: { feature: "unite" },
  fuse: { feature: "unite" },
  join: { feature: "unite" },
  combine: { feature: "unite" },
  difference: { feature: "subtract" },
  intersection: { feature: "intersect" },
  common: { feature: "intersect" },
  box: { feature: "block" },
  cube: { feature: "block" },
  cuboid: { feature: "block" },
  ball: { feature: "sphere" },
  plane: { feature: "datumPlane" },
  workplane: { feature: "datumPlane" },
  referenceplane: { feature: "datumPlane" },
  axis: { feature: "datumAxis" },
  referenceaxis: { feature: "datumAxis" },
  csys: { feature: "datumCsys" },
  coordinatesystem: { feature: "datumCsys" },
  taper: { feature: "draft" },
  loft: { feature: "throughCurves" },
  loftedboss: { feature: "throughCurves" },
  loftboss: { feature: "throughCurves" },
  loftedsurface: { feature: "throughCurves" },
  ruledsurface: { feature: "throughCurves", how: "with ruled: true" },
  sweep: { feature: "sweepAlongGuide" },
  sweptboss: { feature: "sweepAlongGuide" },
  sweepboss: { feature: "sweepAlongGuide" },
  sweptsurface: { feature: "sweepAlongGuide" },
  pipe: { feature: "tube" },
  sweptpipe: { feature: "tube" },
  tubing: { feature: "tube" },
  spring: { feature: "helix", how: "then a tube along it" },
  coil: { feature: "helix", how: "then a tube along it" },
  helicalsweep: { feature: "helix", how: "then a tube along it" },
  pushpull: { feature: "moveFace" },
  pullface: { feature: "moveFace" },
  pushface: { feature: "moveFace" },
  translateface: { feature: "moveFace" },
  defeature: { feature: "deleteFace" },
  removeface: { feature: "deleteFace" },
  facedelete: { feature: "deleteFace" },
  removefillet: { feature: "deleteFace" },
  deletefillet: { feature: "deleteFace" },
  removehole: { feature: "deleteFace" },
  deletehole: { feature: "deleteFace" },
  resizefillet: { feature: "resizeBlend" },
  resizeround: { feature: "resizeBlend" },
  holeresize: { feature: "resizeHole" },
  thickensurface: { feature: "thicken" },
  thickensheet: { feature: "thicken" },
  knit: { feature: "sew" },
  knitsurface: { feature: "sew" },
  stitch: { feature: "sew" },
  planarsurface: { feature: "boundedPlane" },
  planesurface: { feature: "boundedPlane" },
  trimsurface: { feature: "trimSheet" },
  surfacetrim: { feature: "trimSheet" },
  offset: { feature: "offsetFace" },
  split: { feature: "splitBody" },
  trim: { feature: "trimBody" },
  scale: { feature: "scaleBody" },
  bendbody: { feature: "globalShaping" },
  bodybend: { feature: "globalShaping" },
  deform: { feature: "globalShaping" },
  deformbody: { feature: "globalShaping" },
  warp: { feature: "globalShaping" },
  warpbody: { feature: "globalShaping" },
  flexbody: { feature: "globalShaping" },
  bellows: { feature: "globalShaping" },
  soufflet: { feature: "globalShaping" },
  shapebycurve: { feature: "globalShaping" },
  bendalongcurve: { feature: "globalShaping" },
  globalshape: { feature: "globalShaping" },
  twistbody: { feature: "globalShaping", how: "with twistLaw" },
  move: { feature: "moveObject" },
  translate: { feature: "moveObject" },
  rotate: { feature: "moveObject" },
  transform: { feature: "moveObject" },
  import: { feature: "importedBody" },
  baseflange: { feature: "sheetTab", how: "from a closed sketch; an open profile is sheetContourFlange" },
  basetab: { feature: "sheetTab" },
  tab: { feature: "sheetTab" },
  flange: { feature: "sheetFlange" },
  edgeflange: { feature: "sheetFlange" },
  wallflange: { feature: "sheetFlange" },
  contourflange: { feature: "sheetContourFlange" },
  profileflange: { feature: "sheetContourFlange" },
  miterflange: { feature: "sheetContourFlange", how: 'with type: "secondary" on the first edge, one per edge' },
  hem: { feature: "sheetHem" },
  hemflange: { feature: "sheetHem" },
  jog: { feature: "sheetJog" },
  offsetbend: { feature: "sheetJog" },
  bend: { feature: "sheetBend" },
  sketchedbend: { feature: "sheetBend" },
  linebend: { feature: "sheetBend" },
  fold: { feature: "sheetRebend" },
  refold: { feature: "sheetRebend" },
  rebend: { feature: "sheetRebend" },
  unfold: { feature: "sheetUnbend" },
  unbend: { feature: "sheetUnbend" },
  flatten: { feature: "sheetFlatPattern" },
  flatpattern: { feature: "sheetFlatPattern" },
  developedblank: { feature: "sheetFlatPattern" },
  flatsolid: { feature: "sheetFlatSolid" },
  closedcorner: { feature: "sheetClosedCorner" },
  closecorner: { feature: "sheetClosedCorner" },
  cornerrelief: { feature: "sheetClosedCorner", how: 'with type: "relief"' },
  breakcorner: { feature: "sheetBreakCorner" },
  cornertrim: { feature: "sheetBreakCorner" },
};

/**
 * Feature types here whose names other programs give to something else: what the model most
 * likely means, said after the type's own reference.
 */
const ELSEWHERE: Record<string, Meaning> = {
  pad: { feature: "extrude" },
  boss: { feature: "extrude", how: UNITE },
  pocket: { feature: "extrude", how: SUBTRACT },
  groove: { feature: "revolve", how: SUBTRACT },
};

const key = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

const named = (meaning: Meaning) => `${meaning.feature}${meaning.how ? ` ${meaning.how}` : ""}`;

export interface Resolved {
  feature: string;
  /** "fillet is called edgeBlend here", when the name given is not the type's. */
  line: string | null;
}

/** The feature type `given` names among `known`, by its own name in any case or by a synonym; null when none. */
export function resolveFeature(given: string, known: readonly string[]): Resolved | null {
  if (known.includes(given)) return { feature: given, line: null };
  const whole = key(given);
  for (const wanted of [whole, whole.replace(/s$/, "")]) {
    const same = known.find((each) => key(each) === wanted);
    if (same) return { feature: same, line: `${given} is called ${same} here` };
    const meaning = SYNONYMS[wanted];
    if (meaning && known.includes(meaning.feature)) return { feature: meaning.feature, line: `${given} is called ${named(meaning)} here` };
  }
  return null;
}

/** For a type whose name other programs use otherwise, the line pointing at what they mean by it. */
export function elsewhereLine(feature: string): string | null {
  const meaning = ELSEWHERE[feature];
  if (!meaning) return null;
  return `${feature} here is a form feature placed on a face; a sketch ${meaning.feature === "revolve" ? "turned" : "extruded"}, as other programs mean a ${feature}, is ${named(meaning)}`;
}

/** For the tests: the synonyms, the types they point at, and the types other programs name otherwise. */
export const SYNONYM_TABLES = {
  names: Object.keys(SYNONYMS),
  targets: [...new Set([...Object.values(SYNONYMS), ...Object.values(ELSEWHERE)].map((each) => each.feature))],
  elsewhere: Object.keys(ELSEWHERE),
};
