// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import alesageH7 from "./alesageH7.js";
import arbre from "./arbre.js";
import arbreEtage from "./arbreEtage.js";
import axeAlesage from "./axeAlesage.js";
import axesInclines from "./axesInclines.js";
import bielle from "./bielle.js";
import boitier from "./boitier.js";
import cadreReutilise from "./cadreReutilise.js";
import boulonsBride from "./boulonsBride.js";
import bride from "./bride.js";
import brideCollet from "./brideCollet.js";
import chanfrein from "./chanfrein.js";
import coinsArrondis from "./coinsArrondis.js";
import coque from "./coque.js";
import congeFace from "./congeFace.js";
import deplacerTrous from "./deplacerTrous.js";
import empilerCube from "./empilerCube.js";
import epaisseurPartout from "./epaisseurPartout.js";
import epaissirImportee from "./epaissirImportee.js";
import equerre500N from "./equerre500N.js";
import equerre from "./equerre.js";
import equerreProfile from "./equerreProfile.js";
import etudeSansEncastrement from "./etudeSansEncastrement.js";
import fichierEnregistrerSous from "./fichierEnregistrerSous.js";
import fichierOuvrir from "./fichierOuvrir.js";
import fichierRefus from "./fichierRefus.js";
import flechePorteAFaux from "./flechePorteAFaux.js";
import jeuAxe from "./jeuAxe.js";
import lamageM8 from "./lamageM8.js";
import lissageCarreRond from "./lissageCarreRond.js";
import modifierTrou from "./modifierTrou.js";
import palier from "./palier.js";
import peindreVis from "./peindreVis.js";
import percerIci from "./percerIci.js";
import plaquesFaceAFace from "./plaquesFaceAFace.js";
import plaque from "./plaque.js";
import plaqueM6 from "./plaqueM6.js";
import plaqueTrouTraction from "./plaqueTrouTraction.js";
import platineAlu from "./platineAlu.js";
import poulie from "./poulie.js";
import ressort from "./ressort.js";
import supportRoulement from "./supportRoulement.js";
import supprimerCongeImporte from "./supprimerCongeImporte.js";
import supprimerPoche from "./supprimerPoche.js";
import symetrie from "./symetrie.js";
import trouImpossible from "./trouImpossible.js";
import trouComposant from "./trouComposant.js";
import trouOblong from "./trouOblong.js";
import toleBac from "./toleBac.js";
import toleEpaisseur from "./toleEpaisseur.js";
import toleEquerre from "./toleEquerre.js";
import toleFlan from "./toleFlan.js";
import toleU from "./toleU.js";
import tubeCoude from "./tubeCoude.js";
import planCartouche from "./planCartouche.js";
import planCotes from "./planCotes.js";
import planCoupe from "./planCoupe.js";
import planDetail from "./planDetail.js";
import planTroisVues from "./planTroisVues.js";
import pmiCotes from "./pmiCotes.js";
import pmiEtatSurface from "./pmiEtatSurface.js";
import pmiLire from "./pmiLire.js";
import pmiPlaneiteNote from "./pmiPlaneiteNote.js";
import pmiReferences from "./pmiReferences.js";
import arrangementOuvert from "./arrangementOuvert.js";
import jeuReference from "./jeuReference.js";
import historiqueOrdre from "./historiqueOrdre.js";
import vueCoupeEnregistrees from "./vueCoupeEnregistrees.js";
import roueRayons from "./roueRayons.js";
import brideTrousCercle from "./brideTrousCercle.js";
import grilleTrous from "./grilleTrous.js";
import calqueVis from "./calqueVis.js";
import cacherSaufPlatine from "./cacherSaufPlatine.js";

const tier = (number, cases) => cases.map((each) => ({ ...each, tier: number }));

/** The first tier, the default: parts of a few features, every dimension given. */
export const CASES = tier(1, [bielle, bride, equerre, arbre, plaque, poulie, coque, symetrie, modifierTrou, chanfrein]);

/**
 * The second tier: parts of 6 to 10 features, edits that need the part read first, requests as a designer types
 * them, a selection, and one that cannot be done.
 */
export const HARDER = tier(2, [
  palier,
  arbreEtage,
  brideCollet,
  boitier,
  deplacerTrous,
  epaisseurPartout,
  congeFace,
  supprimerPoche,
  trouOblong,
  equerreProfile,
  supportRoulement,
  percerIci,
  trouImpossible,
  // Workshop terms (565): tapped holes by designation and chamfered corners, counterbores, rounded corners, a fit class.
  plaqueM6,
  lamageM8,
  coinsArrondis,
  alesageH7,
]);

/** The third tier, the other workshops: edits of a body imported without history, a loft, a spring, a bent tube, sheet metal, assemblies, studies. */
export const SHAPES = tier(3, [
  epaissirImportee,
  supprimerCongeImporte,
  lissageCarreRond,
  ressort,
  tubeCoude,
  plaquesFaceAFace,
  toleEquerre,
  toleU,
  toleBac,
  toleEpaisseur,
  toleFlan,
  // Assemblies: constraints to a known place, a pattern, a clearance asked, a component's part edited (559).
  empilerCube,
  axeAlesage,
  boulonsBride,
  jeuAxe,
  trouComposant,
  // Simulation: a deflection and a peak stress against theory, a strength asked, a study to repair (561).
  flechePorteAFaux,
  plaqueTrouTraction,
  equerre500N,
  etudeSansEncastrement,
]);

/** Drafting, in the third tier: drawings of a plate, scored by their sheets, views, scales, section and dimension values. */
SHAPES.push(...tier(3, [planTroisVues, planCotes, planCoupe, planDetail, planCartouche]));

/** PMI, in the third tier: dimensions, datums, frames, notes and surface finish laid on a plate, and read back. */
SHAPES.push(...tier(3, [pmiCotes, pmiReferences, pmiPlaneiteNote, pmiEtatSurface, pmiLire]));

/** Files, in the third tier: a STEP opened and measured, a part saved under another name, a Save As the user refuses. */
SHAPES.push(...tier(3, [fichierOuvrir, fichierEnregistrerSous, fichierRefus]));

/** History and the part, in the third tier: features reordered and grouped, a view and a section saved (575). */
SHAPES.push(...tier(3, [historiqueOrdre, vueCoupeEnregistrees]));

/** Assemblies, further: a reference set of a part chosen by a component, an arrangement that lifts a lid. */
SHAPES.push(...tier(3, [jeuReference, arrangementOuvert]));

/** Appearance and materials, in the third tier: screws of an assembly painted, a plate given a library material and weighed. */
SHAPES.push(...tier(3, [peindreVis, platineAlu]));

/** A component placed on a slant by its axis, another by a turn, neither by a matrix (571). */
SHAPES.push(...tier(3, [axesInclines]));

/** Parametric, in the second tier: repeated features a count drives, the count changed and the part followed (574). */
HARDER.push(...tier(2, [roueRayons, brideTrousCercle, grilleTrous]));

/** Layers and what is shown, in the third tier: screws moved to a layer made invisible, every body hidden but the plate. */
SHAPES.push(...tier(3, [calqueVis, cacherSaufPlatine]));

/** Sessions, in the third tier: a part an earlier run made, reached by its name and placed again. */
SHAPES.push(...tier(3, [cadreReutilise]));

export const ALL = [...CASES, ...HARDER, ...SHAPES];
const TIERS = { 1: CASES, 2: HARDER, 3: SHAPES, all: ALL };

/** The cases named in a comma list, of any tier; for an empty one, those of `tier`: 1, 2, 3 or all. An unknown name or tier throws. */
export function chosen(list = "", from = "1") {
  const names = list.split(",").map((each) => each.trim()).filter(Boolean);
  if (names.length === 0) {
    const key = String(from || "1");
    if (!Object.hasOwn(TIERS, key)) throw new Error(`no tier ${from}; tiers: 1, 2, 3, all`);
    return TIERS[key];
  }
  return names.map((name) => {
    const found = ALL.find((each) => each.id === name);
    if (!found) throw new Error(`no case ${name}; cases: ${ALL.map((each) => each.id).join(", ")}`);
    return found;
  });
}
