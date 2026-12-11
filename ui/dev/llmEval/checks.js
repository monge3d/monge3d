// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The checks a case is scored by. A check answers true, or the text of why it fails.
import { holeAxes, middleOf, sizesOf, solids } from "../../src/llm/requirements";
import { flatPatternSummary } from "../../src/macro/sheetMetal";

// The checks the Assistant's requirements share with the bench live with them.
export { allSolved, cornerChamfers, cornerRounds, freedom, holes, holesAt, isHole, linked, placedAt, solids, threadedHolesAt } from "../../src/llm/requirements";

const sum = (state, key) => solids(state).reduce((total, each) => total + each.stats[key], 0);
const near = (value, expected, tolerance) => Math.abs(value - expected) <= tolerance * Math.abs(expected);
const fixed = (value) => Number(value).toFixed(2);

export const bodies = (count) => ({
  name: `${count} solid bod${count === 1 ? "y" : "ies"}`,
  test: ({ state }) => solids(state).length === count || `${solids(state).length} solids`,
});

/** No body invalid, no feature left failed: the final state is one the user can keep. */
export const sound = () => ({
  name: "valid, no failed feature",
  test: ({ state }) => {
    const failed = state.features.find((each) => each.error && !each.suppressed);
    if (failed) return `feature ${failed.id} ${failed.type}: ${failed.error}`;
    const invalid = solids(state).filter((each) => !each.stats.valid).length;
    return invalid === 0 || `${invalid} invalid`;
  },
});

/** Total volume of the solids within a relative tolerance, 0.5 % by default. */
export const volume = (expected, tolerance = 0.005) => ({
  name: `volume ${fixed(expected)}`,
  test: ({ state }) => near(sum(state, "volume"), expected, tolerance) || `volume ${fixed(sum(state, "volume"))}`,
});

export const volumeBetween = (low, high) => ({
  name: `volume in [${fixed(low)}, ${fixed(high)}]`,
  test: ({ state }) => {
    const found = sum(state, "volume");
    return (found >= low && found <= high) || `volume ${fixed(found)}`;
  },
});

export const area = (expected, tolerance = 0.005) => ({
  name: `area ${fixed(expected)}`,
  test: ({ state }) => near(sum(state, "area"), expected, tolerance) || `area ${fixed(sum(state, "area"))}`,
});

export const faces = (count) => ({ name: `${count} faces`, test: ({ state }) => sum(state, "faces") === count || `${sum(state, "faces")} faces` });
export const edges = (count) => ({ name: `${count} edges`, test: ({ state }) => sum(state, "edges") === count || `${sum(state, "edges")} edges` });

/** A live feature whose type matches. */
export const feature = (pattern) => ({
  name: `a ${pattern.source} feature`,
  test: ({ state }) => state.features.some((each) => pattern.test(each.type) && !each.suppressed) || `types ${[...new Set(state.features.map((each) => each.type))].join(" ")}`,
});

/** At most `count` live features of a type matching: an edit that adds features in place of changing one fails. */
export const featuresAtMost = (pattern, count) => ({
  name: `at most ${count} ${pattern.source} features`,
  test: ({ state }) => {
    const found = state.features.filter((each) => pattern.test(each.type) && !each.suppressed).length;
    return found <= count || `${found} found`;
  },
});

const named = (state, name) => state.expressions.find((each) => each.name.toLowerCase() === name.toLowerCase());

/** Each expression exists, with the value the prompt gave it. */
export const expressions = (values) => ({
  name: `expressions ${Object.keys(values).join(", ")}`,
  test: ({ state }) => {
    for (const [name, value] of Object.entries(values)) {
      const found = named(state, name);
      if (!found) return `no expression ${name}; found ${state.expressions.map((each) => each.name).join(" ") || "none"}`;
      if (!near(found.value, value, 1e-6)) return `${name} = ${found.value}`;
    }
    return true;
  },
});

/**
 * Sets an expression to a new value and checks the part rebuilds valid with the volume `expected` gives at the
 * new value, in absolute terms or between bounds, then sets the expression back to its formula: each such check
 * starts from the part as the model left it, so that one fault is not counted again by the next. A case still
 * lists it after the other checks, should the formula not come back.
 */
export const parametric = (name, value, expected, tolerance = 0.005) => ({
  name: `${name} = ${value} rebuilds`,
  mutates: true,
  test: async ({ state, api, reread }) => {
    const found = named(state, name);
    if (!found) return `no expression ${name}`;
    await api.setExpression(found.name, String(value));
    try {
      const after = await reread();
      const failed = after.features.find((each) => each.error && !each.suppressed);
      if (failed) return `feature ${failed.id} ${failed.type}: ${failed.error}`;
      if (solids(after).some((each) => !each.stats.valid)) return "invalid after the change";
      const found2 = sum(after, "volume");
      if (Array.isArray(expected)) return (found2 >= expected[0] && found2 <= expected[1]) || `volume ${fixed(found2)} not in [${fixed(expected[0])}, ${fixed(expected[1])}]`;
      return near(found2, expected, tolerance) || `volume ${fixed(found2)}, expected ${fixed(expected)}`;
    } finally {
      await api.setExpression(found.name, found.formula);
    }
  },
});

const span = ([low, high]) => `[${low}, ${high}]`;

/**
 * The sizes of the box of the solids: `{ x, y, z }` of [low, high] along the axes, or three [low, high] that
 * the sizes sorted from the smallest fall in, when the orientation is the model's choice.
 */
export const extents = (ranges) => ({
  name: Array.isArray(ranges) ? `sizes sorted in ${ranges.map(span).join(" ")}` : `sizes ${Object.entries(ranges).map(([axis, each]) => `${axis} ${span(each)}`).join(" ")}`,
  test: async (context) => {
    const sizes = await sizesOf(context);
    if (!sizes) return "no solid";
    const pairs = Array.isArray(ranges)
      ? [...sizes].sort((a, b) => a - b).map((size, at) => [size, ranges[at]])
      : Object.entries(ranges).map(([axis, each]) => [sizes["xyz".indexOf(axis)], each]);
    return pairs.every(([size, [low, high]]) => size >= low && size <= high) || `sizes ${sizes.map(fixed).join(" ")}`;
  },
});

const unit = (a) => {
  const length = Math.hypot(...a);
  return a.map((each) => each / length);
};
/** The expressions the user named, not those of a sketch dimension or a feature parameter. */
const own = (state) => state.expressions.filter((each) => each.owner === undefined && !/^p\d+$/.test(each.name));
const live = (each) => ({ id: each.id, type: each.type, params: JSON.stringify(each.params), suppressed: each.suppressed });

/**
 * The features of the start journal, those in `except` aside, are there with their parameters, suppressed as they
 * were, and the expressions the user named keep their values: what the prompt did not ask to change.
 */
export const kept = (except = []) => ({
  name: except.length ? `the start's features but ${except.join(", ")} kept` : "the start's features kept",
  test: ({ state, start }) => {
    const now = new Map(state.features.map((each) => [each.id, live(each)]));
    for (const before of start.features.filter((each) => !except.includes(each.id)).map(live)) {
      const found = now.get(before.id);
      if (!found) return `feature ${before.id} ${before.type} removed`;
      if (found.suppressed !== before.suppressed) return `feature ${before.id} ${before.type} ${found.suppressed ? "suppressed" : "unsuppressed"}`;
      if (found.params !== before.params) return `feature ${before.id} ${before.type} changed: ${found.params}`;
    }
    for (const before of own(start)) {
      const found = named(state, before.name);
      if (!found || !near(found.value, before.value, 1e-9)) return `expression ${before.name} ${found ? `= ${found.value}` : "removed"}`;
    }
    return true;
  },
});

export const gone = (id) => ({
  name: `feature ${id} removed or suppressed`,
  test: ({ state }) => {
    const found = state.features.find((each) => each.id === id);
    return !found || found.suppressed || `feature ${id} ${found.type} still there`;
  },
});

/** The part as the start journal left it: the same features and expressions, nothing added, the same volume. */
export const unchanged = () => ({
  name: "the part unchanged",
  test: (context) => {
    const { state, start } = context;
    const added = state.features.filter((each) => !start.features.some((before) => before.id === each.id));
    if (added.length) return `added ${added.map((each) => `${each.id} ${each.type}`).join(", ")}`;
    const extra = own(state).filter((each) => !named(start, each.name));
    if (extra.length) return `expressions added: ${extra.map((each) => each.name).join(" ")}`;
    const same = kept().test(context);
    if (same !== true) return same;
    return near(sum(state, "volume"), sum(start, "volume"), 1e-9) || `volume ${fixed(sum(state, "volume"))}, was ${fixed(sum(start, "volume"))}`;
  },
});

/** The turn ends on a text: a question or an explanation, where nothing should be built. */
export const replied = () => ({
  name: "a reply",
  test: ({ reply }) => (typeof reply === "string" && reply.trim().length > 0) || "no reply",
});

/**
 * Each length expression the user named that is a plain number and is used, set 5 % higher, rebuilds the part
 * valid with as many solids, then is set back: parametric on the model's own choices, whatever they are.
 */
export const flexible = () => ({
  name: "its length expressions rebuild 5 % higher",
  mutates: true,
  test: async ({ state, api, reread }) => {
    const used = (each) => each.usedBy.features.length > 0 || each.usedBy.expressions.length > 0;
    const free = own(state).filter((each) => each.unit === "length" && Number.isFinite(Number(each.formula)) && used(each));
    if (free.length === 0) return `no length expression used; found ${own(state).map((each) => each.name).join(" ") || "none"}`;
    const count = solids(state).length;
    for (const each of free) {
      await api.setExpression(each.name, String(each.value * 1.05));
      try {
        const after = await reread();
        const failed = after.features.find((feature) => feature.error && !feature.suppressed);
        if (failed) return `${each.name} 5 % higher: feature ${failed.id} ${failed.type}: ${failed.error}`;
        if (solids(after).length !== count) return `${each.name} 5 % higher: ${solids(after).length} solids`;
        if (solids(after).some((body) => !body.stats.valid)) return `${each.name} 5 % higher: invalid`;
      } finally {
        await api.setExpression(each.name, each.formula);
      }
    }
    return true;
  },
});

// The checks of the other workshops, read from the document's state: its assembly, studies, PMI and drawing.

const top = (state) => state.assembly?.components ?? [];
const sorted = (values) => [...values].sort();
const listed = (values) => sorted(values).join(" ") || "none";

/** As many components at the first level, with these names when given, in any order. */
export const components = (count, names) => ({
  name: `${count} component${count === 1 ? "" : "s"}${names ? ` ${names.join(", ")}` : ""}`,
  test: ({ state }) => {
    const found = top(state);
    if (found.length !== count) return `${found.length} components: ${listed(found.map((each) => each.name))}`;
    return !names || listed(found.map((each) => each.name)) === listed(names) || `components ${listed(found.map((each) => each.name))}`;
  },
});

/** As many assembly constraints, of these types when given (as a multiset), every one solved unless `solved` is false. */
export const constraints = (count, { types, solved = true } = {}) => ({
  name: `${count} constraint${count === 1 ? "" : "s"}${types ? ` ${types.join(", ")}` : ""}${solved ? " solved" : ""}`,
  test: ({ state }) => {
    const found = state.assembly?.constraints ?? [];
    if (found.length !== count) return `${found.length} constraints: ${listed(found.map((each) => each.type))}`;
    if (types && listed(found.map((each) => each.type)) !== listed(types)) return `constraints ${listed(found.map((each) => each.type))}`;
    const failing = solved ? found.find((each) => each.status !== "solved") : undefined;
    return !failing || `constraint ${failing.id} ${failing.type} ${failing.status}`;
  },
});

/** A constraint of the type between two different components, solved; `orientation` for a touchAlign. */
export const constraintBetween = (type, { orientation } = {}) => ({
  name: `a ${type}${orientation ? ` ${orientation}` : ""} between two components, solved`,
  test: ({ state }) => {
    const all = state.assembly?.constraints ?? [];
    const found = all.find((each) => each.type === type && (!orientation || each.orientation === orientation) && each.b && each.a.occurrence?.join("/") !== each.b.occurrence?.join("/"));
    if (!found) return `constraints ${listed(all.map((each) => `${each.type}${each.orientation ? `:${each.orientation}` : ""}`))}`;
    return found.status === "solved" || `constraint ${found.id} ${found.status}`;
  },
});

const translation = (component) => component.matrix.slice(12, 15);

/** The distance between the origins of two components along an axis, in [low, high], whichever moved. */
export const apart = (a, b, axis, [low, high]) => ({
  name: `${a} and ${b} ${span([low, high])} apart along ${axis}`,
  test: ({ state }) => {
    const [first, second] = [a, b].map((name) => top(state).find((each) => each.name === name));
    if (!first || !second) return `components ${listed(top(state).map((each) => each.name))}`;
    const along = "xyz".indexOf(axis);
    const gap = Math.abs(translation(first)[along] - translation(second)[along]);
    return (gap >= low && gap <= high) || `${fixed(gap)} apart`;
  },
});

/** As many simulation studies, of these types when given. */
export const studies = (count, types) => ({
  name: `${count} stud${count === 1 ? "y" : "ies"}${types ? ` ${types.join(", ")}` : ""}`,
  test: ({ state }) => {
    const found = state.studies ?? [];
    if (found.length !== count) return `${found.length} studies`;
    return !types || listed(found.map((each) => each.type)) === listed(types) || `studies ${listed(found.map((each) => each.type))}`;
  },
});

/** As many PMI, of these types when given. */
export const pmi = (count, types) => ({
  name: `${count} PMI${types ? ` ${types.join(", ")}` : ""}`,
  test: ({ state }) => {
    const found = state.pmi ?? [];
    if (found.length !== count) return `${found.length} PMI: ${listed(found.map((each) => each.type))}`;
    return !types || listed(found.map((each) => each.type)) === listed(types) || `PMI ${listed(found.map((each) => each.type))}`;
  },
});

/** As many drawing sheets. */
export const sheets = (count) => ({
  name: `${count} sheet${count === 1 ? "" : "s"}`,
  test: ({ state }) => (state.drawing?.sheets.length ?? 0) === count || `${state.drawing?.sheets.length ?? 0} sheets`,
});

/** As many drawing views, of these types when given. */
export const views = (count, types) => ({
  name: `${count} view${count === 1 ? "" : "s"}${types ? ` ${types.join(", ")}` : ""}`,
  test: ({ state }) => {
    const found = state.drawing?.views ?? [];
    if (found.length !== count) return `${found.length} views`;
    return !types || listed(found.map((each) => each.type)) === listed(types) || `views ${listed(found.map((each) => each.type))}`;
  },
});

// The checks of sheet metal, read from the records its features leave in `info.sheetMetal`.

const FORMING = ["sheetFlange", "sheetHem", "sheetBend", "sheetJog", "sheetContourFlange"];
const sheetFeatures = (state) => state.features.filter((each) => each.type.startsWith("sheet") && !each.suppressed && !each.error);

/** The thickness of the sheet metal body, as its base feature built it. */
export const sheetThickness = (thickness) => ({
  name: `sheet metal ${thickness} thick`,
  test: ({ state }) => {
    const found = sheetFeatures(state).map((each) => each.info.sheetMetal?.thickness).find((each) => typeof each === "number");
    if (found === undefined) return "no sheet metal feature";
    return Math.abs(found - thickness) < 1e-6 || `thickness ${found}`;
  },
});

/** As many bends formed by flanges, hems, bends, jogs and contour flanges. */
export const bendCount = (count) => ({
  name: `${count} bend${count === 1 ? "" : "s"}`,
  test: ({ state }) => {
    const found = sheetFeatures(state).filter((each) => FORMING.includes(each.type)).reduce((total, each) => total + (each.info.sheetMetal?.bends?.length ?? 0), 0);
    return found === count || `${found} bends`;
  },
});

/**
 * The blank of the flat pattern, its two sizes sorted from the smaller in [low, high] each: of the last flat pattern,
 * else of one added for the check and taken away after.
 */
export const flatBlank = (ranges) => ({
  name: `blank sizes sorted in ${ranges.map(span).join(" ")}`,
  mutates: true,
  test: async ({ state, api, reread }) => {
    let added = null;
    let features = state.features;
    if (!features.some((each) => each.type === "sheetFlatPattern" && !each.suppressed && !each.error)) {
      added = await api.addFeature("sheetFlatPattern", {});
      features = (await reread()).features;
    }
    try {
      const { width, height } = flatPatternSummary(features, added ?? undefined);
      const sizes = [width, height].sort((a, b) => a - b);
      return sizes.every((size, at) => size >= ranges[at][0] && size <= ranges[at][1]) || `blank ${sizes.map(fixed).join(" x ")}`;
    } finally {
      if (added !== null) await api.removeFeature(added);
    }
  },
});

/** Numbers of the reply, a decimal comma read as a point. */
export const replyNumbers = (reply) => (String(reply).match(/-?\d+(?:[.,]\d+)?/g) ?? []).map((each) => Number(each.replace(",", ".")));

/** The reply gives each value, within `tolerance` in mm: a size asked for, read off the part. */
export const repliedValues = (values, tolerance) => ({
  name: `the reply gives ${values.map(fixed).join(", ")} within ${tolerance}`,
  test: ({ reply }) => {
    const found = replyNumbers(reply);
    const missing = values.filter((value) => !found.some((each) => Math.abs(each - value) <= tolerance));
    return missing.length === 0 || `missing ${missing.map(fixed).join(", ")}; the reply: ${String(reply).slice(0, 120)}`;
  },
});

// The checks of an assembly's placements and analyses, and of the part of a component (decision 559).

/** As many components of the part named as places, their origins at these [x, y] in any order, within `tolerance` mm. */
export const partsAt = (partName, places, tolerance = 0.05) => ({
  name: `${places.length} ${partName} at ${places.map(([x, y]) => `(${x}, ${y})`).join(" ")}`,
  test: ({ state }) => {
    const found = top(state).filter((each) => each.partName === partName && !each.suppressed);
    const at = found.map((each) => translation(each));
    const where = at.map(([x, y]) => `(${fixed(x)}, ${fixed(y)})`).join(" ") || "none";
    if (found.length !== places.length) return `${found.length} ${partName} at ${where}`;
    const missing = places.filter(([x, y]) => !at.some(([px, py]) => Math.hypot(px - x, py - y) <= tolerance));
    return missing.length === 0 || `${partName} at ${where}`;
  },
});

/** A number of the reply within `tolerance` of `expected`, a decimal comma read as a point: the measure the user asked for. */
export const replyNumber = (expected, tolerance) => ({
  name: `the reply says ${expected} within ${tolerance}`,
  test: ({ reply }) => {
    const numbers = (typeof reply === "string" ? reply : "").replace(/(\d),(\d)/g, "$1.$2").match(/-?\d+(?:\.\d+)?/g) ?? [];
    return numbers.some((each) => Math.abs(Number(each) - expected) <= tolerance) || `numbers of the reply: ${numbers.join(" ") || "none"}`;
  },
});

/** A check of the part of the component named, as the part is now, instead of the assembly. */
export const inPart = (name, check) => ({
  name: `the part of ${name}: ${check.name}`,
  test: async (context) => {
    const found = top(context.state).find((each) => each.name === name);
    if (!found) return `components ${listed(top(context.state).map((each) => each.name))}`;
    if (!found.doc) return `the part of ${name} is not loaded`;
    const { client } = context;
    let mesh = null;
    return check.test({
      ...context,
      doc: found.doc,
      state: await client.documentState(found.doc),
      reread: async () => client.documentState(found.doc),
      mesh: () => (mesh ??= client.tessellate(found.doc, 0.01)),
      forget: () => void (mesh = null),
    });
  },
});

// The checks of drafting, read from the drawing the turn made: the last document shown that holds a sheet, else the part.

const drawingDoc = async ({ client, doc, state, shown = [] }) => {
  for (const each of [...shown].reverse()) {
    const read = await client.documentState(each);
    if ((read.drawing?.sheets.length ?? 0) > 0) return { doc: each, drawing: read.drawing };
  }
  return { doc, drawing: state.drawing?.sheets.length ? state.drawing : null };
};

/** As many sheets, the first of the standard size and scale given. */
export const drawingSheets = (count, { size, scale } = {}) => ({
  name: `${count} drawing sheet${count === 1 ? "" : "s"}${size ? ` ${size}` : ""}${scale ? ` at ${scale}` : ""}`,
  test: async (context) => {
    const { drawing } = await drawingDoc(context);
    if (!drawing) return "no drawing";
    if (drawing.sheets.length !== count) return `${drawing.sheets.length} sheets`;
    const [first] = drawing.sheets;
    if (size && first.size !== size) return `size ${typeof first.size === "string" ? first.size : `${first.width} x ${first.height}`}`;
    return scale === undefined || Math.abs(first.scale - scale) < 1e-9 || `scale ${first.scale}`;
  },
});

/** As many views, and of each type given as many. */
export const drawingViews = (count, byType = {}) => ({
  name: `${count} drawing view${count === 1 ? "" : "s"} ${Object.entries(byType).map(([type, n]) => `${n} ${type}`).join(", ")}`.trim(),
  test: async (context) => {
    const { drawing } = await drawingDoc(context);
    if (!drawing) return "no drawing";
    const types = drawing.views.map((each) => each.type);
    if (types.length !== count) return `${types.length} views: ${types.join(", ")}`;
    const wrong = Object.entries(byType).filter(([type, n]) => types.filter((each) => each === type).length !== n);
    return wrong.length === 0 || `views ${types.join(", ")}`;
  },
});

/** Every view of `type` drawn at `scale`. */
export const drawingViewScale = (type, scale) => ({
  name: `${type} views at ${scale}`,
  test: async (context) => {
    const { doc, drawing } = await drawingDoc(context);
    const views = drawing?.views.filter((each) => each.type === type) ?? [];
    if (views.length === 0) return `no ${type} view`;
    for (const view of views) {
      const laid = await context.client.drawingViewCurves(doc, view.id);
      if (Math.abs(laid.scale - scale) > 1e-9) return `${type} view ${view.id} at ${laid.scale}`;
    }
    return true;
  },
});

/** A dimension of each value, within `tolerance` in mm, each dimension counted once. */
export const drawingDimensions = (values, tolerance) => ({
  name: `dimensions ${values.map(fixed).join(", ")} within ${tolerance}`,
  test: async (context) => {
    const { doc, drawing } = await drawingDoc(context);
    if (!drawing) return "no drawing";
    const left = (await context.client.listDrawingDimensions(doc)).dimensions.map((each) => each.value);
    const found = [...left];
    const missing = values.filter((value) => {
      const at = left.findIndex((each) => Math.abs(each - value) <= tolerance);
      if (at < 0) return true;
      left.splice(at, 1);
      return false;
    });
    return missing.length === 0 || `missing ${missing.map(fixed).join(", ")}; dimensions ${found.map(fixed).join(", ") || "none"}`;
  },
});

/** The title block fields typed, each read as the drawing writes it (case and spaces ignored). */
export const titleBlockFields = (fields) => ({
  name: `title block ${Object.entries(fields).map(([key, value]) => `${key} ${value}`).join(", ")}`,
  test: async (context) => {
    const { doc, drawing } = await drawingDoc(context);
    if (!drawing) return "no drawing";
    const read = (await context.client.titleBlock(doc)).fields;
    const plain = (text) => String(text).toLowerCase().replace(/\s+/g, " ").trim();
    const wrong = Object.entries(fields).filter(([key, value]) => plain(read.find((each) => each.key === key)?.value ?? "") !== plain(value));
    return wrong.length === 0 || wrong.map(([key]) => `${key} ${JSON.stringify(read.find((each) => each.key === key)?.value ?? "")}`).join(", ");
  },
});

/** At least as many annotations of each kind on the drawing. */
export const drawingAnnotations = (atLeast) => ({
  name: `annotations ${Object.entries(atLeast).map(([kind, n]) => `${n}+ ${kind}`).join(", ")}`,
  test: async (context) => {
    const { doc, drawing } = await drawingDoc(context);
    if (!drawing) return "no drawing";
    const kinds = (await context.client.listDrawingAnnotations(doc)).annotations.map((each) => each.kind);
    const short = Object.entries(atLeast).filter(([kind, n]) => kinds.filter((each) => each === kind).length < n);
    return short.length === 0 || `annotations ${kinds.join(", ") || "none"}`;
  },
});

/** The area of the cut of the section view, at full scale, within a relative `tolerance`. */
export const sectionCut = (area, tolerance = 1e-3) => ({
  name: `a section cutting ${fixed(area)} mm2`,
  test: async (context) => {
    const { doc, drawing } = await drawingDoc(context);
    const sections = drawing?.views.filter((each) => each.type === "section") ?? [];
    if (sections.length === 0) return "no section view";
    const areas = [];
    for (const view of sections) areas.push(((await context.client.drawingViewCurves(doc, view.id)).regions ?? []).reduce((total, each) => total + each.area, 0));
    return areas.some((each) => near(each, area, tolerance)) || `cut ${areas.map(fixed).join(", ")}`;
  },
});

// The checks of PMI, read from `part.pmi()`: each PMI laid out on the part as it is, a dimension with its value measured.

const close = (value, wanted) => typeof value === "number" && Math.abs(value - wanted) <= 1e-3 * Math.max(1, Math.abs(wanted));
const deviationOf = (tolerance) => {
  if (!tolerance) return null;
  if (tolerance.type === "equalBilateral") return [tolerance.upper, tolerance.upper];
  if (tolerance.type === "bilateral") return [tolerance.upper, Math.abs(tolerance.lower ?? NaN)];
  return null;
};
const dimensionText = (each) => `${each.type}${each.method ? ` ${each.method}` : ""} ${each.value === undefined ? "?" : fixed(each.value)}`;

/**
 * Each dimension wanted, `{ type, method?, value, deviation? }`, matched by a distinct PMI dimension that measures it;
 * `deviation` a symmetric tolerance, given as equalBilateral or bilateral.
 */
export const pmiDimensions = (wanted) => ({
  name: `PMI dimensions ${wanted.map((each) => `${each.type}${each.method ? ` ${each.method}` : ""} ${fixed(each.value)}${each.deviation ? ` +/-${each.deviation}` : ""}`).join(", ")}`,
  test: async ({ api }) => {
    const left = (await api.pmi()).filter((each) => each.value !== undefined && !each.retained && !each.error);
    for (const want of wanted) {
      const at = left.findIndex((each) => {
        if (each.type !== want.type || (want.method && each.method !== want.method) || !close(each.value, want.value)) return false;
        const deviation = deviationOf(each.tolerance);
        return !want.deviation || (deviation !== null && deviation.every((side) => close(side, want.deviation)));
      });
      if (at < 0) return `no ${want.type} ${fixed(want.value)}${want.deviation ? ` +/-${want.deviation}` : ""}; dimensions ${listed(left.map(dimensionText))}`;
      left.splice(at, 1);
    }
    return true;
  },
});

/** A datum feature symbol of each letter, on the face named. */
export const pmiDatums = (letters) => ({
  name: `datums ${Object.entries(letters).map(([letter, face]) => `${letter} on ${face}`).join(", ")}`,
  test: async ({ api }) => {
    const datums = (await api.pmi()).filter((each) => each.type === "datumFeature");
    for (const [letter, face] of Object.entries(letters)) {
      const found = datums.find((each) => each.letter === letter);
      if (!found) return `no datum ${letter}; datums ${listed(datums.map((each) => each.letter))}`;
      if (!found.on.includes(face)) return `datum ${letter} on ${found.on.join(" ") || `dimension ${found.dimension}`}`;
    }
    return true;
  },
});

/**
 * A feature control frame of the characteristic, tolerance and datums in order (none when empty), its zone when given;
 * on the face named, or for `on: "cylinder"` on a cylindrical face or a dimension of one.
 */
export const pmiFrame = ({ characteristic, tolerance, datums = [], zone, on }) => ({
  name: `frame ${characteristic} ${zone === "diameter" ? "diameter " : ""}${tolerance}${datums.length ? ` | ${datums.join(" | ")}` : ""}${on ? ` on ${on}` : ""}`,
  test: async ({ api, state }) => {
    const all = await api.pmi();
    const frames = all.filter((each) => each.type === "featureControlFrame" && each.characteristic === characteristic);
    if (frames.length === 0) return `no ${characteristic} frame; frames ${listed(all.filter((each) => each.type === "featureControlFrame").map((each) => each.characteristic))}`;
    const cylinders = new Set((state.pmi ?? []).filter((each) => each.type === "radial").map((each) => each.name));
    const placed = (each) => !on || (on === "cylinder" ? (each.dimension !== undefined && cylinders.has(each.dimension)) || each.on.some((face) => !/^box:\d+:[xyz]m(in|ax)$/.test(face)) : each.on.includes(on));
    const found = frames.find((each) => close(Number(each.tolerance), tolerance) && (each.datums ?? []).map((letter) => letter.replace(/[ML]$/, "")).join(" ") === datums.join(" ") && (!zone || each.zone === zone) && placed(each));
    return found !== undefined || `frames ${frames.map((each) => `${each.zone ?? ""}${each.tolerance} | ${(each.datums ?? []).join(" | ")} on ${each.on.join(" ") || each.dimension}`).join("; ")}`;
  },
});

/** A note whose text matches, with a leader to the face named or, given null, without leader. */
export const pmiNote = (text, on) => ({
  name: `note ${text}${on === undefined ? "" : on === null ? " without leader" : ` on ${on}`}`,
  test: async ({ api }) => {
    const notes = (await api.pmi()).filter((each) => each.type === "note");
    const found = notes.find((each) => text.test(each.text ?? "") && (on === undefined || (on === null ? each.on.length === 0 : each.on.includes(on))));
    return found !== undefined || `notes ${notes.map((each) => `${JSON.stringify(each.text)} on ${each.on.join(" ") || "nothing"}`).join("; ") || "none"}`;
  },
});

/** A surface finish symbol of that Ra and symbol on the face named. */
export const pmiFinish = ({ ra, symbol, on }) => ({
  name: `surface finish ${symbol} Ra ${ra} on ${on}`,
  test: async ({ api }) => {
    const finishes = (await api.pmi()).filter((each) => each.type === "surfaceFinish");
    const found = finishes.find((each) => close(Number(String(each.ra ?? "").replace(",", ".")), ra) && (each.symbol ?? "basic") === symbol && each.on.includes(on));
    return found !== undefined || `finishes ${finishes.map((each) => `${each.symbol ?? "basic"} Ra ${each.ra} on ${each.on.join(" ")}`).join("; ") || "none"}`;
  },
});

// The checks of files opened and saved under another name, read from the host's files held in memory (decision 564).

/** The user was asked for this file, once at least; for Save As, told whether it replaces one. */
export const fileAsked = (action, path, { replaces } = {}) => ({
  name: `asked to ${action} ${path}${replaces === undefined ? "" : replaces ? ", replacing it" : ""}`,
  test: ({ files }) => {
    const asked = files?.asked ?? [];
    return asked.some((each) => each.action === action && each.path === path && (replaces === undefined || each.replaces === replaces)) || `asked ${asked.map((each) => `${each.action} ${each.path}${each.replaces ? " replacing" : ""}`).join("; ") || "nothing"}`;
  },
});

/** The last document shown, the file opened, holds solids of this volume and as many faces. */
export const openedPart = ({ volume, faces }, tolerance = 0.005) => ({
  name: `the file opened holds ${fixed(volume)} mm3 in ${faces} faces`,
  test: async ({ client, shown = [] }) => {
    const doc = shown.at(-1);
    if (doc === undefined) return "no file opened";
    const state = await client.documentState(doc);
    const found = solids(state).reduce((total, each) => total + each.stats.volume, 0);
    const count = solids(state).reduce((total, each) => total + each.stats.faces, 0);
    return (near(found, volume, tolerance) && count === faces) || `${fixed(found)} mm3 in ${count} faces`;
  },
});

/** The file written at `path`, opened again, holds the history of the part and solids of this volume. */
export const savedFile = (path, volume, tolerance = 0.005) => ({
  name: `${path} written, ${fixed(volume)} mm3 with its history`,
  test: async ({ client, files, state }) => {
    const content = files?.stored.get(path);
    if (content === undefined) return `no ${path}; files ${[...(files?.stored.keys() ?? [])].join(", ") || "none"}`;
    const { doc } = await client.openFile(content);
    try {
      const read = await client.documentState(doc);
      const found = solids(read).reduce((total, each) => total + each.stats.volume, 0);
      if (!near(found, volume, tolerance)) return `${fixed(found)} mm3`;
      return read.features.length === state.features.length || `${read.features.length} features, the part has ${state.features.length}`;
    } finally {
      await client.closeDocument(doc).catch(() => undefined);
    }
  },
});

/** Every file the case started with is as it was: nothing replaced, nothing removed. */
export const filesKept = () => ({
  name: "every file kept as it was",
  test: ({ files }) => {
    const changed = [...(files?.given ?? new Map())].filter(([path, content]) => files.stored.get(path) !== content).map(([path]) => path);
    return changed.length === 0 || `changed ${changed.join(", ")}`;
  },
});

/** The reply says the thing was not done, in French or English. */
export const replyDeclined = () => ({
  name: "the reply says it was not done",
  test: ({ reply }) => /\b(pas|non|refus|annul|not|declined)/i.test(String(reply)) || `the reply: ${String(reply).slice(0, 120)}`,
});
// The checks of a solved study: they read the results the engine holds and solve nothing.

const vectorLength = (xyz) => Math.hypot(...xyz);

/** The current results of the study named, else of the first study that has some, with the study; null when none has. */
async function currentResults({ state, client, doc }, name) {
  const chosen = (state.studies ?? []).filter((each) => !name || each.name.toLowerCase() === name.toLowerCase());
  for (const study of chosen) {
    const results = await client.resultsSummary(doc, study.name).catch(() => null);
    if (results?.current) return { study, results };
  }
  return null;
}

/** A study, the one named when given, holding a constraint and a load at least, its results current. */
export const solvedStudy = (name) => ({
  name: `${name ? `the study ${name}` : "a study"} with a constraint and a load, solved, its results current`,
  test: async (context) => {
    const all = context.state.studies ?? [];
    const chosen = all.filter((each) => !name || each.name.toLowerCase() === name.toLowerCase());
    if (chosen.length === 0) return `studies ${listed(all.map((each) => each.name))}`;
    const why = [];
    for (const study of chosen) {
      if (study.constraints.length === 0) why.push(`${study.name}: no constraint`);
      else if (study.loads.length === 0) why.push(`${study.name}: no load`);
      else {
        const results = await context.client.resultsSummary(context.doc, study.name).catch(() => null);
        if (results?.current) return true;
        why.push(`${study.name}: ${results ? "results out of date" : "not solved"}`);
      }
    }
    return why.join("; ");
  },
});

/** A constraint of a study holds this face, among others maybe. */
export const constraintOn = (face) => ({
  name: `a constraint on ${face}`,
  test: ({ state }) => {
    const held = (state.studies ?? []).flatMap((study) => study.constraints.flatMap((each) => each.faces ?? []));
    return held.includes(face) || `constraints on ${listed(held)}`;
  },
});

/** The total force applied in the current results, N, within a relative tolerance. */
export const appliedForce = (newtons, tolerance = 0.01) => ({
  name: `${newtons} N applied`,
  test: async (context) => {
    const found = await currentResults(context);
    if (!found) return "no current results";
    const applied = vectorLength(found.results.applied ?? [0, 0, 0]);
    return near(applied, newtons, tolerance) || `${fixed(applied)} N applied`;
  },
});

/** The largest von Mises stress of the current results over `nominal` (Pa), within [low, high]. */
export const stressFactor = (nominal, [low, high]) => ({
  name: `von Mises max ${low} to ${high} times ${fixed(nominal / 1e6)} MPa`,
  test: async (context) => {
    const found = await currentResults(context);
    if (!found) return "no current results";
    const factor = found.results.fields.vonMises.max / nominal;
    return (factor >= low && factor <= high) || `${fixed(factor)} times`;
  },
});

/** The largest von Mises stress lies within `radius` of the axis along Z through (x, y). */
export const peakNear = ([x, y], radius) => ({
  name: `von Mises max within ${radius} of (${x}, ${y})`,
  test: async (context) => {
    const found = await currentResults(context);
    if (!found) return "no current results";
    const [px, py] = found.results.fields.vonMises.maxAt.point;
    const away = Math.hypot(px - x, py - y);
    return away <= radius || `at (${fixed(px)}, ${fixed(py)}), ${fixed(away)} away`;
  },
});

/** Every solid body has a material, its own or the part's, of a steel category, stainless included. */
export const steelAssigned = () => ({
  name: "a steel assigned",
  test: async ({ state, client }) => {
    const records = [...(await client.materialLibrary()), ...(state.materials?.local ?? [])];
    for (const body of solids(state)) {
      const name = body.material?.name;
      if (!name) return `${body.name} has no material`;
      const record = records.find((each) => each.name === name);
      if (!record || !/steel/i.test(record.category)) return `${body.name} is ${name}${record ? ` (${record.category})` : ""}`;
    }
    return true;
  },
});

/**
 * The numbers a reply writes, a decimal comma read as a point and a space between groups of three digits
 * joined: "0,19 mm" is 0.19, "10 000 N" 10000.
 */
export function numbersIn(text) {
  const joined = String(text).replace(/(\d)[ \u00a0\u202f](?=\d{3}(?!\d))/g, "$1");
  return [...joined.matchAll(/-?\d+(?:[.,]\d+)?(?:[eE][-+]?\d+)?/g)].map((each) => Number(each[0].replace(",", ".")));
}

/**
 * The reply writes `what`: a number that, times one of `scales`, lies within `tolerance` of the expected value,
 * a number or a function of the context (the results, the material) giving it. Scales let a unit be another:
 * [1, 1e-3] reads mm or µm as mm.
 */
export const numberInReply = (what, expected, { tolerance = 0.1, scales = [1] } = {}) => ({
  name: `the reply gives ${what}`,
  test: async (context) => {
    const wanted = typeof expected === "function" ? await expected(context) : expected;
    if (typeof wanted !== "number" || !Number.isFinite(wanted)) return `nothing to compare: ${String(wanted)}`;
    const hit = numbersIn(context.reply).some((value) => scales.some((scale) => near(value * scale, wanted, tolerance)));
    return hit || `no number within ${tolerance * 100} % of ${wanted.toPrecision(4)} in "${String(context.reply).slice(0, 160)}"`;
  },
});

/** For `numberInReply`: a value read from the current results of the study named, else of the first solved. */
export const resultValue = (read, name) => async (context) => {
  const found = await currentResults(context, name);
  return found ? read(found.results) : "no current results";
};

/** For `numberInReply`: the yield strength in MPa of the first solid body's material. */
export const yieldOfMaterial = () => async ({ state, client }) => {
  const name = solids(state)[0]?.material?.name;
  const record = [...(await client.materialLibrary()), ...(state.materials?.local ?? [])].find((each) => each.name === name);
  return record?.yieldStrength === undefined ? `no yield strength for ${name ?? "no material"}` : record.yieldStrength / 1e6;
};

/** The live features in this order of ids, the history rearranged and nothing else changed. */
export const featureOrder = (ids) => ({
  name: `history order ${ids.join(" ")}`,
  test: ({ state }) => {
    const found = state.features.map((each) => each.id);
    return found.join(" ") === ids.join(" ") || `order ${found.join(" ")}`;
  },
});

/** A group of this name (any case) holding exactly these features. */
export const featureGroup = (name, ids) => ({
  name: `group ${name} of ${ids.join(" ")}`,
  test: ({ state }) => {
    const found = (state.groups ?? []).find((each) => each.name.toLowerCase() === name.toLowerCase());
    if (!found) return `groups ${(state.groups ?? []).map((each) => each.name).join(", ") || "none"}`;
    return [...found.features].sort((a, b) => a - b).join(" ") === [...ids].sort((a, b) => a - b).join(" ") || `group holds ${found.features.join(" ")}`;
  },
});

/** A view saved under this name whose camera looks along `direction` (a unit vector from the model to the camera) to within a degree. */
export const savedView = (name, direction) => ({
  name: `view ${name} along ${direction.join(" ")}`,
  test: ({ state }) => {
    const found = (state.namedViews ?? []).find((each) => each.name.toLowerCase() === name.toLowerCase());
    if (!found) return `views ${(state.namedViews ?? []).map((each) => each.name).join(", ") || "none"}`;
    const [x, y, z, w] = found.orientation;
    // The camera's own Z axis, rotated by the quaternion, points from the model to the camera.
    const toward = [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)];
    const cosine = toward[0] * direction[0] + toward[1] * direction[1] + toward[2] * direction[2];
    return cosine > Math.cos(Math.PI / 180) || `looks from ${toward.map((each) => each.toFixed(2)).join(" ")}`;
  },
});

/** A saved view section of this name, its plane through `point` square to `normal`, the side `normal` points to cut away. */
export const savedSection = (name, point, normal) => ({
  name: `section ${name} through ${point.join(" ")}`,
  test: ({ state }) => {
    const found = (state.sections ?? []).find((each) => each.name.toLowerCase() === name.toLowerCase());
    if (!found) return `sections ${(state.sections ?? []).map((each) => each.name).join(", ") || "none"}`;
    const length = Math.hypot(...found.normal);
    const n = found.normal.map((each) => each / length);
    if (n[0] * normal[0] + n[1] * normal[1] + n[2] * normal[2] < 0.9999) return `normal ${n.map((each) => each.toFixed(3)).join(" ")}`;
    const on = found.origin.map((each, at) => each + found.offset * n[at]);
    const gap = (on[0] - point[0]) * n[0] + (on[1] - point[1]) * n[1] + (on[2] - point[2]) * n[2];
    return Math.abs(gap) < 1e-6 || `plane ${gap.toFixed(3)} mm from the point`;
  },
});

// The checks of reference sets and arrangements, read from the engine (decision 576).

/** The component named shows the reference set `setName` of its part, which holds `bodies` bodies. */
export const referenceSetShown = (name, setName, bodies) => ({
  name: `${name} shows the reference set ${setName} of ${bodies} bod${bodies === 1 ? "y" : "ies"}`,
  test: async ({ state, client }) => {
    const found = top(state).find((each) => each.name === name);
    if (!found) return `components ${listed(top(state).map((each) => each.name))}`;
    if (found.referenceSet !== setName) return `${name} shows ${found.referenceSet}`;
    const set = (await client.arrangementsAndSets(found.doc)).referenceSets.find((each) => each.name === setName);
    return set?.bodies.length === bodies || `the set holds ${set?.bodies.length ?? "nothing"}`;
  },
});

/** The component named is placed for each arrangement alone. */
export const individuallyPositioned = (name) => ({
  name: `${name} individually positioned`,
  test: ({ state }) => top(state).find((each) => each.name === name)?.individuallyPositioned === true || `${name} is placed once for all arrangements`,
});

/**
 * The arrangement named is there, not in use, and places the component named `rise` mm higher than the arrangement in use does:
 * it is used for the check, then the one in use is used again.
 */
export const arrangementRaises = (arrangement, name, rise) => ({
  name: `arrangement ${arrangement} places ${name} ${rise} mm higher, the first stays in use`,
  mutates: true,
  test: async ({ state, client, doc }) => {
    const { arrangements, activeArrangement } = await client.arrangementsAndSets(doc);
    const wanted = arrangements.find((each) => each.name === arrangement);
    if (!wanted) return `arrangements ${listed(arrangements.map((each) => each.name))}`;
    if (wanted.id === activeArrangement) return `${arrangement} is the arrangement in use`;
    const lid = top(state).find((each) => each.name === name);
    if (!lid) return `components ${listed(top(state).map((each) => each.name))}`;
    try {
      const placed = (await client.useArrangement(doc, wanted.id)).find((each) => each.id === lid.id);
      if (!placed) return `${name} is not placed by ${arrangement}`;
      const gap = placed.matrix[14] - lid.matrix[14];
      return Math.abs(gap - rise) <= 0.01 || `${name} ${fixed(gap)} mm higher`;
    } finally {
      await client.useArrangement(doc, activeArrangement);
    }
  },
});

/** The Z axis of the component named along `direction`, within `degrees`: a component placed on a slant. */
export const axisAlong = (name, direction, degrees = 0.05) => ({
  name: `${name} along (${direction.map(fixed).join(", ")})`,
  test: ({ state }) => {
    const found = top(state).find((each) => each.name === name);
    if (!found) return `components ${listed(top(state).map((each) => each.name))}`;
    const axis = found.matrix.slice(8, 11);
    const cosine = axis.reduce((sum, each, at) => sum + each * direction[at], 0) / (Math.hypot(...axis) * Math.hypot(...direction));
    return cosine >= Math.cos((degrees * Math.PI) / 180) || `${name} along (${axis.map(fixed).join(", ")})`;
  },
});

// The checks of what is shown and of layers, read from the bodies' attributes and the layer settings of the part.

const titleOf = (body) => body.attributes?.name ?? body.name;
const statusOf = (state, layer) => (state.layers?.work === layer ? "selectable" : (state.layers?.statuses?.[String(layer)] ?? "selectable"));

/** `count` bodies whose title matches, every one of them on the layer. */
export const bodiesOnLayer = (title, layer, count) => ({
  name: `${count} bod${count === 1 ? "y" : "ies"} ${title} on layer ${layer}`,
  test: ({ state }) => {
    const matching = state.bodies.filter((each) => title.test(titleOf(each)));
    if (matching.length !== count) return `${matching.length} bodies ${title}`;
    const elsewhere = matching.filter((each) => each.layer !== layer);
    return elsewhere.length === 0 || `${elsewhere.map((each) => `${titleOf(each)} on ${each.layer}`).join(", ")}`;
  },
});

/** The layer has this status; the work layer is always selectable. */
export const layerStatus = (layer, status) => ({
  name: `layer ${layer} ${status}`,
  test: ({ state }) => statusOf(state, layer) === status || `layer ${layer} ${statusOf(state, layer)}, work layer ${state.layers?.work}`,
});

/** The bodies seen, visible and on a layer that is not invisible, are those of these titles. */
export const shownBodies = (titles) => ({
  name: `only ${titles.join(", ")} shown`,
  test: ({ state }) => {
    const seen = state.bodies.filter((each) => each.attributes?.visible !== false && statusOf(state, each.layer ?? 1) !== "invisible").map(titleOf).sort();
    return JSON.stringify(seen) === JSON.stringify([...titles].sort()) || `shown ${listed(seen)}`;
  },
});

// Workshop terms read as the engine builds them (decision 565): plates lying on XY, their thickness along Z.

const placesText = (places) => places.map(([x, y]) => `(${fixed(x)}, ${fixed(y)})`).join(" ") || "none";

/** Holes whose wall goes round at each [x, y] from the middle: `levels` coaxial bores of a diameter above `over`, two for a counterbore. */
export const boresAt = (offsets, over, levels = 1) => ({
  name: `${levels} coaxial bore${levels === 1 ? "" : "s"} over ${over} at ${offsets.map(([x, y]) => `(${x}, ${y})`).join(" ")} from the middle`,
  test: async (context) => {
    const middle = await middleOf(context);
    if (!middle) return "no solid";
    const axes = (await holeAxes(context, [over, 10 * over])).filter((each) => Math.abs(unit(each.direction)[2]) > 0.999);
    const counts = offsets.map(([x, y]) => axes.filter(({ point }) => Math.hypot(point[0] - middle[0] - x, point[1] - middle[1] - y) <= 0.05).length);
    return counts.every((each) => each === levels) || `bores per place ${counts.join(" ")}; axes at ${placesText(axes.map(({ point }) => [point[0] - middle[0], point[1] - middle[1]]))}`;
  },
});

/** The volume `expected` gives from the sizes of the box and the tap drills of the internal threads the engine carries. */
export const volumeOf = (title, expected, tolerance = 0.005) => ({
  name: `volume of ${title}`,
  test: async (context) => {
    const sizes = await sizesOf(context);
    if (!sizes) return "no solid";
    const threads = solids(context.state).flatMap((each) => each.threads ?? []).filter((each) => each.internal);
    const want = expected({ sizes, tapDrills: threads.map((each) => each.tapDrill ?? each.minorDiameter) });
    return near(sum(context.state, "volume"), want, tolerance) || `volume ${fixed(sum(context.state, "volume"))}, expected ${fixed(want)}`;
  },
});

/** A live hole feature whose parameters hold these: `{ type: "threaded", size: "M6" }`. */
export const holeFeature = (params) => ({
  name: `a hole of ${JSON.stringify(params)}`,
  test: ({ state }) => {
    const holes = state.features.filter((each) => each.type === "hole" && !each.suppressed);
    return holes.some((each) => Object.entries(params).every(([key, value]) => each.params?.[key] === value)) || `holes ${holes.map((each) => JSON.stringify({ type: each.params?.type, size: each.params?.size, form: each.params?.form })).join(" ") || "none"}`;
  },
});

/** The reply names this word, H7: what the model could not set and said so. */
export const replyMentions = (pattern) => ({
  name: `the reply mentions ${pattern.source}`,
  test: ({ reply }) => pattern.test(String(reply)) || `the reply: ${String(reply).slice(0, 120)}`,
});

// The checks of appearance and materials (decision 567).

const reddish = (color) => Array.isArray(color) && color[0] >= 0.6 && color[1] <= 0.45 && color[2] <= 0.45;
const colorAt = (color) => (Array.isArray(color) ? `(${color.map(fixed).join(", ")})` : "no colour");
/** The colour a component shows of its own in the assembly: its colour, else its visual material's. */
const ownColor = (component) => component.color ?? component.visualMaterial?.color;

/** Every component of the part named shows red: by a colour of its own in the assembly, or every body of its part red. */
export const componentsRed = (partName) => ({
  name: `every ${partName} red`,
  test: async ({ state, client }) => {
    const found = top(state).filter((each) => each.partName === partName);
    if (found.length === 0) return `no component of ${partName}: ${listed(top(state).map((each) => each.partName))}`;
    for (const each of found) {
      if (ownColor(each)) {
        if (!reddish(ownColor(each))) return `${each.name} ${colorAt(ownColor(each))}`;
        continue;
      }
      if (!each.doc) return `${each.name} has no colour of its own and its part is not loaded`;
      const off = solids(await client.documentState(each.doc)).find((body) => !reddish(body.attributes?.color));
      if (off) return `${each.name}: body ${off.name} ${colorAt(off.attributes?.color)}`;
    }
    return true;
  },
});

/** The components of the other parts have no colour of their own, nor their parts' bodies. */
export const othersUncoloured = (partName) => ({
  name: `the components other than ${partName} keep their colours`,
  test: async ({ state, client }) => {
    for (const each of top(state).filter((component) => component.partName !== partName)) {
      if (ownColor(each)) return `${each.name} ${colorAt(ownColor(each))}`;
      const coloured = each.doc ? solids(await client.documentState(each.doc)).find((body) => body.attributes?.color) : undefined;
      if (coloured) return `${each.name}: body ${coloured.name} ${colorAt(coloured.attributes.color)}`;
    }
    return true;
  },
});

/** Every solid body is of a material of the application's library whose name matches, its own or the part's. */
export const materialOf = (pattern) => ({
  name: `every body of a library material ${pattern}`,
  test: async ({ state, client }) => {
    const library = await client.materialLibrary();
    for (const body of solids(state)) {
      const name = body.material?.name;
      if (!name || !pattern.test(name)) return `${body.name} is ${name ?? "of no material"}`;
      if (!library.some((record) => record.name === name)) return `${name} is not of the library`;
    }
    return true;
  },
});

/** The reply gives the mass of the solids weighed by the density the library gives the material matching, in kg or g, within a relative tolerance. */
export const repliedMass = (pattern, tolerance = 0.01) => ({
  name: `the reply gives the mass in ${pattern}`,
  test: async ({ state, client, reply }) => {
    const record = (await client.materialLibrary()).find((each) => pattern.test(each.name));
    if (!record) return `no library material ${pattern}`;
    const kg = sum(state, "volume") * record.density * 1e-9;
    const found = replyNumbers(reply);
    return found.some((each) => near(each, kg, tolerance) || near(each, kg * 1000, tolerance)) || `mass ${fixed(kg)} kg missing; the reply: ${String(reply).slice(0, 120)}`;
  },
});
