// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { systemLanguage, type Language } from "../i18n/i18n";

/** A quote of the startup screen, in its original language, with a translation into each interface language it is not written in. */
export interface Quote {
  /** BCP 47 tag of `text`. */
  readonly lang: string;
  readonly text: string;
  /** Author, work, place in the work, year: checked against a primary or scholarly edition (decision 537). */
  readonly source: string;
  /** Tag of `source`; `lang` when absent. */
  readonly sourceLang?: string;
  readonly translation: Partial<Record<Language, string>>;
}

export const QUOTES: readonly Quote[] = [
  {
    lang: "fr",
    text: "Représenter sur une feuille de dessin qui n’a que deux dimensions […] tous les corps de la nature qui en ont trois.",
    source: "Gaspard Monge, Géométrie descriptive, 1799",
    translation: { en: "To represent on a sheet of drawing, which has only two dimensions, […] all the bodies of nature, which have three." },
  },
  {
    lang: "grc",
    text: "Σημεῖόν ἐστιν, οὗ μέρος οὐθέν.",
    source: "Euclid, Elements, book I, definition 1, c. 300 BC",
    sourceLang: "en",
    translation: { en: "A point is that which has no part.", fr: "Un point est ce qui n’a aucune partie." },
  },
  {
    lang: "la",
    text: "Haec autem ita fieri debent, ut habeatur ratio firmitatis, utilitatis, venustatis.",
    source: "Vitruvius, De architectura, I.3.2, c. 25 BC",
    sourceLang: "en",
    translation: { en: "All these must be built with due reference to durability, convenience, and beauty.", fr: "Tout cela doit être fait en tenant compte de la solidité, de l’utilité et de la beauté." },
  },
  {
    lang: "it",
    text: "La meccanica è il paradiso delle scienze matematiche, perché con quella si viene al frutto matematico.",
    source: "Leonardo da Vinci, Paris Manuscript E, fol. 8v, c. 1513",
    sourceLang: "en",
    translation: { en: "Mechanics is the paradise of the mathematical sciences, because by means of it one comes to the fruits of mathematics.", fr: "La mécanique est le paradis des sciences mathématiques, parce qu’avec elle on parvient au fruit des mathématiques." },
  },
  {
    lang: "it",
    text: "[L’universo] è scritto in lingua matematica, e i caratteri son triangoli, cerchi, ed altre figure geometriche.",
    source: "Galileo Galilei, Il Saggiatore, 1623",
    sourceLang: "en",
    translation: { en: "[The universe] is written in the language of mathematics, and its characters are triangles, circles and other geometric figures.", fr: "[L’univers] est écrit en langue mathématique, et ses caractères sont des triangles, des cercles et d’autres figures géométriques." },
  },
  {
    lang: "fr",
    text: "Ces longues chaînes de raisons, toutes simples et faciles, dont les géomètres ont coutume de se servir pour parvenir à leurs plus difficiles démonstrations […]",
    source: "René Descartes, Discours de la méthode, IIe partie, 1637",
    translation: { en: "Those long chains of reasons, all simple and easy, which geometers are accustomed to use to reach their most difficult demonstrations […]" },
  },
  {
    lang: "la",
    text: "Fundatur igitur Geometria in praxi Mechanica.",
    source: "Isaac Newton, Principia, preface, 1687",
    sourceLang: "en",
    translation: { en: "Geometry is therefore founded in mechanical practice.", fr: "La géométrie est donc fondée sur la pratique de la mécanique." },
  },
  {
    lang: "en",
    text: "Architecture aims at Eternity.",
    source: "Christopher Wren, “Of Architecture”, in Parentalia, 1750",
    translation: { fr: "L’architecture vise l’éternité." },
  },
  {
    lang: "fr",
    text: "Personne n’ignore que la chaleur peut être la cause du mouvement, qu’elle possède même une grande puissance motrice.",
    source: "Sadi Carnot, Réflexions sur la puissance motrice du feu, 1824",
    translation: { en: "Everyone knows that heat can be the cause of motion, that it even possesses great motive power." },
  },
  {
    lang: "en",
    text: "[Civil engineering is] the art of directing the great sources of power in Nature for the use and convenience of man.",
    source: "Thomas Tredgold, for the charter of the Institution of Civil Engineers, 1828",
    translation: { fr: "[Le génie civil est] l’art de diriger les grandes sources de puissance de la nature pour l’usage et la commodité de l’homme." },
  },
  {
    lang: "en",
    text: "We may say most aptly that the Analytical Engine weaves algebraical patterns just as the Jacquard-loom weaves flowers and leaves.",
    source: "Ada Lovelace, notes on the Analytical Engine, note A, 1843",
    translation: { fr: "Nous pouvons dire très justement que la machine analytique tisse des motifs algébriques comme le métier Jacquard tisse des fleurs et des feuilles." },
  },
  {
    lang: "fr",
    text: "L’algèbre n’est qu’une géométrie écrite, la géométrie n’est qu’une algèbre figurée.",
    source: "Sophie Germain, Pensées diverses, Œuvres philosophiques, 1896",
    translation: { en: "Algebra is but written geometry; geometry is but figured algebra." },
  },
  {
    lang: "en",
    text: "When you can measure what you are speaking about, and express it in numbers, you know something about it.",
    source: "William Thomson, Lord Kelvin, Electrical Units of Measurement, 1883",
    translation: { fr: "Quand on peut mesurer ce dont on parle et l’exprimer en nombres, on en sait quelque chose." },
  },
  {
    lang: "en",
    text: "[Engineering] is the art of doing that well with one dollar, which any bungler can do with two after a fashion.",
    source: "Arthur M. Wellington, The Economic Theory of the Location of Railways, 1887",
    translation: { fr: "[L’ingénierie] est l’art de bien faire avec un dollar ce que n’importe quel bousilleur fait tant bien que mal avec deux." },
  },
  {
    lang: "fr",
    text: "On a dit souvent que la géométrie est l’art de bien raisonner sur des figures mal faites.",
    source: "Henri Poincaré, Analysis situs, 1895",
    translation: { en: "It has often been said that geometry is the art of reasoning well on badly drawn figures." },
  },
  {
    lang: "fr",
    text: "Une maison est une machine à habiter.",
    source: "Le Corbusier, Vers une architecture, 1923",
    translation: { en: "A house is a machine for living in." },
  },
  {
    lang: "fr",
    text: "Les cubes, les cônes, les sphères, les cylindres ou les pyramides sont les grandes formes primaires […]",
    source: "Le Corbusier, Vers une architecture, 1923",
    translation: { en: "Cubes, cones, spheres, cylinders or pyramids are the great primary forms […]" },
  },
  {
    lang: "fr",
    text: "Il semble que la perfection soit atteinte non quand il n’y a plus rien à ajouter, mais quand il n’y a plus rien à retrancher.",
    source: "Antoine de Saint-Exupéry, Terre des hommes, chap. III, 1939",
    translation: { en: "It seems that perfection is attained not when there is nothing more to add, but when there is nothing more to take away." },
  },
  {
    lang: "en",
    text: "A mathematician, like a painter or a poet, is a maker of patterns.",
    source: "G. H. Hardy, A Mathematician’s Apology, 1940",
    translation: { fr: "Un mathématicien, comme un peintre ou un poète, est un faiseur de motifs." },
  },
  {
    lang: "en",
    text: "Everyone designs who devises courses of action aimed at changing existing situations into preferred ones.",
    source: "Herbert A. Simon, The Sciences of the Artificial, 1969",
    translation: { fr: "Conçoit quiconque imagine des façons d’agir destinées à changer une situation existante en une situation préférée." },
  },
  {
    lang: "en",
    text: "The programmer, like the poet, works only slightly removed from pure thought-stuff.",
    source: "Frederick P. Brooks, The Mythical Man-Month, chap. 1, 1975",
    translation: { fr: "Le programmeur, comme le poète, travaille à peine à l’écart de la pure matière de la pensée." },
  },
];

const LAST_KEY = "monge3d.splashQuote";
const PREFERENCES_KEY = "monge3d.preferences";

function storageOf(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** Any index but the one shown at the previous start, which is then remembered; without storage, any index. */
export function pickQuote(storage: Storage | undefined = storageOf(), random: () => number = Math.random, count = QUOTES.length): number {
  let last = -1;
  try {
    const saved = Number.parseInt(storage?.getItem(LAST_KEY) ?? "", 10);
    if (Number.isInteger(saved) && saved >= 0 && saved < count) last = saved;
  } catch {
    // Unreadable storage: the pick may repeat, never fail.
  }
  const span = last < 0 || count < 2 ? count : count - 1;
  let index = Math.min(span - 1, Math.floor(random() * span));
  if (last >= 0 && count >= 2 && index >= last) index++;
  try {
    storage?.setItem(LAST_KEY, String(index));
  } catch {
    // Full or refused: the next start may show the same one.
  }
  return index;
}

/** The splash runs before the preferences are applied, so it reads the saved choice itself. */
export function splashLanguage(storage: Storage | undefined = storageOf(), languages?: readonly string[]): Language {
  try {
    const saved = (JSON.parse(storage?.getItem(PREFERENCES_KEY) ?? "{}") as { language?: unknown }).language;
    if (saved === "en" || saved === "fr") return saved;
  } catch {
    // Unreadable or malformed: the system language decides.
  }
  return systemLanguage(languages);
}
