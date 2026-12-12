// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef } from "react";

import { setDialogShortcuts } from "./app/childDocument";
import * as app from "./app/controller";
import { useApp } from "./app/store";
import { ResourceBarDock } from "./panels/ResourceBarDock";
import { HelpPanel } from "./panels/HelpPanel";
import { AssistantPanel } from "./panels/Assistant";
import { JournalEditor } from "./panels/JournalEditor";
import { CustomizeDialog, MacroDialog } from "./panels/Macros";
import { startSpaceMouse } from "./app/spacemouse";
import { AssemblyDialogs, Navigators } from "./panels/Assembly";
import { ChooseFamilyMember } from "./panels/PartFamilies";
import { EditReusableComponent, InsertFastener } from "./panels/ReuseLibrary";
import { SetsDialogs } from "./panels/Arrangements";
import { ExplosionDialogs } from "./panels/Explosions";
import { CurvatureDialogs } from "./panels/Curvature";
import { PmiDialogs } from "./panels/Pmi";
import { ResultsLegend, SimulationOverlays, TabularData } from "./panels/Simulation";
import { CommandDialogs } from "./panels/CommandDialog";
import { MeasureDialog, MeasureLabel, Panels } from "./panels/Panels";
import { KeptMeasurementLabels } from "./panels/KeptMeasurements";
import { NewDialog } from "./panels/NewDialog";
import { AboutDialog } from "./panels/AboutDialog";
import { Alert, BackgroundDialog, Confirm, ConsultationBand, ContextMenu, PreferencesDialog, QuickPick, RadialMenu, ReplaceViewDialog, SaveLayoutDialog, SaveViewDialog, SectionDialog, ShortcutToolbar } from "./panels/Popups";
import { PartFileDialogs } from "./panels/PartFileDialogs";
import { LoadOptionsDialog } from "./panels/LoadOptionsDialog";
import { Ribbon } from "./panels/Ribbon";
import { AnimateDimensionDialog, SketchParametersDialog, FinderDialog, RelationsDialog, SketchToolDialog } from "./panels/SketchDialogs";
import { SketchOverlay } from "./panels/SketchOverlay";
import { SnapPointBar } from "./panels/SnapPointBar";
import { BusyIndicator, StatusBar } from "./panels/StatusBar";
import { ViewTriad } from "./panels/ViewTriad";
import { ConstraintSymbols } from "./panels/ConstraintSymbols";
import { FileDrop } from "./panels/FileDrop";
import { GraphicsWindows } from "./viewport/Windows";
import { DrawingDialogs } from "./drawing/DrawingPanels";
import { startupDone } from "./splash/startup";
import { listenForLaunchedFiles } from "./app/fileDrop";
import { guardQuitting } from "./app/saveParts";
import { serveWindowTools } from "./llm/window";

export function App() {
  const started = useRef(false);
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      app.loadPreferences();
      startSpaceMouse();
      void app.start().finally(() => {
        startupDone();
        listenForLaunchedFiles();
        guardQuitting();
        serveWindowTools();
      });
    }
    // Nothing fails in silence: what no action caught is shown.
    const onRejection = (event: PromiseRejectionEvent) => app.reportFailure(event.reason);
    const onError = (event: ErrorEvent) => app.reportFailure(event.error ?? event.message);
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("error", onError);
    const onKey = (event: KeyboardEvent) => {
      if (app.key(event)) event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    setDialogShortcuts(app.key);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("error", onError);
    };
  }, []);

  const side = useApp("preferences").resourceBarSide;
  return (
    <div className="flex h-full w-full max-w-[100vw] select-none flex-col overflow-x-clip bg-[var(--chrome)] font-[family-name:var(--font-ui)] text-[var(--text)]" onContextMenu={(event) => event.preventDefault()}>
      <div data-busy-blocks className="contents">
        <Ribbon />
      </div>
      <div className={`flex min-h-0 flex-1 ${side === "right" ? "flex-row-reverse" : ""}`}>
        <div data-busy-blocks className="contents">
          <ResourceBarDock>
            <Navigators />
          </ResourceBarDock>
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
        <main className="relative min-h-0 min-w-0 flex-1">
          <GraphicsWindows
            overlay={
              <>
                <SketchOverlay />
                <ConsultationBand />
                <ViewTriad />
                <ResultsLegend />
                <div data-busy-blocks className="contents">
                  <ShortcutToolbar />
                  <RadialMenu />
                </div>
                <ConstraintSymbols />
                <KeptMeasurementLabels />
                <MeasureLabel />
                <QuickPick />
                <SnapPointBar />
              </>
            }
            annotations={
              <>
                <SketchOverlay />
                <ConstraintSymbols />
                <KeptMeasurementLabels />
                <MeasureLabel />
              </>
            }
          />
          <BusyIndicator />
          <CommandDialogs />
          <AssemblyDialogs />
          <ChooseFamilyMember />
          <InsertFastener />
          <EditReusableComponent />
          <DrawingDialogs />
          <SetsDialogs />
          <ExplosionDialogs />
          <CurvatureDialogs />
          <PmiDialogs />
          <SimulationOverlays />
          <MeasureDialog />
          <Panels />
          <JournalEditor />
          <CustomizeDialog />
          <MacroDialog />
          <NewDialog />
          <AboutDialog />
          <SketchToolDialog />
          <RelationsDialog />
          <FinderDialog />
          <AnimateDimensionDialog />
          <SketchParametersDialog />
          <PreferencesDialog />
          <BackgroundDialog />
          <SaveViewDialog />
          <SaveLayoutDialog />
          <ReplaceViewDialog />
          <SectionDialog />
          <div data-busy-blocks className="contents">
            <ContextMenu />
          </div>
          <PartFileDialogs />
          <LoadOptionsDialog />
          <Confirm />
          <Alert />
          <FileDrop />
        </main>
        <TabularData />
        </div>
        <AssistantPanel />
        <HelpPanel />
      </div>
      <StatusBar />
    </div>
  );
}
