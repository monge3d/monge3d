// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as app from "../app/controller";
import { useApp } from "../app/store";
import type { GraphicsInterface } from "../desktop";
import { Block, Check, Choice, Field } from "./Dialog";
import { t } from "../i18n/i18n";

const INTERFACES: [GraphicsInterface, string][] = [["gl", "OpenGL"], ["d3d11", "Direct3D 11"]];

/** The card the window draws with, the adapters the desktop shell found when more than one, and the high-performance choice. */
export function GraphicsCardBlock() {
  const preferences = useApp("preferences");
  const graphicsCard = useApp("graphicsCard");
  const cards = useApp("graphicsCards");
  const graphicsInterface = useApp("graphicsInterface");
  return (
    <Block title="Graphics Card">
      <p className="px-1.5 text-xs" data-testid="graphics-card">
        {graphicsCard ?? t("Not named by the browser")}
      </p>
      {cards.length > 1 && (
        <ul className="px-1.5 text-xs" aria-label="Graphics Adapters" data-testid="graphics-adapters">
          {cards.map((card, index) => (
            <li key={index} data-active={card.active}>
              {card.active ? `${card.name} (Active)` : card.name}
            </li>
          ))}
        </ul>
      )}
      <Check label="High-Performance Graphics Card" checked={preferences.highPerformanceGpu} onChange={(highPerformanceGpu) => app.setPreferences({ highPerformanceGpu })} />
      {graphicsInterface && (
        <Field label="Graphics Interface">
          <Choice label="Graphics Interface" value={graphicsInterface} options={INTERFACES} onChange={app.setGraphicsInterface} />
        </Field>
      )}
    </Block>
  );
}
