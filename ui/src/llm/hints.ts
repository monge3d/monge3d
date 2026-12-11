// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// What a failed model journal's message is followed by: the cause a mid-size model does not see by itself.
import { JOURNAL_METHODS } from "../macro/api";
import { resolveFeature } from "./synonyms";

/** Methods models bring from other APIs, and the methods of `part` that do it here. */
const METHOD_ALIASES: Record<string, readonly string[]> = {
  updateexpression: ["setExpression"],
  editexpression: ["setExpression"],
  changeexpression: ["setExpression"],
  modifyexpression: ["setExpression"],
  setexpressionvalue: ["setExpression"],
  deleteexpression: ["removeExpression"],
  getexpression: ["expressions"],
  getexpressions: ["expressions"],
  findexpression: ["expressions"],
  listexpressions: ["expressions"],
  expression: ["expressions"],
  deletefeature: ["removeFeature"],
  delete: ["removeFeature", "removeExpression", "removeComponent"],
  remove: ["removeFeature", "removeExpression", "removeComponent"],
  updatefeature: ["editFeature"],
  modifyfeature: ["editFeature"],
  changefeature: ["editFeature"],
  setfeature: ["editFeature"],
  feature: ["features"],
  getfeature: ["features"],
  getfeatures: ["features"],
  findfeature: ["features"],
  listfeatures: ["features"],
  body: ["measureBody", "findBodies"],
  bodies: ["measureBody", "findBodies"],
  getbody: ["measureBody", "findBodies"],
  getbodies: ["measureBody", "findBodies"],
  volume: ["measureBody"],
  measurevolume: ["measureBody"],
  faces: ["findFaces"],
  getfaces: ["findFaces"],
  edges: ["findEdges"],
  getedges: ["findEdges"],
  entities: ["names"],
  getnames: ["names"],
  addsketch: ["addProfileSketch", "addFeature"],
  sketch: ["addProfileSketch", "addFeature"],
  createsketch: ["addProfileSketch", "addFeature"],
  createdrawing: ["newDrawing"],
  adddrawing: ["newDrawing"],
  drawingsheet: ["newDrawing", "addSheet"],
  newsheet: ["addSheet"],
  sheetscale: ["editSheet"],
  setscale: ["editSheet"],
  addbaseview: ["addView"],
  addprojectedview: ["addView"],
  addsectionview: ["addView"],
  adddetailview: ["addView"],
  adddrawingview: ["addView"],
  adddrawingdimension: ["addDimension"],
  dimension: ["addDimension"],
  sheets: ["drawing"],
  views: ["drawing"],
  dimensions: ["drawing"],
  drawingcurves: ["viewCurves"],
  updatedrawing: ["updateViews"],
  addcenterline: ["addCenterlines", "addAnnotation"],
  addcentermark: ["addCenterlines", "addAnnotation"],
  addballoon: ["addBalloons", "addAnnotation"],
  addpartslist: ["addAnnotation"],
  addbom: ["addAnnotation"],
  addhatch: ["addAnnotation"],
  addcrosshatch: ["addAnnotation"],
  addholecallout: ["addAnnotation", "addPmi"],
  addtable: ["addAnnotation"],
  settitle: ["setTitleBlock"],
  filltitleblock: ["setTitleBlock"],
  updatetitleblock: ["setTitleBlock"],
  edittitleblock: ["setTitleBlock"],
  editdrawingview: ["editView"],
  updateview: ["editView"],
  updatedimension: ["editDimension"],
  editdrawingdimension: ["editDimension"],
  deletesheet: ["removeSheet"],
  deleteannotation: ["removeAnnotation"],
  adddatumtarget: ["addPmi"],
  addcontact: ["setStudyContact"],
  addgluing: ["setStudyContact"],
  glue: ["setStudyContact"],
  contacts: ["studyContacts"],
  probe: ["probeResult"],
  clearmesh: ["clearStudyMesh"],
  // PMI.
  createdimension: ["addDimension", "addPmi"],
  addpmiannotation: ["addPmi"],
  adddatum: ["addPmi"],
  adddatumfeature: ["addPmi"],
  addfeaturecontrolframe: ["addPmi"],
  addgdt: ["addPmi"],
  addnote: ["addAnnotation", "addPmi"],
  addsurfacefinish: ["addPmi"],
  getpmi: ["pmi"],
  listpmi: ["pmi"],
  getannotations: ["annotations", "pmi"],
  deletepmi: ["removePmi"],
  // Files.
  open: ["openFile"],
  load: ["openFile"],
  loadfile: ["openFile"],
  openpart: ["openFile"],
  openassembly: ["openFile"],
  openstep: ["openFile"],
  openiges: ["openFile"],
  openstl: ["openFile"],
  importfile: ["openFile", "importStep"],
  import: ["openFile", "importStep"],
  saveas: ["saveAs"],
  savecopy: ["saveAs"],
  savecopyas: ["saveAs"],
  saveasnew: ["saveAs"],
  savepartas: ["saveAs"],
  savefile: ["save", "saveAs"],
  referenceset: ["referenceSets", "createReferenceSet", "editReferenceSet"],
  newreferenceset: ["createReferenceSet"],
  addreferenceset: ["createReferenceSet"],
  updatereferenceset: ["editReferenceSet"],
  deletereferenceset: ["removeReferenceSet"],
  currentreferenceset: ["setCurrentReferenceSet"],
  setasreferenceset: ["setCurrentReferenceSet"],
  replacereferenceset: ["setComponentProperties"],
  arrangement: ["arrangements", "createArrangement", "useArrangement"],
  newarrangement: ["createArrangement"],
  addarrangement: ["createArrangement"],
  copyarrangement: ["createArrangement"],
  deletearrangement: ["removeArrangement"],
  switcharrangement: ["useArrangement"],
  activatearrangement: ["useArrangement"],
  setarrangement: ["useArrangement", "setDefaultArrangement"],
  componentproperties: ["setComponentProperties", "components"],
  editcomponent: ["setComponentProperties"],
  updatecomponent: ["setComponentProperties"],
  setcomponentproperties: ["setComponentProperties"],
  individuallypositioned: ["setComponentProperties"],
  createnewcomponent: ["newComponent"],
  createcomponent: ["newComponent"],
  addnewcomponent: ["newComponent"],
  newparent: ["newParent"],
  createparent: ["newParent"],
  addparent: ["newParent"],
  wrapassembly: ["newParent"],
  makeunique: ["makeUnique"],
  unique: ["makeUnique"],
  copycomponent: ["copyComponents"],
  cutcomponent: ["cutComponents"],
  pastecomponent: ["pasteComponents"],
  paste: ["pasteComponents"],
  wavelink: ["linkGeometry"],
  createwavelink: ["linkGeometry"],
  addwavelink: ["linkGeometry"],
  geometrylinker: ["linkGeometry"],
  linkbody: ["linkGeometry"],
  linkface: ["linkGeometry"],
  promotebody: ["linkGeometry"],
  linkbrowser: ["interpartLinks", "updateInterpartLinks", "breakInterpartLink"],
  interpartlinkbrowser: ["interpartLinks", "updateInterpartLinks", "breakInterpartLink"],
  links: ["interpartLinks"],
  getlinks: ["interpartLinks"],
  updatelinks: ["updateInterpartLinks"],
  breaklink: ["breakInterpartLink"],
  addtraceline: ["createTraceline"],
  traceline: ["createTraceline", "removeTraceline"],
  deletetraceline: ["removeTraceline"],
  renameexploded: ["renameExplosion"],
  interferencebody: ["interferenceBodies"],
  createinterferencebody: ["interferenceBodies"],
  color: ["setDisplay"],
  colour: ["setDisplay"],
  setcolor: ["setDisplay"],
  setcolour: ["setDisplay"],
  paint: ["setDisplay"],
  setbodycolor: ["setDisplay"],
  setfacecolor: ["setDisplay"],
  setcomponentcolor: ["setDisplay"],
  transparency: ["setDisplay"],
  settransparency: ["setDisplay"],
  translucency: ["setDisplay"],
  settranslucency: ["setDisplay"],
  opacity: ["setDisplay"],
  setopacity: ["setDisplay"],
  objectdisplay: ["setDisplay"],
  editobjectdisplay: ["setDisplay"],
  setappearance: ["setDisplay", "setVisualMaterial"],
  appearance: ["looks"],
  getappearance: ["looks"],
  getcolor: ["looks"],
  getcolour: ["looks"],
  visualmaterial: ["setVisualMaterial", "visualMaterials"],
  assignvisualmaterial: ["setVisualMaterial"],
  setfinish: ["setVisualMaterial"],
  settexture: ["setVisualMaterial"],
  material: ["assignMaterial", "materials"],
  setmaterial: ["assignMaterial"],
  getmaterial: ["looks", "materials"],
  creatematerial: ["saveMaterial"],
  addmaterial: ["saveMaterial"],
  newmaterial: ["saveMaterial"],
  editmaterial: ["saveMaterial"],
  deletematerial: ["removeMaterial"],
  density: ["setDensity", "materials"],
  getdensity: ["looks"],
  mass: ["measureBody"],
  getmass: ["measureBody"],
  // Visibility, layers, names and attributes.
  blank: ["hide"],
  hidebody: ["hide"],
  hidebodies: ["hide"],
  hidecomponent: ["hide"],
  sethidden: ["hide"],
  setvisible: ["show", "hide"],
  setvisibility: ["show", "hide"],
  unblank: ["show"],
  unhide: ["show"],
  showbody: ["show"],
  showcomponent: ["show"],
  isolate: ["showOnly"],
  showonly: ["showOnly"],
  hideall: ["showOnly"],
  hideothers: ["showOnly"],
  unhideall: ["showAll"],
  getvisibility: ["visibility"],
  visible: ["visibility"],
  hidden: ["visibility"],
  layer: ["layers", "moveToLayer"],
  getlayers: ["layers"],
  layersettings: ["layers", "setLayerStatus", "setWorkLayer"],
  worklayer: ["setWorkLayer"],
  setlayer: ["moveToLayer"],
  movelayer: ["moveToLayer"],
  movetolayer: ["moveToLayer"],
  copytolayer: ["moveToLayer"],
  hidelayer: ["setLayerStatus"],
  showlayer: ["setLayerStatus"],
  layerstatus: ["setLayerStatus"],
  layervisibility: ["setLayerStatus"],
  layercategory: ["layers"],
  layercategories: ["layers"],
  listbodies: ["bodies"],
  rename: ["renameBody", "renameComponent", "renameFeature"],
  setbodyname: ["renameBody"],
  bodyname: ["renameBody"],
  setcomponentname: ["renameComponent"],
  renamepart: ["saveAs"],
  attribute: ["attributes", "setAttributes"],
  getattributes: ["attributes"],
  getattribute: ["attributes"],
  setattribute: ["setAttributes"],
  addattribute: ["setAttributes"],
  property: ["attributes", "setAttributes"],
  properties: ["attributes", "setAttributes", "bodies"],
  setproperty: ["setAttributes"],
  setproperties: ["setAttributes"],
  userattributes: ["attributes", "setAttributes"],
  deleteattribute: ["removeAttributes"],
  removeattribute: ["removeAttributes"],
};

/** Tools of the conversation a model calls as methods of `part`. */
const TOOL_NAMES: Record<string, string> = {
  describe: "describe_part",
  describepart: "describe_part",
  describeentities: "describe_entities",
  describeentity: "describe_entities",
  undo: "undo",
  render: "render_view",
  renderview: "render_view",
};

const key = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

const distance = (a: string, b: string): number => {
  let row = Array.from({ length: b.length + 1 }, (_, at) => at);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min((row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1, (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length] ?? 0;
};

const words = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter((each) => each.length > 2);

/** The `count` names of `known` nearest `given`: by edit distance, less two for each word they share. */
export function nearestNames(given: string, known: readonly string[], count = 3): string[] {
  const mine = words(given).map((each) => each.replace(/s$/, ""));
  const score = (name: string) => distance(given.toLowerCase(), name.toLowerCase()) - 2 * words(name).filter((each) => mine.includes(each.replace(/s$/, ""))).length;
  return [...known].sort((a, b) => score(a) - score(b) || a.localeCompare(b)).slice(0, count);
}

/** Feature types worth guessing from `addX` method names; the full list is the journal types'. */
const FEATURE_GUESSES = ["extrude", "revolve", "hole", "edgeBlend", "chamfer", "pattern", "mirrorFeature", "shell", "block", "cylinder", "sphere", "datumPlane", "datumAxis", "draft", "unite", "subtract", "intersect"];

export interface MethodMeaning {
  /** The methods of `part` the name stands for, empty when it is a tool or a feature. */
  methods: string[];
  /** "updateExpression is setExpression here", when the name is not a method of `part`. */
  line: string | null;
}

/** The methods of `part` a name given as one stands for: its own, another API's name for one, a tool, or a feature to add. */
export function resolveMethod(given: string, methods: readonly string[] = JOURNAL_METHODS): MethodMeaning | null {
  if (methods.includes(given)) return { methods: [given], line: null };
  const same = methods.find((each) => each.toLowerCase() === given.toLowerCase());
  if (same) return { methods: [same], line: `${given} is ${same} here` };
  const whole = key(given);
  const aliased = METHOD_ALIASES[whole];
  if (aliased) return { methods: [...aliased], line: `${given} is ${aliased.join(", or ")} here` };
  const tool = TOOL_NAMES[whole];
  if (tool) return { methods: [], line: `${given} is the tool ${tool}, called beside run_journal, not a method of part` };
  const added = /^(add|create|make|new)(.+)$/i.exec(given);
  const feature = added?.[2] ? resolveFeature(added[2], FEATURE_GUESSES) : null;
  if (feature) return { methods: ["addFeature"], line: `${given} is part.addFeature("${feature.feature}", {...}) here` };
  return null;
}


/** What follows the refusal of `part.<given>`, a method it does not have. */
export function unknownMethodHint(given: string, methods: readonly string[] = JOURNAL_METHODS): string {
  const meaning = resolveMethod(given, methods);
  const near = [...new Set([...(meaning?.methods ?? []), ...nearestNames(given, methods)])].slice(0, 3);
  const head = meaning?.line ? `${meaning.line}; ` : "";
  return `part has no method ${given}: ${head}nearest: ${near.join(", ")}; api_reference({feature: "part"}) lists them`;
}

const OPENER_OF: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
const CLOSER_OF: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

/**
 * The first bracket of a JavaScript text that does not match, aware of strings, template literals,
 * comments and regular expression literals; null when every bracket matches. A slash is a regular
 * expression after an operator or an opening bracket, a division after a value.
 */
export function bracketProblem(code: string): string | null {
  const stack: { char: string; line: number }[] = [];
  let line = 1;
  let at = 0;
  let last = "";
  const advance = () => {
    if (code[at] === "\n") line += 1;
    at += 1;
  };
  const skipQuoted = (quote: string) => {
    advance();
    while (at < code.length && code[at] !== quote && code[at] !== "\n") {
      if (code[at] === "\\") advance();
      advance();
    }
    advance();
  };
  // Scans a template's text up to its end or to a `${`, which is pushed.
  const template = () => {
    while (at < code.length) {
      const char = code[at];
      if (char === "\\") {
        advance();
        advance();
      } else if (char === "`") {
        advance();
        return;
      } else if (char === "$" && code[at + 1] === "{") {
        stack.push({ char: "${", line });
        at += 2;
        return;
      } else advance();
    }
  };
  while (at < code.length) {
    const char = code[at] as string;
    const next = code[at + 1];
    if (char === "/" && next === "/") {
      while (at < code.length && code[at] !== "\n") advance();
      continue;
    }
    if (char === "/" && next === "*") {
      at += 2;
      while (at < code.length && !(code[at] === "*" && code[at + 1] === "/")) advance();
      at += 2;
      continue;
    }
    if (char === '"' || char === "'") {
      skipQuoted(char);
      last = "value";
      continue;
    }
    if (char === "`") {
      advance();
      template();
      last = "value";
      continue;
    }
    if (char === "/" && (last === "" || last === "operator")) {
      advance();
      let inClass = false;
      while (at < code.length && code[at] !== "\n" && (inClass || code[at] !== "/")) {
        if (code[at] === "\\") advance();
        else if (code[at] === "[") inClass = true;
        else if (code[at] === "]") inClass = false;
        advance();
      }
      advance();
      last = "value";
      continue;
    }
    if (char in CLOSER_OF) {
      stack.push({ char, line });
      last = "operator";
    } else if (char in OPENER_OF) {
      const open = stack.pop();
      if (open?.char === "${" && char === "}") {
        advance();
        template();
        last = "value";
        continue;
      }
      if (!open) return `line ${line}: \`${char}\` closes nothing: no \`${OPENER_OF[char]}\` is open`;
      if (open.char === "${") return `line ${line}: \`${char}\` closes the \`\${\` of a template opened line ${open.line}: \`}\` is missing before it`;
      if (CLOSER_OF[open.char] !== char) return `line ${line}: \`${char}\` closes \`${open.char}\` opened line ${open.line}: \`${CLOSER_OF[open.char]}\` is missing before it`;
      last = "value";
    } else if (/[\w$]/.test(char)) {
      let end = at;
      while (end < code.length && /[\w$]/.test(code[end] as string)) end += 1;
      const word = code.slice(at, end);
      last = /^(return|typeof|instanceof|in|of|new|delete|void|throw|case|do|else|yield|await)$/.test(word) ? "operator" : "value";
      at = end;
      continue;
    } else if (!/\s/.test(char)) last = "operator";
    advance();
  }
  const open = stack.pop();
  if (!open) return null;
  return open.char === "${" ? `the \`\${\` of a template opened line ${open.line} is never closed` : `\`${open.char}\` opened line ${open.line} is never closed: \`${CLOSER_OF[open.char]}\` is missing`;
}

export interface FailureContext {
  code: string;
  language: "javascript" | "python";
  /** The names of the part's expressions now. */
  expressions: readonly string[];
  /** Expressions added by runs of this conversation that failed and were taken back. */
  forgotten: ReadonlySet<string>;
}

export const FORGOTTEN = "was added by a run that failed and was not kept: add it again";
const has = (names: Iterable<string>, name: string) => [...names].find((each) => each.toLowerCase() === name.toLowerCase());

/** The line that follows a failed model journal's message, or null when nothing more is known. */
export function failureHint(message: string, context: FailureContext): string | null {
  if (/^SyntaxError\b/.test(message) && context.language === "javascript") return bracketProblem(context.code);
  const method = /\bpart\.([A-Za-z_$][\w$]*) is not a function/.exec(message) ?? /^part\.([A-Za-z_$][\w$]*) does not exist/.exec(message) ?? /SimpleNamespace' object has no attribute '(\w+)'/.exec(message);
  if (method) {
    const name = method[1] as string;
    if (!(JOURNAL_METHODS as readonly string[]).includes(name)) return unknownMethodHint(name);
  }
  const held = /\b([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*) is not a function/.exec(message);
  if (held && held[1] !== "part" && (JOURNAL_METHODS as readonly string[]).includes(held[2] as string)) {
    return `${held[1]} holds what a part.* call answered, not the part: write part.${held[2]}(...); after newPart or usePart, part.* acts on that part`;
  }
  const missing = /key '(\w+)' not found/.exec(message);
  if (missing) return `an object passed lacks its "${missing[1]}" field${missing[1] === "name" ? ': a face or edge reference is { type: "face", name } with a name that findFaces or findEdges gave' : ""}`;
  const undefinedName = /^ReferenceError: ([A-Za-z_$][\w$]*) is not defined/.exec(message) ?? /NameError: name '(\w+)' is not defined/.exec(message);
  if (undefinedName) {
    const name = undefinedName[1] as string;
    const expression = has(context.expressions, name);
    if (expression) return `${name} is an expression of the part, not a variable: write it inside a formula string, "${expression}" or "${expression} / 2"`;
    if (has(context.forgotten, name)) return `${name} ${FORGOTTEN}, and write it inside a formula string, "${name}"`;
    return "variables do not survive from one run to the next; the part's expressions (named inside formula strings) and its feature ids (in the change of a run, or part.features()) do";
  }
  if (/is not iterable/.test(message)) return "a part.* call answers a promise: await it, as const found = await part.findFaces({...}); for (const name of found.names)";
  if (/reading 'toFixed'|toFixed is not a function/.test(message)) return "a value read is not a number: await every part.* call, and read a field of what it answers, as (await part.measureBody()).volume.toFixed(1)";
  if (/reading 'id'|\.id is not/.test(message)) return "addFeature and addProfileSketch answer the id itself: const sketch = await part.addProfileSketch({...}); then sketch, not sketch.id";
  return null;
}

/** The text of a failed model journal's message, followed by its hint. */
export function explained(message: string, context: FailureContext): string {
  const hint = failureHint(message, context);
  return hint ? `${message}; ${hint}` : message;
}

/** Keys that place a feature rather than shape it, and how it joins the body. */
const PLACE_KEYS = new Set(["point", "origin", "axis", "direction", "plane", "at", "position", "transform", "centre", "center", "boolean", "target"]);
/** As many features of one type as this, the same but for their place, read as a repetition a loop made. */
export const REPEATED = 3;

const placeless = (params: unknown) =>
  JSON.stringify(typeof params === "object" && params !== null ? Object.fromEntries(Object.entries(params).filter(([key]) => !PLACE_KEYS.has(key) && key !== "expressionNames").sort(([a], [b]) => a.localeCompare(b))) : params);
const placeOf = (params: unknown) =>
  JSON.stringify(typeof params === "object" && params !== null ? Object.entries(params).filter(([key]) => PLACE_KEYS.has(key) && key !== "boolean" && key !== "target") : []);

/**
 * The line a run's answer adds when it made `REPEATED` features or more of one type that differ only by their
 * place: copies a JavaScript loop laid out, which no expression drives. Sketches are left out, their points being
 * their shape.
 */
export function repeatedHint(added: readonly { type: string; params: unknown }[]): string | null {
  const groups = new Map<string, { type: string; places: Set<string>; count: number }>();
  for (const each of added) {
    if (each.type === "sketch") continue;
    const key = `${each.type} ${placeless(each.params)}`;
    const group = groups.get(key) ?? { type: each.type, places: new Set<string>(), count: 0 };
    group.places.add(placeOf(each.params));
    group.count++;
    groups.set(key, group);
  }
  const found = [...groups.values()].filter((each) => each.count >= REPEATED && each.places.size === each.count).sort((a, b) => b.count - a.count)[0];
  if (!found) return null;
  return `hint: ${found.count} ${found.type} features differ only by place: one ${found.type} and a pattern feature (circular or linear, its count and pitch expressions) or a mirror keep them linked; api_reference({topic: "parametric"})`;
}
