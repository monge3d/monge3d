// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as loadOptions from "../app/loadOptions";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";

import * as componentPatterns from "../app/componentPatterns";
import * as assembly from "../app/assembly";
import { useSpaceMouse } from "../app/spacemouse";
import { toggleSpaceMove, useSpaceMove } from "../app/spaceMove";
import * as animation from "../app/animation";
import * as sets from "../app/arrangements";
import { componentAt, SELECTION_SCOPES, type SelectionScope } from "../app/assemblyModel";
import { STYLE_ICONS } from "../app/backgroundClickMenu";
import * as classes from "../app/classSelection";
import * as app from "../app/controller";
import * as curvature from "../app/curvature";
import { useCurvature } from "../app/curvature";
import { LAYOUTS, splits, type LayoutName } from "../app/layouts";
import { OPEN_ACCEPT } from "../app/openFile";
import * as families from "../app/partFamilies";
import * as journal from "../app/journal";
import * as macros from "../app/macros";
import { ribbonGroups } from "../macro/buttons";
import * as files from "../app/partFiles";
import type { RecentEntry } from "../app/recentModel";
import { clearRecent, refreshRecent, removeRecent, useRecent } from "../app/recentParts";
import * as windows from "../app/partWindows";
import { canFloat } from "../app/floating";
import { frameOfWindow, groupOfWindow } from "../app/windows";
import * as saving from "../app/saveParts";
import { desktop } from "../desktop";
import { store, useApp, type AppState, type Intent, type MenuItem, type SelectionPriority, type TypeFilter } from "../app/store";

type AppTab = AppState["tab"];
import type { SketchFilter, ToolId, ToolOptions } from "../sketch/editor";
import { SKETCH_CURVE_RULES, type SketchCurveRule } from "../sketch/chains";
import { SNAP_LABELS, SNAP_TYPES, type SnapType } from "../sketch/snap";
import { ENVIRONMENT_INTENSITIES, RENDER_STYLES, SCENES, scenePreset, type RenderStyle } from "../viewport/rendering";
import { STANDARD_VIEWS } from "../viewport/views";
import { videoEncoderAvailable } from "../render/movie";
import { ActiveArrangement } from "./Arrangements";
import * as explosions from "../app/explosions";
import { WorkViewExplosion } from "./Explosions";
import { CommandFinder } from "./CommandFinder";
import { RibbonOverflow, toggleRibbonGroup } from "./RibbonOverflow";
import { refusedInConsultation } from "../app/consultation";
import { commandContext, lacking, MODELING_TABS, type Need } from "./commandIndex";
import { Icon, type IconName } from "./icons";
import { LABEL_LINE, labelLines, tooltipNaming } from "./ribbonLabel";
import { closeMenu, saveMenu } from "./fileMenus";
import { t } from "../i18n/i18n";
import * as pmi from "../app/pmi";
import { usePmi } from "../app/pmi";
import { togglePmiPreferences } from "../app/pmiPreferences";
import * as simulation from "../app/simulation";
import { CONTACT_FIELDS, COUPLED_FIELDS, FIELDS, modeLabel, SHAPE_FIELDS, THERMAL_FIELDS, useSimulation } from "../app/simulation";
import { DENSITY_MAX, DENSITY_MIN, SECTION_VECTORS, sectionVector } from "../app/resultsDisplay";
import { COMMAND_METHODS } from "../drawing/dimension";
import { startDrawingSketch } from "../drawing/sketch";
import * as drawings from "../drawing/drawing";
import * as viewArrange from "../drawing/viewArrange";
import * as breaks from "../drawing/breaks/commands";
import { automaticCenterlines, startAnnotation } from "../drawing/annotations/commands";
import { AUTOMATIC_CENTERLINE, CENTRE_KINDS, isCentreKind } from "../drawing/annotations/centerlines";
import { KIND_TITLES } from "../drawing/annotations/annotation";
import { addRevision, addTable, addTabularNote, autoBalloon, tableOf } from "../drawing/tables/commands";
import { retainedMenu } from "../drawing/reassociateCommands";
import { hasHelpPage } from "../help/open";
import { assistantAvailable, toggleAssistant, useAssistantLayout } from "./Assistant";
import type { PartDocumentState } from "../engine/types";
import { openInsertFastener } from "../app/reuseLibrary";

interface ButtonProps {
  icon: IconName;
  label: string;
  onClick(event: MouseEvent<HTMLElement>): void;
  active?: boolean;
  disabled?: boolean;
  /** Small buttons sit in columns of three beside the large ones. */
  small?: boolean;
  /** A small button of a setting: its label folds like a long one, and pressed it is tinted rather than outlined. */
  wrap?: boolean;
  /** A setting switched on and off: pressed, it is tinted without the outline of the command in progress. */
  toggle?: boolean;
  /** Icon only, for rows of toggles. */
  bare?: boolean;
  title?: string;
  /** The button opens a menu rather than running a command. */
  menu?: boolean;
  /** Shown instead of the label where the label would not fit; the label still names the command. */
  text?: string;
}

/** The label of a ribbon button on its lines (`labelLines`); `data-label-line` lets the narrower stages run them on as one. */
function Label({ text, className, oneLine }: { text: string; className: string; oneLine?: number }) {
  return (
    <span className={`max-w-full ${className}`}>
      {labelLines(text, oneLine).map((line, index) => (
        <span key={index} data-label-line className={LABEL_LINE}>
          {index > 0 && " "}
          {line}
        </span>
      ))}
    </span>
  );
}

/** A small label longer than this folds on two narrow lines, but only once its group is short of room (`STAGES`). */
const SMALL_ONE_LINE = 18;

/** Whether a line of the label under `button` is cut by its ellipsis. */
const clippedLabel = (button: HTMLElement) => [...button.querySelectorAll<HTMLElement>("[data-label-line]")].some((line) => line.scrollWidth > line.clientWidth);

function RibbonButton({ icon, label, onClick, active, disabled, small, bare, title, menu, wrap, toggle, text }: ButtonProps) {
  // A button that opens a menu stays: the menu greys its own entries.
  const consultation = useApp("consultation");
  const [clipped, setClipped] = useState(false);
  const refused = menu ? null : refusedInConsultation(label, consultation);
  const state = active ? `bg-[var(--copper-soft)] [&>svg]:text-[var(--copper)] ${toggle || wrap ? "" : "ring-1 ring-inset ring-[var(--copper)]"}` : "enabled:hover:bg-[var(--chip)]";
  // A large button keeps its icon at one height and the room of two label lines, so the icons of a group line up.
  const shape = bare ? "h-6 w-6 justify-center" : small ? "h-5 gap-1.5 px-1.5 text-xs" : "h-[62px] w-min min-w-[60px] max-w-[88px] flex-col justify-start gap-0.5 px-1 pt-1.5 text-[11px] leading-[12px]";
  const shown = t(text ?? label);
  const folds = small && (wrap || shown.length > SMALL_ONE_LINE);
  return (
    <button
      type="button"
      title={refused ?? `${tooltipNaming(t(title ?? label), shown, clipped)}${!menu && hasHelpPage(label) ? `\n${t("F1 for help")}` : ""}`}
      aria-label={label}
      aria-pressed={active}
      aria-haspopup={menu ? "menu" : undefined}
      disabled={disabled || refused !== null}
      onClick={onClick}
      onPointerEnter={(event) => setClipped(clippedLabel(event.currentTarget))}
      data-large={bare || small ? undefined : ""}
      data-fold={folds ? "" : undefined}
      className={`flex shrink-0 items-center rounded-[var(--radius-button)] text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-40 [&>svg]:text-[var(--muted)] ${state} ${shape}`}
    >
      <Icon name={icon} size={bare ? 16 : small ? 15 : 24} />
      {!bare && <Label text={shown} oneLine={small ? (folds ? 0 : Infinity) : undefined} className={small ? "whitespace-nowrap" : "min-h-6 text-center"} />}
    </button>
  );
}

/** `RibbonOverflow` gives the group its `data-stage` by the room left; collapsed, only `data-ribbon-collapse` shows and opens the body as a drop-down. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={title} data-ribbon-group className="relative flex shrink-0 border-r border-[var(--hairline)] px-1.5">
      <div data-ribbon-body className="flex flex-col">
        <div data-ribbon-row className="flex h-[66px] items-center gap-0.5">{children}</div>
        <div className="whitespace-nowrap pb-0.5 text-center text-[9.5px] font-semibold uppercase leading-[15px] tracking-[0.09em] text-[var(--dim)]">{t(title)}</div>
      </div>
      <button
        type="button"
        data-ribbon-collapse
        aria-label={title}
        title={t(title)}
        aria-haspopup="true"
        onClick={(event) => toggleRibbonGroup(event.currentTarget)}
        className="my-0.5 h-[79px] w-max min-w-[60px] max-w-[96px] flex-col items-center justify-center gap-1 rounded-[var(--radius-button)] px-1 text-[11px] leading-tight text-[var(--text)] hover:bg-[var(--chip)] [&_svg]:text-[var(--muted)]"
      >
        <span data-ribbon-icon className="flex h-6 items-center" />
        <Label text={t(title)} className="text-center" />
        <Icon name="chevronDown" size={11} />
      </button>
    </div>
  );
}

/** Icon buttons three high: the secondary commands Monge3D shows without their name. */
function Bare({ children }: { children: ReactNode }) {
  return <div className="grid h-[64px] grid-flow-col grid-rows-3 place-content-center gap-x-0.5 gap-y-0">{children}</div>;
}

/** Small buttons stacked three high. */
function Stack({ children, rows = 3 }: { children: ReactNode; rows?: 2 | 3 }) {
  return <div className={`grid h-[64px] grid-flow-col ${rows === 2 ? "grid-rows-[repeat(2,20px)] gap-y-1" : "grid-rows-[repeat(3,20px)] gap-y-0.5"} content-center gap-x-0.5`}>{children}</div>;
}

/** Opens a menu under a button of the ribbon: Drop-downs and its More galleries. */
function openMenu(event: MouseEvent<HTMLElement>, items: MenuItem[]): void {
  const main = document.querySelector("main")!.getBoundingClientRect();
  const box = event.currentTarget.getBoundingClientRect();
  // Above or left of the graphics window: the menu is placed in `main` but may stand over the ribbon or the navigator.
  store.set({ menu: { x: box.left - main.left, y: box.bottom - main.top, items } });
}

const command = (label: string, kind: string, icon: IconName, disabled = false): MenuItem => ({ label, icon, disabled, action: () => app.startCommand(kind) });
const heading = (label: string): MenuItem => ({ label, heading: true });

/**
 * A command with its drop-down: the button runs it, the arrow beside opens the commands that go with it.
 * A `span`, not a `div`: the narrower stages of a group unwrap its `div`s, which would part the two.
 */
function SplitButton({ icon, label, title, more, disabled, onClick, items }: { icon: IconName; label: string; title: string; more: string; disabled: boolean; onClick(): void; items: MenuItem[] }) {
  return (
    <span className="flex items-center">
      <RibbonButton small icon={icon} label={label} title={title} disabled={disabled} onClick={onClick} />
      <button
        type="button"
        aria-label={more}
        title={t(more)}
        aria-haspopup="menu"
        disabled={items.every((item) => item.heading || item.disabled)}
        onClick={(event) => openMenu(event, items)}
        className="flex h-5 w-4 shrink-0 items-center justify-center rounded-[var(--radius-button)] text-[var(--muted)] enabled:hover:bg-[var(--chip)] disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Icon name="chevronDown" size={11} />
      </button>
    </span>
  );
}

function FileGroup() {
  const document = useApp("document");
  const sketch = useApp("sketch");
  const busy = useApp("busy");
  const none = useApp("doc") === null;
  const parts = useApp("openParts");
  const sheetMetalOn = useApp("sheetMetalApplication");
  const pmiOn = useApp("pmiApplication");
  const { missing: { length: missing }, duplicates: { length: duplicates } } = files.usePartFiles();
  const recoverable = useApp("recoverable");
  const partInput = useRef<HTMLInputElement>(null);
  const stepInput = useRef<HTMLInputElement>(null);
  const stlInput = useRef<HTMLInputElement>(null);
  const igesInput = useRef<HTMLInputElement>(null);
  const recents = useRecent();
  useEffect(() => void refreshRecent(), []);
  const reopen = (entry: RecentEntry) => (desktop ? void files.openRecentPart(entry) : partInput.current?.click());
  const recentMenu: MenuItem[] = [
    heading("Recently Opened Parts"),
    ...recents.map((each): MenuItem => ({ label: each.name, icon: "open", title: each.path ?? each.name, disabled: each.missing || busy, action: () => (reopen(each), app.leaveFileTab()) })),
    { separator: true, label: "" },
    { label: "Remove from List", children: recents.map((each): MenuItem => ({ label: each.name, title: each.path ?? each.name, action: () => void removeRecent(each) })) },
    { label: "Clear List", action: () => void clearRecent() },
  ];
  const hasSolid = Boolean(document?.hasSolid);
  const hasComponents = (useApp("assembly")?.occurrences ?? []).some((each) => each.path.length > 0);
  const exports: MenuItem[] = [
    heading("Export"),
    { label: "STEP…", icon: "export", disabled: !hasSolid && !hasComponents, action: () => app.openPanel("exportStep") },
    { label: "STL…", icon: "export", disabled: !hasSolid && !hasComponents, action: () => app.openPanel("exportStl") },
    { label: "IGES…", icon: "export", disabled: !hasSolid, action: () => app.openPanel("exportIges") },
    { label: "3MF…", icon: "export", disabled: !hasSolid && !hasComponents, action: () => app.openPanel("export3mf") },
    { label: "Image…", icon: "export", action: () => app.openPanel("exportImage") },
  ];
  const displayed = useApp("doc");
  if (files.exportAvailable && hasComponents && displayed !== null) exports.push({ label: "Export Assembly…", icon: "export", action: () => void files.exportAssembly(displayed) });
  // An import adds bodies to the part displayed, which a drawing does not have.
  const drawingShown = drawings.displayedDrawing() !== null;
  // File > Export > PDF and AutoCAD DXF/DWG of a drawing, here of the sheet displayed; DWG is left out (decision 51).
  if (drawingShown) {
    exports.push(
      heading("Drawing Sheet"),
      { label: "PDF", icon: "export", action: () => void drawings.exportSheet("pdf") },
      { label: "AutoCAD DXF", icon: "export", action: () => void drawings.exportSheet("dxf") },
      { label: "SVG", icon: "export", action: () => void drawings.exportSheet("svg") },
    );
  }
  const state = { displayed: !none, parts: parts.length, busy };
  const saveItems = saveMenu(state, {
    saveAs: () => (app.openPanel("saveAs"), app.leaveFileTab()),
    saveWorkPartOnly: () => (saving.saveWorkPartOnly(), app.leaveFileTab()),
    saveAll: () => (saving.saveAll(), app.leaveFileTab()),
    saveParts: () => (saving.openSaveParts(), app.leaveFileTab()),
  });
  const closeItems = closeMenu(state, { closeAll: windows.requestCloseAll, saveAndClose: windows.requestSaveAndClose, saveAllAndClose: windows.requestSaveAllAndClose });
  return (
    <Group title="File">
      <Stack>
        <RibbonButton small icon="new" label="New" title="New (Ctrl+N)" onClick={() => (app.openNewFile(), app.leaveFileTab())} disabled={busy || sketch !== null} />
        {!sketch && <RibbonButton small icon="open" label="Open" onClick={() => (desktop ? files.openFromDisk() : partInput.current?.click())} disabled={busy} />}
        {!sketch && <RibbonButton small menu icon="open" label="Recent" title="Recently Opened Parts" disabled={busy || recents.length === 0} onClick={(event) => openMenu(event, recentMenu)} />}
        {!sketch && recoverable && <RibbonButton small icon="open" label="Recover Session" title="Recover Session" disabled={busy} onClick={() => (app.recoverSession(), app.leaveFileTab())} />}
        {!sketch && <SplitButton icon="save" label="Save" title="Save (Ctrl+S)" more="More Save Commands" disabled={none} onClick={() => (void app.savePart(), app.leaveFileTab())} items={saveItems} />}
        {!sketch && <RibbonButton small icon="save" label="Save As" title="Save As (Ctrl+Shift+A)" disabled={none} onClick={() => (app.openPanel("saveAs"), app.leaveFileTab())} />}
        {!sketch && <SplitButton icon="cancel" label="Close" title="Close" more="More Close Commands" disabled={busy || none} onClick={() => (windows.requestCloseDisplayed(), app.leaveFileTab())} items={closeItems} />}
        {!sketch && <RibbonButton small icon="cancel" label="Close All" title="Close All" disabled={busy || parts.length === 0} onClick={() => (windows.requestCloseAll(), app.leaveFileTab())} />}
        {!sketch && !drawingShown && <RibbonButton small icon="import" label="Import STEP" title="Import a STEP file as bodies without history, into the work part or a new part" onClick={() => stepInput.current?.click()} disabled={busy} />}
        {!sketch && !drawingShown && <RibbonButton small icon="import" label="Import IGES" title="Import an IGES file as bodies without history, into the work part or a new part" onClick={() => igesInput.current?.click()} disabled={busy} />}
        {!sketch && !drawingShown && <RibbonButton small icon="import" label="Import STL" title="Import STL" onClick={() => stlInput.current?.click()} disabled={busy} />}
        {!sketch && <RibbonButton small menu icon="export" label="Export" title="Export" disabled={none} onClick={(event) => openMenu(event, exports.map((item) => (item.action ? { ...item, action: () => (item.action!(), app.leaveFileTab()) } : item)))} />}
        {!sketch && files.folderCommandsAvailable && <RibbonButton small icon="open" label="Work Folders" title="Work Folders" onClick={() => (files.openFolders(), app.leaveFileTab())} />}
        {!sketch && duplicates > 0 && <RibbonButton small icon="open" label="Relink Standard Parts" title="Relink Standard Parts" disabled={busy} onClick={() => (void files.relinkStandardParts(), app.leaveFileTab())} />}
        {!sketch && missing > 0 && <RibbonButton small icon="open" label="Find Missing Parts" title="Find Missing Parts" disabled={busy} onClick={() => (files.openMissing(), app.leaveFileTab())} />}
        {!sketch && <RibbonButton small icon="preferences" label="Assembly Load Options" title="Assembly Load Options" disabled={busy} onClick={() => (loadOptions.openLoadOptions(), app.leaveFileTab())} />}
        {!sketch && <RibbonButton small icon="information" label="Properties" title="Displayed Part Properties" disabled={none || busy} onClick={() => (app.openPanel("partProperties"), app.leaveFileTab())} />}
        {!sketch && <RibbonButton small icon="preferences" label="Preferences" title="Preferences" onClick={() => (app.togglePreferences(), app.leaveFileTab())} />}
        {!sketch && pmiOn && <RibbonButton small icon="preferences" label="PMI Preferences" title="PMI Preferences" onClick={() => (togglePmiPreferences(true), app.leaveFileTab())} />}
        {!sketch && sheetMetalOn && <RibbonButton small icon="preferences" label="Sheet Metal Preferences" title="Sheet Metal Preferences" disabled={none || busy} onClick={() => (app.openPanel("sheetMetalPreferences"), app.leaveFileTab())} />}
      </Stack>
      <input
        ref={partInput}
        type="file"
        accept={OPEN_ACCEPT}
        aria-label="Part file"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) app.openFile(file);
          event.target.value = "";
          app.leaveFileTab();
        }}
      />
      <input
        ref={stepInput}
        type="file"
        accept=".step,.stp"
        aria-label="STEP file"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) app.importStepFile(file);
          event.target.value = "";
          app.leaveFileTab();
        }}
      />
      <input
        ref={igesInput}
        type="file"
        accept=".igs,.iges"
        aria-label="IGES file"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) app.importStepFile(file);
          event.target.value = "";
          app.leaveFileTab();
        }}
      />
      <input
        ref={stlInput}
        type="file"
        accept=".stl"
        aria-label="STL file"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) app.chooseStlFile(file);
          event.target.value = "";
          app.leaveFileTab();
        }}
      />
    </Group>
  );
}

function ViewGroup() {
  const sketch = useApp("sketch");
  const viewMode = useApp("viewMode");
  const rotateMode = viewMode === "rotate";
  // While sketching the ribbon is full: the view commands keep their icon and lose their name.
  const bare = sketch !== null;
  // The eight standard views keep only their icon on the View tab too: with names they are three columns of 80 pixels and push the last groups off a 1440 pixel window.
  const views = STANDARD_VIEWS.map(({ view, label }) => <RibbonButton key={view} bare icon={view} label={label} title={t("Orient View: {view}", { view: t(label) })} onClick={() => app.setView(view)} />);
  const others = (
    <>
      <RibbonButton small={!bare} bare={bare} icon="orient" label="Snap View" title="Snap View (F8)" onClick={app.snapView} />
      <RibbonButton small={!bare} bare={bare} icon="rotate" label="Rotate" title="Rotate (F7)" active={rotateMode} onClick={() => app.toggleRotateMode()} />
      {/* The icons of the standard views are told apart by their names here, with their shortcuts. */}
      {!sketch && <RibbonButton small menu icon="trimetric" label="Orient View" title="Orient View" onClick={(event) => openMenu(event, namedViewItems())} />}
    </>
  );
  // In the ninth place of the Orient View grid, which the eight standard views leave free.
  const named = (
    <RibbonButton bare icon="namedView" label="Named Views" title="Named Views" onClick={(event) => openMenu(event, namedViewItems())} />
  );
  return (
    <Group title="View">
      {bare ? (
        <div role="group" aria-label="Orient View" className="grid h-[64px] grid-flow-col grid-rows-3 place-content-center gap-0.5">
          {views}
          {others}
          {named}
        </div>
      ) : (
        <>
          <div role="group" aria-label="Orient View" className="grid h-[64px] grid-flow-col grid-rows-3 place-content-center gap-0.5">
            {views}
            {named}
          </div>
          <Stack>{others}</Stack>
        </>
      )}
    </Group>
  );
}


function ModelRibbon() {
  const document = useApp("document");
  const current = useApp("command");
  const chosen = useApp("tab");
  // Without a part only the File tab has commands that can run.
  const drawing = Boolean((document as Partial<PartDocumentState> | null)?.drawing);
  const tab = useApp("doc") === null ? "file" : drawing && MODELING_TABS.has(chosen) ? "home" : chosen;
  const measure = useApp("measure");
  const style = useApp("renderStyle");
  const studioScene = useApp("studioScene");
  const emphasizeWorkPart = useApp("preferences").emphasizeWorkPart;
  const rayTraced = useApp("rayTraced");
  const rayTraceSettings = useApp("rayTraceSettings");
  const rayTraceProblem = useApp("rayTraceProblem");
  const perspective = useApp("perspective");
  const backgroundOpen = useApp("backgroundOpen");
  const faceAnalysis = useApp("faceAnalysis");
  const datums = useApp("datumsVisible");
  const curvatureDialog = useCurvature().dialog;
  const clipSection = useApp("sectionClipped");
  const sectionOpen = useApp("sectionOpen");
  const panel = useApp("panel");
  const hasSolid = Boolean(document?.hasSolid);
  // Read so that the commands enable as curves are made.
  useApp("wire");
  const wcsVisible = useApp("wcsVisible");
  const components = useApp("assembly");
  const assemblyDialog = useApp("assemblyDialog");
  const context = commandContext(store.get());
  const bodies = context.bodies;
  const off = (need?: Need) => lacking(need, context) !== null;
  const big = (icon: IconName, label: string, kind: string, need?: Need, title?: string) => <RibbonButton icon={icon} label={label} title={title ?? label} active={current?.kind === kind} disabled={off(need)} onClick={() => app.startCommand(kind)} />;
  const small = (icon: IconName, label: string, kind: string, need?: Need, title?: string) => <RibbonButton small icon={icon} label={label} title={title ?? label} active={current?.kind === kind} disabled={off(need)} onClick={() => app.startCommand(kind)} />;
  const item = (label: string, kind: string, icon: IconName, need?: Need) => command(label, kind, icon, off(need));
  const more = (label: string, items: MenuItem[]) => <RibbonButton small menu icon="chevronDown" label={label} title={t("{label}: the other commands of this family", { label: t(label) })} onClick={(event) => openMenu(event, items)} />;
  if (tab === "assemblies") return <AssembliesRibbon />;
  if (tab === "analysis") {
    const curvatureKind = curvatureDialog?.analysis.kind ?? null;
    return (
      <>
        <Group title="Measure">
          <RibbonButton icon="measure" label="Measure" title="Measure (Ctrl+Shift+M)" active={measure?.kind === "objects"} disabled={off("measurable")} onClick={() => app.startMeasure("objects")} />
          {!drawing && <RibbonButton icon="body" label="Measure Body" title="Measure Body" active={measure?.kind === "body"} disabled={off("measureBody")} onClick={() => app.startMeasure("body")} />}
        </Group>
        {!drawing && (
          <Group title="Shape Analysis">
            <RibbonButton icon="curveCurvature" label="Curve Curvature" title="Curve Curvature" active={curvatureKind === "comb"} disabled={off("geometry")} onClick={() => curvature.openCurvature("comb")} />
            <RibbonButton icon="faceCurvature" label="Face Curvature" title="Face Curvature" active={curvatureKind === "shade"} disabled={bodies === 0} onClick={() => curvature.openCurvature("shade")} />
            <RibbonButton icon="reflection" label="Reflection" title="Reflection" active={curvatureKind === "reflection"} disabled={bodies === 0} onClick={() => curvature.openCurvature("reflection")} />
            <RibbonButton icon="draftAnalysis" label="Draft Analysis" title="Draft Analysis" active={curvatureKind === "draft"} disabled={bodies === 0} onClick={() => curvature.openCurvature("draft")} />
            <RibbonButton icon="sectionAnalysis" label="Section Analysis" title="Section Analysis" active={curvatureKind === "section"} disabled={bodies === 0} onClick={() => curvature.openCurvature("section")} />
          </Group>
        )}
        {!drawing && (
          <Group title="Relation">
            <RibbonButton icon="surfaceContinuity" label="Surface Continuity" title="Surface Continuity" active={curvatureKind === "continuity"} disabled={bodies === 0} onClick={() => curvature.openCurvature("continuity")} />
            <RibbonButton icon="deviationGauge" label="Deviation Gauge" title="Deviation Gauge" active={curvatureKind === "deviation"} disabled={bodies === 0} onClick={() => curvature.openCurvature("deviation")} />
          </Group>
        )}
        {components && !drawing && (
          <Group title="Interference">
            <RibbonButton icon="interference" label="Simple Interference" title="Simple Interference" active={assemblyDialog?.kind === "interference"} onClick={() => void assembly.openInterference()} />
            <RibbonButton icon="clearance" label="Assembly Clearance" title="Assembly Clearance" active={assemblyDialog?.kind === "clearance"} onClick={() => void assembly.openClearance()} />
          </Group>
        )}
        <Group title="Information">
          <RibbonButton icon="information" label="Information" title="Information (Ctrl+I)" onClick={() => app.showInformation()} />
        </Group>
      </>
    );
  }
  if (tab === "file") return <FileGroup />;
  if (tab === "application") return <ApplicationRibbon />;
  if (tab === "pmi") return <PmiRibbon />;
  if (tab === "simulation") return <SimulationRibbon />;
  if (tab === "simResults") return <ResultsRibbon />;
  if (tab === "sheetMetal" && !drawing) {
    return (
      <>
        <Group title="Direct Sketch">
          <RibbonButton icon="sketch" label="Sketch" title="Sketch" active={current?.kind === "createSketch"} onClick={() => app.startCommand("createSketch")} />
        </Group>
        <Group title="Base">
          {big("sheetTab", "Tab", "sheetTab", "profile", "Tab: a closed sketch made a plate of the material thickness, its inner loops cut out; base to start the part, secondary to add to it")}
          {big("flange", "Flange", "sheetFlange", "solid", "Flange: a bend and a web on a straight edge of the sheet metal body")}
          {big("contourFlange", "Contour Flange", "sheetContourFlange", "profile", "Contour Flange: an open sketch of lines and arcs made sheet, each sharp corner a bend; base swept by its width, secondary along the edge it starts on")}
        </Group>
        <Group title="Bend">
          {big("jog", "Jog", "sheetJog", "solid", "Jog: an offset step in a flat face along a sketch line, two opposite bends lifting the side beyond by its height")}
          {big("bend", "Bend", "sheetBend", "solid", "Bend: a flat face bent along a sketch line, the side beyond turned by its angle")}
          {big("unbend", "Unbend", "sheetUnbend", "solid", "Unbend: the bends selected laid flat in the history, so that a cutout or a hole can cross them before a Rebend")}
          {big("rebend", "Rebend", "sheetRebend", "solid", "Rebend: the bends an Unbend laid flat bent again, carrying what was made across them meanwhile")}
          {big("hemFlange", "Hem Flange", "sheetHem", "solid", "Hem Flange: a straight edge of the sheet metal body folded back over its web")}
        </Group>
        <Group title="Corner">
          {big("closedCorner", "Closed Corner", "sheetClosedCorner", "solid", "Closed Corner: two adjacent bends closed at their corner, a relief cut where they meet")}
          {big("breakCorner", "Break Corner", "sheetBreakCorner", "solid", "Break Corner: corners of the sheet metal body rounded or chamfered across the thickness")}
        </Group>
        <Group title="Flat Pattern">
          {big("flatSolid", "Flat Solid", "sheetFlatSolid", "solid", "Flat Solid: the sheet metal body unbent into a body of its own, each bend a flat strip, kept up to date and last in the history")}
          {big("flatPattern", "Flat Pattern", "sheetFlatPattern", "solid", "Flat Pattern: the curves of the unbent part, its outline, cutouts, bend centre and tangent lines, with a label for each bend")}
          <RibbonButton small icon="export" label="Export Flat Pattern" title="Export Flat Pattern" disabled={off("solid")} onClick={() => app.openPanel("exportFlatPattern")} />
        </Group>
        <Group title="Modeling">
          {big("extrude", "Extrude", "extrude", undefined, "Extrude (X)")}
          {big("hole", "Hole", "hole", "solid")}
        </Group>
      </>
    );
  }
  if (tab === "home" && drawing) return <DrawingHomeRibbon />;
  const styleButton = ({ style: entry, label, title }: { style: RenderStyle; label: string; title: string }) => <RibbonButton key={entry} bare icon={STYLE_ICONS[entry]} label={label} title={title} active={style === entry} onClick={() => app.setRenderStyle(entry)} />;
  if (tab === "view") {
    return (
      <>
        <Group title="Operation">
          <RibbonButton icon="fit" label="Fit" title="Fit (Ctrl+F)" onClick={app.fitView} />
          <Stack>
            <RibbonButton small icon="restoreView" label="Restore" title="Restore" onClick={app.restoreView} />
            <RibbonButton small icon="wcs" label="Set to WCS" title="Set to WCS" onClick={app.viewToWcs} />
            <RibbonButton small icon="perspective" label="Perspective" title="Perspective" active={perspective} onClick={() => app.togglePerspective()} />
          </Stack>
          <ZoomStack />
        </Group>
        <ViewGroup />
        <Group title="Style">
          {/* Icons only, as style gallery shows them: with their names the View tab does not fit a 1440 pixel window. */}
          <Bare>{RENDER_STYLES.map((entry) => styleButton(entry))}</Bare>
          <Stack>
            <RibbonButton small icon="background" label="Background" title="Edit Background" active={backgroundOpen} onClick={() => app.toggleBackgroundDialog()} />
            <RibbonButton small icon="faceAnalysis" label="Face Analysis" title="Face Analysis" active={faceAnalysis !== null} disabled={!hasSolid} onClick={() => app.toggleFaceAnalysis()} />
            <RibbonButton small icon="datum" label="DCS" title="Show or hide the datum coordinate system" active={datums} onClick={app.toggleDatums} />
          </Stack>
        </Group>
        <Group title="Visibility">
          <Stack>
            <RibbonButton small icon="suppress" label="Hide" title="Hide (Ctrl+B)" onClick={app.hideSelection} />
            <RibbonButton small icon="show" label="Show All" title="Show All (Ctrl+Shift+U)" onClick={app.showAll} />
            <RibbonButton small icon="show" label="Show and Hide" title="Show and Hide (Ctrl+W)" active={panel === "showHide"} onClick={() => app.openPanel("showHide")} />
            <RibbonButton small icon="mirror" label="Invert Shown and Hidden" title="Invert Shown and Hidden (Ctrl+Shift+B)" onClick={app.invertShown} />
          </Stack>
        </Group>
        <Group title="Layer">
          <Stack>
            <RibbonButton small icon="datumPlane" label="Layer Settings" title="Layer Settings (Ctrl+L)" active={panel === "layerSettings"} onClick={() => app.openPanel("layerSettings")} />
            <RibbonButton small icon="moveFace" label="Move to Layer" title="Move to Layer" active={panel === "moveToLayer"} onClick={() => app.openMoveToLayer()} />
          </Stack>
        </Group>
        <Group title="Visualization">
          <Stack>
          <RibbonButton small icon="objectDisplay" label="Edit Object Display" text="Object Display" title="Edit Object Display (Ctrl+J)" active={panel === "objectDisplay"} disabled={!hasSolid && !components?.components.length} onClick={() => app.openPanel("objectDisplay")} />
          <RibbonButton small icon="datumCsys" label="CSYS Display" title="CSYS Display" active={current?.kind === "csysDisplay"} onClick={() => app.startCommand("csysDisplay")} />
          <RibbonButton small icon="section" label="Edit Section" title="Edit Section (Ctrl+H)" active={sectionOpen} disabled={!hasSolid} onClick={() => app.toggleSection()} />
          <RibbonButton small icon="section" label="Clip Section" title="Clip Section" active={clipSection} disabled={!hasSolid && !clipSection} onClick={() => app.toggleClipSection()} />
          </Stack>
          {(components?.components.length ?? 0) > 0 && <RibbonButton small icon="show" label="Emphasize Work Part" title="Emphasize Work Part" active={emphasizeWorkPart} onClick={() => app.setPreferences({ emphasizeWorkPart: !emphasizeWorkPart })} />}

        </Group>
        <WindowGroup />
      </>
    );
  }
  if (tab === "render") {
    const notStudio = style !== "studio";
    const onlyStudio = notStudio ? ", in the Studio style" : "";
    return (
      <>
        <Group title="Display">
          <RibbonButton icon="studio" label="Studio" title="Studio" active={!notStudio && !rayTraced} onClick={app.toggleStudio} />
          <RibbonButton icon="rayTraced" label="Ray Traced Studio" title={rayTraceProblem ?? "Ray Traced Studio"} active={rayTraced} disabled={rayTraceProblem !== null} onClick={() => app.toggleRayTraced()} />
          <Stack>
            <RibbonButton small icon="preferences" label="Ray Traced Studio Preferences" text="Ray Traced Preferences" active={panel === "rayTracePreferences"} onClick={() => app.openPanel("rayTracePreferences")} />
            <RibbonButton small icon="rayTraced" label="Denoiser" title="Denoiser" active={rayTraceSettings.denoise} onClick={() => app.setRayTraceSettings({ denoise: !rayTraceSettings.denoise })} />
          </Stack>
        </Group>
        <Group title="Scene">
          <RibbonButton icon="studio" label="Lights" title={`Lights${onlyStudio}`} active={panel === "lights"} disabled={!hasSolid} onClick={() => app.openPanel("lights")} />
          <RibbonButton icon="background" label="Scene Preferences" title="Scene Preferences" active={panel === "scenes"} onClick={() => app.openPanel("scenes")} />
          <Stack>
            <select aria-label="Scene" title={`Scene${onlyStudio}`} disabled={notStudio} value={scenePreset(studioScene)?.name ?? ""} onChange={(event) => app.applyScene(event.target.value)} className={`${SELECT} w-28 disabled:opacity-40`}>
              {scenePreset(studioScene) === null && (
                <option value="" disabled>
                  {t("Custom")}
                </option>
              )}
              {(["Studio", "Indoor", "Outdoor"] as const).map((category) => (
                <optgroup key={category} label={category}>
                  {SCENES.filter((preset) => preset.category === category).map(({ name }) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <RibbonButton small icon="shaded" label="Ground Shadow" title={`Ground Shadow: a soft shadow on a ground under the part, cast straight down${onlyStudio}`} active={studioScene.groundShadow} disabled={notStudio} onClick={() => app.setStudioScene({ groundShadow: !studioScene.groundShadow })} />
            <RibbonButton small icon="background" label="Environment Background" title={`Environment Background: the environment shown blurred around the part instead of the window background${onlyStudio}`} active={studioScene.background === "environment"} disabled={notStudio} onClick={() => app.setStudioScene({ background: studioScene.background === "environment" ? "window" : "environment" })} />
            <select aria-label="Environment Intensity" title={`Environment Intensity: how strongly the environment lights and reflects in the part${onlyStudio}`} disabled={notStudio} value={studioScene.environment} onChange={(event) => app.setStudioScene({ environment: Number(event.target.value) })} className={`${SELECT} w-28 disabled:opacity-40`}>
              {ENVIRONMENT_INTENSITIES.map((value) => (
                <option key={value} value={value}>
                  {`Intensity ${value * 100}%`}
                </option>
              ))}
            </select>
          </Stack>
        </Group>
        <Group title="Visual Material">
          <RibbonButton icon="studio" label="Visual Material" title="Visual Material" active={panel === "visualMaterial"} disabled={!hasSolid && !components?.components.length} onClick={() => app.openPanel("visualMaterial")} />
        </Group>
        <MovieGroup />
        <Group title="Image">
          <RibbonButton icon="export" label="High Resolution Image" title="High Resolution Image" active={panel === "renderImage"} onClick={() => app.openPanel("renderImage")} />
        </Group>
      </>
    );
  }
  if (tab === "tools") {
    return (
      <>
        <Group title="Utilities">
          <RibbonButton icon="expressions" label="Expressions" title="Expressions (Ctrl+E)" active={panel === "expressions"} onClick={() => app.openPanel("expressions")} />
          {!drawing && <RibbonButton icon="rasterImage" label="Raster Image" title="Raster Image" active={current?.kind === "rasterImage"} onClick={() => app.startCommand("rasterImage")} />}
          {!drawing && <RibbonButton icon="expressions" label="Part Families" title="Part Families" active={panel === "partFamilies"} onClick={() => app.openPanel("partFamilies")} />}
        </Group>
        {!drawing && <><Group title="Materials">
          <RibbonButton icon="body" label="Assign Materials" title="Assign Materials" active={panel === "assignMaterials"} disabled={!hasSolid} onClick={() => app.openPanel("assignMaterials")} />
          <RibbonButton icon="information" label="Manage Materials" title="Manage Materials" active={panel === "manageMaterials"} onClick={() => app.openPanel("manageMaterials")} />
        </Group>
        <Group title="WCS">
          <RibbonButton icon="wcs" label="WCS Dynamics" title="WCS Dynamics" active={current?.kind === "wcsDynamics"} onClick={() => app.startCommand("wcsDynamics")} />
          <Stack>
            {small("wcs", "WCS Orient", "wcsOrient")}
            {small("point", "WCS Origin", "wcsOrigin")}
            {small("rotate", "Rotate WCS", "wcsRotate")}
            <RibbonButton small icon="reset" label="Set WCS to Absolute" onClick={() => void app.wcsToAbsolute()} />
            <RibbonButton small icon="show" label="Display WCS" title="Display WCS (W)" active={wcsVisible} onClick={app.toggleWcs} />
          </Stack>
        </Group></>}
        {!drawing && (
          <Group title="Animation">
            <RibbonButton icon="animation" label="Animation" title="Animation" active={panel === "animation"} disabled={!hasSolid && components === null} onClick={() => void animation.openAnimation()} />
          </Group>
        )}
        {!drawing && <JournalGroup />}
        <Group title="Help">
          <RibbonButton icon="help" label="Help" title="Help (F1)" onClick={app.openHelp} />
          <RibbonButton icon="information" label="About Monge3D" onClick={app.openAbout} />
          <RibbonButton icon="help" label="Shortcut Keys" title="Shortcut Keys: every command that has a key" active={panel === "shortcutKeys"} onClick={() => app.openPanel("shortcutKeys")} />
        </Group>
      </>
    );
  }
  if (tab === "surface") {
    return (
      <>
        <Group title="Base">
          <Stack>
            {small("offsetSurface", "Offset Surface", "offsetSurface", "body")}
            {small("variableOffset", "Variable Offset", "variableOffset", "body")}
            {small("variableOffsetFace", "Variable Offset Face", "variableOffsetFace", "body")}
            {small("thicken", "Thicken", "thicken", "sheet")}
            {small("tube", "Tube", "tube", "geometry")}
          </Stack>
          <Stack>{small("sweep", "Sweep along Guide", "sweepAlongGuide", "profile")}</Stack>
        </Group>
        <Group title="Surface">
          {big("throughCurves", "Through Curves", "throughCurves", "geometry")}
          {big("extrude", "Extrude", "extrude", undefined, "Extrude (X): Body Type Sheet in its Settings")}
          <Stack>
            {small("throughCurveMesh", "Through Curve Mesh", "throughCurveMesh", "geometry")}
            {small("ruled", "Ruled", "ruled", "geometry")}
            {small("swept", "Swept", "swept", "geometry")}
            {small("boundedPlane", "Bounded Plane", "boundedPlane", "geometry")}
          </Stack>
          <Stack>{small("revolve", "Revolve", "revolve", "profile")}</Stack>
          <Stack>
            {small("fillSurface", "Fill Surface", "fillSurface", "geometry")}
            {small("nSidedSurface", "N-Sided Surface", "nSidedSurface", "geometry")}
            {small("bridgeSurface", "Bridge", "bridgeSurface", "geometry")}
            {small("lawExtension", "Law Extension", "lawExtension", "geometry")}
            {small("patchOpenings", "Patch Openings", "patchOpenings", "sheet")}
          </Stack>
        </Group>
        <Group title="Combine">
          {big("sew", "Sew", "sew", "sheets2")}
          {big("patch", "Patch", "patch", "sheet")}
          <Stack>
            {small("trimSheet", "Trim Sheet", "trimSheet", "sheet")}
            {small("trimAndExtend", "Trim and Extend", "trimAndExtend", "sheet")}
            {small("unsew", "Unsew", "unsew", "body")}
          </Stack>
          <Stack>{small("untrim", "Untrim", "untrim", "body")}</Stack>
        </Group>
        <Group title="Surface Operations">
          <Stack>{small("extendSheet", "Extend Sheet", "extendSheet", "sheet")}</Stack>
        </Group>
        <Group title="Edit Surface">
          <Stack>{small("globalShaping", "Global Shaping", "globalShaping", "body")}</Stack>
        </Group>
      </>
    );
  }
  if (tab === "curve") {
    return (
      <>
        <Group title="Curve">
          {big("point", "Point", "point")}
          {big("line", "Line", "line")}
          {big("arc", "Arc/Circle", "arc")}
          <Stack>
            {small("helix", "Helix", "helix")}
            {small("spline", "Spline", "spline")}
            {small("rectangle", "Rectangle", "rectangle")}
          </Stack>
          <Stack>{small("polygon", "Polygon", "polygon")}</Stack>
        </Group>
        <Group title="Derived Curve">
          <Stack>
            {small("offsetCurve", "Offset Curve", "offsetCurve", "profile")}
            {small("projectCurve", "Project Curve", "projectCurve", "geometry")}
            {small("intersectionCurve", "Intersection Curve", "intersectionCurve", "solid")}
            {small("compositeCurve", "Composite Curve", "compositeCurve", "geometry")}
            {small("bridgeCurve", "Bridge Curve", "bridgeCurve", "geometry")}
          </Stack>
        </Group>
      </>
    );
  }
  return (
    <>
      <Group title="Direct Sketch">
        <RibbonButton icon="sketch" label="Sketch" title="Sketch" active={current?.kind === "createSketch"} onClick={() => app.startCommand("createSketch")} />
      </Group>
      <Group title="Feature">
        {big("extrude", "Extrude", "extrude", undefined, "Extrude (X)")}
        {big("hole", "Hole", "hole", "solid")}
        {big("edgeBlend", "Edge Blend", "edgeBlend", "solid")}
        {big("chamfer", "Chamfer", "chamfer", "solid")}
        <Stack>
          {small("revolve", "Revolve", "revolve", "profile")}
          {small("patternFeature", "Pattern Feature", "pattern", "feature")}
          {small("mirrorFeature", "Mirror Feature", "mirrorFeature", "feature")}
          {small("unite", "Unite", "unite", "bodies2")}
          {small("subtract", "Subtract", "subtract", "bodies2")}
          {small("intersect", "Intersect", "intersect", "bodies2")}
          {small("shell", "Shell", "shell", "solid")}
          {small("draft", "Draft", "draft", "solid")}
          {small("trimBody", "Trim Body", "trimBody", "solid")}
          {small("datumPlane", "Datum Plane", "datumPlane")}
          {small("datumAxis", "Datum Axis", "datumAxis")}
          {small("datumCsys", "DCS", "datumCsys")}
          {small("point", "Point", "point")}
          {small("block", "Block", "block")}
          {small("cylinder", "Cylinder", "cylinder")}
          {small("splitBody", "Split Body", "splitBody", "solid")}
          {small("cone", "Cone", "cone")}
          {small("sphere", "Sphere", "sphere")}
          {more("More", [
            heading("Detail Feature"),
            item("Face Blend", "faceBlend", "faceBlend", "body"),
            heading("Design Feature"),
            item("Boss", "boss", "boss", "solid"),
            item("Pocket", "pocket", "pocket", "solid"),
            item("Pad", "pad", "pad", "solid"),
            item("Slot", "slot", "slot", "solid"),
            item("Groove", "groove", "groove", "solid"),
            item("Thread", "thread", "thread", "solid"),
            item("Rib", "rib", "rib", "solid"),
            heading("Sweep"),
            item("Sweep along Guide", "sweepAlongGuide", "sweep", "profile"),
            item("Tube", "tube", "tube", "geometry"),
            heading("Combine"),
            item("Sew", "sew", "sew", "sheets2"),
            heading("Trim"),
            item("Delete Body", "deleteBody", "deleteBody", "body"),
            heading("Associative Copy"),
            item("Mirror Geometry", "mirrorBody", "mirrorGeometry", "solid"),
            item("Pattern Geometry", "patternGeometry", "patternGeometry", "body"),
            heading("Offset / Scale"),
            item("Thicken", "thicken", "thicken", "sheet"),
            item("Offset Face", "offsetFace", "offsetFace", "solid"),
            item("Scale Body", "scaleBody", "scaleBody", "solid"),
            heading("Move"),
            item("Move Object", "moveObject", "moveObject", "body"),
          ])}
        </Stack>
      </Group>
      <Group title="Direct Modeling">
        {big("moveFace", "Move Face", "moveFace", "solid")}
        <Stack>
          {small("deleteFace", "Delete Face", "deleteFace", "solid")}
          {small("offsetRegion", "Offset Region", "offsetRegion", "solid")}
          {small("replaceFace", "Replace Face", "replaceFace", "solid")}
          {small("resizeBlend", "Resize Blend", "resizeBlend", "solid")}
          {small("resizeHole", "Resize Hole", "resizeHole", "solid")}
          {small("linearDimension", "Linear Dimension", "linearDimension", "solid")}
          {small("patternFace", "Pattern Face", "patternFace", "solid")}
          {small("mirrorFace", "Mirror Face", "mirrorFace", "solid")}
        </Stack>
      </Group>
    </>
  );
}

const SNAP_ICONS: Record<SnapType, IconName> = { end: "snapEnd", mid: "snapMid", control: "snapControl", centre: "snapCentre", quadrant: "snapQuadrant", intersection: "snapIntersection", existing: "snapExisting", tangent: "snapTangent", onCurve: "snapOnCurve" };

/** The Home tab of Drafting: the Sheet and View groups. */
function DrawingHomeRibbon() {
  const command = drawings.useDrawingUi("command");
  const selected = drawings.useDrawingUi("selected");
  const busy = useApp("busy");
  // Read again with the document, which carries the drawing's views.
  useApp("document");
  const hasFlatPatternView = drawings.displayedDrawing()?.drawing.views.some((view) => view.flatPattern !== undefined) ?? false;
  const dimension = command?.kind === "dimension" ? command.name : null;
  return (
    <>
      <Group title="Sheet">
        <RibbonButton icon="new" label="New Sheet" title="New Sheet" active={command?.kind === "sheet" && command.id === null} disabled={busy} onClick={() => drawings.openSheetDialog(null)} />
        <RibbonButton
          icon="objectDisplay"
          label="Edit Sheet"
          title="Edit Sheet"
          active={command?.kind === "sheet" && command.id !== null}
          disabled={busy}
          onClick={() => {
            const shown = drawings.displayedDrawing();
            const sheet = shown && drawings.shownSheet(shown.doc, shown.drawing);
            if (sheet) drawings.openSheetDialog(sheet.id);
          }}
        />
      </Group>
      <Group title="Drawing Format">
        <RibbonButton icon="objectDisplay" label="Borders and Zones" title="Borders and Zones" active={command?.kind === "borders"} disabled={busy} onClick={() => drawings.openBordersDialog()} />
        <RibbonButton icon="rename" label="Populate Title Block" title="Populate Title Block" active={command?.kind === "titleBlock"} disabled={busy} onClick={() => drawings.openTitleBlockDialog()} />
      </Group>
      <Group title="View">
        <RibbonButton icon="front" label="Base View" title="Base View" active={command?.kind === "base"} disabled={busy} onClick={() => drawings.startBaseView()} />
        <RibbonButton icon="right" label="Projected View" title="Projected View" active={command?.kind === "projected"} disabled={busy} onClick={() => drawings.startProjectedView()} />
        <RibbonButton icon="section" label="Section View" title="Section View" active={command?.kind === "section"} disabled={busy} onClick={() => drawings.startSectionView()} />
        <RibbonButton icon="zoomIn" label="Detail View" title="Detail View" active={command?.kind === "detail"} disabled={busy} onClick={() => drawings.startDetailView()} />
        <RibbonButton icon="pocket" label="Break-Out Section" title="Break-Out Section" active={command?.kind === "breakOut"} disabled={busy} onClick={() => breaks.startBreakOut()} />
        <RibbonButton icon="splitBody" label="Break" title="View Break" active={command?.kind === "viewBreak"} disabled={busy} onClick={() => breaks.startViewBreak()} />
        <Stack>
          <RibbonButton small icon="replayForward" label="Update" title="Update Views" disabled={busy} onClick={() => drawings.updateSelectedOrAll()} />
          <RibbonButton small icon="horizontalAlignment" label="Align" title="View Alignment" active={command?.kind === "align"} disabled={busy} onClick={() => viewArrange.startViewAlignment()} />
          <RibbonButton small icon="delete" label="Delete" title="Delete (Delete)" disabled={busy || selected?.kind !== "view"} onClick={() => viewArrange.removeViews(viewArrange.selectedViews())} />
        </Stack>
      </Group>
      <Group title="Dimension">
        <RibbonButton icon="dimension" label="Quick" title="Quick Dimension" active={dimension === "rapid"} disabled={busy} onClick={() => drawings.startDimension("rapid")} />
        <Stack>
          <RibbonButton small icon="linearDimension" label="Linear" title="Linear Dimension" active={dimension === "linear"} disabled={busy} onClick={() => drawings.startDimension("linear")} />
          <RibbonButton small icon="radialDimension" label="Radial" title="Radial Dimension" active={dimension === "radial"} disabled={busy} onClick={() => drawings.startDimension("radial")} />
          <RibbonButton small icon="angularDimension" label="Angular" title="Angular Dimension" active={dimension === "angular"} disabled={busy} onClick={() => drawings.startDimension("angular")} />
        </Stack>
        {/* Monge3D keeps Rapid, Linear, Radial and Angular in view and the other dimensions in the group's gallery. */}
        <Stack>
        <RibbonButton
          small
          menu
          icon="chevronDown"
          label="More"
          title="More Dimensions"
          active={dimension === "ordinate" || dimension === "chamfer" || dimension === "thickness" || dimension === "arcLength"}
          disabled={busy}
          onClick={(event) =>
            openMenu(event, [
              ...(["ordinate", "chamfer", "thickness", "arcLength"] as const).map((name) => ({ label: COMMAND_METHODS[name].title, icon: `${name}Dimension` as const, action: () => drawings.startDimension(name) })),
            ])
          }
        />
        </Stack>
        <RibbonButton icon="holeCallout" label="Hole and Thread Callout" title="Hole and Thread Callout" active={command?.kind === "annotation" && command.annotation === "holeCallout" && command.id === null} disabled={busy} onClick={() => startAnnotation("holeCallout")} />
      </Group>
      <DrawingAnnotationGroup />
      <Group title="Sketch">
        <RibbonButton icon="sketch" label="Sketch" title="Sketch" disabled={busy} onClick={() => startDrawingSketch()} />
      </Group>
      <Group title="Table">
        <RibbonButton icon="holeTable" label="Hole Table" title="Hole Table" active={command?.kind === "annotation" && command.annotation === "holeTable" && command.id === null} disabled={busy} onClick={() => startAnnotation("holeTable")} />
        <RibbonButton icon="partsList" label="Parts List" title="Parts List (ISO 7573)" disabled={busy || tableOf("partsList") !== null} onClick={() => addTable("partsList")} />
        <RibbonButton icon="bendTable" label="Bend Table" title="Bend Table" disabled={busy || !hasFlatPatternView} onClick={() => drawings.toggleBendTable()} />
        <Stack>
          <RibbonButton small icon="tabularNote" label="Tabular Note" title="Tabular Note" disabled={busy} onClick={() => addTabularNote()} />
          <RibbonButton small icon="revisionTable" label="Revision Table" title="Revision Table" disabled={busy || tableOf("revisionTable") !== null} onClick={() => addTable("revisionTable")} />
          <RibbonButton small icon="new" label="Add Revision" title="Add Revision" disabled={busy} onClick={() => addRevision()} />
        </Stack>
      </Group>
    </>
  );
}

const HATCHES = [["crosshatch", "Crosshatch"], ["areaFill", "Area Fill"]] as const;

/** Annotation group of the Home tab of Drafting, the commands the engine makes. */
function DrawingAnnotationGroup() {
  const command = drawings.useDrawingUi("command");
  const busy = useApp("busy");
  const selected = drawings.useDrawingUi("selected");
  const on = (kind: string) => command?.kind === "annotation" && command.annotation === kind && command.id === null;
  return (
    <Group title="Annotation">
      <RibbonButton icon="note" label="Note" title="Note" active={on("note")} disabled={busy} onClick={() => startAnnotation("note")} />
      <RibbonButton icon="featureControlFrame" label="Feature Control Frame" title="Feature Control Frame (ISO 1101)" active={on("featureControlFrame")} disabled={busy} onClick={() => startAnnotation("featureControlFrame")} />
      <Stack>
        <RibbonButton bare icon="datumFeature" label="Datum Feature Symbol" title="Datum Feature Symbol (ISO 5459)" active={on("datumFeature")} disabled={busy} onClick={() => startAnnotation("datumFeature")} />
        <RibbonButton bare icon="datumTarget" label="Datum Target" title="Datum Target (ISO 5459)" active={on("datumTarget")} disabled={busy} onClick={() => startAnnotation("datumTarget")} />
        <RibbonButton bare icon="surfaceFinish" label="Surface Finish Symbol" title="Surface Finish Symbol (ISO 21920, ISO 1302)" active={on("surfaceFinish")} disabled={busy} onClick={() => startAnnotation("surfaceFinish")} />
        <RibbonButton bare icon="weld" label="Weld Symbol" title="Weld Symbol (ISO 2553, system A)" active={on("weld")} disabled={busy} onClick={() => startAnnotation("weld")} />
        {/* Centerline gallery: Center Mark, Bolt Circle, Circular, Symmetrical, 2D, 3D, then Automatic on views. */}
        <RibbonButton
          bare
          menu
          icon="centerMark"
          label="Centerline"
          title="Centerline"
          active={command?.kind === "annotation" && isCentreKind(command.annotation) && command.id === null}
          disabled={busy}
          onClick={(event) =>
            openMenu(event, [
              ...CENTRE_KINDS.map((kind) => ({ label: KIND_TITLES[kind], icon: kind, action: () => startAnnotation(kind) })),
              { label: "", separator: true },
              { label: AUTOMATIC_CENTERLINE, icon: "automaticCenterline" as const, disabled: selected?.kind !== "view", action: () => selected?.kind === "view" && automaticCenterlines([selected.id]) },
            ])
          }
        />
        <RibbonButton
          bare
          menu
          icon="crosshatch"
          label="Crosshatch"
          title="Crosshatch and Area Fill (ISO 128-50)"
          active={on("crosshatch") || on("areaFill")}
          disabled={busy}
          onClick={(event) =>
            openMenu(event, HATCHES.map(([kind, title]) => ({ label: title, icon: kind, action: () => startAnnotation(kind) })))
          }
        />
        <RibbonButton bare icon="balloon" label="Balloon" title="Balloon (ISO 6433)" active={on("balloon")} disabled={busy} onClick={() => startAnnotation("balloon")} />
        <RibbonButton bare icon="autoBalloon" label="Auto Balloon" title="Auto Balloon" disabled={busy || selected?.kind !== "view"} onClick={() => selected?.kind === "view" && autoBalloon(selected.id)} />
        {/* Edit > Reassociate and Delete Retained Annotations, which Monge3D has no menu bar to hold. */}
        <RibbonButton bare menu icon="reference" label="Retained" title="Retained Annotations" active={command?.kind === "reassociate"} disabled={busy} onClick={(event) => openMenu(event, retainedMenu())} />
      </Stack>
    </Group>
  );
}

function SketchRibbon() {
  const sketch = useApp("sketch")!;
  const relationsOpen = useApp("relationsOpen");
  const finderOpen = useApp("finderOpen");
  const { tool, options, settings } = sketch;
  const dxfInput = useRef<HTMLInputElement>(null);
  const curve = (id: ToolId, icon: IconName, label: string, shortcut?: string, size: "big" | "small" | "bare" = "small", more?: Partial<ToolOptions>) => (
    <RibbonButton small={size === "small"} bare={size === "bare"} icon={icon} label={label} title={shortcut ? `${t(label)} (${shortcut})` : label} active={tool === id && (!more || Object.entries(more).every(([key, value]) => options[key as keyof ToolOptions] === value))} onClick={() => app.sketchTool(id, more)} />
  );
  const picked = sketch.selection.length > 0;
  // On a drawing sheet the sketch lies in the plane of the sheet: there is no view to orient.
  const onSheet = app.sketchSurface() !== null;
  return (
    <>
      <Group title="Sketch">
        <RibbonButton icon="finish" label="Finish Sketch" title="Finish Sketch (Ctrl+Q)" onClick={() => void app.finishSketch()} />
        <Stack>
          {!onSheet && <RibbonButton small icon="orient" label="Orient to Sketch" title="Orient View to Sketch (Shift+F8)" onClick={app.orientToSketch} />}
          <RibbonButton small icon="cancel" label="Exit Sketch" title="Exit Sketch" onClick={app.cancelSketch} />
        </Stack>
      </Group>
      <Group title="Curve">
        {curve("profile", "profile", "Profile", "Z", "big")}
        <Stack>
          {curve("rectangle", "rectangle", "Rectangle", "R")}
          {curve("line", "line", "Line", "L")}
          {curve("arc", "arc", "Arc", "A")}
          {curve("circle", "circle", "Circle", "O")}
          {curve("point", "point", "Point")}
          {curve("polygon", "polygon", "Polygon", "P")}
          {!onSheet && curve("ellipse", "ellipse", "Ellipse")}
        </Stack>
        {!onSheet && curve("spline", "spline", "Studio Spline", "S", "big")}
        {!onSheet && curve("gear", "gear", "Gear", undefined, "big")}
      </Group>
      <Group title="Edit Curve">
        <Stack>
          {curve("fillet", "fillet", "Fillet", "F")}
          {curve("chamfer", "sketchChamfer", "Chamfer")}
          {curve("trim", "trim", "Quick Trim", "T")}
          {curve("extend", "extend", "Quick Extend", "E")}
          {curve("corner", "corner", "Make Corner")}
          {curve("offset", "offset", "Offset Curve")}
          {curve("mirror", "mirror", "Mirror Curve")}
          {curve("pattern", "pattern", "Pattern Curve")}
          {curve("move", "moveObject", "Move Curve")}
          {curve("derived", "offset", "Derived Lines")}
        </Stack>
      </Group>
      {!onSheet && (
        <Group title="Include">
          {curve("project", "sketchProjectCurve", "Project Curve", undefined, "big")}
          <Stack>
            <RibbonButton small icon="import" label="Import DXF" title="Import DXF" onClick={() => dxfInput.current?.click()} />
            <input
              ref={dxfInput}
              type="file"
              accept=".dxf"
              aria-label="DXF file"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) app.chooseDxfFile(file);
                event.target.value = "";
              }}
            />
          </Stack>
          <Stack>
            {curve("intersectPoint", "point", "Intersection Point")}
            {curve("intersectCurve", "intersectionCurve", "Intersection Curve")}
          </Stack>
        </Group>
      )}
      <Group title="Constraints">
        {curve("dimension", "dimension", "Quick Dimension", "D", "big", { dimensionCommand: "rapid" })}
        {curve("constraint", "constraints", "Geometric Constraints", "C", "big")}
        <Bare>
          {curve("dimension", "linearDimension", "Linear Dimension", undefined, "bare", { dimensionCommand: "linear" })}
          {curve("dimension", "radialDimension", "Radial Dimension", undefined, "bare", { dimensionCommand: "radial" })}
          {curve("dimension", "angularDimension", "Angular Dimension", undefined, "bare", { dimensionCommand: "angular" })}
          <RibbonButton bare icon="relations" label="Show/Remove Constraints" active={relationsOpen} onClick={app.toggleRelations} />
          <RibbonButton bare icon="reference" label="Convert To/From Reference" disabled={!picked} onClick={() => app.sketchToggleReference()} />
          {curve("autoConstrain", "inferred", "Auto Constrain", undefined, "bare")}
          <RibbonButton bare icon="reverse" label="Alternate Solution" title="Alternate Solution" onClick={() => app.sketchAlternateSolution()} />
          <RibbonButton bare icon="animateDimension" label="Animate Dimension" title="Animate Dimension" onClick={() => app.sketchAnimateDimension()} />
          <RibbonButton bare icon="delete" label="Delete" title="Delete (Ctrl+D)" disabled={!picked} onClick={() => app.sketchDelete()} />
        </Bare>
      </Group>
      <Group title="Solve">
        <Stack rows={2}>
          <RibbonButton small wrap icon="inferred" label="Create Persistent Relations" active={settings.createPersistent} onClick={() => app.sketchSettings({ createPersistent: !settings.createPersistent })} />
          <RibbonButton small wrap icon="showConstraints" label="Display Persistent Relations" active={settings.showConstraints} onClick={() => app.sketchSettings({ showConstraints: !settings.showConstraints })} />
          <RibbonButton small wrap icon="relaxRelations" label="Relax Relations" title="Relax Relations" active={settings.relaxRelations} onClick={() => app.sketchSettings({ relaxRelations: !settings.relaxRelations })} />
          <RibbonButton small wrap icon="preferences" label="Relation Finder Settings" title="Relation Finder Settings" active={finderOpen} onClick={() => store.set({ finderOpen: !finderOpen })} />
          <RibbonButton small wrap icon="relaxDimensions" label="Relax Dimensions" title="Relax Dimensions" active={settings.relaxDimensions} onClick={() => app.sketchSettings({ relaxDimensions: !settings.relaxDimensions })} />
          <RibbonButton small wrap icon="ignoreRelation" label="Ignore Relation" title="Ignore Relation" active={sketch.ignoring === true} onClick={() => app.sketchToggleIgnoring()} />
          <RibbonButton small wrap icon="mechanism" label="Mechanism Mode" title="Mechanism Mode" active={sketch.data.mechanism === true} onClick={() => app.sketchToggleMechanism()} />
        </Stack>
      </Group>
      <Group title="Snap Point">
        <div className="flex flex-col items-start gap-1">
          <RibbonButton small toggle icon="snap" label="Enable Snap Point" active={settings.snapEnabled} onClick={() => app.sketchSettings({ snapEnabled: !settings.snapEnabled })} />
          <div className="flex gap-0.5">
            {SNAP_TYPES.map((type) => (
              <RibbonButton
                key={type}
                bare
                toggle
                icon={SNAP_ICONS[type]}
                label={SNAP_LABELS[type]}
                disabled={!settings.snapEnabled}
                active={settings.snaps[type]}
                onClick={() => app.sketchSettings({ snaps: { ...settings.snaps, [type]: !settings.snaps[type] } })}
              />
            ))}
          </div>
        </div>
      </Group>
    </>
  );
}

const TYPE_FILTERS: [TypeFilter, string][] = [["none", "No Selection Filter"], ["feature", "Feature"], ["body", "Solid Body"], ["face", "Face"], ["edge", "Edge"], ["curve", "Curve"], ["point", "Point"], ["sketch", "Sketch"], ["datum", "Datums"], ["datumPlane", "Datum Plane"], ["datumAxis", "Datum Axis"], ["csys", "Coordinate System"], ["component", "Component"]];
/** The rules of Selection Intent the engine can store, by the kind of list the step collects. */
const RULES: { [K in keyof Intent]: [Intent[K], string][] } = {
  curve: [["infer", "Infer Curves"], ["single", "Single Curve"], ["connected", "Connected Curves"], ["tangent", "Tangent Curves"], ["feature", "Feature Curves"], ["faceEdges", "Face Edges"], ["region", "Region Boundary Curves"]],
  edge: [["single", "Single Curve"], ["tangent", "Tangent Curves"], ["faceEdges", "Face Edges"], ["bodyEdges", "Body Edges"], ["vertexEdges", "Vertex Edges"], ["featureEdges", "Feature Edges"]],
  face: [["single", "Single Face"], ["tangentFaces", "Tangent Faces"], ["regionFaces", "Region Faces"], ["bodyFaces", "Body Faces"], ["featureFaces", "Feature Faces"], ["adjacentFaces", "Adjacent Faces"]],
  point: [["sketchPoints", "All Points of Sketch"], ["featurePoints", "Points of Feature"], ["single", "Single Point"]],
};
const SKETCH_FILTERS: [SketchFilter, string][] = [["none", "No Selection Filter"], ["curve", "Curve"], ["point", "Point"], ["constraint", "Constraint and Dimension"]];
const RULE_TITLES: Record<keyof Intent, string> = { curve: "Curve Rule", edge: "Curve Rule", face: "Face Rule", point: "Point Rule" };
const SELECT = "h-5 rounded-[var(--radius-field)] border border-[var(--hairline)] bg-[var(--inset)] px-1 text-xs text-[var(--text)] focus:border-[var(--copper)] focus:outline-none";

const MULTIPLE = "multiple";
const SEVERAL = "several";

/** Multiple Types: a type ticked per row, in the order of the Type Filter list. */
function MultipleTypes({ types, chosen, onClose }: { types: [TypeFilter, string][]; chosen: readonly TypeFilter[]; onClose(): void }) {
  const [ticked, setTicked] = useState<TypeFilter[]>(chosen.filter((type) => type !== "none"));
  const toggle = (type: TypeFilter, on: boolean) => setTicked((now) => types.map(([value]) => value).filter((value) => (value === type ? on : now.includes(value))));
  return (
    <div role="dialog" aria-label="Multiple Types" className="absolute left-0 top-6 z-50 w-48 rounded-[var(--radius-menu)] border border-[var(--hairline)] bg-[var(--dialog)] p-1 shadow-lg">
      {types.map(([value, label]) => (
        <label key={value} className="flex items-center gap-2 px-1 py-0.5 text-xs">
          <input type="checkbox" aria-label={label} checked={ticked.includes(value)} onChange={(event) => toggle(value, event.target.checked)} />
          {t(label)}
        </label>
      ))}
      <div className="mt-1 flex justify-end gap-1">
        <button type="button" onClick={() => (app.setTypeFilters(ticked), onClose())} className="rounded-[var(--radius-button)] border border-[var(--hairline)] px-2 text-xs hover:bg-[var(--chip)]">
          {t("OK")}
        </button>
        <button type="button" onClick={onClose} className="rounded-[var(--radius-button)] border border-[var(--hairline)] px-2 text-xs hover:bg-[var(--chip)]">
          {t("Cancel")}
        </button>
      </div>
    </div>
  );
}

/** Top Border Bar: the Type Filter, and the selection intent rule while a step goes by one. */
function TopBorderBar() {
  const filter = useApp("typeFilter");
  const filters = useApp("typeFilters");
  const [choosingTypes, setChoosingTypes] = useState(false);
  const stepFilters = useApp("stepFilters");
  const priority = useApp("selectionPriority");
  const scope = useApp("selectionScope");
  const components = useApp("assembly");
  const assemblies = useApp("assemblies");
  const drawing = Boolean((useApp("document") as Partial<PartDocumentState> | null)?.drawing);
  const intent = useApp("intent");
  // Read so that the rule shown follows the step in progress.
  useApp("command");
  const rule = app.activeIntent();
  const recent = useApp("recentCommands");
  const sketch = useApp("sketch");
  const document = useApp("document");
  const busy = useApp("busy");
  const none = useApp("doc") === null;
  const canUndo = sketch ? sketch.canUndo : document?.canUndo;
  const canRedo = sketch ? sketch.canRedo : document?.canRedo;
  const consultation = useApp("consultation");
  const quick = (icon: IconName, label: string, title: string, onClick: () => void, disabled = false) => (
    <button type="button" aria-label={label} title={refusedInConsultation(label, consultation) ?? t(title)} disabled={disabled || refusedInConsultation(label, consultation) !== null} onClick={onClick} className="flex h-5 w-6 items-center justify-center rounded-[var(--radius-button)] text-[var(--muted)] enabled:hover:bg-[var(--chip)] disabled:opacity-40">
      <Icon name={icon} size={14} />
    </button>
  );
  const repeat: MenuItem[] = [heading("Repeat Command"), ...recent.map((kind, index): MenuItem => ({ label: app.commandName(kind), shortcut: index === 0 ? "F4" : undefined, action: () => app.startCommand(kind) }))];
  return (
    <div role="toolbar" aria-label="Top Border Bar" className="flex h-7 shrink-0 items-center gap-2 border-b pt-px border-[var(--hairline)] bg-[var(--dialog)] px-2 font-[family-name:var(--font-ui)] text-xs text-[var(--text)]">
      {quick("undo", "Undo", "Undo (Ctrl+Z)", () => void app.undo(), !canUndo || busy)}
      {quick("redo", "Redo", "Redo (Ctrl+Y)", () => void app.redo(), !canRedo || busy)}
      {quick("fit", "Fit", "Fit (Ctrl+F)", app.fitView, none)}
      {!sketch && (
        <span className="relative">
          <select
            aria-label="Type Filter"
            title={t("Type Filter")}
            disabled={none}
            value={filters && !stepFilters ? SEVERAL : filter}
            onChange={(event) => (event.target.value === MULTIPLE ? setChoosingTypes(true) : app.setTypeFilter(event.target.value as TypeFilter))}
            className={`${SELECT} w-44 disabled:opacity-40`}
          >
            {(stepFilters ? stepFilters.flatMap((wanted) => TYPE_FILTERS.filter(([value]) => value === wanted)) : TYPE_FILTERS.filter(([value]) => value !== "component" || assemblies)).map(([value, label]) => (
              <option key={value} value={value}>
                {t(label)}
              </option>
            ))}
            {!stepFilters && filters && (
              <option value={SEVERAL} disabled>
                {t("Multiple Types")}
              </option>
            )}
            {!stepFilters && <option value={MULTIPLE}>{t("Multiple Types…")}</option>}
          </select>
          {choosingTypes && !stepFilters && <MultipleTypes types={TYPE_FILTERS.filter(([value]) => value !== "none" && (value !== "component" || assemblies))} chosen={filters ?? [filter]} onClose={() => setChoosingTypes(false)} />}
        </span>
      )}
      {sketch && (
        <select aria-label="Type Filter" title={t("Type Filter")} value={sketch.typeFilter} onChange={(event) => app.sketchTypeFilter(event.target.value as SketchFilter)} className={`${SELECT} w-44`}>
          {(sketch.stepFilters ? sketch.stepFilters.flatMap((wanted) => SKETCH_FILTERS.filter(([value]) => value === wanted)) : SKETCH_FILTERS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      )}
      {sketch?.takesCurves && (
        <label className="flex items-center gap-1">
          <span className="text-[var(--dim)]">{t("Curve Rule")}</span>
          <select aria-label="Curve Rule" title={t("Curve Rule")} value={sketch.options.curveRule} onChange={(event) => app.sketchOptions({ curveRule: event.target.value as SketchCurveRule })} className={`${SELECT} w-auto min-w-40`}>
            {SKETCH_CURVE_RULES.map(([value, label]) => (
              <option key={value} value={value}>
                {t(label)}
              </option>
            ))}
          </select>
        </label>
      )}
      {!sketch && !drawing && (
        <select aria-label="Selection Priority" title={t("Top Selection Priority")} disabled={none} value={priority} onChange={(event) => app.setSelectionPriority(event.target.value as SelectionPriority)} className={`${SELECT} w-auto min-w-36 disabled:opacity-40`}>
          {app.SELECTION_PRIORITIES.map(([value, label, key]) => (
            <option key={value} value={value}>
              {`${t(label)} (${t("Shift")}+${key})`}
            </option>
          ))}
        </select>
      )}
      {!sketch && components && !drawing && (
        <select aria-label="Selection Scope" title={t("Selection Scope")} value={scope} onChange={(event) => app.setSelectionScope(event.target.value as SelectionScope)} className={`${SELECT} w-auto min-w-52`}>
          {SELECTION_SCOPES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      )}
      {!sketch && quick("select", "Advanced Selection", "Advanced Selection: find objects by type, name, attribute, colour, layer or state, and select them", () => classes.openClassSelection(), none || drawing)}
      <button type="button" aria-label="Repeat Command" hidden={sketch !== null} title={t("Repeat Command (F4)")} disabled={recent.length === 0 || none} onClick={(event) => openMenu(event, repeat)} className="flex h-5 items-center gap-1 rounded-[var(--radius-button)] px-1 text-[var(--muted)] enabled:hover:bg-[var(--chip)] disabled:opacity-40">
        <Icon name="repeat" size={14} />
        <Icon name="chevronDown" size={11} />
      </button>
      {rule && (
        <label className="flex items-center gap-1">
          <span className="text-[var(--dim)]">{t(RULE_TITLES[rule])}</span>
          <select aria-label={RULE_TITLES[rule]} title={t("Selection Intent")} value={intent[rule]} onChange={(event) => app.setIntent({ [rule]: event.target.value })} className={`${SELECT} w-auto min-w-48`}>
            {RULES[rule].map(([value, label]) => (
              <option key={value} value={value}>
                {t(label)}
              </option>
            ))}
          </select>
        </label>
      )}
      {sketch && <CommandFinder />}
    </div>
  );
}

/** Assemblies tab: an add-on to Modeling, whose tabs stay. */
function AssembliesRibbon() {
  const dialog = useApp("assemblyDialog");
  const spaceMouse = useSpaceMouse().device !== null;
  const spaceMove = useSpaceMove();
  const setsDialog = useApp("setsDialog");
  const state = useApp("assembly");
  const stack = useApp("displayStack");
  const busy = useApp("busy");
  const sketch = useApp("sketch");
  const selection = useApp("selection");
  const freedomsShown = useApp("freedomsShown");
  const document = useApp("document");
  const current = useApp("command");
  const off = busy || sketch !== null;
  const components = selection.filter((target) => target.kind === "component");
  const chosen = assembly.topComponentIds(selection);
  // Same rules as the navigator's menu: a nested component can be made the work part, the rest acts at the first level.
  const picked = components.length === 1 ? components[0]! : null;
  const single = picked?.kind === "component" ? (componentAt(state?.components ?? [], picked.path) ?? null) : null;
  const path = picked?.kind === "component" ? picked.path : [];
  const top = single && path.length === 1 ? single : null;
  const drawing = Boolean((document as Partial<PartDocumentState> | null)?.drawing);
  useApp("workViewExplosion");
  const explosionDialog = useApp("explosionDialog");
  const explosionList = explosions.explosionsOf(state);
  const exploded = explosions.shownExplosion() !== null;
  const noComponents = (state?.components.length ?? 0) === 0;
  const fastenerOpen = useApp("fastenerDialog") !== null;
  const explosionItems: MenuItem[] = [
    { label: "New Explosion", icon: "assembly", disabled: noComponents, action: explosions.openNewExplosion },
    { label: "Edit Explosion", icon: "moveComponent", disabled: !exploded, action: () => explosions.openEditExplosion() },
    { label: "Auto-explode Components", icon: "moveComponent", disabled: !exploded, action: explosions.openAutoExplode },
    { label: "Unexplode Component", icon: "reset", disabled: !exploded, action: explosions.openUnexplode },
    { label: "Delete Explosion", icon: "delete", disabled: explosionList.length === 0, action: explosions.openDeleteExplosion },
  ];
  const loadTargets = assembly.selectedLoadTargets();
  const suppressItems: MenuItem[] = [
    { label: "Replace Component", icon: "replaceComponent", disabled: (state?.components.length ?? 0) === 0, action: () => void assembly.openReplaceComponent() },
    { label: "Make Unique", icon: "makeUnique", disabled: (state?.components.length ?? 0) === 0, action: () => void assembly.openMakeUnique() },
    { label: "Part Family Update", icon: "replaceComponent", disabled: (state?.components.length ?? 0) === 0, action: () => void families.partFamilyUpdate() },
    { label: "Family Report", icon: "information", disabled: (state?.components.length ?? 0) === 0, action: () => void families.familyReport() },
    { label: "Suppress Component", icon: "suppress", disabled: components.length === 0, action: () => assembly.suppressSelected(true) },
    { label: "Unsuppress Component", icon: "show", disabled: components.length === 0, action: () => assembly.suppressSelected(false) },
    { label: "Show Exact", icon: "loadExact", disabled: !loadTargets.toExact, action: () => assembly.setSelectedLoadState("exact") },
    { label: "Show Lightweight", icon: "loadLightweight", disabled: !loadTargets.toLightweight, action: () => assembly.setSelectedLoadState("lightweight") },
  ];
  const assemblyLevel = noComponents || Boolean(assembly.workPart());
  const generalItems: MenuItem[] = [
    { label: "Promote Body", icon: "waveLink", disabled: assemblyLevel, action: () => app.startCommand("promoteBody") },
    { label: "Assembly Cut", icon: "subtract", disabled: assemblyLevel, action: () => app.startCommand("assemblyCut") },
  ];
  return (
    <>
      <Group title="Context Control">
        <Stack>
          <RibbonButton bare icon="search" label="Find Components" title="Find Components" disabled={off || noComponents} onClick={() => classes.openClassSelection("component")} />
          <RibbonButton bare icon="assembly" label="Display Parent" title="Display Parent" disabled={off || stack.length === 0} onClick={assembly.displayParent} />
          <RibbonButton bare icon="part" label="Make Work Part" title="Make Work Part" disabled={off || !single?.loaded || single.suppressed} onClick={() => single && assembly.makeWorkPart([...path])} />
          <RibbonButton bare icon="assembly" label="Make Displayed Part" title="Make Displayed Part" disabled={off || !top?.loaded} onClick={() => top && assembly.makeDisplayed([top.id])} />
        </Stack>
      </Group>
      <Group title="Component">
        <RibbonButton icon="addComponent" label="Add Component" title="Add Component" active={dialog?.kind === "addComponent"} disabled={off} onClick={() => void assembly.openAddComponent()} />
        <RibbonButton icon="addComponent" label="Insert Fastener" title="Insert Fastener" active={fastenerOpen} disabled={off || noComponents} onClick={() => void openInsertFastener()} />
        <RibbonButton icon="part" label="New Component" title="New Component" active={dialog?.kind === "newComponent"} disabled={off || drawing} onClick={() => void assembly.openNewComponent()} />
        <RibbonButton icon="assembly" label="New Parent" title="New Parent" active={dialog?.kind === "newParent"} disabled={off || drawing || document === null} onClick={() => void assembly.openNewParent()} />
        <Bare>
          <RibbonButton bare icon="patternComponent" label="Pattern Component" title="Pattern Component" active={dialog?.kind === "componentPattern"} disabled={off || noComponents} onClick={() => void componentPatterns.openPatternComponent()} />
          <RibbonButton bare icon="mirrorAssembly" label="Mirror Assembly" title="Mirror Assembly" active={dialog?.kind === "mirrorAssembly"} disabled={off || noComponents || Boolean(assembly.workPart())} onClick={() => void assembly.openMirrorAssembly()} />
        </Bare>
        <RibbonButton small menu icon="chevronDown" label="More" title="More" disabled={off || !state} onClick={(event) => openMenu(event, suppressItems)} />
      </Group>
      <Group title="Component Position">
        <RibbonButton icon="moveComponent" label="Move Component" title="Move Component" active={dialog?.kind === "moveComponent" && dialog.explosion === undefined} disabled={off || !state} onClick={() => void assembly.openMoveComponent()} />
        {spaceMouse && <RibbonButton icon="spaceMove" label="SpaceMouse Move" title="SpaceMouse Move" active={spaceMove} disabled={off || !state} onClick={toggleSpaceMove} />}
        <RibbonButton icon="constraints" label="Assembly Constraints" title="Assembly Constraints" active={dialog?.kind === "constraints"} disabled={off || !state} onClick={() => void assembly.openConstraints()} />
        <Bare>
          <RibbonButton bare icon="constraints" label="Show and Hide Constraints" title="Show and Hide Constraints" active={dialog?.kind === "showHideConstraints"} disabled={off || !state || state.constraints.length === 0} onClick={() => void assembly.openShowHideConstraints()} />
          <RibbonButton bare icon="constraints" label="Show Degrees of Freedom" title="Show Degrees of Freedom" active={freedomsShown.length > 0} disabled={off || ((chosen.length === 0 || chosen.length !== components.length) && freedomsShown.length === 0)} onClick={() => assembly.showFreedoms(chosen.length > 0 ? chosen : freedomsShown)} />
        </Bare>
      </Group>
      <Group title="General">
        <RibbonButton icon="waveLink" label="Geometry Linker" title="Geometry Linker" active={current?.kind === "waveLink"} disabled={off || noComponents} onClick={() => app.startCommand("waveLink")} />
        <Stack rows={2}>
          <RibbonButton bare icon="waveLink" label="Interpart Link Browser" title="Interpart Link Browser" active={dialog?.kind === "linkBrowser"} disabled={off} onClick={() => void assembly.openLinkBrowser()} />
          <RibbonButton small menu icon="chevronDown" label="More" title="More" active={current?.kind === "promoteBody" || current?.kind === "assemblyCut"} disabled={off || !state} onClick={(event) => openMenu(event, generalItems)} />
        </Stack>
      </Group>
      <Group title="Exploded Views">
        <RibbonButton icon="assembly" label="Exploded Views" title="Exploded Views" active={explosionDialog !== null || (dialog?.kind === "moveComponent" && dialog.explosion !== undefined)} disabled={off || !state} onClick={(event) => openMenu(event, explosionItems)} />
        <div className="flex w-40 min-w-0 flex-col justify-center gap-1">
          <span className="truncate text-[11px] text-[var(--dim)]" title={t("Work View Explosion")}>{t("Work View Explosion")}</span>
          <WorkViewExplosion disabled={off || !state} />
        </div>
      </Group>
      <Group title="Clearance Analysis">
        <RibbonButton icon="interference" label="Simple Interference" title="Simple Interference" active={dialog?.kind === "interference"} disabled={off || !state} onClick={() => void assembly.openInterference()} />
        <RibbonButton icon="clearance" label="Assembly Clearance" title="Assembly Clearance" active={dialog?.kind === "clearance"} disabled={off || !state} onClick={() => void assembly.openClearance()} />
      </Group>
      <Group title="Arrangements">
        <div className="flex flex-col justify-center gap-0.5">
          <RibbonButton small icon="body" label="Display Sets" title="Display Sets" active={setsDialog?.kind === "referenceSets"} disabled={off} onClick={sets.openReferenceSets} />
          <RibbonButton icon="assembly" label="Arrangements" small title="Arrangements" active={setsDialog?.kind === "arrangements"} disabled={off || !state} onClick={sets.openArrangements} />
          <ActiveArrangement />
        </div>
      </Group>
    </>
  );
}

/** PMI tab: the dimensions, notes, feature control frames, datum feature symbols and surface finish symbols this application makes on the 3D model. */
function PmiRibbon() {
  const busy = useApp("busy");
  const hasSolid = Boolean(useApp("document")?.hasSolid);
  const { dialog, annotation, selected } = usePmi();
  const command = dialog?.command ?? null;
  const planeOnly = dialog?.planeOnly === true || annotation?.planeOnly === true;
  const editing = dialog?.editing ?? null;
  const kind = annotation?.editing === null ? annotation.kind : null;
  const off = busy || !hasSolid;
  const open = (name: pmi.PmiCommand) => pmi.openPmiDimension(name);
  return (
    <>
      <Group title="Dimension">
        <RibbonButton icon="dimension" label="Rapid" title="Rapid Dimension" active={command === "rapid" && editing === null} disabled={off} onClick={() => open("rapid")} />
        <Stack>
          <RibbonButton small icon="linearDimension" label="Linear" title="Linear Dimension" active={command === "linear"} disabled={off} onClick={() => open("linear")} />
          <RibbonButton small icon="radialDimension" label="Radial" title="Radial Dimension" active={command === "radial"} disabled={off} onClick={() => open("radial")} />
          <RibbonButton small icon="angularDimension" label="Angular" title="Angular Dimension" active={command === "angular"} disabled={off} onClick={() => open("angular")} />
        </Stack>
        <Stack>
          <RibbonButton small icon="chamferDimension" label="Chamfer" title="Chamfer Dimension" active={command === "chamfer"} disabled={off} onClick={() => open("chamfer")} />
          <RibbonButton small icon="thicknessDimension" label="Thickness" title="Thickness Dimension" active={command === "thickness"} disabled={off} onClick={() => open("thickness")} />
          <RibbonButton small icon="arcLengthDimension" label="Arc Length" title="Arc Length Dimension" active={command === "arcLength"} disabled={off} onClick={() => open("arcLength")} />
        </Stack>
        <Stack>
          <RibbonButton small icon="ordinateDimension" label="Ordinate" title="Ordinate Dimension" active={command === "ordinate"} disabled={off} onClick={() => open("ordinate")} />
          <RibbonButton small icon="holeCallout" label="Hole and Thread Callout" title="Hole and Thread Callout" active={kind === "holeCallout"} disabled={off} onClick={() => pmi.openPmiAnnotation("holeCallout")} />
        </Stack>
      </Group>
      <Group title="Annotation">
        <RibbonButton icon="note" label="Note" title="Note" active={kind === "note"} disabled={off} onClick={() => pmi.openPmiAnnotation("note")} />
        <RibbonButton icon="featureControlFrame" label="Feature Control Frame" title="Feature Control Frame (ISO 1101)" active={kind === "featureControlFrame"} disabled={off} onClick={() => pmi.openPmiAnnotation("featureControlFrame")} />
        <RibbonButton icon="datumFeature" label="Datum Feature Symbol" title="Datum Feature Symbol (ISO 5459)" active={kind === "datumFeature"} disabled={off} onClick={() => pmi.openPmiAnnotation("datumFeature")} />
        <RibbonButton icon="datumTarget" label="Datum Target" title="Datum Target (ISO 5459)" active={kind === "datumTarget"} disabled={off} onClick={() => pmi.openPmiAnnotation("datumTarget")} />
        <RibbonButton icon="surfaceFinish" label="Surface Finish Symbol" title="Surface Finish Symbol (ISO 1302)" active={kind === "surfaceFinish"} disabled={off} onClick={() => pmi.openPmiAnnotation("surfaceFinish")} />
      </Group>
      <Group title="Display">
        <RibbonButton
          icon="datumPlane"
          label="Edit Annotation Plane"
          title="Edit Annotation Plane"
          active={planeOnly}
          disabled={busy || selected === null || !pmi.planeEditable(selected)}
          onClick={() => selected !== null && pmi.editAnnotationPlane(selected)}
        />
      </Group>
    </>
  );
}

/** Application tab: the applications of the Design group Monge3D has; Assemblies is an add-on toggled over Modeling. */
function ApplicationRibbon() {
  const document = useApp("document");
  const components = (useApp("assembly")?.counts.occurrences ?? 0) > 0;
  const assemblies = useApp("assemblies");
  const busy = useApp("busy");
  const sketch = useApp("sketch");
  const pmiOn = useApp("pmiApplication");
  const sheetMetalOn = useApp("sheetMetalApplication");
  const drawing = Boolean((document as Partial<PartDocumentState> | null)?.drawing);
  const off = busy || sketch !== null || document === null;
  const simulationOn = useApp("simulationApplication");
  const modeling = () => {
    if (sheetMetalOn) store.set({ sheetMetalApplication: false, tab: "home" });
    if (simulationOn) simulation.toggleSimulationApplication(false);
    drawings.startModeling();
  };
  return (
    <>
    <Group title="Design">
      <RibbonButton icon="block" label="Modeling" title={drawing ? "Modeling (Ctrl+M)" : "Modeling (Ctrl+M)"} active={!drawing && !sheetMetalOn && !simulationOn} disabled={off} onClick={modeling} />
      <RibbonButton icon="drawing" label="Drafting" title={drawing ? "Drafting (Ctrl+Shift+D)" : "Drafting (Ctrl+Shift+D)"} active={drawing} disabled={off} onClick={drawings.startDrafting} />
      <RibbonButton icon="assembly" label="Assemblies" title="Assemblies" active={assemblies} disabled={off} onClick={() => store.set({ assemblies: !assemblies, ...(assemblies ? { navigatorTab: "part" as const } : {}) })} />
      <RibbonButton icon="sheetMetal" label="Sheet Metal" title="Sheet Metal" active={sheetMetalOn && !drawing} disabled={off || drawing} onClick={() => store.set({ sheetMetalApplication: !sheetMetalOn, tab: sheetMetalOn ? "home" : "sheetMetal" })} />
      <RibbonButton icon="dimension" label="PMI" title="PMI" active={pmiOn} disabled={off || drawing || simulationOn} onClick={() => pmi.togglePmiApplication(!pmiOn)} />
    </Group>
    <Group title="Simulation">
      <RibbonButton icon="simulation" label="Simulation" title="Simulation" active={simulationOn} disabled={off || drawing || !(document?.hasSolid || components)} onClick={() => simulation.toggleSimulationApplication(!simulationOn)} />
    </Group>
    </>
  );
}

/** Simulation > Home: the study, its material, mesh, constraints and loads, and the solve. */
function SimulationRibbon() {
  const busy = useApp("busy");
  const current = useApp("command")?.kind;
  const { active, connections } = useSimulation();
  const off = busy;
  const noStudy = active === null;
  const type = useApp("document")?.studies?.find((study) => study.name === active)?.type;
  // A modal study has no loads: its natural frequencies are those of the part held as it is.
  const modal = type === "modal";
  // A thermal study takes temperatures, convections, heat fluxes and heat generations only; one made
  // before any study makes a thermal study.
  const thermal = type === "thermal";
  // A thermal-structural study takes both kinds, and Temperature Load, which no other study has.
  const coupled = type === "thermalStructural";
  const structural = off || thermal;
  const heat = off || !(thermal || coupled || noStudy);
  const pressed = (kind: keyof typeof simulation.SIMULATION_KINDS) => current === simulation.SIMULATION_KINDS[kind];
  return (
    <>
      <Group title="Study">
        <RibbonButton icon="simulation" label="New Study" title="New Study" active={pressed("study")} disabled={off} onClick={simulation.newStudyCommand} />
      </Group>
      <Group title="Properties">
        <RibbonButton icon="body" label="Assign Materials" title="Assign Materials" disabled={off} onClick={() => simulation.openNode("material")} />
      </Group>
      <Group title="Mesh">
        <RibbonButton icon="simMesh" label="3D Tetrahedral Mesh" title="3D Tetrahedral Mesh" active={pressed("mesh")} disabled={off} onClick={simulation.editMesh} />
      </Group>
      <Group title="Loads and Conditions">
        {connections && <RibbonButton icon="simGluing" label="Contacts" title="Contacts" active={pressed("gluing")} disabled={off} onClick={() => simulation.openNode("gluing")} />}
        {connections && <RibbonButton icon="simContact" label="Contact Region" title="Contact Region" active={pressed("contact")} disabled={off} onClick={() => simulation.openNode("contact")} />}
        <Stack>
          <RibbonButton small icon="simFixed" label="Fixed" title="Fixed Constraint" active={pressed("fixed")} disabled={structural} onClick={() => simulation.itemCommand("fixed")} />
          <RibbonButton small icon="simPinned" label="Pinned" title="Pinned Constraint" active={pressed("pinned")} disabled={structural} onClick={() => simulation.itemCommand("pinned")} />
          <RibbonButton small icon="simSymmetric" label="Symmetric" title="Symmetric Constraint" active={pressed("symmetric")} disabled={structural} onClick={() => simulation.itemCommand("symmetric")} />
        </Stack>
        <Stack>
          <RibbonButton small icon="simSimplySupported" label="Simply Supported" title="Simply Supported Constraint" active={pressed("simplySupported")} disabled={structural} onClick={() => simulation.itemCommand("simplySupported")} />
          <RibbonButton small icon="simUserDefined" label="User Defined" title="User Defined Constraint" active={pressed("userDefined")} disabled={structural} onClick={() => simulation.itemCommand("userDefined")} />
          <RibbonButton small icon="simEnforced" label="Enforced Displacement" title="Enforced Displacement Constraint" active={pressed("enforcedDisplacement")} disabled={structural} onClick={() => simulation.itemCommand("enforcedDisplacement")} />
        </Stack>
        <Stack>
          <RibbonButton small icon="simForce" label="Force" title="Force" active={pressed("force")} disabled={structural || modal} onClick={() => simulation.itemCommand("force")} />
          <RibbonButton small icon="simPressure" label="Pressure" title="Pressure" active={pressed("pressure")} disabled={structural || modal} onClick={() => simulation.itemCommand("pressure")} />
          <RibbonButton small icon="simTorque" label="Torque" title="Torque" active={pressed("torque")} disabled={structural || modal} onClick={() => simulation.itemCommand("torque")} />
        </Stack>
        <Stack>
          <RibbonButton small icon="simBearing" label="Bearing" title="Bearing" active={pressed("bearing")} disabled={structural || modal} onClick={() => simulation.itemCommand("bearing")} />
          <RibbonButton small icon="simGravity" label="Gravity" title="Gravity" active={pressed("gravity")} disabled={structural || modal} onClick={() => simulation.itemCommand("gravity")} />
        </Stack>
        <Stack rows={2}>
          <RibbonButton small icon="simTemperature" label="Temperature" title="Temperature" active={pressed("temperature")} disabled={heat} onClick={() => simulation.itemCommand("temperature")} />
          <RibbonButton small icon="simConvection" label="Convection" title="Convection" active={pressed("convection")} disabled={heat} onClick={() => simulation.itemCommand("convection")} />
        </Stack>
        <Stack rows={2}>
          <RibbonButton small icon="simHeatFlux" label="Heat Flux" title="Heat Flux" active={pressed("heatFlux")} disabled={heat} onClick={() => simulation.itemCommand("heatFlux")} />
          <RibbonButton small icon="simHeatGeneration" label="Heat Generation" title="Heat Generation" active={pressed("heatGeneration")} disabled={heat} onClick={() => simulation.itemCommand("heatGeneration")} />
        </Stack>
        {coupled && (
          <Stack rows={2}>
            <RibbonButton small icon="simTemperature" label="Temperature Load" title="Temperature Load" active={pressed("bodyTemperature")} disabled={off} onClick={() => simulation.itemCommand("bodyTemperature")} />
          </Stack>
        )}
      </Group>
      <Group title="Checks and Information">
        <RibbonButton icon="warning" label="Model Setup Check" text="Check Model" title="Model Setup Check" disabled={off || noStudy} onClick={simulation.checkModel} />
      </Group>
      <Group title="Solution">
        <RibbonButton icon="simSolve" label="Solve" title="Solve" disabled={off || noStudy} onClick={simulation.solve} />
        <RibbonButton icon="export" label="Create Report" title="Create Report" disabled={off || noStudy} onClick={simulation.createReport} />
      </Group>
    </>
  );
}

/** Simulation > Results: the field shown, its contour and legend, the deformed shape and Identify. */
function ResultsRibbon() {
  const { field, contour, deform, scale, undeformed, showMesh, markers, identify, animating, updateRange, summary, view, mode, vectors, density, isolines, section, sectionSettings, sectionPicking } = useSimulation();
  const custom = section && sectionSettings.axis === "custom" && sectionSettings.origin !== null && sectionSettings.normal !== null;
  const movieProgress = useApp("movieProgress");
  const panel = useApp("panel");
  const shown = view === "results";
  const off = summary === null;
  const modes = summary?.type === "modal" ? summary.modes : null;
  // A thermal study has no displacement: nothing to deform or animate.
  const thermal = summary?.type === "thermal";
  const still = off || thermal;
  return (
    <>
      <Group title="Post View">
        <RibbonButton icon="simContour" label="Results" title="Results" active={view === "results"} disabled={off} onClick={simulation.showResults} />
        <Stack rows={2}>
          <select aria-label="Result" title={t("Set Result")} disabled={off} value={field} onChange={(event) => simulation.setField(event.target.value as typeof field)} className={`${SELECT} w-56 disabled:opacity-40`}>
            {(thermal ? THERMAL_FIELDS : modes ? SHAPE_FIELDS : summary?.type === "thermalStructural" ? COUPLED_FIELDS : summary?.type === "linearStatics" && summary.contact ? [...FIELDS, ...CONTACT_FIELDS] : FIELDS).map(([value, label]) => (
              <option key={value} value={value}>
                {t(label)}
              </option>
            ))}
          </select>
          <select aria-label="Contour" title={t("Contour")} disabled={off} value={contour} onChange={(event) => simulation.setDisplay({ contour: event.target.value as typeof contour })} className={`${SELECT} w-56 disabled:opacity-40`}>
            <option value="smooth">{t("Smooth")}</option>
            <option value="banded">{t("Banded")}</option>
          </select>
        </Stack>
      </Group>
      {modes && (
        <Group title="Mode">
          <Stack rows={2}>
            <select aria-label="Mode" title={t("The mode shown")} disabled={modes.length === 0} value={mode} onChange={(event) => simulation.setMode(Number(event.target.value))} className={`${SELECT} w-auto min-w-40 disabled:opacity-40`}>
              {modes.map((each) => (
                <option key={each.mode} value={each.mode}>
                  {modeLabel(each)}
                </option>
              ))}
            </select>
            <span className="flex gap-1">
              <RibbonButton small icon="stepBack" label="Previous Mode" title="Previous Mode" disabled={mode <= 1} onClick={simulation.previousMode} />
              <RibbonButton small icon="stepForward" label="Next Mode" title="Next Mode" disabled={mode >= modes.length} onClick={simulation.nextMode} />
            </span>
          </Stack>
        </Group>
      )}
      {/* A thermal study has no displacement: its Deformation group is absent, which leaves the other groups their labels. */}
      {!thermal && (
      <Group title="Deformation">
        <RibbonButton icon="simDeformed" label="Deformation" title="Deformation" active={deform && !thermal} disabled={still} onClick={() => simulation.setDisplay({ deform: !deform })} />
        <Stack rows={2}>
          <select aria-label="Scale Type" title={t("Scale")} disabled={still} value={scale.type} onChange={(event) => simulation.setDisplay({ scale: event.target.value === "absolute" ? { type: "absolute", value: 1 } : { type: "percent", value: 5 } })} className={`${SELECT} w-32 disabled:opacity-40`}>
            <option value="percent">{t("% of Model")}</option>
            <option value="absolute">{t("Absolute")}</option>
          </select>
          <span className="flex items-center gap-1 text-xs">
            <span className="text-[var(--dim)]">{t("Scale")}</span>
            <input
              aria-label="Deformation Scale"
              type="number"
              min={0}
              step="any"
              disabled={still}
              value={scale.value}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (event.target.value !== "" && Number.isFinite(value) && value >= 0) simulation.setDisplay({ scale: { ...scale, value } });
              }}
              className={`${SELECT} w-16 disabled:opacity-40`}
            />
            <span className="text-[var(--dim)]">{scale.type === "percent" ? "%" : "×"}</span>
          </span>
        </Stack>
      </Group>
      )}
      <Group title="Display">
        <Stack>
          {!thermal && <RibbonButton small icon="shadedEdges" label="Undeformed" title="Show Undeformed Model" active={undeformed} disabled={still || !deform} onClick={() => simulation.setDisplay({ undeformed: !undeformed })} />}
          <RibbonButton small icon="simMesh" label="Show Mesh" title="Show Mesh" active={showMesh} disabled={off} onClick={() => simulation.setDisplay({ showMesh: !showMesh })} />
          <RibbonButton small icon="point" label="Max/Min" title="Max and Min markers" active={markers} disabled={off} onClick={() => simulation.setDisplay({ markers: !markers })} />
          <RibbonButton small icon="simContour" label="Iso Lines" title="Iso Lines" active={isolines} disabled={off} onClick={() => simulation.setDisplay({ isolines: !isolines })} />
        </Stack>
      </Group>
      {thermal && (
        <Group title="Vectors">
          <RibbonButton icon="simHeatFlux" label="Flux Vectors" title="Flux Vectors" active={vectors} onClick={() => simulation.setDisplay({ vectors: !vectors })} />
          <label className="flex items-center gap-1 text-xs">
            <span className="text-[var(--dim)]">{t("Density")}</span>
            <input
              aria-label="Vector Density"
              type="number"
              min={DENSITY_MIN}
              max={DENSITY_MAX}
              step={1}
              disabled={!vectors}
              value={density}
              onChange={(event) => {
                const value = Math.round(Number(event.target.value));
                if (event.target.value !== "" && value >= DENSITY_MIN && value <= DENSITY_MAX) simulation.setDisplay({ density: value });
              }}
              className={`${SELECT} w-14 disabled:opacity-40`}
            />
          </label>
        </Group>
      )}
      <Group title="Section">
        <RibbonButton icon="section" label="Section" title="Cutting Plane" active={section} disabled={off || !shown} onClick={() => simulation.setSection(!section)} />
        <Stack rows={2}>
          <span className="flex items-center gap-1">
            <select aria-label="Section Plane" title={t("Plane")} data-section={custom ? `${sectionSettings.origin!.map((k) => Math.round(k * 100) / 100 + 0).join(",")}|${sectionSettings.normal!.map((k) => Math.round(k * 1000) / 1000 + 0).join(",")}` : undefined} disabled={off || !section} value={sectionSettings.axis} onChange={(event) => simulation.setSection(true, { axis: event.target.value as typeof sectionSettings.axis })} className={`${SELECT} w-24 disabled:opacity-40`}>
              <option value="x">{t("YZ Plane")}</option>
              <option value="y">{t("XZ Plane")}</option>
              <option value="z">{t("XY Plane")}</option>
              <option value="custom">{t("User Defined")}</option>
            </select>
            <RibbonButton small icon="reverse" label="Reverse" title="Reverse Side" active={sectionSettings.reversed} disabled={off || !section} onClick={() => simulation.setSection(true, { reversed: !sectionSettings.reversed })} />
            {custom && (
              <>
                <RibbonButton small icon="snapOnFace" label="Face" title="Select Face" active={sectionPicking === "face"} disabled={off} onClick={() => simulation.pickForSection("face")} />
                <RibbonButton small icon="point" label="Point" title="Specify Point" active={sectionPicking === "point"} disabled={off} onClick={() => simulation.pickForSection("point")} />
                <RibbonButton small icon="datumPlane" label="Plane" title="Select Datum Plane or Planar Face" active={sectionPicking === "plane"} disabled={off} onClick={() => simulation.pickForSection("plane")} />
                <RibbonButton small icon="datumAxis" label="Edge" title="Select Edge or Datum Axis" active={sectionPicking === "edge"} disabled={off} onClick={() => simulation.pickForSection("edge")} />
              </>
            )}
          </span>
          {custom ? (
            <span className="flex items-center gap-1 text-xs">
              <span className="text-[var(--dim)]">{t("Vector")}</span>
              <select aria-label="Section Vector" title={t("Specify Vector")} disabled={off} value={sectionVector(sectionSettings.normal)} onChange={(event) => simulation.setSection(true, { normal: SECTION_VECTORS.find(([name]) => name === event.target.value)![1] })} className={`${SELECT} w-20 disabled:opacity-40`}>
                <option value="" hidden>
                  {t("Inferred")}
                </option>
                {SECTION_VECTORS.map(([name]) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </span>
          ) : (
            <span className="flex items-center gap-1 text-xs">
              <span className="text-[var(--dim)]">{t("Offset")}</span>
              <input
                aria-label="Section Offset"
                type="range"
                min={0}
                max={100}
                step={1}
                disabled={off || !section}
                value={sectionSettings.offset}
                onChange={(event) => simulation.setSection(true, { offset: Number(event.target.value) })}
                className="w-24 disabled:opacity-40"
              />
              <span className="w-9 text-right [font-family:var(--font-mono)]">{`${sectionSettings.offset}%`}</span>
            </span>
          )}
        </Stack>
      </Group>
      <Group title="Animation">
        <RibbonButton icon={animating ? "pause" : "play"} label="Animate" title="Animate" active={animating} disabled={still} onClick={simulation.toggleAnimation} />
        <Stack rows={2}>
          <RibbonButton small wrap icon="contourRange" label="Update Contour Range" text="Update Range" title="Update Contour Range at Each Animation Frame" active={updateRange} disabled={still} onClick={() => simulation.setDisplay({ updateRange: !updateRange })} />
        </Stack>
      </Group>
      <Group title="Export">
        <RibbonButton icon="rasterImage" label="Export Image" title="Export Image" disabled={off || !shown} onClick={simulation.exportResultsImage} />
        <RibbonButton icon="exportAnimation" label="Export Animation" title="Export Animation" active={panel === "resultsMovie"} disabled={still || !shown || movieProgress !== null || !videoEncoderAvailable()} onClick={() => app.openPanel("resultsMovie")} />
      </Group>
      <Group title="Tools">
        <RibbonButton icon="simProbe" label="Identify" title="Identify Results" active={identify} disabled={off} onClick={() => simulation.setDisplay({ identify: !identify })} />
      </Group>
      <Group title="Context">
        <RibbonButton icon="block" label="Return to Model" title="Return to Model" disabled={view !== "results"} onClick={simulation.returnToModel} />
      </Group>
    </>
  );
}

/** Zoom (F6), Pan and Zoom In/Out of Operation group: drag modes, and steps by the menu. */
function ZoomStack() {
  const viewMode = useApp("viewMode");
  const zoomItems: MenuItem[] = [
    { label: "Zoom In", icon: "zoomIn", action: () => app.zoomView("in") },
    { label: "Zoom Out", icon: "zoomOut", action: () => app.zoomView("out") },
    { label: "Zoom In/Out by Dragging", icon: "zoomIn", action: () => app.toggleViewMode("zoom", true) },
  ];
  return (
    // Icons only, as the eight standard views: with their names the View tab does not fit a 1440 pixel window.
    <div role="group" aria-label="Zoom and Pan" className="grid h-[64px] grid-flow-col grid-rows-3 place-content-center gap-0.5">
      <RibbonButton bare icon="zoomRectangle" label="Zoom" title="Zoom (F6)" active={viewMode === "zoomRectangle"} onClick={() => app.toggleViewMode("zoomRectangle")} />
      <RibbonButton bare icon="pan" label="Pan" title="Pan" active={viewMode === "pan"} onClick={() => app.toggleViewMode("pan")} />
      <RibbonButton bare icon="zoomIn" label="Zoom In/Out" title="Zoom In/Out" active={viewMode === "zoom"} onClick={(event) => openMenu(event, zoomItems)} />
    </div>
  );
}

const VIEW_SHORTCUTS: Partial<Record<(typeof STANDARD_VIEWS)[number]["view"], string>> = { trimetric: "Home", isometric: "End", top: "Ctrl+Alt+T", front: "Ctrl+Alt+F", right: "Ctrl+Alt+R", left: "Ctrl+Alt+L" };

/** Orient View to a saved view, Save View As and Replace View, and the views of the part to delete. */
function namedViewItems(): MenuItem[] {
  const views = app.namedViews();
  return [
    heading("Standard Views"),
    ...STANDARD_VIEWS.map(({ view, label }): MenuItem => ({ label, icon: view, shortcut: VIEW_SHORTCUTS[view], action: () => app.setView(view) })),
    ...(views.length > 0 ? [heading("Views of the Part"), ...views.map((view): MenuItem => ({ label: view.name, icon: "namedView", action: () => app.applyNamedView(view.name) }))] : []),
    { label: "Save View As…", icon: "save", action: () => app.openSaveView(true) },
    ...(views.length > 0 ? [heading("Replace View"), ...views.map((view): MenuItem => ({ label: `Replace ${view.name}`, icon: "namedView", action: () => void app.saveNamedView(view.name) })), heading("Delete View"), ...views.map((view): MenuItem => ({ label: `Delete ${view.name}`, icon: "delete", action: () => app.deleteNamedView(view.name) }))] : []),
  ];
}

/**
 * Window group of the View tab: New Window, Window Layout and Reset Layout (whose place in the
 * The ribbon is not verified), Switch Window, and the view layouts of the active window.
 */
/** Movie group of the Render tab; without WebCodecs every command is shown unavailable. */
function MovieGroup() {
  const recording = useApp("recording");
  const panel = useApp("panel");
  const animations = useApp("document")?.animations ?? [];
  const available = videoEncoderAvailable();
  const why = available ? "" : " (unavailable: this browser has no video encoder)";
  return (
    <Group title="Movie">
      <RibbonButton icon="turntable" label="Turntable" title={`Turntable: a WebM movie of the view turning a whole turn, rendered frame by frame${why}`} active={panel === "turntable"} disabled={!available || recording !== "off"} onClick={() => app.openPanel("turntable")} />
      <Stack>
        <RibbonButton small icon="record" label="Record" title={`Record: a WebM movie of the graphics window as you work${why}`} active={recording !== "off" || panel === "recordMovie"} disabled={!available || recording !== "off"} onClick={() => app.openPanel("recordMovie")} />
        <RibbonButton small icon="pauseRecording" label={recording === "paused" ? "Resume Recording" : "Pause Recording"} title="Pause Recording" active={recording === "paused"} disabled={recording === "off"} onClick={app.pauseRecording} />
        <RibbonButton small icon="stopRecording" label="Stop Recording" title="Stop Recording" disabled={recording === "off"} onClick={() => void app.stopRecording()} />
      </Stack>
      <RibbonButton icon="animation" label="Animation Movie" title={`Animation Movie: a WebM movie of an animation saved with the part, each frame rendered off screen as it plays${animations.length === 0 ? " (save an animation first, Tools > Animation)" : why}`} active={panel === "animationMovie"} disabled={!available || recording !== "off" || animations.length === 0} onClick={() => app.openPanel("animationMovie")} />
    </Group>
  );
}

/** Float Tab, Float Tabbed Group, Float All and Dock to Main for the active window: the desktop only. */
function FloatButtons() {
  const layout = useApp("windowLayout");
  const active = layout.active;
  const group = active === null ? undefined : groupOfWindow(layout, active);
  const frame = active === null ? null : frameOfWindow(layout, active);
  return (
    <>
      <Stack>
        <RibbonButton small icon="newWindow" label="Float Tab" title="Float Tab" disabled={active === null} onClick={() => active !== null && windows.floatTab(active)} />
        <RibbonButton small icon="tileVertical" label="Float Tabbed Group" title="Float Tabbed Group" disabled={!group} onClick={() => group && windows.floatGroup(group.id)} />
      </Stack>
      <Stack>
        <RibbonButton small icon="windowTabs" label="Float All" title="Float All" disabled={!layout.root} onClick={windows.floatAll} />
        <RibbonButton small icon="windowTabs" label="Dock to Main" title="Dock to Main" disabled={frame === null} onClick={() => frame !== null && windows.dockToMain(frame)} />
      </Stack>
    </>
  );
}

function WindowGroup() {
  const assistantOpen = useAssistantLayout().open;
  const layout = useApp("windowLayout");
  const doc = useApp("doc");
  const viewLayouts = useApp("viewLayouts");
  const current = layout.active === null ? undefined : viewLayouts[layout.active];
  const split = splits(current);
  const saved = useApp("savedLayouts");
  const layoutItems: MenuItem[] = [
    heading("New Layout"),
    ...(Object.keys(LAYOUTS) as LayoutName[]).map((name): MenuItem => ({ label: LAYOUTS[name].label, icon: "tileVertical", disabled: (current?.name ?? "L1") === name, action: () => windows.newViewLayout(name) })),
    ...(saved.length > 0 ? [heading("Open Layout"), ...saved.map((layout): MenuItem => ({ label: `Open ${layout.name}`, icon: "tileVertical", action: () => windows.openLayout(layout.name) }))] : []),
    { label: current?.title ? `Save Layout ${current.title}` : "Save Layout", icon: "save", disabled: !current?.title, action: () => void (current?.title && windows.saveLayout(current.title)) },
    { label: "Save Layout As…", icon: "save", action: () => windows.openSaveLayout(true) },
    ...(saved.length > 0 ? [heading("Delete Layout"), ...saved.map((layout): MenuItem => ({ label: `Delete ${layout.name}`, icon: "delete", action: () => void windows.deleteLayout(layout.name) }))] : []),
  ];
  const viewItems: MenuItem[] = [
    { label: "Fit All Views", icon: "fit", action: windows.fitAllViews },
    { label: "Replace View…", icon: "namedView", action: () => windows.openReplaceView(true) },
  ];
  return (
    <Group title="Window">
      <Stack>
        <RibbonButton small icon="newWindow" label="New Window" title="New Window" disabled={doc === null} onClick={windows.newWindow} />
        <RibbonButton small menu icon="tileVertical" label="Window Layout" title="Window Layout" active={layout.preset !== "1"} disabled={layout.windows.length < 2} onClick={(event) => openMenu(event, windows.windowLayoutItems())} />
        <RibbonButton small icon="windowTabs" label="Reset Layout" title="Reset Layout" disabled={layout.windows.length < 2} onClick={windows.resetLayout} />
      </Stack>
      {canFloat() && <FloatButtons />}
      {assistantAvailable && <RibbonButton icon="assistant" label="Assistant" title="Assistant" active={assistantOpen} onClick={toggleAssistant} />}
      <Stack>
        <RibbonButton bare menu icon="switchWindow" label="Switch Window" title="Switch Window (Ctrl+Tab)" disabled={layout.windows.length < 2} onClick={(event) => openMenu(event, windows.switchWindowItems())} />
        <RibbonButton bare menu icon="tileVertical" label="Layout" title="Layout" active={split} disabled={doc === null} onClick={(event) => openMenu(event, layoutItems)} />
        <RibbonButton bare menu icon="fit" label="Fit All Views" title="Fit All Views" onClick={(event) => openMenu(event, viewItems)} />
      </Stack>
    </Group>
  );
}

/** The tabs the Simulation application shows: its own Home and Results, and those that change no model. */
function JournalGroup() {
  const { recording, open } = journal.useJournal();
  const { customize } = macros.useMacros();
  return (
    <Group title="Journal">
      <RibbonButton icon="record" label="Record" title="Record" active={recording} disabled={recording} onClick={journal.toggleRecord} />
      <Stack>
        <RibbonButton small icon="stopRecording" label="Stop Recording" disabled={!recording} onClick={journal.toggleRecord} />
        <RibbonButton small icon="rename" label="Edit" title="Edit" active={open} onClick={journal.openEditor} />
        <RibbonButton small icon="gear" label="Customize" title="Customize" active={customize} onClick={macros.openCustomize} />
      </Stack>
    </Group>
  );
}

/** The groups of macro buttons the user placed on this tab, after its own. */
function MacroGroups({ tab }: { tab: AppTab }) {
  const { buttons, running } = macros.useMacros();
  return (
    <>
      {ribbonGroups(buttons, tab).map(({ group, buttons: placed }) => (
        <Group key={group} title={group}>
          {placed.map((button) => <RibbonButton key={button.id} icon={button.icon} label={button.name} title={button.name} disabled={running} onClick={() => void macros.clickMacro(button)} />)}
        </Group>
      ))}
    </>
  );
}

const SIMULATION_TABS: ReadonlySet<AppTab> = new Set<AppTab>(["file", "simulation", "simResults", "analysis", "view", "tools", "application"]);

export const TABS: [AppTab, string][] = [["file", "File"], ["simulation", "Home"], ["simResults", "Results"], ["home", "Home"], ["sheetMetal", "Sheet Metal"], ["assemblies", "Assemblies"], ["pmi", "PMI"], ["curve", "Curve"], ["surface", "Surface"], ["analysis", "Analysis"], ["view", "View"], ["render", "Render"], ["tools", "Tools"], ["application", "Application"]];

const COLLAPSED_KEY = "monge3d.ribbonCollapsed";

function rememberedCollapse(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

/** Minimize Ribbon, by a double-click on a tab name; the choice stays in this browser. */
function toggleCollapsed(): void {
  const collapsed = !store.get().ribbonCollapsed;
  store.set({ ribbonCollapsed: collapsed, ribbonPeek: false });
  try {
    localStorage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch {
    // Without storage the choice lasts as long as the page.
  }
}

const finderFocused = () => document.activeElement?.getAttribute("aria-label") === "Command Search";

/** The ribbon: the Modeling commands by tab, replaced by the sketch commands while a sketch is edited; under it, the Top Border Bar. */
export function Ribbon() {
  const sketch = useApp("sketch");
  const chosen = useApp("tab");
  const assemblies = useApp("assemblies");
  const pmiOn = useApp("pmiApplication");
  const sheetMetalOn = useApp("sheetMetalApplication");
  const simulationOn = useApp("simulationApplication");
  const collapsed = useApp("ribbonCollapsed");
  const peek = useApp("ribbonPeek");
  const menu = useApp("menu");
  const none = useApp("doc") === null;
  const drafting = Boolean((useApp("document") as Partial<PartDocumentState> | null)?.drawing);
  const tab = drafting && MODELING_TABS.has(chosen) ? "home" : chosen;
  const inside = useRef(false);
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    if (rememberedCollapse()) store.set({ ribbonCollapsed: true });
    void macros.loadMacros();
  }, []);
  // The flyout stays while a menu it opened is in use, and goes with it once the pointer is away.
  useEffect(() => {
    if (!menu && peek && !inside.current && !finderFocused()) store.set({ ribbonPeek: false });
  }, [menu, peek]);
  // A sketch has no tabs to bring the groups back: its ribbon is always shown.
  const folded = collapsed && !sketch;
  const flyout = folded && peek;
  return (
    <>
      {/* Above the menus of the graphics area (z-40): the Command Finder's results hang over the menu a found command opens in. */}
      <div
        data-ribbon
        className="relative z-[45] w-full max-w-[100vw] shrink-0 font-[family-name:var(--font-ui)]"
        onMouseEnter={() => (inside.current = true)}
        onMouseLeave={() => {
          inside.current = false;
          if (store.get().ribbonPeek && !store.get().menu && !finderFocused()) store.set({ ribbonPeek: false });
        }}
      >
        {!sketch && (
        <nav role="tablist" aria-label="Ribbon tabs" className="flex shrink-0 items-center gap-0.5 border-b border-[var(--hairline)] bg-[var(--dialog-footer)] px-2 pt-0.5 text-xs">
          <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
            {TABS.filter(([value]) => (none ? value === "file" : simulationOn && !drafting ? SIMULATION_TABS.has(value) : value === "simulation" || value === "simResults" ? false : drafting ? !MODELING_TABS.has(value) || value === "home" : (value !== "assemblies" || assemblies) && (value !== "pmi" || pmiOn) && (value !== "sheetMetal" || sheetMetalOn))).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={tab === value || none}
                  aria-label={label}
                  title={t(folded ? "{tab}: double-click to keep the ribbon shown" : "{tab}: double-click to minimize the ribbon", { tab: t(label) })}
                  onClick={() => (app.setTab(value), folded && store.set({ ribbonPeek: true }))}
                  onMouseEnter={() => folded && (app.setTab(value), store.set({ ribbonPeek: true }))}
                  onDoubleClick={toggleCollapsed}
                  className={`relative shrink-0 rounded-t-[var(--radius-button)] px-3 py-0.5 ${(tab === value || none) && (!folded || peek) ? "font-medium text-[var(--text)] after:absolute after:inset-x-2.5 after:bottom-0 after:h-0.5 after:rounded-[var(--radius-field)] after:bg-[var(--copper)]" : "text-[var(--dim)] hover:text-[var(--text)]"}`}
                >
                  {t(label)}
                </button>
              ))}
          </div>
            <CommandFinder />
            <button
                type="button"
                aria-label={folded ? "Expand Ribbon" : "Minimize Ribbon"}
                aria-pressed={folded}
                title={folded ? t("Expand Ribbon") : t("Minimize Ribbon")}
                onClick={toggleCollapsed}
                className="mb-0.5 ml-1 flex h-4 w-5 items-center justify-center rounded-[var(--radius-button)] text-[var(--dim)] hover:bg-[var(--chip)]"
              >
                <Icon name={folded ? "chevronDown" : "chevronUp"} size={12} />
              </button>
          </nav>
        )}
        {/* Each tab has its own groups and shares none; what every tab needs is on the Top Border Bar. */}
        {(!folded || flyout) && (
          <header
            ref={bar}
            aria-label="Ribbon"
            data-flyout={flyout || undefined}
            onClick={(event) => {
              const pressed = (event.target as HTMLElement).closest("button");
              if (flyout && pressed && !pressed.getAttribute("aria-haspopup")) store.set({ ribbonPeek: false });
            }}
            className={`flex w-full max-w-[100vw] shrink-0 overflow-x-clip border-b border-[var(--hairline)] bg-[var(--dialog)] text-[var(--text)] ${flyout ? "absolute inset-x-0 top-full shadow-[var(--dialog-shadow)]" : "relative"}`}
          >
            {sketch ? (
              <>
                <SketchRibbon />
                {!app.sketchSurface() && <ViewGroup />}
              </>
            ) : (
              <>
                <ModelRibbon />
                {!none && <MacroGroups tab={tab} />}
              </>
            )}
            <RibbonOverflow header={bar} />
          </header>
        )}
      </div>
      <TopBorderBar />
    </>
  );
}
