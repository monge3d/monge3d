// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DrawingView, Vec2 } from "../../engine/types";
import { boundaryPoints, viewToSheet } from "./break";
import type { BreakOutCommand, ViewBreakCommand } from "./commands";

const PRESELECTED = "#3b82f6";
const at3 = (value: number): string => value.toFixed(3);

/** What the Break-Out Section and View Break commands show while they wait: the boundary drawn so far, the depth point, the break lines. */
export function BreakPreview({
  command,
  views,
  boundsOf,
  cursor,
  depthHover,
  height,
  thin,
}: {
  command: BreakOutCommand | ViewBreakCommand;
  views: DrawingView[];
  boundsOf(view: number): { min: Vec2; max: Vec2 } | undefined;
  cursor: Vec2 | null;
  depthHover: { at: Vec2 } | null;
  height: number;
  thin: number;
}) {
  const view = views.find((one) => one.id === command.view);
  if (!view) return null;
  const y = (value: number) => height - value;
  const path = (points: Vec2[], closed: boolean) => points.map((p, k) => `${k === 0 ? "M" : "L"}${at3(p[0])} ${at3(y(p[1]))}`).join(" ") + (closed ? " Z" : "");
  if (command.kind === "breakOut") {
    const corners = command.points.map((p) => viewToSheet(view.frame, p));
    const drawn = command.closed ? boundaryPoints(command.points, command.spline).map((p) => viewToSheet(view.frame, p)) : [...corners, ...(cursor ? [cursor] : [])];
    const depth = command.depthAt ?? depthHover?.at ?? null;
    return (
      <g data-breakout-preview pointerEvents="none" fill="none" stroke={PRESELECTED} strokeWidth={thin}>
        {drawn.length > 1 && <path d={path(drawn, command.closed)} />}
        {corners.map((p, k) => (
          <circle key={k} cx={at3(p[0])} cy={at3(y(p[1]))} r={0.8} fill={PRESELECTED} stroke="none" />
        ))}
        {depth && <rect data-breakout-depth-mark x={at3(depth[0] - 1.5)} y={at3(y(depth[1]) - 1.5)} width={3} height={3} />}
      </g>
    );
  }
  const bounds = boundsOf(view.id);
  if (!bounds) return null;
  const axis = command.direction === "horizontal" ? 0 : 1;
  const line = (coordinate: number, key: string) => {
    const from: Vec2 = axis === 0 ? [coordinate, bounds.min[1] - 3] : [bounds.min[0] - 3, coordinate];
    const to: Vec2 = axis === 0 ? [coordinate, bounds.max[1] + 3] : [bounds.max[0] + 3, coordinate];
    return <path key={key} d={path([from, to], false)} strokeDasharray="3 1.5" />;
  };
  return (
    <g data-break-preview pointerEvents="none" fill="none" stroke={PRESELECTED} strokeWidth={thin * 2}>
      {command.first && line(viewToSheet(view.frame, command.first)[axis], "first")}
      {cursor && line(cursor[axis], "cursor")}
    </g>
  );
}
