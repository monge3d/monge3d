// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { fileURLToPath, URL } from "node:url";

import ts from "typescript";

const VIRTUAL = "virtual:monge3d-journal-types";
const RESOLVED = `\0${VIRTUAL}`;
const TYPE_TEXT = 160;

export const journalDeclarations = () => fileURLToPath(new URL("../src/macro/journal.d.ts", import.meta.url));

/**
 * What the Journal Editor completes, read by the compiler from `journal.d.ts`: the globals, the
 * methods of `part` with their signatures and documentation, and for each feature type the keys
 * of its parameters (every member of a union) with the string values they take.
 */
export function readJournalTypes(file = journalDeclarations()) {
  const program = ts.createProgram([file], {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  const module = source && checker.getSymbolAtLocation(source);
  if (!source || !module) throw new Error(`${file} cannot be read`);
  const flags = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope;
  const clip = (text) => (text.length > TYPE_TEXT ? `${text.slice(0, TYPE_TEXT)}...` : text);
  const doc = (symbol) => ts.displayPartsToString(symbol.getDocumentationComment(checker)).replace(/\s+/g, " ").trim();
  const typeOf = (symbol) => checker.getTypeOfSymbolAtLocation(symbol, source);
  const members = (type) => (type.isUnion() ? type.types : [type]);

  const globals = [];
  let part = null;
  for (const symbol of checker.getExportsOfModule(module)) {
    const type = typeOf(symbol);
    const [call] = type.getCallSignatures();
    const signature = call ? `${symbol.name}${checker.signatureToString(call, undefined, flags)}` : `${symbol.name}: ${clip(checker.typeToString(type, undefined, flags))}`;
    globals.push({ name: symbol.name, signature, doc: doc(symbol) });
    if (symbol.name === "part") part = type;
  }
  if (!part) throw new Error("journal.d.ts declares no part");

  const methods = [];
  let featureParams = null;
  for (const symbol of checker.getPropertiesOfType(part)) {
    const [call] = typeOf(symbol).getCallSignatures();
    if (!call) continue;
    methods.push({ name: symbol.name, signature: `${symbol.name}${checker.signatureToString(call, undefined, flags)}`, doc: doc(symbol), params: call.parameters.map((each) => each.name), call });
    const second = call.parameters[1];
    if (symbol.name === "addFeature" && second) {
      const indexed = typeOf(second);
      if (indexed.flags & ts.TypeFlags.IndexedAccess) featureParams = indexed.objectType;
    }
  }
  if (!featureParams) throw new Error("part.addFeature takes no feature parameters");

  // A type named in the sources (not a library's) is expanded once in `named` and cited by name elsewhere.
  const nameOf = (type) => {
    const symbol = type.aliasSymbol ?? (type.flags & ts.TypeFlags.Object && type.symbol && type.symbol.flags & ts.SymbolFlags.Interface ? type.symbol : undefined);
    if (!symbol || !symbol.declarations?.some((each) => !each.getSourceFile().fileName.includes("node_modules"))) return null;
    return type.aliasTypeArguments ? checker.typeToString(type, undefined, flags) : symbol.name;
  };
  const isObject = (type) => (type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) !== 0 && !checker.isArrayType(type) && !checker.isTupleType(type) && type.getCallSignatures().length === 0;
  const refsOf = (type, out = new Set(), depth = 0) => {
    const name = depth > 0 ? nameOf(type) : null;
    if (name) return out.add(name);
    if (type.isUnion()) for (const each of type.types) refsOf(each, out, depth + 1);
    else if (checker.isArrayType(type) || checker.isTupleType(type)) for (const each of checker.getTypeArguments(type)) refsOf(each, out, depth + 1);
    else if (isObject(type)) for (const key of checker.getPropertiesOfType(type)) refsOf(checker.getNonNullableType(typeOf(key)), out, depth + 1);
    return out;
  };
  const fieldText = (key) => `${key.name}${key.flags & ts.SymbolFlags.Optional ? "?" : ""}: ${checker.typeToString(checker.getNonNullableType(typeOf(key)), undefined, flags)}`;
  const named = {};
  const pending = [];
  const cite = (set) => {
    for (const name of set) if (!(name in named) && !pending.some(([each]) => each === name)) pending.push([name, null]);
    return [...set];
  };
  const typesByName = new Map();
  const remember = (type) => {
    const name = nameOf(type);
    if (name) {
      if (typesByName.has(name)) return;
      typesByName.set(name, type);
    }
    if (type.isUnion()) type.types.forEach(remember);
    else if (checker.isArrayType(type) || checker.isTupleType(type)) checker.getTypeArguments(type).forEach(remember);
    else if (isObject(type) && !name) for (const key of checker.getPropertiesOfType(type)) remember(checker.getNonNullableType(typeOf(key)));
  };
  const define = (name, type, feature) => {
    if (feature) return { doc: "", forms: [], common: [], feature, refs: [] };
    const forms = members(type);
    const objects = forms.filter(isObject);
    const fields = objects.map((each) => checker.getPropertiesOfType(each).map(fieldText));
    const common = objects.length > 1 ? fields[0].filter((field) => fields.every((list) => list.includes(field))) : [];
    const text = forms.map((each) => {
      if (!isObject(each)) return checker.typeToString(each, undefined, each === type ? flags | ts.TypeFormatFlags.InTypeAlias : flags);
      const own = checker.getPropertiesOfType(each).map(fieldText).filter((field) => !common.includes(field));
      return `{ ${own.join("; ")} }`;
    });
    const refs = new Set();
    refsOf(type, refs, 0);
    refs.delete(name);
    return { doc: doc(type.aliasSymbol ?? type.symbol ?? { getDocumentationComment: () => [] }), forms: text, common, refs: cite(refs) };
  };

  const features = {};
  const featureTypes = new Map();
  for (const feature of checker.getPropertiesOfType(featureParams)) {
    const type = typeOf(feature);
    for (const each of [type, ...(type.isUnion() ? type.types : [])]) {
      const name = nameOf(each);
      if (name && !featureTypes.has(name)) featureTypes.set(name, feature.name);
    }
  }
  for (const feature of checker.getPropertiesOfType(featureParams)) {
    const keys = new Map();
    const forms = members(typeOf(feature));
    for (const member of forms) {
      for (const key of checker.getPropertiesOfType(member)) {
        const type = typeOf(key);
        const optional = (key.flags & ts.SymbolFlags.Optional) !== 0;
        const values = members(checker.getNonNullableType(type)).filter((each) => each.isStringLiteral()).map((each) => each.value);
        remember(checker.getNonNullableType(type));
        const refs = refsOf(checker.getNonNullableType(type), new Set(), 1);
        const known = keys.get(key.name);
        if (known) {
          for (const value of values) if (!known.values.includes(value)) known.values.push(value);
          for (const ref of refs) if (!known.refs.includes(ref)) known.refs.push(ref);
          known.seen += 1;
          known.optional ||= optional;
          continue;
        }
        keys.set(key.name, { name: key.name, type: clip(checker.typeToString(checker.getNonNullableType(type), undefined, flags)), doc: doc(key), values, optional, refs: cite(refs), seen: 1 });
      }
    }
    features[feature.name] = [...keys.values()]
      .map(({ seen, ...key }) => ({ ...key, optional: key.optional || seen < forms.length }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  for (const method of methods) {
    const refs = new Set();
    for (const parameter of method.call.parameters) {
      const type = checker.getNonNullableType(typeOf(parameter));
      remember(type);
      refsOf(type, refs, 1);
    }
    delete method.call;
    if (refs.size > 0) method.refs = cite(refs);
  }
  while (pending.length > 0) {
    const [name] = pending.shift();
    const type = typesByName.get(name);
    if (!type) continue;
    // A union of unions is flattened, so `DatumPlaneParams | DatumPlaneParamsMore` keeps neither name: the name says it.
    const byName = name.endsWith("Params") ? `${name[0].toLowerCase()}${name.slice(1, -"Params".length)}` : "";
    named[name] = define(name, type, featureTypes.get(name) ?? (byName in features ? byName : undefined));
    for (const each of type.isUnion() ? type.types : [type]) remember(each);
    if (isObject(type)) for (const key of checker.getPropertiesOfType(type)) remember(checker.getNonNullableType(typeOf(key)));
    cite(new Set(named[name].refs));
  }
  return { globals: globals.sort((a, b) => a.name.localeCompare(b.name)), methods: methods.sort((a, b) => a.name.localeCompare(b.name)), features, named };
}

/** Serves `virtual:monge3d-journal-types`, read again when the declarations change. */
export function journalTypes(file = journalDeclarations()) {
  return {
    name: "monge3d-journal-types",
    resolveId: (id) => (id === VIRTUAL ? RESOLVED : undefined),
    load(id) {
      if (id !== RESOLVED) return undefined;
      const read = readJournalTypes(file);
      for (const watched of ["../src/macro/journal.d.ts", "../src/macro/api.ts", "../src/engine/types.ts"]) this.addWatchFile(fileURLToPath(new URL(watched, import.meta.url)));
      return `export default ${JSON.stringify(read)};`;
    },
  };
}
