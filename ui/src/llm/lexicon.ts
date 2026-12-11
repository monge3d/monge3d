// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// Workshop terms a request uses and a mid-size model reads wrongly: each says what the term means here and which
// call makes it. No entry states a standard value: sizes come from the engine's ISO tables, by designation.

export interface TradeTerm {
  id: string;
  /** Matched on the request lowered and without accents. */
  words: RegExp;
  text: string;
}

const TOP = "findFaces({ normal: [0, 0, 1], extreme: [0, 0, 1] }).names[0]";

export const TRADE_TERMS: readonly TradeTerm[] = [
  {
    id: "metric",
    words: /\bm\d+(?:[.,]\d+)?\b/,
    text: 'A metric designation such as M6 on a hole (perçage, trou, taraudage, tapped, threaded hole) makes it a tapped hole: addFeature("hole", { sketch, type: "threaded", size: "M6", depthLimit: "throughBody" }). The engine drills it at the tap drill of its ISO table and carries the thread: never give the diameter. A hole for an M6 screw to pass through (passage, clearance) is type: "screwClearance", size: "M6", fit "close", "normal" or "loose".',
  },
  {
    id: "corners",
    words: /\b(coins?|corners?|(?:4|quatre|les|aux) angles)\b/,
    text: `The corners of a plate or a block are its edges along the thickness: part.findEdges({ direction: "thickness" }) answers them (direction: [0, 0, 1] on a plate lying on XY; the seams of holes are left out): four on a plain plate. The edges of the top face are findEdges({ faces: [top] }) with top = ${TOP}: those are its rim, not its corners.`,
  },
  {
    id: "blends",
    words: /\b(chanfrein\w*|chamfer\w*|bevel\w*|conges?|arrondi\w*|fillet\w*|rounded|rayon|r\d+(?:[.,]\d+)?)\b/,
    text: 'Chanfrein, chamfer, bevel: a flat cut on an edge, addFeature("chamfer", { edges, distance }). Congé, arrondi, fillet, round, R5: a rounded edge, addFeature("edgeBlend", { edges, radius }); R5 is a radius of 5.',
  },
  {
    id: "counterbore",
    words: /\b(lamages?|lame|lamer|counterbor\w*|chambrage)\b/,
    text: 'Lamage, counterbore: a clearance hole with a flat-bottomed recess for a screw head. For a screw M8: addFeature("hole", { sketch, type: "screwClearance", size: "M8", form: "counterbored" }) on a sketch of the face the head sits on; the engine takes the clearance, the recess diameter and its depth from its ISO tables.',
  },
  {
    id: "countersink",
    words: /\b(fraisages?|fraise|noyages?|noye|countersin\w*)\b/,
    text: 'Fraisage, noyage, countersink: a clearance hole with a cone for a flat head screw: type: "screwClearance", size: "M6", form: "countersunk", screwType "ISO 10642" or "ISO 7721"; the cone comes from the ISO tables. A hole of a given diameter with a cone of your own is form: "countersunk" with diameter, csinkDiameter, csinkAngle.',
  },
  {
    id: "holeChamfer",
    words: /\b(chanfreins? d'entree|chanfreins? de sortie|entry chamfer|exit chamfer|start chamfer|end chamfer|chanfrein\w* (?:du|des|de) trous?)\b/,
    text: 'Chanfrein d\'entrée ou de sortie d\'un trou, start or end chamfer: in the hole itself, not a chamfer feature: startChamfer and endChamfer, each { offset } (radial, beyond the bore) or { diameter }, with angle from the face it opens, 45 by default; a tapped hole is chamfered out to its nominal diameter. No end chamfer on a tapered hole or one up to a selected object; a countersunk hole has no start chamfer.',
  },
  {
    id: "depth",
    words: /\b(debouchants?|traversants?|through|borgnes?|blind|profondeur|depth|de part en part)\b/,
    text: 'Débouchant, traversant, de part en part, through: depthLimit: "throughBody". Borgne, blind: depthLimit: "value" with depth, the bottom flat unless depthTo: "coneTip".',
  },
  {
    id: "fit",
    words: /\b(alesages?|bore|reamed|[a-h]\d{1,2}|js\d{1,2}|ajustement|fit)\b/,
    text: "An alésage, a bore, with a class such as H7 is modelled at its nominal diameter: H7 is an ISO 286 tolerance on that diameter, not another size; never change the diameter for it nor write its deviations. The engine reads deviations from its ISO 286 tables for a drawing dimension's tolerance of type fit; the journal sets no fit class: say so in the reply.",
  },
  {
    id: "centred",
    words: /\b(centres?|centrees?|centred|centered|entraxe|axe a axe|a \d+(?:[.,]\d+)? ?[x×] ?\d+)\b/,
    text: 'Holes "centrés à 30 x 30", "entraxe 30 x 30", "on a 30 x 30 pattern": their centres are the corners of a 30 x 30 rectangle centred on the part, that is at ±15 ±15 from its middle. A plate is easiest built centred on the origin (a rectangle with no corner given is centred), the holes then at ["-a/2", "-b/2"] and the like.',
  },
];

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/** The terms a request calls for, in the order of the lexicon. */
export function tradeTerms(request: string, terms: readonly TradeTerm[] = TRADE_TERMS): TradeTerm[] {
  const text = plain(request);
  return terms.filter((each) => each.words.test(text));
}

/** What follows the user's request when it uses workshop terms: their meaning here, then the line asked of the model. */
export function tradeNote(request: string, terms: readonly TradeTerm[] = TRADE_TERMS): string | null {
  const found = tradeTerms(request, terms);
  if (found.length === 0) return null;
  return ["Workshop terms in this request:", ...found.map((each) => `- ${each.text}`), "Start your answer with one line saying how you read the request (sizes, places, which edges), then call the tools in the same answer."].join("\n");
}

/** The whole lexicon, for api_reference({topic: "terms"}). */
export const lexiconText = (terms: readonly TradeTerm[] = TRADE_TERMS): string => ["What workshop terms mean here and which call makes them:", ...terms.map((each) => `- ${each.text}`)].join("\n");
