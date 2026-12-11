// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DrawingView } from "../engine/types";
import { Block, Choice, CloseButton, Dialog, Field, Problem, SelectionStep } from "../panels/Dialog";
import { closeCommand } from "./drawing";
import type { AlignMethod } from "./sheet";
import { setAlignment, type ViewAlignCommand } from "./viewArrange";

const METHODS: [AlignMethod, string][] = [
  ["horizontal", "Horizontal"],
  ["vertical", "Vertical"],
  ["perpendicular", "Perpendicular to Line"],
  ["overlay", "Overlay"],
];

const ALIGNMENTS: [ViewAlignCommand["alignment"], string][] = [
  ["toView", "To View"],
  ["pointToPoint", "Point to Point"],
];

export function ViewAlignDialog({ command, views }: { command: ViewAlignCommand; views: readonly DrawingView[] }) {
  const names = command.views.map((id) => views.find((view) => view.id === id)?.name).filter((name) => name !== undefined);
  const pointToPoint = command.alignment === "pointToPoint";
  return (
    <Dialog title="View Alignment" onClose={closeCommand} footer={<CloseButton onClose={closeCommand} />}>
      <Block title="Placement">
        <Field label="Method">
          <Choice label="Method" value={command.method} options={METHODS} onChange={(method) => setAlignment({ method })} />
        </Field>
        <Field label="Alignment">
          <Choice label="Alignment" value={command.alignment} options={ALIGNMENTS} onChange={(alignment) => setAlignment({ alignment })} />
        </Field>
      </Block>
      <Block title="Views to Align">
        <SelectionStep label={names.length > 0 ? `Select Views (${names.join(", ")})` : "Select Views"} done={command.views.length > 0} active={command.step === "views"} onActivate={() => setAlignment({ step: "views" })} />
      </Block>
      {command.method === "perpendicular" && (
        <Block title="Line">
          <SelectionStep label="Select Line" done={command.line !== null} active={command.step === "line"} onActivate={() => setAlignment({ step: "line" })} />
        </Block>
      )}
      <Block title={pointToPoint ? "Points" : "Stationary View"}>
        <SelectionStep label={pointToPoint ? "Stationary Point" : "Select Stationary View"} done={command.stationary !== null} active={command.step === "stationary"} onActivate={() => setAlignment({ step: "stationary" })} />
        {pointToPoint && <SelectionStep label="Point to Align" done={false} active={command.step === "moving"} onActivate={() => undefined} />}
      </Block>
      {command.error && <Problem text={command.error} />}
    </Dialog>
  );
}
