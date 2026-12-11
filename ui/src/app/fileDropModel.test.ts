// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { carriesFiles, dropKind, dropLabel, planDrop } from "./fileDropModel";

describe("the routing of dropped files", () => {
  it("reads the kind from the extension in any case", () => {
    expect(["a.MPRT", "b.StP", "c.step", "d.STL", "e.PNG", "f.jpeg", "g.txt", "h", "i.IGS", "j.iges"].map(dropKind)).toEqual(["part", "step", "step", "stl", "image", "image", "unknown", "unknown", "step", "step"]);
  });
  it("opens each file on the graphics window, in the order dropped", () => {
    const plan = planDrop(["a.mprt", "b.step", "c.stl"], "open", false);
    expect(plan.steps).toEqual([{ index: 0, kind: "part" }, { index: 1, kind: "step" }, { index: 2, kind: "stl" }]);
    expect(plan.notes).toEqual([]);
  });
  it("names an unknown extension and an image, and still takes the others", () => {
    const plan = planDrop(["x.abc", "p.png", "a.mprt", "n"], "open", false);
    expect(plan.steps).toEqual([{ index: 2, kind: "part" }]);
    expect(plan.notes).toEqual(["x.abc cannot be opened: files .abc are not read", "p.png is an image: images cannot be opened yet", "n cannot be opened: files without an extension are not read"]);
  });
  it("imports one STL file at a time, since each waits for its dialog", () => {
    const plan = planDrop(["a.stl", "b.stl"], "open", false);
    expect(plan.steps).toEqual([{ index: 0, kind: "stl" }]);
    expect(plan.notes).toHaveLength(1);
  });
  it("adds only part files as components on the navigator", () => {
    const plan = planDrop(["a.mprt", "b.step", "c.mprt"], "components", false);
    expect(plan.steps).toEqual([{ index: 0, kind: "component" }, { index: 2, kind: "component" }]);
    expect(plan.notes).toEqual(["b.step is not a part file: only a Monge3D part can be added as a component"]);
  });
  it("is refused while a sketch is open", () => {
    expect(planDrop(["a.mprt"], "open", true)).toEqual({ refused: "Finish or exit the sketch before opening a file", steps: [], notes: [] });
    expect(planDrop(["a.mprt"], "components", true).refused).toBe("Finish or exit the sketch before adding a component");
  });
  it("reacts only to drags that carry files", () => {
    expect(carriesFiles(["Files"])).toBe(true);
    expect(carriesFiles(["application/x-monge3d-tab", "text/plain"])).toBe(false);
    expect(dropLabel("open")).toBe("Open");
    expect(dropLabel("components")).toBe("Add Component");
  });
});
