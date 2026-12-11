// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { type AssemblyDelta, applyAssemblyDelta } from "./assemblyDelta";
import type {
  KeptMeasurement,
  ListedMeasurement,
  MeasuredTerms,
  MeshReport,
  MeshState,
  MeshSurface,
  StudyCheck,
  AnyField,
  ResultFieldValues,
  ResultSection,
  ResultsSummary,
  SimulationStudy, StudyConnections, StudyGluing,
  SolveReply,
  StepSchema,
  StlUnits,
  SheetMetalPreferences,
  FamilyComponent,
  FamilyCriteria,
  FamilyMade,
  FastenerFit,
  FastenerInserted,
  LibraryMemberMade,
  LibraryStandard,
  FamilyMatch,
  FamilyUpdated,
  FamilyMemberRow,
  FamilyAvailable,
  FamilyTable,
  PartLook,
  DrawingSketchConstraint,
  DrawingSketchEntity,
  DrawingSketchKept,
  DrawingSketchList,
  AnimationDrive,
  AnimationFrameReply,
  AnnotationChanges,
  MaterialRecord, VisualMaterialRecord,
  AnnotationList,
  AnnotationRequest,
  AnnotationReassociation,
  DimensionReference,
  RetainedRemoval,
  LaidAnnotation,
  NoteReferences,
  DimensionChanges,
  DimensionList,
  DimensionRequest,
  DrawingProjection,
  LaidDimension,
  DrawingViewAdd,
  DrawingViewChanges,
  DrawingViewComponents,
  DrawingViewCopy,
  DrawingViewCurves,
  DrawingOutOfDate,
  DrawingViewOptions,
  SheetFields,
  SheetFrameList,
  TitleBlockInfo,
  ViewOrientation,
  AnyMeasureRef,
  CurvatureAnalysis,
  SavedAnalysis,
  StoredPmi,
  PmiRequest,
  LaidPmi,
  LaidPmiAnnotation,
  PmiAnnotationRequest,
  ListedPmi,
  MeasuredAxisGeometry,
  AssemblyBodyMeasure,
  AssemblyConstraint,
  AssemblyConstraintInput,
  AssemblyPick,
  AssemblyRef,
  AssemblyConstraintInputNow,
  AssemblyState,
  AssemblyStateNow,
  AssemblyStateInContext,
  ComponentPatternInput,
  Explosion,
  MirroredComponent,
  MirrorSetupRow,
  MirrorType,
  NewComponentOptions,
  NewComponentResult,
  WaveLinkInput,
  WorkPart,
  ConstraintOutcomeNow,
  EvaluateSource,
  ImportedStep,
  DxfSketch,
  OpenedFile,
  ClearanceException,
  ClearanceResult,
  ComponentMotion,
  MoveOptions,
  MoveOutcome,
  ComponentPath,
  ComponentSource,
  ConstraintOutcome,
  DragResult,
  InterferencePair,
  InterpartLink,
  OccurrenceRef,
  PartDocumentState,
  PlacedComponent,
  PlacementInput,
  ReferenceSetChoice,
  ReferenceSetChanges,
  ArrangementsAndSets,
  Body,
  BetweenMeasure,
  BodiesMeasure,
  BodyMeasure,
  BodyName,
  DistanceMeasure,
  DocumentState,
  EntityNames,
  DeformValue,
  Expression,
  ExpressionType,
  ExpressionUnit,
  BodyAttributeChanges,
  CsysDisplaySettings,
  DisplayObject,
  ObjectDisplaySettings,
  NamedViewSettings,
  SelectionSet,
  SavedLayoutSettings,
  ViewSectionSettings,
  LayerDefaults,
  LayerStatus,
  BodyVertex,
  ExtendedFeatureParams,
  ExtendedFeatureType,
  ExtrudeDirection,
  Feature,
  FeatureParams,
  Frame,
  MeasureRef,
  Mesh,
  PlaneRef,
  RestoredSession,
  PooledSave,
  ProjectedCurves,
  SavedCarriedPart,
  SavedDocument,
  SavedSession,
  SketchConstraint,
  SketchEntity,
  SketchPlaneRef,
  SketchRegion,
  SolveResult,
  Vec2,
  Value,
  Vec3,
  LineFont,
  OccurrenceDisplay,
  WcsPlacement,
  Wireframe,
  WireframeMesh,
  SelectChain,
  SelectQuery,
  SelectRelated,
  FinderRelationName,
  UserAttributes,
  StlPlacement,
  FailedCopy,
} from "./types";
import { expandNames } from "./names";
import { optionalTextKeys } from "./optionalTexts";
import { Reader, Writer } from "./wire";

/** Components copied or cut, as the engine gives them back to paste; `assembly` is the identity of the assembly they came from. */
export interface ComponentClipboard {
  assembly: string;
  components: { source: number; name?: string; partName?: string }[];
  constraints: unknown[];
}

/** Bodies copied from a part, as the engine gives them back to paste; `part` is the identity of the part they came from. */
export interface BodyClipboard {
  part: string;
  bodies: { name: string; content: string }[];
}

export type Transport = (request: ArrayBuffer) => Promise<ArrayBuffer>;

const Opcode = { Call: 1, Tessellate: 3, ExportStep: 5, TessellateBefore: 6, ExportStl: 7, ExportIges: 8, TessellateWireframe: 9, ExportDrawing: 10, TessellateParts: 11, Export3mf: 13, Piece: 14 } as const;

/** A request above this goes in pieces (operation 14): a frame of the engine and a request of the bridge are at most 256 MiB. */
export const PIECE_BYTES = 64 * 1024 * 1024;

/** An operation the engine understood and refused, with its own explanation. */
export class EngineError extends Error {}

/** The user stopped the request: the engine left everything as it was before it. */
export class EngineInterrupted extends EngineError {}

export interface EngineInfo {
  engineVersion: string;
  geometryLibrary: string;
}

export interface Exchange {
  operation: string;
  milliseconds: number;
  responseBytes: number;
  requestBytes: number;
  /** The engine caught a fault of the geometry library since it started, and should be restarted when idle. */
  tainted: boolean;
  /** The user stopped the request, and the engine left everything as it was. */
  interrupted: boolean;
}

/** Where the imported files are kept apart from the page: the autosave's store. */
export interface TextStore {
  /** The texts of the keys it holds; a key it lacks is left out. */
  read(keys: string[]): Promise<Map<string, string>>;
}

export class EngineClient {
  private nextRequest = 1;
  private changingCalls = 0;
  /**
   * The imported files the page can give back, by key: `session.save` and `doc.save` with `pooled`
   * leave them out. The text of a key stays in `texts` until the text store says it holds it.
   */
  private known = new Set<string>();
  private texts = new Map<string, string>();
  private textStore: TextStore | null = null;
  /** The last assembly state of each assembly, under the revision the engine gave it. Shared with every caller: never changed in place. */
  private assemblies = new Map<number, { revision: number; state: AssemblyState }>();
  /** The last `session.save` with history, whose documents of the same revision are not written again. */
  private lastSession: { instance: number; documents: Map<number, SavedDocument> } | null = null;

  constructor(
    private readonly transport: Transport,
    private readonly onExchange: (exchange: Exchange) => void = () => {},
    private readonly pieceBytes = PIECE_BYTES,
  ) {}

  /** The characters of the imported files the page holds in memory, for the bench. */
  heldTextCharacters(): number {
    let sum = 0;
    for (const text of this.texts.values()) sum += text.length;
    return sum;
  }

  /** Where the texts the page no longer holds are read back from when they are sent. */
  useTextStore(store: TextStore): void {
    this.textStore = store;
  }

  /** The store holds these texts: the page forgets them and reads them there when it sends them. */
  textsStored(keys: Iterable<string>): void {
    if (!this.textStore) return;
    for (const key of keys) if (this.known.has(key)) this.texts.delete(key);
  }

  /** Another engine took over: what the page holds of the last one's trees and saves is not reused, whatever its revisions. */
  replaced(): void {
    this.assemblies.clear();
    this.lastSession = null;
    this.changingCalls++;
  }

  /**
   * Moves with every call that may change something in the engine, and when another engine takes over: while it stands
   * still, no revision moved there that the page has not seen, so a picture current then is current still.
   */
  changes(): number {
    return this.changingCalls;
  }

  /** The store lost texts the page had forgotten: the engine is asked for them again at the next save. */
  forgetStoredTexts(): void {
    for (const key of this.known) if (!this.texts.has(key)) this.known.delete(key);
    this.lastSession = null;
  }

  private hold(key: string, text: string): void {
    this.known.add(key);
    this.texts.set(key, text);
  }

  /**
   * The text of each key, from `given`, memory or the store; refused when one cannot be found, unless
   * `optional` gives it as a text the caller can do without (facets, a picture), which is then left out.
   */
  async textsOf(keys: Iterable<string>, given?: Map<string, string> | Record<string, string>, optional?: () => Set<string>): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    const missing: string[] = [];
    const from = given instanceof Map ? given : new Map(Object.entries(given ?? {}));
    for (const key of keys) {
      const text = from.get(key) ?? this.texts.get(key);
      if (text !== undefined) found.set(key, text);
      else missing.push(key);
    }
    if (missing.length === 0) return found;
    const read = this.textStore ? await this.textStore.read(missing) : new Map<string, string>();
    const spared = optional && missing.some((key) => !read.has(key)) ? optional() : new Set<string>();
    const lost = missing.filter((key) => !read.has(key) && !spared.has(key));
    if (lost.length > 0) throw new Error(`${lost.length === 1 ? "an imported file" : `${lost.length} imported files`} the page should give back could not be read from the browser storage`);
    for (const key of missing) if (read.has(key)) found.set(key, read.get(key)!);
    return found;
  }

  hello(): Promise<EngineInfo> {
    return this.call("hello");
  }

  /** The file names of the engine program and of the shared libraries loaded in its process. */
  async modules(): Promise<string[]> {
    return (await this.call<{ modules: string[] }>("engine.modules")).modules;
  }

  async createDocument(units: "mm" | "in" = "mm"): Promise<number> {
    return (await this.call<{ doc: number }>("doc.create", units === "mm" ? {} : { units })).doc;
  }

  /**
   * With `file`, the content is that of a file the user keeps: the part loaded counts as saved.
   * `contents`: the imported files a content written by `savePooled` names, which the page then holds.
   */
  loadDocument(content: string, options: { file?: boolean; contents?: Map<string, string>; keys?: string[]; load?: "automatic" | "partial" | "lightweight" | "exact" } = {}): Promise<number> {
    const { contents, keys, ...rest } = options;
    const load = async (texts: Map<string, string> | undefined): Promise<number> => {
      const doc = (await this.call<{ doc: number }>("doc.load", { content, ...rest, ...(texts ? { contents: Object.fromEntries(texts) } : {}) })).doc;
      for (const [key, text] of texts ?? []) this.hold(key, text);
      return doc;
    };
    // Sent before any await when every text is at hand: a request of a held turn must reach the engine at once.
    if (!keys || keys.every((key) => contents?.has(key))) return load(contents);
    return this.textsOf(keys, contents, () => optionalTextKeys(content)).then(load);
  }

  /**
   * What `saveDocument` gives, each imported file named by a key instead of carried: `contents` holds
   * the file of every key, `sent` the keys whose file came in this answer rather than from the page.
   */
  async savePooled(doc: number): Promise<PooledSave> {
    const saved = await this.call<{ content: string; contentKeys: string[]; contents: Record<string, string> }>("doc.save", { doc, pooled: true, knownContents: [...this.known] });
    for (const [key, text] of Object.entries(saved.contents)) this.hold(key, text);
    if (saved.contentKeys.some((key) => !this.known.has(key))) {
      // The engine left out a file the page does not know: the part is asked again with its files carried.
      return { content: await this.saveDocument(doc), contents: new Map(), keys: [], sent: [] };
    }
    // Only the texts the page still holds: the store has the others.
    const contents = new Map(saved.contentKeys.flatMap((key): [string, string][] => (this.texts.has(key) ? [[key, this.texts.get(key)!]] : [])));
    return { content: saved.content, contents, keys: saved.contentKeys, sent: Object.keys(saved.contents) };
  }

  /** What a saved part or assembly holds of facets, read without building anything: see `doc.facets` in the protocol. */
  savedFacets<T>(content: string): Promise<T> {
    return this.call<T>("doc.facets", { content });
  }

  async saveDocument(doc: number): Promise<string> {
    return (await this.call<{ content: string }>("doc.save", { doc })).content;
  }

  documentState(doc: number): Promise<DocumentState> {
    return this.stateOf(doc);
  }

  /** `doc.state`, its assembly sent only when its revision moved since the page last had it. */
  private async stateOf<T>(doc: number, measured = true): Promise<T> {
    const held = this.assemblies.get(doc);
    const state = await this.call<{ assemblyRevision?: number; assembly?: AssemblyState & { delta?: AssemblyDelta } }>("doc.state", { doc, ...(held ? { assemblySince: held.revision } : {}), ...(measured ? {} : { measured: false }) });
    if (state.assemblyRevision === undefined) this.assemblies.delete(doc);
    else if (state.assembly?.delta) {
      if (!held || held.revision !== state.assembly.delta.base) {
        this.assemblies.delete(doc);
        return this.stateOf(doc);
      }
      state.assembly = { ...applyAssemblyDelta(held.state, state.assembly.delta), assemblyRevision: state.assemblyRevision } as AssemblyState;
      this.assemblies.set(doc, { revision: state.assemblyRevision, state: state.assembly });
    } else if (state.assembly) this.assemblies.set(doc, { revision: state.assemblyRevision, state: state.assembly });
    else if (held && held.revision === state.assemblyRevision) state.assembly = held.state;
    return state as T;
  }

  /** `assembly.state`, given from what the page holds when its revision did not move. */
  private async assemblyOf<T>(doc: number): Promise<T> {
    const held = this.assemblies.get(doc);
    const state = await this.call<AssemblyState & { unchanged?: boolean; delta?: AssemblyDelta; assemblyRevision?: number }>("assembly.state", { doc, ...(held ? { since: held.revision } : {}) });
    if (state.unchanged || state.delta) {
      if (held && state.unchanged && held.revision === state.assemblyRevision) return held.state as T;
      if (held && state.delta && held.revision === state.delta.base && state.assemblyRevision !== undefined) {
        const next = { ...applyAssemblyDelta(held.state, state.delta), assemblyRevision: state.assemblyRevision } as AssemblyState;
        this.assemblies.set(doc, { revision: state.assemblyRevision, state: next });
        return next as T;
      }
      this.assemblies.delete(doc);
      return this.assemblyOf(doc);
    }
    if (state.assemblyRevision !== undefined) this.assemblies.set(doc, { revision: state.assemblyRevision, state });
    return state as T;
  }

  /**
   * The names of the faces, edges and vertices, indexed by id - 1 over all the bodies. With a
   * feature id, as they were just before that feature: what it was built on.
   */
  async entityNames(doc: number, beforeFeature?: number): Promise<EntityNames> {
    return expandNames(await this.call("doc.names", { doc, ...before(beforeFeature) }));
  }

  /** How each body of the part is drawn (its colour, translucency and visual materials), without building a lightweight part. */
  async partLooks(doc: number): Promise<PartLook[]> {
    return (await this.call<{ bodies: PartLook[] }>("doc.looks", { doc })).bodies;
  }

  /** The ids of the faces, edges or bodies that meet every condition of the query. */
  selectQuery(query: SelectQuery): Promise<{ kind: SelectQuery["kind"]; ids: number[]; count: number }> {
    return this.call("select.query", query);
  }

  /** Face Finder: the faces of the body of the faces given that bear each relation to one of them. */
  selectRelated(query: SelectRelated): Promise<{ body: string; groups: { relation: FinderRelationName; ids: number[] }[] }> {
    return this.call("select.related", query);
  }

  /** The edges chained to the seeds: tangent, or connected end to end, or the fewest edges between two seeds. */
  selectChain(query: SelectChain): Promise<{ kind: "edge"; ids: number[]; count: number }> {
    return this.call("select.chain", query);
  }

  /** Replaces the attributes of the user of a document. One step of undo. */
  async setDocAttributes(doc: number, attributes: UserAttributes): Promise<void> {
    await this.call("doc.setAttributes", { doc, attributes });
  }

  /** Every vertex of the bodies with its id, its name, its body and its position, in one call. */
  async vertices(doc: number, beforeFeature?: number): Promise<BodyVertex[]> {
    return (await this.call<{ vertices: BodyVertex[] }>("doc.vertices", { doc, ...before(beforeFeature) })).vertices;
  }

  async bodies(doc: number, beforeFeature?: number): Promise<Body[]> {
    return (await this.call<{ bodies: Body[] }>("doc.bodies", { doc, ...before(beforeFeature) })).bodies;
  }

  /**
   * The persistent form of a plane reference and the frame it designates. To edit an existing
   * sketch, pass its feature id: its face is then looked up on the solid as it was just before
   * that sketch, where it still exists even if a later feature cut or consumed it.
   */
  resolvePlane(doc: number, plane: PlaneRef, beforeFeature?: number): Promise<{ plane: PlaneRef; frame: Frame }> {
    return this.call("doc.plane", { doc, plane, ...(beforeFeature ? { before: beforeFeature } : {}) });
  }

  /** The picture of a raster image, which `doc.state` leaves out. */
  featureContent(doc: number, id: number): Promise<{ content: string }> {
    return this.call("feature.content", { doc, id });
  }

  /** The same for the plane of a sketch with its orientation reference and its origin, which come back by name. */
  resolveSketchPlane(doc: number, plane: SketchPlaneRef, beforeFeature?: number): Promise<{ plane: SketchPlaneRef; frame: Frame }> {
    return this.call("doc.plane", { doc, plane, ...before(beforeFeature) });
  }

  /**
   * What `saveDocument` gives for every document of the session, with their ids, to restore them
   * after the engine was restarted. With `history`, what undo and redo would go back to as well.
   */
  async saveSession(history = false, kept = true): Promise<SavedSession> {
    const reused = history && kept ? this.lastSession : null;
    const since = reused ? { instance: reused.instance, revisions: Object.fromEntries([...reused.documents].map(([doc, saved]) => [doc, saved.revision])) } : null;
    const session = await this.call<SavedSession & { instance?: number }>("session.save", history ? { history, kept, knownContents: [...this.known], ...(since ? { since } : {}) } : { history, kept });
    if (!history) return session;
    const documents: SavedDocument[] = [];
    for (const document of session.documents) {
      const earlier = document.unchanged ? reused?.documents.get(document.doc) : undefined;
      if (document.unchanged && !earlier) throw new Error(`the engine left out document ${document.doc}, which the page does not hold`);
      if (earlier) {
        documents.push({ ...earlier, saved: document.saved });
        continue;
      }
      for (const [key, text] of Object.entries(document.contents ?? {})) this.hold(key, text);
      const keyed = { ...document };
      delete keyed.contents;
      documents.push(keyed);
    }
    const carried = (session.carried ?? []).map((each) => {
      for (const [key, text] of Object.entries(each.contents ?? {})) this.hold(key, text);
      const keyed = { ...each };
      delete keyed.contents;
      return keyed;
    });
    if (history && kept && session.instance !== undefined) this.lastSession = { instance: session.instance, documents: new Map(documents.map((each) => [each.doc, each])) };
    return { ...session, documents, carried };
  }

  /** Whether the texts of every document of `saved` can be found, in memory or in the store. */
  canGiveBack(saved: SavedSession): Promise<boolean> {
    return Promise.all([
      ...saved.documents.map((document) => this.textsOf(document.contentKeys ?? [], document.contents, () => optionalKeysOf(document))),
      ...(saved.carried ?? []).map((part) => this.textsOf(part.contentKeys ?? [], part.contents, () => optionalCarriedKeys(part))),
    ]).then(
      () => true,
      () => false,
    );
  }

  /** Replaces every document of the session by those saved, under the same ids. Refused as a whole if one cannot be read. */
  restoreSession(saved: SavedSession): Promise<RestoredSession> {
    const complete = [...saved.documents, ...(saved.carried ?? [])].every((each) => (each.contentKeys ?? []).every((key) => each.contents?.[key] !== undefined));
    if (!complete) return this.withTexts(saved).then((ready) => this.restoreSession(ready));
    this.lastSession = null;
    this.assemblies.clear();
    return this.call("session.restore", saved);
  }

  /** `saved` with the texts of every document, read from memory or the store: what `restoreSession` sends at once. */
  async withTexts(saved: SavedSession): Promise<SavedSession> {
    const documents = await Promise.all(
      saved.documents.map(async (document) => {
        if (!document.contentKeys) return document;
        const texts = await this.textsOf(document.contentKeys, document.contents, () => optionalKeysOf(document));
        return { ...document, contents: Object.fromEntries(texts), contentKeys: document.contentKeys.filter((key) => texts.has(key)) };
      }),
    );
    const carried = await Promise.all(
      (saved.carried ?? []).map(async (part) => {
        if (!part.contentKeys) return part;
        const texts = await this.textsOf(part.contentKeys, part.contents, () => optionalCarriedKeys(part));
        return { ...part, contents: Object.fromEntries(texts), contentKeys: part.contentKeys.filter((key) => texts.has(key)) };
      }),
    );
    return { ...saved, documents, carried };
  }

  /**
   * Which way an extrusion (id 0 for a new one) can be built: `forward` with its limits as given,
   * `backward` with their signs reversed. `direction` is 1 or -1 when only one of the two can be
   * built, 0 when both or neither can.
   */
  extrudeDirection(doc: number, id: number, params: FeatureParams["extrude"]): Promise<ExtrudeDirection> {
    return this.call("feature.direction", { doc, id, params });
  }

  /** Refused, leaving the document unchanged, if the feature cannot be built. */
  async addFeature<T extends ExtendedFeatureType>(doc: number, type: T, params: ExtendedFeatureParams[T], options: { after?: number } = {}): Promise<number> {
    return (await this.call<{ id: number }>("feature.add", { doc, type, params: withExpressionNames(params), ...options })).id;
  }

  async updateFeature(doc: number, feature: Feature["id"], params: ExtendedFeatureParams[ExtendedFeatureType]): Promise<void> {
    await this.call("feature.update", { doc, id: feature, params: withExpressionNames(params) });
  }

  /**
   * The same two with selection rules (`SelectionRule`) in the lists of the parameters: `faces`,
   * `edges`, `points`, `to`, and wherever a curve reference goes. The typed parameters above only
   * know lists of names; the engine takes rules in all of them.
   */
  async addFeatureWithRules(doc: number, type: ExtendedFeatureType, params: Record<string, unknown>): Promise<number> {
    return (await this.call<{ id: number }>("feature.add", { doc, type, params: withExpressionNames(params) })).id;
  }

  async updateFeatureWithRules(doc: number, feature: Feature["id"], params: Record<string, unknown>): Promise<void> {
    await this.call("feature.update", { doc, id: feature, params: withExpressionNames(params) });
  }

  async removeFeature(doc: number, feature: number): Promise<void> {
    await this.call("feature.remove", { doc, id: feature });
  }

  /** Gives a feature the name its user wants; an empty name takes it away. */
  async renameFeature(doc: number, feature: number, name: string): Promise<void> {
    await this.call("feature.rename", { doc, id: feature, name });
  }

  /** Gathers features and groups under a named group; each is in one group at most. Made in `parent`, it takes from it the members listed. */
  async addGroup(doc: number, name: string, features: number[], options: { groups?: number[]; parent?: number } = {}): Promise<number> {
    return (await this.call<{ id: number }>("group.add", { doc, name, features, ...options })).id;
  }

  async updateGroup(doc: number, group: number, changes: { name?: string; features?: number[]; groups?: number[] }): Promise<void> {
    await this.call("group.update", { doc, id: group, ...changes });
  }

  /** Its features and groups move up into the group that held it. */
  async removeGroup(doc: number, group: number): Promise<void> {
    await this.call("group.remove", { doc, id: group });
  }

  /** The default material library: read-only. */
  async materialLibrary(): Promise<MaterialRecord[]> {
    return (await this.call<{ materials: MaterialRecord[] }>("material.library", {})).materials;
  }

  /** Assign Materials: `material` null takes it away; `part` sets the part's default. One step of undo. */
  async assignMaterial(doc: number, bodies: BodyName[], material: string | null, part = false): Promise<void> {
    await this.call("material.assign", { doc, bodies, material, ...(part ? { part } : {}) });
  }

  /** Sheet Metal Preferences: the values given replace the part's; the features without their own follow. One step of undo. */
  async setSheetMetalPreferences(doc: number, preferences: Partial<SheetMetalPreferences>): Promise<void> {
    await this.call("sheetMetal.preferences", { doc, ...preferences });
  }

  /** Export Flat Pattern: the last flat pattern of the part as a DXF, the exterior and the kinds of curve given. */
  async exportFlatPattern(doc: number, kinds: string[]): Promise<{ feature: number; view: string; dxf: string }> {
    return this.call<{ feature: number; view: string; dxf: string }>("sheetMetal.exportFlatPattern", { doc, kinds });
  }

  /** A local material created, or the one named `previous` replaced, its uses following a new name. */
  async saveMaterial(doc: number, material: MaterialRecord, previous?: string): Promise<void> {
    await this.call("material.save", { doc, material, ...(previous ? { previous } : {}) });
  }

  async removeMaterial(doc: number, name: string): Promise<void> {
    await this.call("material.remove", { doc, name });
  }

  async visualMaterialLibrary(): Promise<VisualMaterialRecord[]> {
    return (await this.call<{ materials: VisualMaterialRecord[] }>("visualMaterial.library", {})).materials;
  }

  /** `material` null takes the assignment away; `record`, saved in the part first, edits one there. One step of undo. */
  async assignVisualMaterial(doc: number, targets: { bodies?: BodyName[]; faces?: string[] }, material: string | null, record?: VisualMaterialRecord): Promise<void> {
    await this.call("visualMaterial.assign", { doc, ...targets, material, ...(record ? { record } : {}) });
  }

  async removeVisualMaterial(doc: number, name: string): Promise<void> {
    await this.call("visualMaterial.remove", { doc, name });
  }

  /** Merges display and material attributes into those of a body; `null` takes one away. */
  async setBodyAttributes(doc: number, body: BodyName, attributes: BodyAttributeChanges): Promise<void> {
    await this.call("body.setAttributes", { doc, body, attributes });
  }

  /** Merged into the display of a datum CSYS feature, or of the absolute CSYS (0); `null` takes a setting away. One step of undo, no replay. */
  /** Edit Object Display: one step of undo for every object, a null taking a setting away. */
  async setObjectDisplay(doc: number, objects: DisplayObject[], display: { [K in keyof ObjectDisplaySettings]?: ObjectDisplaySettings[K] | null }): Promise<void> {
    await this.call("display.set", { doc, objects, display });
  }

  /** Hide (false) or Show (true) the object each feature draws by itself, kept with the part; null takes the setting away. One step of undo. */
  async setFeatureVisibility(doc: number, visibility: Record<number, boolean | null>): Promise<void> {
    await this.call("feature.setVisibility", { doc, visibility });
  }

  async setCsysDisplay(doc: number, feature: number, display: { [K in keyof CsysDisplaySettings]?: CsysDisplaySettings[K] | null }): Promise<void> {
    await this.call("csys.setDisplay", { doc, feature, display });
  }

  /** Save View As and Replace View: a view of the same name, whatever its case, is replaced in its place. One step of undo. */
  /** `showing`: a model view whose PMI the view saved shows too, in the same step (Add View). */
  async saveView(doc: number, view: NamedViewSettings, showing?: string): Promise<void> {
    await this.call("view.save", { doc, view, ...(showing ? { showing } : {}) });
  }

  /** Takes a named view away from the document, by its name whatever its case. One step of undo. */
  async deleteView(doc: number, name: string): Promise<void> {
    await this.call("view.delete", { doc, name });
  }

  /** A set of the same name, whatever its case, is replaced in its place. One step of undo. */
  async saveSelectionSet(doc: number, set: SelectionSet): Promise<void> {
    await this.call("selectionSet.save", { doc, set });
  }

  async renameSelectionSet(doc: number, name: string, to: string): Promise<void> {
    await this.call("selectionSet.rename", { doc, name, to });
  }

  async deleteSelectionSet(doc: number, name: string): Promise<void> {
    await this.call("selectionSet.delete", { doc, name });
  }

  /** Save Layout As and Save Layout: a layout of the same name, whatever its case, is replaced in its place. One step of undo. */
  async saveLayout(doc: number, layout: SavedLayoutSettings): Promise<void> {
    await this.call("layout.save", { doc, layout });
  }

  /** Takes a saved layout away from the document, by its name whatever its case. One step of undo. */
  async deleteLayout(doc: number, name: string): Promise<void> {
    await this.call("layout.delete", { doc, name });
  }

  /** Keeps an analysis object with the part, replacing one of the same name whatever its case. One step of undo. */
  async saveAnalysis(doc: number, object: SavedAnalysis): Promise<void> {
    await this.call("analysis.save", { doc, object });
  }

  /** Keeps a PMI with the part, replacing one of the same name whatever its case. One step of undo. */
  async savePmi(doc: number, pmi: StoredPmi): Promise<void> {
    await this.call("pmi.save", { doc, pmi });
  }

  /** Takes a PMI away, by its name whatever its case. One step of undo. */
  async deletePmi(doc: number, name: string): Promise<void> {
    await this.call("pmi.delete", { doc, name });
  }

  /** Measures and lays out a PMI without keeping it, as the camera looks along `looking`. */
  layPmi(doc: number, pmi: PmiRequest, looking: { direction: Vec3; up: Vec3 }): Promise<LaidPmi> {
    return this.call("pmi.lay", { doc, pmi, looking });
  }

  /** Lays out a datum feature symbol or a feature control frame without keeping it. */
  layPmiAnnotation(doc: number, pmi: PmiAnnotationRequest, looking: { direction: Vec3; up: Vec3 }): Promise<LaidPmiAnnotation> {
    return this.call("pmi.lay", { doc, pmi, looking });
  }

  /** Every PMI the part keeps, laid out. */
  async listPmi(doc: number): Promise<ListedPmi[]> {
    return (await this.call<{ pmi: ListedPmi[] }>("pmi.list", { doc })).pmi;
  }

  /** Keeps a measurement with the part, replacing one of the same name whatever its case. One step of undo. */
  async saveMeasurement(doc: number, measurement: KeptMeasurement): Promise<void> {
    await this.call("measurement.save", { doc, measurement });
  }

  /** Takes a kept measurement away, by its name whatever its case. One step of undo. */
  async deleteMeasurement(doc: number, name: string): Promise<void> {
    await this.call("measurement.delete", { doc, name });
  }

  /** Every kept measurement as it reads on the part now. */
  async listMeasurements(doc: number): Promise<ListedMeasurement[]> {
    return (await this.call<{ measurements: ListedMeasurement[] }>("measurement.list", { doc })).measurements;
  }

  /** Takes an analysis object away, by its name whatever its case. One step of undo. */
  async deleteAnalysis(doc: number, name: string): Promise<void> {
    await this.call("analysis.delete", { doc, name });
  }

  /** Saves a view section under its name, replacing one of the same name whatever its case. One step of undo. */
  async saveSection(doc: number, section: ViewSectionSettings): Promise<void> {
    await this.call("section.save", { doc, section });
  }

  /** Takes a saved view section away, by its name whatever its case. One step of undo. */
  async deleteSection(doc: number, name: string): Promise<void> {
    await this.call("section.delete", { doc, name });
  }

  /** Replaces the user lights of Studio kept with the document. One step of undo. */
  async setLights(doc: number, lights: object[]): Promise<void> {
    await this.call("lights.set", { doc, lights });
  }

  /** Replaces the floor of Studio kept with the document. One step of undo. */
  async setFloor(doc: number, floor: object | null): Promise<void> {
    await this.call("floor.set", { doc, floor });
  }

  /** Replaces the scene of Studio kept with the document. One step of undo. */
  async setScene(doc: number, scene: object | null): Promise<void> {
    await this.call("scene.set", { doc, scene });
  }

  /** Keeps an animation study with the document, replacing one of the same name whatever its case. One step of undo. */
  async saveAnimation(doc: number, study: object): Promise<void> {
    await this.call("animation.save", { doc, study });
  }

  async deleteAnimation(doc: number, name: string): Promise<void> {
    await this.call("animation.delete", { doc, name });
  }

  /** Renames an animation study kept with the document. One step of undo. */
  async renameAnimation(doc: number, name: string, to: string): Promise<void> {
    await this.call("animation.rename", { doc, name, to });
  }

  /** Keeps a simulation study with the part, replacing one of the same name whatever its case. One step of undo. */
  async saveStudy(doc: number, study: SimulationStudy): Promise<void> {
    await this.call("study.save", { doc, study });
  }

  async deleteStudy(doc: number, name: string): Promise<void> {
    await this.call("study.delete", { doc, name });
  }

  /** What keeps a study from being solved, in words; empty when nothing does. */
  /** The contact regions of a study, found and kept. */
  async studyConnections(doc: number, study: string): Promise<StudyConnections> {
    return this.call<StudyConnections>("study.connections", { doc, study });
  }

  /** The face pairs a study glues; with a search distance, those found touching within it. */
  async studyGluing(doc: number, study: string, searchDistance?: number): Promise<StudyGluing> {
    return this.call<StudyGluing>("study.gluing", { doc, study, ...(searchDistance !== undefined ? { searchDistance } : {}) });
  }

  /** With `mesh`, meshes the study first, so that the pieces left free are found as the solve finds them. */
  async checkStudy(doc: number, study: string, mesh = false): Promise<StudyCheck> {
    const found = await this.call<Partial<StudyCheck> & { problems: string[] }>("study.check", mesh ? { doc, study, mesh } : { doc, study });
    return { problems: found.problems, free: found.free ?? [] };
  }

  /**
   * Meshes the bodies of a study; a body that fails is listed, the call is not refused. Sends progress and can be stopped.
   * With `stream`, the progress of each body done carries the surface of its mesh.
   */
  generateMesh(doc: number, study: string, stream = false, bodies?: readonly string[]): Promise<MeshReport> {
    return this.call("mesh.generate", { doc, study, ...(stream ? { stream } : {}), ...(bodies ? { bodies } : {}) });
  }

  /** Drops the meshes of the study, or of its `bodies` only, and the results made from them. */
  clearMesh(doc: number, study: string, bodies?: readonly string[]): Promise<{ bodies: string[] }> {
    return this.call("mesh.clear", bodies ? { doc, study, bodies } : { doc, study });
  }

  meshState(doc: number, study: string): Promise<MeshState> {
    return this.call("mesh.state", { doc, study });
  }

  /** The boundary of the mesh of a study, which result fields are given on. */
  meshSurface(doc: number, study: string): Promise<MeshSurface> {
    return this.call("mesh.surface", { doc, study });
  }

  /** Meshes what is not, checks the model and solves it; refused in words. Sends progress and can be stopped. */
  solveStudy(doc: number, study: string, threads?: number): Promise<SolveReply> {
    return this.call("solve.run", threads === undefined ? { doc, study } : { doc, study, threads });
  }

  resultsSummary(doc: number, study: string): Promise<ResultsSummary & { current: boolean }> {
    return this.call("results.summary", { doc, study });
  }

  /** `mode`, from 1, for a modal study: its shape, scaled to 1 for its largest displacement. */
  resultField(doc: number, study: string, field: AnyField | "deformation" | "heatFluxVector", mode?: number): Promise<ResultFieldValues> {
    return this.call("results.field", mode === undefined ? { doc, study, field } : { doc, study, field, mode });
  }

  /** A plane through the mesh of a study: the cut's triangles, a field's values and the displacements at its points. */
  resultSection(doc: number, study: string, field: AnyField, origin: Vec3, normal: Vec3, mode?: number): Promise<ResultSection> {
    return this.call("results.section", { doc, study, field, origin, normal, ...(mode === undefined ? {} : { mode }) });
  }

  /** Frames of an animation evaluated on the model, which the engine leaves as it was; the meshes of states not in `known` decoded. */
  async animationFrames(doc: number, drives: AnimationDrive[], frames: (number | null)[][], known: readonly string[], tolerance: { linear: number; relative: number; angular: number }): Promise<{ frames: AnimationFrameReply[]; meshes: Map<string, Mesh> }> {
    const reply = await this.call<{ frames: AnimationFrameReply[]; meshes: Record<string, string> }>("animation.frames", { doc, drives, frames, known, tolerance });
    const meshes = new Map<string, Mesh>();
    for (const [key, text] of Object.entries(reply.meshes)) {
      const bytes = Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
      meshes.set(key, readMesh(new Reader(bytes.buffer)));
    }
    return { frames: reply.frames, meshes };
  }

  /** Renames a saved view section; refused when another has the new name. One step of undo. */
  async renameSection(doc: number, name: string, to: string): Promise<void> {
    await this.call("section.rename", { doc, name, to });
  }

  /** The layer that receives new features; the one that was becomes selectable. */
  async setWorkLayer(doc: number, layer: number): Promise<void> {
    await this.call("layer.setWork", { doc, layer });
  }

  /** Refused for the work layer. */
  async setLayerStatus(doc: number, layers: number[], status: LayerStatus): Promise<void> {
    await this.call("layer.setStatus", { doc, layers, status });
  }

  /** Move to Layer: a body moved alone gets the `layer` attribute and leaves its feature where it is. */
  async moveToLayer(doc: number, layer: number, objects: { features?: number[]; bodies?: BodyName[] }): Promise<void> {
    await this.call("layer.move", { doc, layer, ...objects });
  }

  /** What is not given is kept. */
  async setLayerDefaults(doc: number, defaults: Partial<LayerDefaults>): Promise<void> {
    await this.call("layer.setDefaults", { doc, ...defaults });
  }

  async suppressFeature(doc: number, feature: number, suppressed: boolean): Promise<void> {
    await this.call("feature.suppress", { doc, id: feature, suppressed });
  }

  /** Moves a feature just before or just after another; refused when it would precede what it uses. */
  async reorderFeature(doc: number, feature: number, where: { before: number } | { after: number }): Promise<void> {
    await this.call("feature.reorder", { doc, id: feature, ...where });
  }

  /** Rolls the part back to just after a feature; 0 replays everything. New features are then inserted there. */
  async makeCurrentFeature(doc: number, feature: number): Promise<void> {
    await this.call("feature.makeCurrent", { doc, id: feature });
  }

  /** Every feature that depends on one, directly or not: what to warn about before removing it. */
  async featureDependents(doc: number, feature: number): Promise<number[]> {
    return (await this.call<{ dependents: number[] }>("feature.dependents", { doc, id: feature })).dependents;
  }

  async expressions(doc: number): Promise<Expression[]> {
    return (await this.call<{ expressions: Expression[] }>("expression.list", { doc })).expressions;
  }

  /** Refused if the formula has no value: unreadable, an unknown name, or a circle of references. */
  async addExpression(doc: number, name: string, formula: string, unit: ExpressionUnit = "none", type: ExpressionType = "number"): Promise<void> {
    await this.call("expression.add", { doc, name, formula, unit, ...(type !== "number" ? { type } : {}) });
  }

  /** An expression of the value a measurement gives now; associative, it is measured again with every change of the part. */
  async measureExpression(doc: number, options: { name?: string; unit: ExpressionUnit; measure: MeasuredTerms; associative: boolean; type?: "point" }): Promise<string> {
    return (await this.call<{ name: string }>("expression.measure", { doc, ...options })).name;
  }

  async updateExpression(doc: number, name: string, formula: string, unit?: ExpressionUnit): Promise<void> {
    await this.call("expression.update", { doc, name, formula, ...(unit ? { unit } : {}) });
  }

  /** Every formula that uses the name follows. */
  /** Deform values of loaded assemblies and references of loaded parts follow; the warning counts the files not loaded. */
  async renameExpression(doc: number, name: string, to: string): Promise<{ followed: number; warning?: string }> {
    return await this.call<{ followed: number; warning?: string }>("expression.rename", { doc, name, to });
  }

  /** Refused, listing its users, while anything uses the expression. */
  async removeExpression(doc: number, name: string): Promise<void> {
    await this.call("expression.remove", { doc, name });
  }

  /** The regions the curves of a sketch enclose, or those listed, to choose which to sweep. */
  async sketchRegions(doc: number, sketch: number, curves?: number[]): Promise<SketchRegion[]> {
    return (await this.call<{ regions: SketchRegion[] }>("sketch.regions", { doc, sketch, ...(curves ? { curves } : {}) })).regions;
  }

  measureDistance(doc: number, a: AnyMeasureRef, b: AnyMeasureRef, beforeFeature?: number): Promise<DistanceMeasure> {
    return this.call("measure.distance", { doc, a, b, ...before(beforeFeature) });
  }

  /**
   * In degrees: between the normals of planar faces or datum planes (0 to 180), or between lines
   * (straight edges, lines in space, datum axes), or a line and the normal of a plane (0 to 90).
   */
  async measureAngle(doc: number, a: AnyMeasureRef, b: AnyMeasureRef, beforeFeature?: number): Promise<number> {
    return (await this.call<{ angle: number }>("measure.angle", { doc, a, b, ...before(beforeFeature) })).angle;
  }

  /**
   * Between two sides, each a reference or a set of them; `underlying` takes planar faces, straight
   * edges, cylinders and circles as their whole plane, line, axis and circle; `along` is a vector or
   * a reference that gives a direction. References of an assembly are measured in its coordinates.
   */
  measureBetween(doc: number, a: AssemblyRef | AssemblyRef[], b: AssemblyRef | AssemblyRef[], options: { underlying?: boolean; along?: Vec3 | AnyMeasureRef } = {}): Promise<BetweenMeasure> {
    return this.call("measure.between", { doc, a, b, ...(options.underlying ? { underlying: true } : {}), ...(options.along ? { along: options.along } : {}) });
  }

  measureRadius(doc: number, entity: AnyMeasureRef, beforeFeature?: number): Promise<{ radius: number; diameter: number }> {
    return this.call("measure.radius", { doc, entity, ...before(beforeFeature) });
  }

  /** Of an edge of a body, of an edge of a curve, or of a whole curve. */
  async measureLength(doc: number, entity: AnyMeasureRef, beforeFeature?: number): Promise<number> {
    return (await this.call<{ length: number }>("measure.length", { doc, entity, ...before(beforeFeature) })).length;
  }

  measureAxis(doc: number, entity: AnyMeasureRef, beforeFeature?: number): Promise<MeasuredAxisGeometry> {
    return this.call("measure.axis", { doc, entity, ...before(beforeFeature) });
  }

  async measureArea(doc: number, entity: MeasureRef, beforeFeature?: number): Promise<number> {
    return (await this.call<{ area: number }>("measure.area", { doc, entity, ...before(beforeFeature) })).area;
  }

  /** How faces meet along an edge, or along every edge shared by two of the `faces`. */
  measureContinuity(doc: number, on: { entity: AnyMeasureRef } | { faces: AnyMeasureRef[] }, samples: number): Promise<CurvatureAnalysis> {
    return this.call("measure.continuity", { doc, ...on, samples });
  }

  /** A mesh of a face with the least distance from each node to the references. */
  measureDeviation(doc: number, entity: AnyMeasureRef, references: AnyMeasureRef[]): Promise<CurvatureAnalysis> {
    return this.call("measure.deviation", { doc, entity, references });
  }

  /** The comb of an edge or curve, or the curvatures of a face at the nodes of a mesh of it. */
  measureCurvature(doc: number, entity: AnyMeasureRef, options: { samples?: number; deflection?: number; section?: { normal: Vec3; offset: number; spacing: number }; before?: number } = {}): Promise<CurvatureAnalysis> {
    return this.call("measure.curvature", { doc, entity, ...options });
  }

  /** `body` may be left out when the part has one; `density` is in mass per unit of volume. */
  async measureBody(doc: number, options: { body?: BodyName; bodies?: BodyName[]; occurrences?: { occurrence: number[]; body: BodyName }[]; density?: number; before?: number } = {}): Promise<BodyMeasure> {
    // An open facet body has no volume nor mass: they come as 0, with `closed` false.
    const found = await this.call<Omit<BodyMeasure, "volume" | "mass"> & { volume?: number; mass?: number }>("measure.body", { doc, ...options });
    return { ...found, volume: found.volume ?? 0, mass: found.mass ?? 0 };
  }

  measureBodies(doc: number, bodies: readonly BodyName[]): Promise<BodiesMeasure> {
    return this.call("measure.bodies", { doc, bodies });
  }

  /** Computes, without changing the document, the bodies a new (id 0) or edited feature would give. */
  async previewFeature(doc: number, id: number, type: ExtendedFeatureType, params: ExtendedFeatureParams[ExtendedFeatureType]): Promise<void> {
    await this.call("feature.preview", { doc, id, type, params });
  }

  /**
   * The same preview, returning how many tool bodies the feature has, and the copies a pattern or a mirror leaves out: the material it adds or
   * removes, which `tessellate` gives apart with the target "tool". 0 for a feature without any.
   */
  async previewFeatureTools(doc: number, id: number, type: ExtendedFeatureType, params: ExtendedFeatureParams[ExtendedFeatureType]): Promise<{ tools: number; failed: FailedCopy[] }> {
    const reply = await this.call<{ toolBodies: number; failed?: FailedCopy[] }>("feature.preview", { doc, id, type, params });
    return { tools: reply.toolBodies, failed: reply.failed ?? [] };
  }

  async clearPreview(doc: number): Promise<void> {
    await this.call("feature.clearPreview", { doc });
  }

  async undo(doc: number): Promise<void> {
    await this.call("doc.undo", { doc });
  }

  async redo(doc: number): Promise<void> {
    await this.call("doc.redo", { doc });
  }

  /** How many steps Undo can go back: a mark for `revert`. */
  async steps(doc: number): Promise<number> {
    return (await this.call<{ steps: number }>("doc.steps", { doc })).steps;
  }

  /** Back to the document as it was at a count of steps, those after it forgotten. */
  async revert(doc: number, steps: number): Promise<void> {
    await this.call("doc.revert", { doc, steps });
  }

  /** The steps made since the count `since` become one step of undo. */
  async joinSteps(doc: number, since: number): Promise<void> {
    await this.call("doc.join", { doc, steps: since });
  }

  /**
   * With a document, dimensions given as formulas are evaluated with its expressions. `status`:
   * false leaves out the status of the points and curves, for a solve at every move of a drag.
   */
  solveSketch(
    sketch: { entities: SketchEntity[]; constraints: SketchConstraint[] },
    drag?: { point: number; at: Vec2 },
    doc?: number,
    options: { status?: boolean; feature?: number } = {},
  ): Promise<SolveResult> {
    return this.call("sketch.solve", {
      sketch,
      ...(drag ? { drag: { point: drag.point, x: drag.at[0], y: drag.at[1] } } : {}),
      ...(doc ? { doc } : {}),
      ...(doc && options.feature ? { feature: options.feature } : {}),
      ...(options.status === false ? { status: false } : {}),
    });
  }

  /**
   * Project Curve: what the objects (edges and faces by their ids in the meshes of the part as it is
   * before `beforeFeature`, sketch curves, datum axes) project to on the plane of a sketch, each curve
   * with the reference of the one edge it comes from, and why the others cannot be projected.
   */
  projectOnSketch(doc: number, plane: SketchPlaneRef, objects: Record<string, unknown>[], beforeFeature?: number, intersect = false): Promise<ProjectedCurves> {
    return this.call("sketch.project", { doc, plane, objects, ...before(beforeFeature), ...(intersect ? { intersect: true } : {}) });
  }

  /**
   * One mesh for all the bodies, with ids that run over them; `bodyRanges` says where each starts.
   * "tool" gives the tool bodies of the pending preview alone, with ids of their own.
   */
  async tessellate(doc: number, linearDeflection: number, target: "solid" | "preview" | "tool" = "solid"): Promise<Mesh> {
    const code = { solid: 0, preview: 1, tool: 2 }[target];
    return readMesh(await this.request("Tessellate", new Writer().u32(doc).u32(code).f64(linearDeflection)));
  }

  /**
   * The mesh of the bodies of each document, in one request, as `tessellate` gives them; an empty mesh
   * for a document without bodies. The chord error is the larger of `linear` and `relative` times the
   * diagonal of each body's box; `angular`, in radians, bounds the turn between two facets.
   */
  async tessellateParts(docs: readonly number[], tolerance: { linear: number; relative: number; angular: number }): Promise<Mesh[]> {
    const args = new Writer().u32(docs.length);
    for (const doc of docs) args.u32(doc);
    const reply = await this.request("TessellateParts", args.f64(tolerance.linear).f64(tolerance.relative).f64(tolerance.angular));
    return docs.map(() => readMesh(reply));
  }

  /** The part as it was just before a feature: what to show and pick on while that feature is edited. */
  async tessellateBefore(doc: number, feature: number, linearDeflection: number): Promise<Mesh> {
    return readMesh(await this.request("TessellateBefore", new Writer().u32(doc).u32(feature).f64(linearDeflection)));
  }

  /**
   * The points, curves and datums of the part, as it is now or as it was just before a feature:
   * what to draw and pick besides the bodies, each entry with the reference that designates it.
   */
  wireframe(doc: number, beforeFeature?: number): Promise<Wireframe> {
    return this.call("doc.wireframe", { doc, ...before(beforeFeature) });
  }

  /**
   * The same with the polylines of the curves. "preview" gives the part with the feature last
   * previewed, which is how a point, a curve or a datum being defined is shown; `before` gives
   * the part as it was just before a feature.
   */
  async tessellateWireframe(doc: number, linearDeflection: number, target: "part" | "preview" | { before: number } = "part"): Promise<WireframeMesh> {
    const code = target === "part" ? 0 : target === "preview" ? 1 : 3;
    const feature = typeof target === "object" ? target.before : 0;
    const reply = await this.request("TessellateWireframe", new Writer().u32(doc).u32(code).u32(feature).f64(linearDeflection));
    const description = JSON.parse(reply.string()) as Wireframe;
    return { ...description, positions: reply.f32Array() };
  }

  /** The work coordinate system: a frame of the document, not a feature. */
  async wcs(doc: number): Promise<Frame> {
    return (await this.call<{ wcs: Frame }>("wcs.get", { doc })).wcs;
  }

  /** Places the work coordinate system; what it is placed from is resolved once and not followed. */
  async setWcs(doc: number, placement: WcsPlacement): Promise<Frame> {
    return (await this.call<{ wcs: Frame }>("wcs.set", { doc, ...placement })).wcs;
  }

  /** AP214 by default; AP242 with the semantic PMI of the part when `pmi`. */
  async exportStep(doc: number, schema: StepSchema = "ap214", pmi = false): Promise<Uint8Array<ArrayBuffer>> {
    const flags = schema === "ap242" ? 1 | (pmi ? 2 : 0) : 0;
    return (await this.request("ExportStep", new Writer().u32(doc).u32(flags))).u8Array();
  }

  /**
   * `unit`, the length in mm of the file's unit (25.4 for inches); `body`, 0 for every body, else the rank from 1 of one.
   * With `placed`, the file holds their bodies and not those of `doc`. `angularTolerance` in radians;
   * `adjacencyTolerance` in mm, the distance within which points of edges left unmatched are welded; `normals` false writes zero normals.
   */
  async exportStl(
    doc: number,
    chordalTolerance: number,
    format: "binary" | "text" = "binary",
    unit = 1,
    body = 0,
    placed: readonly StlPlacement[] = [],
    angularTolerance = 0.5,
    adjacencyTolerance = 0,
    normals = true,
  ): Promise<Uint8Array<ArrayBuffer>> {
    const writer = new Writer().u32(doc).f64(chordalTolerance).u32(format === "binary" ? 1 : 0).f64(unit).u32(body);
    writer.u32(placed.length);
    for (const each of placed) {
      writer.u32(each.doc);
      for (const value of each.matrix) writer.f64(value);
      if (each.bodies === null) writer.u32(0xffffffff);
      else {
        writer.u32(each.bodies.length);
        for (const rank of each.bodies) writer.u32(rank);
      }
    }
    writer.f64(angularTolerance).f64(adjacencyTolerance).u32(normals ? 1 : 0);
    return (await this.request("ExportStl", writer)).u8Array();
  }

  /** One sheet of a drawing as a file written by the engine: SVG, PDF with osifont embedded, or DXF of release 2000. Sheet 0, for a PDF only: every sheet, a page each. */
  async exportDrawing(doc: number, sheet: number, format: "svg" | "pdf" | "dxf"): Promise<Uint8Array<ArrayBuffer>> {
    return (await this.request("ExportDrawing", new Writer().u32(doc).u32(sheet).u32(["svg", "pdf", "dxf"].indexOf(format)))).u8Array();
  }

  /** A 3MF package, each body an object with its name and colour, asked as `exportStl` asks without the output type. */
  async export3mf(doc: number, chordalTolerance: number, unit = 1, body = 0, placed: readonly StlPlacement[] = [], angularTolerance = 0.5): Promise<Uint8Array<ArrayBuffer>> {
    const writer = new Writer().u32(doc).f64(chordalTolerance).f64(unit).u32(body);
    writer.u32(placed.length);
    for (const each of placed) {
      writer.u32(each.doc);
      for (const value of each.matrix) writer.f64(value);
      if (each.bodies === null) writer.u32(0xffffffff);
      else {
        writer.u32(each.bodies.length);
        for (const rank of each.bodies) writer.u32(rank);
      }
    }
    writer.f64(angularTolerance);
    return (await this.request("Export3mf", writer)).u8Array();
  }

  async exportIges(doc: number): Promise<Uint8Array<ArrayBuffer>> {
    return (await this.request("ExportIges", new Writer().u32(doc))).u8Array();
  }

  /** An STL file as a facet body, or a solid when `convert` and the mesh closes (decision 223). */
  importStl(doc: number, bytes: Uint8Array, units: StlUnits = "mm", convert = false, featureAngle = 30): Promise<number> {
    let binary = "";
    for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    return this.addFeature(doc, "importedBody", { format: "stl", content: btoa(binary), units, convert, bodies: "each", ...(featureAngle === 30 ? {} : { featureAngle }) });
  }

  /** A STEP file as a body without history. */
  importStep(doc: number, content: string): Promise<number> {
    return this.addFeature(doc, "importedBody", { format: "step", content });
  }

  /** A STEP file: into `doc` as bodies without history, or, when it holds an assembly and `bodies` is not set, opened as an assembly of new parts. */
  importStepFile(doc: number, content: string, name: string, format: "step" | "iges" = "step", bodies = false): Promise<ImportedStep> {
    return this.call("doc.importStep", { doc, content, name, ...(format === "iges" ? { format } : {}), ...(bodies ? { bodies } : {}) });
  }

  /** The curves of a DXF file as sketch entities in millimetres, ids from 1: see `sketch.readDxf`. */
  readDxf(content: string, options: { layers?: string[]; unitLength?: number } = {}): Promise<DxfSketch> {
    return this.call("sketch.readDxf", { content, ...options });
  }

  // Assemblies: see "Assemblies" in protocol/README.md.

  /** A new part with a name. Any part may hold components. */
  createPart(name = "", units: "mm" | "in" = "mm"): Promise<{ doc: number; part: string }> {
    return this.call("doc.create", units === "mm" ? { name } : { name, units });
  }

  /** Opens a part file or an assembly file: the document opened, and every document loaded with it. */
  openFile(content: string): Promise<OpenedFile> {
    return this.call("doc.load", { content, file: true });
  }

  /** Opens the part `part` (an identity) alone from a part file or an assembly file that holds it, as the file has it now. */
  openPartFrom(content: string, part: string, load?: "automatic" | "partial" | "lightweight" | "exact"): Promise<OpenedFile> {
    return this.call("doc.load", { content, part, file: true, ...(load ? { load } : {}) });
  }

  /** The content of a file the part is written to: from then on a file holds it as it is. */
  async saveToFile(doc: number): Promise<string> {
    return (await this.call<{ content: string }>("doc.save", { doc, file: true })).content;
  }

  /**
   * A part that holds components is saved with its parts in one file; `alone` saves it without
   * them. `missing` lists the parts that are not loaded and so not in the file.
   */
  saveFile(doc: number, alone = false): Promise<{ content: string; parts?: number; missing?: string[] }> {
    return this.call("doc.save", { doc, alone });
  }

  async renamePart(doc: number, name: string): Promise<void> {
    await this.call("doc.rename", { doc, name });
  }

  /** Takes a document out of the session; the components that showed it stay, unloaded. */
  async closeDocument(doc: number): Promise<void> {
    await this.call("doc.close", { doc });
    this.assemblies.delete(doc);
  }

  async closeIfSaved(doc: number): Promise<boolean> {
    const closed = (await this.call<{ closed: boolean }>("doc.close", { doc, ifSaved: true })).closed;
    if (closed) this.assemblies.delete(doc);
    return closed;
  }

  /** The state of a document with its identity, its revision and, when it holds components, its assembly. */
  /** `measured` false: without the volumes and areas, which an imported part works out on its first state. */
  partDocumentState(doc: number, measured = true): Promise<PartDocumentState> {
    return this.stateOf(doc, measured);
  }

  /** The tree of components, the occurrences to draw, the parts to tessellate and the constraints with their status. */
  assemblyState(doc: number): Promise<AssemblyState> {
    return this.assemblyOf(doc);
  }

  solveAssembly(doc: number): Promise<AssemblyState> {
    return this.call("assembly.solve", { doc });
  }

  /** The state with what the engine says of it since 2026-10-14: outcome, missing analysis, nothing fixed. */
  assemblyStateNow(doc: number): Promise<AssemblyStateNow> {
    return this.assemblyOf(doc);
  }

  /** Solves again within `timeLimit` seconds (2 by default, 20 at most). */
  solveAssemblyWithin(doc: number, timeLimit?: number): Promise<AssemblyStateNow> {
    return this.call("assembly.solve", { doc, ...(timeLimit === undefined ? {} : { timeLimit }) });
  }

  /**
   * Opens a file. With `replace`, the parts of the file that are already open take the place of the
   * open documents, which keep their ids; without it they are loaded as copies.
   */
  openFileWith(content: string, options: { replace?: boolean } = {}): Promise<OpenedFile> {
    return this.call("doc.load", { content, ...options });
  }

  // One file per part ("Files of a work folder" in protocol/README.md); the types are in `app/partFilesModel.ts`.
  async loadPartFile<T>(params: { content: string; file?: boolean; replace?: boolean; path?: string; load?: "automatic" | "partial" | "lightweight" | "exact"; scope?: "all" | "structure" }): Promise<T> {
    const opened = await this.call<T & { replaced?: number[] }>("doc.load", params);
    // A replaced document keeps its id but starts its revisions again: what is held of it is stale.
    for (const doc of opened.replaced ?? []) this.assemblies.delete(doc);
    return opened;
  }

  /** `only`: the documents whose files are given and then count as saved; the others are listed without content. */
  savePartFiles<T>(doc: number, known: Record<string, string>, paths?: Record<string, string>, only?: readonly number[]): Promise<T> {
    return this.call("doc.saveFiles", { doc, known, ...(paths ? { paths } : {}), ...(only ? { only } : {}) });
  }

  /** Every file under `doc` with its content, at `paths`, for a copy elsewhere: the session is left as it is. */
  copyPartFiles<T>(doc: number, paths: Record<string, string>): Promise<T> {
    return this.call("doc.saveFiles", { doc, paths, copy: true });
  }

  /** `regenerate`: the missing parts looked for and not found, made again when they are members whose template is open. */
  resolvePartFiles<T>(files: Record<string, { content: string; path: string }>, load?: "automatic" | "partial" | "lightweight" | "exact", regenerate?: readonly string[]): Promise<T> {
    return this.call("doc.resolve", { files, ...(load ? { load } : {}), ...(regenerate && regenerate.length > 0 ? { regenerate } : {}) });
  }

  // Part families.
  familyColumns(doc: number): Promise<FamilyAvailable> {
    return this.call("family.columns", { doc });
  }

  async setFamily(doc: number, family: FamilyTable | null): Promise<void> {
    await this.call("family.set", { doc, family });
  }

  familyMembers(doc: number, rows?: readonly string[]): Promise<{ columns: string[]; rows: FamilyMemberRow[] }> {
    return this.call("family.members", { doc, ...(rows ? { rows } : {}) });
  }

  async verifyFamily(doc: number, rows?: readonly string[]): Promise<{ name: string; valid: boolean; message: string; feature: number | null }[]> {
    return (await this.call<{ rows: { name: string; valid: boolean; message: string; feature: number | null }[] }>("family.verify", { doc, ...(rows ? { rows } : {}) })).rows;
  }

  createFamilyParts(doc: number, rows?: readonly string[]): Promise<FamilyMade> {
    return this.call("family.create", { doc, ...(rows ? { rows } : {}) });
  }

  updateFamilyParts(doc: number, rows?: readonly string[]): Promise<FamilyMade & { current: string[]; orphans: string[] }> {
    return this.call("family.update", { doc, ...(rows ? { rows } : {}) });
  }

  /** The members of template `doc` the criteria leave, their formulas read in `assembly`. */
  matchFamily(doc: number, criteria: FamilyCriteria, assembly: number | null): Promise<FamilyMatch> {
    return this.call("family.match", { doc, criteria, ...(assembly !== null ? { assembly } : {}) });
  }

  /** Family Report: the components of the assembly that show members, and their state. */
  async familyReport(doc: number): Promise<FamilyComponent[]> {
    return (await this.call<{ components: FamilyComponent[] }>("family.report", { doc })).components;
  }

  /** Part Family Update: stale members made again, components whose criteria choose another member replaced. */
  updateAssemblyFamilies(doc: number): Promise<FamilyUpdated> {
    return this.call("family.updateAssembly", { doc });
  }

  // Reuse library of standard parts.
  async libraryCatalog(): Promise<LibraryStandard[]> {
    return (await this.call<{ standards: LibraryStandard[] }>("library.catalog", {})).standards;
  }

  libraryMember(standard: string, name: string): Promise<LibraryMemberMade> {
    return this.call("library.member", { standard, name });
  }

  /** `face`: the wall of a hole in a component of `doc`. */
  fitFastener(doc: number, face: AssemblyRef, options: { screw?: string; size?: string; washer?: boolean; nut?: boolean; reverse?: boolean } = {}): Promise<FastenerFit> {
    return this.call("library.fit", { doc, face, ...options });
  }

  insertFastener(doc: number, face: AssemblyRef, options: { screw: string; size: string; length: number; washer: boolean; nut: boolean; reverse: boolean }): Promise<FastenerInserted> {
    return this.call("library.insert", { doc, face, ...options });
  }

  /** Save As of a member: an independent copy under that name. */
  independentPart(doc: number, name: string): Promise<{ doc: number; part: string }> {
    return this.call("family.independent", { doc, name });
  }

  /** The member as it was before its changes in the session. */
  discardMemberChanges(doc: number): Promise<{ doc: number }> {
    return this.call("family.discard", { doc });
  }

  /** A Center, an Orient Angle, or any constraint with the fields added since 2026-10-14. */
  addConstraintNow(doc: number, constraint: AssemblyConstraintInputNow): Promise<ConstraintOutcomeNow> {
    return this.call("constraint.add", { doc, ...constraint });
  }

  /** Where a point is, without making a feature: any point reference, or the parameters of a `point` feature. */
  async evaluatePoint(doc: number, source: EvaluateSource<unknown>): Promise<Vec3> {
    const params = "feature" in source ? { feature: source.feature } : { point: source.reference };
    return (await this.call<{ point: Vec3 }>("evaluate.point", { doc, ...params })).point;
  }

  /** An axis or a direction: any axis reference or three numbers, or the parameters of a `datumAxis`. */
  evaluateAxis(doc: number, source: EvaluateSource<unknown>): Promise<{ point: Vec3; direction: Vec3 }> {
    const params = "feature" in source ? { feature: source.feature } : { axis: source.reference };
    return this.call("evaluate.axis", { doc, ...params });
  }

  /** The outward normal of a face at its point nearest `at`, or of the face of any body nearest `at`. */
  evaluateNormal(doc: number, source: { face?: Record<string, unknown>; at?: Vec3 }): Promise<{ point: Vec3; normal: Vec3 }> {
    return this.call("evaluate.normal", { doc, ...(source.face ? { normal: source.face } : {}), ...(source.at ? { at: source.at } : {}) });
  }

  /** A plane: any plane reference, or the parameters of a `datumPlane`. */
  evaluatePlane(doc: number, source: EvaluateSource<unknown>): Promise<Frame> {
    const params = "feature" in source ? { feature: source.feature } : { plane: source.reference };
    return this.call("evaluate.plane", { doc, ...params });
  }

  /** The bodies of a part as a drawing view shows them, at full scale, computed afresh. */
  projectDrawing(doc: number, view: ViewOrientation, options: Partial<DrawingViewOptions> = {}, bodies?: string[]): Promise<DrawingProjection> {
    return this.call("drawing.project", { doc, view, options, ...(bodies ? { bodies } : {}) });
  }

  /** A new document holding one component of `part` and a first sheet. Not a step of undo. */
  createDrawing(part: number, options: { name?: string; partName?: string; sheet?: SheetFields } = {}): Promise<{ doc: number; part: string; component: number; sheet: number }> {
    return this.call("drawing.create", { part, ...options });
  }

  async addSheet(doc: number, fields: SheetFields = {}): Promise<number> {
    return (await this.call<{ id: number }>("sheet.add", { doc, ...fields })).id;
  }

  /** The projection angle is refused while the sheet holds a projected view. */
  async updateSheet(doc: number, id: number, changes: SheetFields): Promise<void> {
    await this.call("sheet.update", { doc, id, ...changes });
  }

  /** The frame and title block of a sheet as the exports write them. */
  sheetFrame(doc: number, id: number): Promise<SheetFrameList> {
    return this.call("sheet.frame", { doc, id });
  }

  /** Every field of the title block, the sheet ones as `sheet` gives them (the first sheet by default). */
  titleBlock(doc: number, sheet?: number): Promise<TitleBlockInfo> {
    return this.call("drawing.titleBlock", { doc, ...(sheet !== undefined ? { sheet } : {}) });
  }

  /** A null gives a field its default back. One step of undo. */
  async updateTitleBlock(doc: number, fields: Record<string, string | null>): Promise<void> {
    await this.call("drawing.updateTitleBlock", { doc, fields });
  }

  drawingOutOfDate(doc: number): Promise<DrawingOutOfDate> {
    return this.call("drawing.outOfDate", { doc });
  }

  /** Update Views: those named (a detail stands for the view it follows), every view out of date by default. One step of undo; nothing to update makes none. */
  async updateDrawingViews(doc: number, views?: number[]): Promise<number[]> {
    return (await this.call<{ updated: number[] }>("drawing.updateViews", { doc, ...(views ? { views } : {}) })).updated;
  }

  /** To the place `to` (from 0) in the order of the sheets, which their numbers and the pages of a PDF follow. One step of undo. */
  async moveSheet(doc: number, id: number, to: number): Promise<void> {
    await this.call("sheet.move", { doc, id, to });
  }

  /** Its views go with it. */
  async removeSheet(doc: number, id: number): Promise<void> {
    await this.call("sheet.remove", { doc, id });
  }

  async addDrawingView(doc: number, view: DrawingViewAdd): Promise<number> {
    return (await this.call<{ id: number }>("drawingView.add", { doc, ...view })).id;
  }

  /** A projected view given an `origin` moves only along its axis. */
  async updateDrawingView(doc: number, id: number, changes: DrawingViewChanges): Promise<void> {
    await this.call("drawingView.update", { doc, id, ...changes });
  }

  /** A base or projected view copied as a base view with its dimensions and annotations; a section or detail view is refused. One step of undo. */
  async copyDrawingView(doc: number, id: number, copy: DrawingViewCopy): Promise<number> {
    return (await this.call<{ id: number }>("drawingView.copy", { doc, id, ...copy })).id;
  }

  /** Its projected views stay, as base views. */
  async removeDrawingView(doc: number, id: number): Promise<void> {
    await this.call("drawingView.remove", { doc, id });
  }

  /** The components under the source of a view, the explosions and arrangements of the assembly it shows. */
  drawingViewComponents(doc: number, id: number): Promise<DrawingViewComponents> {
    return this.call("drawingView.components", { doc, id });
  }
  drawingViewCurves(doc: number, id: number, shadingKnown?: number): Promise<DrawingViewCurves> {
    return this.call("drawingView.curves", shadingKnown === undefined ? { doc, id } : { doc, id, shadingKnown });
  }

  async addDrawingDimension(doc: number, dimension: DimensionRequest): Promise<number> {
    return (await this.call<{ id: number }>("drawingDimension.add", { doc, ...dimension })).id;
  }

  async updateDrawingDimension(doc: number, id: number, changes: DimensionChanges): Promise<void> {
    await this.call("drawingDimension.update", { doc, id, ...changes });
  }

  async removeDrawingDimension(doc: number, id: number): Promise<void> {
    await this.call("drawingDimension.remove", { doc, id });
  }

  /** Reassociate of a dimension: one entry per stored reference, null keeps it. Keeps its type, text, tolerance and place. One step of undo; refused when every entry is null, a kept reference is still lost, or an object does not fit the type. */
  async reassociateDrawingDimension(doc: number, id: number, references: (DimensionReference | null)[]): Promise<void> {
    await this.call("drawingDimension.reassociate", { doc, id, references });
  }

  /** Reassociate of an annotation: its leaders, the references of a centre line, or the boundary of a hatch, an entry null keeping what it has. One step of undo. */
  async reassociateDrawingAnnotation(doc: number, id: number, changes: AnnotationReassociation): Promise<void> {
    await this.call("drawingAnnotation.reassociate", { doc, id, ...changes });
  }

  /** Delete Retained Annotations: every retained dimension and annotation of the sheet, or of the drawing without one, in one step of undo; what was removed. */
  removeRetained(doc: number, sheet?: number): Promise<RetainedRemoval> {
    return this.call("drawing.removeRetained", { doc, ...(sheet !== undefined ? { sheet } : {}) });
  }

  /** Define Title Block: the table of tabular note `id` kept by the drawing under `name`. */
  defineTitleBlock(doc: number, id: number, name: string): Promise<unknown> {
    return this.call("drawing.defineTitleBlock", { doc, id, name });
  }

  /** A title block defined in the drawing placed on `sheet`, in place of the standard one, in one step. */
  async placeTitleBlock(doc: number, sheet: number, name: string): Promise<number> {
    return ((await this.call("drawing.placeTitleBlock", { doc, sheet, name })) as { id: number }).id;
  }

  async addDrawingAnnotation(doc: number, annotation: AnnotationRequest): Promise<number> {
    return (await this.call<{ id: number }>("drawingAnnotation.add", { doc, ...annotation })).id;
  }

  async updateDrawingAnnotation(doc: number, id: number, changes: AnnotationChanges): Promise<void> {
    await this.call("drawingAnnotation.update", { doc, id, ...changes });
  }

  async removeDrawingAnnotation(doc: number, id: number): Promise<void> {
    await this.call("drawingAnnotation.remove", { doc, id });
  }

  /** Show Balloon on a view: a balloon for each item of the parts list the view shows that has none; their ids. */
  /** Automatic Centerline: the ids of the center marks and 3D centrelines added to the views. */
  async automaticCenterlines(doc: number, views: number[]): Promise<number[]> {
    return (await this.call<{ annotations: number[] }>("drawingAnnotation.automatic", { doc, views })).annotations;
  }

  async autoBalloon(doc: number, view: number): Promise<number[]> {
    return (await this.call<{ ids: number[] }>("drawingAnnotation.autoBalloon", { doc, view })).ids;
  }

  /** What `addDrawingAnnotation` would make, laid out, stored nowhere. */
  previewDrawingAnnotation(doc: number, annotation: AnnotationRequest): Promise<LaidAnnotation> {
    return this.call("drawingAnnotation.preview", { doc, ...annotation });
  }

  /** The annotation laid out as moving its origin to `origin` would lay it, stored nowhere, no step of undo made. */
  previewMoveDrawingAnnotation(doc: number, id: number, origin: Vec2): Promise<LaidAnnotation & { id: number }> {
    return this.call("drawingAnnotation.previewMove", { doc, id, origin });
  }

  /** The attributes and expressions a note on `sheet` can reference, with what each reads now. */
  noteReferences(doc: number, sheet: number): Promise<NoteReferences> {
    return this.call("drawingAnnotation.references", { doc, sheet });
  }

  /** Replaces the sketch of a sheet or of a view; empty entities take it away. */
  setDrawingSketch(doc: number, owner: { sheet: number } | { view: number }, entities: DrawingSketchEntity[], constraints: DrawingSketchConstraint[], kept: DrawingSketchKept = {}): Promise<{ solved: boolean; dof: number; failed: number[] }> {
    return this.call("drawingSketch.set", { doc, ...owner, entities, constraints, ...kept });
  }

  /** The sketches of a sheet, solved again against the views as they show the model now. */
  listDrawingSketches(doc: number, sheet?: number): Promise<DrawingSketchList> {
    return this.call("drawingSketch.list", { doc, ...(sheet !== undefined ? { sheet } : {}) });
  }

  /** The annotations of a sheet laid out, their leaders and centre lines following the model as it is now. */
  listDrawingAnnotations(doc: number, sheet?: number): Promise<AnnotationList> {
    return this.call("drawingAnnotation.list", { doc, ...(sheet !== undefined ? { sheet } : {}) });
  }

  /** What Rapid would make, laid out, stored nowhere. */
  inferDrawingDimension(doc: number, dimension: DimensionRequest): Promise<LaidDimension & { style: DimensionList["style"] }> {
    return this.call("drawingDimension.infer", { doc, ...dimension });
  }

  /** The dimension, every member of a set, and the frames attached to it, laid out as moving it to `position` would lay them, stored nowhere. */
  previewMoveDrawingDimension(doc: number, id: number, position: Vec2, member?: number): Promise<DimensionList & AnnotationList> {
    return this.call("drawingDimension.previewMove", { doc, id, position, ...(member !== undefined ? { member } : {}) });
  }

  /** Measured again from the model as it is now. */
  listDrawingDimensions(doc: number, sheet?: number): Promise<DimensionList> {
    return this.call("drawingDimension.list", { doc, ...(sheet !== undefined ? { sheet } : {}) });
  }

  /** Refused when the part holds the assembly, directly or through its own components. */
  addComponent(
    doc: number,
    part: ComponentSource,
    options: { name?: string; transform?: PlacementInput; referenceSet?: ReferenceSetChoice; criteria?: FamilyCriteria } = {},
  ): Promise<{ id: number; doc: number; part: string; assembly?: number }> {
    return this.call("component.add", { doc, part, ...options });
  }

  /** Several components as one step of undo; none is added when one of them is refused. */
  addComponents(
    doc: number,
    components: { part: ComponentSource; name?: string; transform?: PlacementInput; referenceSet?: ReferenceSetChoice; criteria?: FamilyCriteria }[],
  ): Promise<{ components: { id: number; doc: number; part: string }[]; assembly?: number }> {
    return this.call("component.addMany", { doc, components });
  }

  /** What Copy puts on the clipboard: the components as they stand and the constraints that refer to them, opaque to the interface. */
  async copyComponents(doc: number, components: number[]): Promise<ComponentClipboard> {
    return (await this.call<{ clipboard: ComponentClipboard }>("component.copy", { doc, components })).clipboard;
  }

  /** Copy, then Delete of the components, as one step of undo. */
  cutComponents(doc: number, components: number[]): Promise<{ clipboard: ComponentClipboard; constraints: number[]; components: number[] }> {
    return this.call("component.cut", { doc, components });
  }

  /** New components from the clipboard, in the work part, as one step of undo; `dropped` lists the constraints that could not come along. */
  pasteComponents(doc: number, clipboard: ComponentClipboard, offset?: [number, number, number]): Promise<{ components: { source: number; id: number }[]; constraints: { source: number; id: number }[]; dropped: number[]; assembly?: number }> {
    return this.call("component.paste", { doc, clipboard, ...(offset ? { offset } : {}) });
  }

  /** What Copy puts on the clipboard for bodies of the part: each as it stands, without its features. */
  async copyBodies(doc: number, bodies: string[]): Promise<BodyClipboard> {
    return (await this.call<{ clipboard: BodyClipboard }>("body.copy", { doc, bodies })).clipboard;
  }

  /** A body feature without parameters for each body of the clipboard, in the work part, as one step of undo; `doc` is the part that took them. */
  pasteBodies(doc: number, clipboard: BodyClipboard): Promise<{ features: number[]; doc?: number }> {
    return this.call("body.paste", { doc, clipboard });
  }

  /** Its constraints go with it: their ids come back. */
  async removeComponent(doc: number, component: number): Promise<number[]> {
    return (await this.call<{ constraints: number[] }>("component.remove", { doc, component })).constraints;
  }

  /**
   * The components keep their ids, their places and their constraints, held on the faces of the same name
   * in the new part; `lost` lists those that found none, `removed` those taken away without `maintainRelationships`.
   */
  replaceComponents(
    doc: number,
    components: number[],
    part: ComponentSource,
    options: { name?: string; all?: boolean; referenceSet?: ReferenceSetChoice; maintainRelationships?: boolean; criteria?: FamilyCriteria } = {},
  ): Promise<{ doc: number; part: string; replaced: number[]; lost: number[]; removed: number[] }> {
    return this.call("component.replace", { doc, components, part, ...options });
  }

  /**
   * Replaces a component of any depth, by its path, in the assembly that holds it; with `all`, every component of
   * the same part in the displayed tree, each assembly one step of undo.
   */
  replaceOccurrence(
    doc: number,
    occurrence: number[],
    part: ComponentSource,
    options: { all?: boolean; maintainRelationships?: boolean } = {},
  ): Promise<{ doc: number; part: string; replaced: number[]; lost: number[]; removed: number[]; assemblies: number[] }> {
    return this.call("component.replace", { doc, occurrence, part, ...options });
  }

  /** The bodies of its part hidden in each occurrence given, by name; kept in the displayed assembly, as one step of undo. */
  async hideOccurrenceBodies(doc: number, occurrences: { path: number[]; hiddenBodies: string[] }[]): Promise<void> {
    await this.call("component.update", { doc, occurrences });
  }

  /**
   * Gives the components a copy of their part, which can then change alone: one copy per part shown, named
   * by `names` (identity of the part copied). The constraints stay.
   */
  makeComponentsUnique(
    doc: number,
    components: number[],
    names: Record<string, string> = {},
  ): Promise<{ doc: number; part: string; parts: { doc: number; part: string; name: string; components: number[] }[] }> {
    return this.call("component.makeUnique", { doc, components, names });
  }

  /** Suppresses, shows or hides several components of the assembly as one step of undo. */
  /** Several components as one step of undo; the display override (null takes a setting away) as Edit Object Display sets it. */
  async updateComponents(doc: number, components: number[], changes: { suppressed?: boolean; visible?: boolean; color?: Vec3 | null; translucency?: number | null; font?: LineFont | null; width?: number | null }): Promise<void> {
    await this.call("component.update", { doc, components, ...changes });
  }

  /** Hides or shows components of any depth, by path, as one step of undo; below the first level the displayed assembly keeps it, its subassemblies unchanged. */
  async showOccurrences(doc: number, occurrences: { path: number[]; visible: boolean }[]): Promise<void> {
    await this.call("component.update", { doc, occurrences });
  }

  /** The display override of components of any depth, by path, as one step of undo; below the first level the displayed assembly keeps it, its subassemblies unchanged. */
  async setOccurrencesDisplay(doc: number, occurrences: ({ path: number[]; faces?: string[] } & { [key in Exclude<keyof OccurrenceDisplay, "faceDisplay">]?: OccurrenceDisplay[key] | null })[]): Promise<void> {
    await this.call("component.update", { doc, occurrences });
  }

  async updateComponent(
    doc: number,
    component: number,
    changes: {
      name?: string;
      referenceSet?: ReferenceSetChoice;
      suppressed?: boolean;
      visible?: boolean;
      individuallyPositioned?: boolean;
      /** Used Arrangement of a subassembly; null for the default of its part. */
      arrangement?: number | null;
      /** The display override; null takes it away. */
      color?: Vec3 | null;
      translucency?: number | null;
      font?: LineFont | null;
      width?: number | null;
      /** null takes the colours of its faces away. */
      faceDisplay?: null;
      visualMaterial?: VisualMaterialRecord | null;
      referenceOnly?: boolean;
      nonSectioned?: boolean;
      /** The criteria of Choose Family Member it keeps; null takes them away. */
      criteria?: FamilyCriteria | null;
      /** null takes every value away. */
      deform?: DeformValue[] | null;
      /** Replaces its own attributes; empty takes them away. */
      attributes?: UserAttributes;
    },
  ): Promise<void> {
    await this.call("component.update", { doc, component, ...changes });
  }

  /**
   * Show Exact and Show Lightweight of parts: exact builds their bodies, lightweight drops them and draws the
   * part from its facets, made first when stale. The work part and parts that need their bodies are refused.
   */
  setLoadState(docs: readonly number[], state: "exact" | "lightweight"): Promise<{ lightweight: number[]; refused: { doc: number; message: string }[] }> {
    return this.call("doc.loadState", { docs, state });
  }

  /** Arrangements and reference sets of a part, as `assembly.state` gives them. */
  async arrangementsAndSets(doc: number): Promise<ArrangementsAndSets> {
    const state = await this.assemblyOf<ArrangementsAndSets>(doc);
    const { arrangements, activeArrangement, defaultArrangement, referenceSets, currentReferenceSet } = state;
    const modelSet = state.modelSet ?? { bodiesOut: [], componentsOut: [] };
    return { arrangements, activeArrangement, defaultArrangement, referenceSets, currentReferenceSet, modelSet };
  }

  /** New Arrangement, or Copy of `from`. */
  async createArrangement(doc: number, options: { name?: string; from?: number } = {}): Promise<number> {
    return (await this.call<{ id: number }>("arrangement.create", { doc, ...options })).id;
  }

  async renameArrangement(doc: number, id: number, name: string): Promise<void> {
    await this.call("arrangement.rename", { doc, id, name });
  }

  /** Refused for the last arrangement and for the one in use. */
  async removeArrangement(doc: number, id: number): Promise<void> {
    await this.call("arrangement.remove", { doc, id });
  }

  async setDefaultArrangement(doc: number, id: number): Promise<void> {
    await this.call("arrangement.setDefault", { doc, id });
  }

  /** Makes it active: the components take its places and the assembly is solved. */
  async useArrangement(doc: number, id: number): Promise<PlacedComponent[]> {
    return (await this.call<{ components: PlacedComponent[] }>("arrangement.use", { doc, id })).components;
  }

  async createReferenceSet(doc: number, changes: ReferenceSetChanges = {}): Promise<number> {
    return (await this.call<{ id: number }>("referenceSet.create", { doc, ...changes })).id;
  }

  /** `model` edits Model by `add` and `remove` of bodies and components. */
  async updateReferenceSet(doc: number, id: number | "model", changes: ReferenceSetChanges): Promise<void> {
    await this.call("referenceSet.update", { doc, id, ...changes });
  }

  async removeReferenceSet(doc: number, id: number): Promise<void> {
    await this.call("referenceSet.remove", { doc, id });
  }

  /** Set as Current; null for none. */
  async setCurrentReferenceSet(doc: number, id: number | null): Promise<void> {
    await this.call("referenceSet.setCurrent", { doc, id });
  }

  /** Where the component ends up: its constraints are honoured. Refused for a fixed component. */
  async setComponentTransform(doc: number, component: number, transform: PlacementInput): Promise<PlacedComponent> {
    return (await this.call<{ components: PlacedComponent[] }>("component.setTransform", { doc, component, transform })).components[0]!;
  }

  async moveComponents(doc: number, components: number[], motion: ComponentMotion): Promise<PlacedComponent[]> {
    return (await this.call<{ components: PlacedComponent[] }>("component.move", { doc, components, motion })).components;
  }

  /** Move Component with its Copy and Collision Detection settings: `copies` makes that many new components instead of moving. */
  moveComponentsWith(doc: number, components: number[], motion: ComponentMotion, options: MoveOptions): Promise<MoveOutcome> {
    return this.call("component.move", { doc, components, motion, ...(options.copies ? { copies: options.copies } : {}), ...(options.collision && options.collision !== "none" ? { collision: options.collision } : {}) });
  }

  /** Where a motion would stop and what it would run into, without changing the document: for a drag in progress. */
  checkMove(doc: number, components: number[], motion: ComponentMotion, collision: "highlight" | "stop"): Promise<MoveOutcome> {
    return this.call("component.move", { doc, components, motion, collision, check: true });
  }

  /** Solves from a proposed place without changing the document: for a drag in progress. */
  dragComponent(doc: number, component: number, transform: PlacementInput, from?: PlacedComponent[]): Promise<DragResult> {
    return this.call("assembly.drag", { doc, component, transform, ...(from ? { from } : {}) });
  }

  /** Refused when it cannot be made of what it refers to; accepted and marked when it conflicts with the others. */
  addConstraint(doc: number, constraint: AssemblyConstraintInput): Promise<ConstraintOutcome> {
    return this.call("constraint.add", { doc, ...constraint });
  }

  /** Several constraints in one request: all are made or none, and one undo takes them all. */
  addConstraints(doc: number, constraints: readonly AssemblyConstraintInput[]): Promise<{ constraints: ConstraintOutcome[] }> {
    return this.call("constraint.addMany", { doc, constraints });
  }

  updateConstraint(doc: number, id: number, changes: Partial<AssemblyConstraintInput>): Promise<ConstraintOutcome> {
    return this.call("constraint.update", { doc, id, ...changes });
  }

  async removeConstraint(doc: number, id: number): Promise<void> {
    await this.call("constraint.remove", { doc, id });
  }

  suppressConstraint(doc: number, id: number, suppressed: boolean): Promise<ConstraintOutcome> {
    return this.call("constraint.suppress", { doc, id, suppressed });
  }

  /** The other sense of the constraint; with `cycle`, the next of the solutions of a distance. */
  reverseConstraint(doc: number, id: number, cycle = false): Promise<ConstraintOutcome & { constraint: AssemblyConstraint }> {
    return this.call("constraint.reverse", { doc, id, cycle });
  }

  /** What an id of the assembly designates: the occurrence, and the entity inside its part. */
  pickInAssembly(doc: number, type: "face" | "edge" | "vertex", id: number): Promise<AssemblyPick> {
    return this.call("assembly.pick", { doc, type, id });
  }

  /** A reference to geometry of an occurrence with its ids replaced by names. */
  async assemblyReference(doc: number, reference: AssemblyRef): Promise<OccurrenceRef> {
    return (await this.call<{ reference: OccurrenceRef }>("assembly.reference", { doc, reference })).reference;
  }

  /** In the coordinates of the assembly. Two references without `ref` give the distance between two components. */
  measureDistanceAcross(doc: number, a: AssemblyRef, b: AssemblyRef): Promise<DistanceMeasure> {
    return this.call("measure.distance", { doc, a, b });
  }

  async measureAngleAcross(doc: number, a: AssemblyRef, b: AssemblyRef): Promise<number> {
    return (await this.call<{ angle: number }>("measure.angle", { doc, a, b })).angle;
  }

  /** Every body under a component, or with no path every body of the assembly. */
  measureComponents(doc: number, occurrence?: ComponentPath, density?: number): Promise<AssemblyBodyMeasure> {
    return this.call("measure.body", { doc, ...(occurrence ? { occurrence } : { assembly: true }), ...(density === undefined ? {} : { density }) });
  }

  /** Simple Interference between two components. */
  interference(
    doc: number,
    a: ComponentPath,
    b: ComponentPath,
    options: { clearance?: number; keepBody?: boolean; timeLimit?: number } = {},
  ): Promise<InterferencePair & { keptBodies: number }> {
    return this.call("assembly.interference", { doc, a, b, ...options });
  }

  /** Assembly Clearance over every pair of components, or of those listed; bounded by `timeLimit` seconds. */
  clearance(
    doc: number,
    options: { clearance?: number; components?: ComponentPath[]; exceptions?: ClearanceException[]; keepBodies?: boolean; timeLimit?: number } = {},
  ): Promise<ClearanceResult> {
    return this.call("assembly.clearance", { doc, ...options });
  }

  /** The solids in common the last analysis kept (all, or those listed), made bodies of the displayed assembly that follow nothing; one step of undo. */
  interferenceBody(doc: number, bodies?: number[]): Promise<{ features: number[] }> {
    return this.call("assembly.interferenceBody", { doc, ...(bodies ? { bodies } : {}) });
  }

  /** Every reference a part open in the session holds to another part. */
  async interpartLinks(): Promise<InterpartLink[]> {
    return (await this.call<{ links: InterpartLink[] }>("session.links", {})).links;
  }

  /** Reads again the links whose source was missing or has changed. */
  async updateInterpartLinks(): Promise<InterpartLink[]> {
    return (await this.call<{ links: InterpartLink[] }>("session.updateLinks", {})).links;
  }

  /** The state with the work part, the component patterns and the explosions. */
  assemblyStateInContext(doc: number): Promise<AssemblyStateInContext> {
    return this.assemblyOf(doc);
  }

  /**
   * Makes a component the work part of a displayed assembly (an empty path: the assembly again).
   * Features sent to the assembly then go to that part, read in the assembly: see "Work part" in the protocol.
   */
  async setWorkPart(doc: number, occurrence: ComponentPath): Promise<WorkPart> {
    return (await this.call<{ workPart: WorkPart }>("assembly.setWorkPart", { doc, occurrence })).workPart;
  }

  /** New Component: an empty part, or one the bodies listed are moved into, as a component of the assembly. */
  createComponent(doc: number, options: NewComponentOptions = {}): Promise<NewComponentResult> {
    return this.call("component.create", { doc, ...options });
  }

  /** Mirror Assembly; `types` by component id, reuse when the part is symmetric and associative otherwise. */
  async mirrorComponents(
    doc: number,
    components: number[],
    plane: AssemblyRef | { type: "frame"; frame: Frame },
    options: { types?: Record<number, MirrorType>; prefix?: string; carry?: Record<number, number> } = {},
  ): Promise<MirroredComponent[]> {
    return (await this.call<{ components: MirroredComponent[] }>("assembly.mirror", { doc, components, plane, ...options })).components;
  }

  /** The type each component takes by default in `mirrorComponents`, or why it cannot be mirrored; changes nothing. */
  async mirrorSetup(doc: number, components: number[], prefix?: string): Promise<MirrorSetupRow[]> {
    return (await this.call<{ components: MirrorSetupRow[] }>("assembly.mirrorSetup", { doc, components, ...(prefix === undefined ? {} : { prefix }) })).components;
  }

  /** Pattern Component: the instances, which follow the seed and what the layout refers to. */
  addComponentPattern(doc: number, pattern: ComponentPatternInput): Promise<{ id: number; components: number[]; assembly?: number }> {
    return this.call("componentPattern.add", { doc, ...pattern });
  }

  updateComponentPattern(doc: number, id: number, changes: Partial<ComponentPatternInput>): Promise<{ id: number; components: number[]; assembly?: number }> {
    return this.call("componentPattern.update", { doc, id, ...changes });
  }

  /** What `removeComponentPattern` would take, changing nothing: the components deleted and kept, and every pattern that goes. */
  componentPatternRemoval(doc: number, id: number, keepInstances: boolean): Promise<{ deleted: number[]; kept: number[]; patterns: number[] }> {
    return this.call("componentPattern.remove", { doc, id, keepInstances, dryRun: true });
  }

  /** The instances go with it unless kept, as ordinary components where they are. */
  async removeComponentPattern(doc: number, id: number, keepInstances = false): Promise<number[]> {
    return (await this.call<{ components: number[] }>("componentPattern.remove", { doc, id, keepInstances })).components;
  }

  /** A geometry link in a part: see the link requests in the protocol. */
  addWaveLink(doc: number, link: WaveLinkInput): Promise<number> {
    return this.addFeatureWithRules(doc, "waveLink" as ExtendedFeatureType, link as unknown as Record<string, unknown>);
  }

  async createExplosion(doc: number, name?: string): Promise<number> {
    return (await this.call<{ id: number }>("explosion.create", { doc, ...(name === undefined ? {} : { name }) })).id;
  }

  /** Where the explosion draws each occurrence; the assembly itself does not move. */
  explosionState(doc: number, id: number): Promise<Explosion> {
    return this.call("explosion.state", { doc, id });
  }

  moveInExplosion(doc: number, id: number, components: (number | ComponentPath)[], motion: ComponentMotion): Promise<Explosion> {
    return this.call("explosion.move", { doc, id, components, motion });
  }

  /** Spread along `direction` in the order the components come along it, or away from their middle without one. */
  autoExplode(doc: number, id: number, distance: Value, options: { components?: (number | ComponentPath)[]; direction?: Vec3 } = {}): Promise<Explosion> {
    return this.call("explosion.auto", { doc, id, distance, ...options });
  }

  unexplode(doc: number, id: number, components: (number | ComponentPath)[]): Promise<Explosion> {
    return this.call("explosion.unexplode", { doc, id, components });
  }

  addTraceline(doc: number, id: number, component: number | ComponentPath, point?: Vec3): Promise<Explosion> {
    return this.call("explosion.addTraceline", { doc, id, component, ...(point ? { point } : {}) });
  }

  removeTraceline(doc: number, id: number, traceline: number): Promise<Explosion> {
    return this.call("explosion.removeTraceline", { doc, id, traceline });
  }

  renameExplosion(doc: number, id: number, name: string): Promise<Explosion> {
    return this.call("explosion.rename", { doc, id, name });
  }

  async removeExplosion(doc: number, id: number): Promise<void> {
    await this.call("explosion.remove", { doc, id });
  }

  /** The solids in common kept by the last interference or clearance analysis, in the coordinates of the assembly. */
  async tessellateInterference(doc: number, linearDeflection: number): Promise<Mesh> {
    return readMesh(await this.request("Tessellate", new Writer().u32(doc).u32(4).f64(linearDeflection)));
  }

  private async call<T>(method: string, params: object = {}): Promise<T> {
    if (!reading(method, params)) this.changingCalls++;
    const reply = await this.request("Call", new Writer().string(JSON.stringify({ method, params })), method);
    return JSON.parse(reply.string()) as T;
  }

  private async request(operation: keyof typeof Opcode, args: Writer, label: string = operation): Promise<Reader> {
    const id = this.nextRequest++;
    const header = new Writer().u32(id).u16(Opcode[operation]).u16(0).finish();
    const body = args.finish();
    const message = new Uint8Array(header.byteLength + body.byteLength);
    message.set(new Uint8Array(header), 0);
    message.set(new Uint8Array(body), header.byteLength);

    const started = performance.now();
    // A request within a piece reaches the transport before any await: a held turn of `engineTurns` relies on it.
    const response = await this.transport(message.byteLength <= this.pieceBytes ? (message.buffer as ArrayBuffer) : await this.sendLeadingPieces(id, message));
    const reply = new Reader(response);
    const answered = reply.u32();
    const status = reply.u16();
    const flags = reply.u16();
    this.onExchange({ operation: label, milliseconds: performance.now() - started, responseBytes: response.byteLength, requestBytes: message.byteLength, tainted: (flags & RESPONSE_TAINTED) !== 0, interrupted: status !== 0 && (flags & RESPONSE_INTERRUPTED) !== 0 });
    if (answered !== id) throw new Error("the engine answered another request");
    if (status !== 0) throw (flags & RESPONSE_INTERRUPTED) !== 0 ? new EngineInterrupted(reply.string()) : new EngineError(reply.string());
    return reply;
  }

  /** Sends the leading bytes of the arguments of a request larger than a piece, each answered empty; gives the rest, header first. */
  private async sendLeadingPieces(id: number, message: Uint8Array): Promise<ArrayBuffer> {
    const HEADER = 8;
    let at = HEADER;
    while (message.byteLength - at > this.pieceBytes) {
      const bytes = message.subarray(at, at + this.pieceBytes);
      const piece = new Uint8Array(HEADER + 4 + bytes.byteLength);
      piece.set(new Uint8Array(new Writer().u32(this.nextRequest++).u16(Opcode.Piece).u16(0).u32(id).finish()), 0);
      piece.set(bytes, HEADER + 4);
      const reply = new Reader(await this.transport(piece.buffer));
      reply.u32();
      const status = reply.u16();
      reply.u16();
      if (status !== 0) throw new EngineError(reply.string());
      at += this.pieceBytes;
    }
    const rest = new Uint8Array(HEADER + message.byteLength - at);
    rest.set(message.subarray(0, HEADER), 0);
    rest.set(message.subarray(at), HEADER);
    return rest.buffer;
  }
}

/**
 * The calls that change nothing in the engine, as `reading` in `engine/src/session.cpp` tells them; a call missing here
 * is only taken for a change, which costs a page one `doc.state` more.
 */
const READING_CALLS = new Set(["hello", "engine.modules", "doc.state", "assembly.state", "doc.names", "doc.looks", "doc.vertices", "doc.bodies", "session.save", "material.library", "visualMaterial.library", "sketch.solve", "sketch.project", "doc.plane", "feature.content", "doc.wireframe", "wcs.get", "doc.steps", "session.links", "sketch.regions", "doc.facets", "select.query", "select.chain", "select.related", "pmi.lay", "pmi.list", "family.columns", "family.members", "family.verify", "family.match", "family.report", "library.catalog", "library.fit", "study.check", "study.gluing", "study.connections", "mesh.state", "mesh.surface", "results.summary", "results.field"]);

export function reading(method: string, params: object): boolean {
  const named = params as { file?: unknown; only?: unknown };
  return READING_CALLS.has(method) || method.startsWith("measure.") || method.startsWith("evaluate.") || (method === "doc.save" && !named.file) || (method === "doc.saveFiles" && Array.isArray(named.only) && named.only.length === 0);
}

/** Flags of the second u16 of a response header: see the protocol's "Messages". */
const RESPONSE_TAINTED = 1;
const RESPONSE_INTERRUPTED = 2;

/** The facets and picture texts a saved document can do without: those its content names and those kept for its undo and redo. */
function optionalCarriedKeys(part: SavedCarriedPart): Set<string> {
  return part.content === undefined ? new Set<string>() : optionalTextKeys(part.content);
}

function optionalKeysOf(document: SavedDocument): Set<string> {
  const keys = document.content === undefined ? new Set<string>() : optionalTextKeys(document.content);
  for (const held of document.facets ?? []) keys.add(held[1]);
  return keys;
}

function before(feature?: number): { before?: number } {
  return feature ? { before: feature } : {};
}

/**
 * Every numeric parameter of a feature made or changed from the interface is an expression of the part:
 * the engine names those `expressionNames` does not, and keeps the names a feature had when none is sent.
 */
function withExpressionNames<P>(params: P): P {
  return params !== null && typeof params === "object" && !Array.isArray(params) && !("expressionNames" in params) ? { ...params, expressionNames: {} } : params;
}

export function readMesh(reply: Reader): Mesh {
  return {
    faceRanges: reply.u32Array(),
    edgeRanges: reply.u32Array(),
    positions: reply.f32Array(),
    normals: reply.f32Array(),
    indices: reply.u32Array(),
    edgePositions: reply.f32Array(),
    bodyRanges: reply.u32Array(),
  };
}

/** Transport used in the browser during development: see dev/engineBridge.js. */
export const httpTransport: Transport = async (request) => {
  const response = await fetch("/engine", { method: "POST", body: request });
  if (!response.ok) throw new Error(`engine unreachable: ${await response.text()}`);
  return response.arrayBuffer();
};
