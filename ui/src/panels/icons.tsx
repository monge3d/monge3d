// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from "react";

// Original line icons on a 24 x 24 grid.

/** The cube of the view icons, drawn faint, with the face the view looks at filled and outlined. */
function cubeFace(face: string): ReactNode {
  return (
    <>
      <path d="M12 3 4 7.5v9L12 21l8-4.5v-9zM12 12 4 7.5M12 12l8-4.5M12 12v9M12 3v9M4 16.5 12 12l8 4.5" strokeWidth={1} strokeOpacity={0.5} />
      <path d={face} fill="currentColor" fillOpacity={0.55} strokeWidth={1.6} />
    </>
  );
}
const PATHS = {
  search: (
    <>
      <circle cx="10.500" cy="10.500" r="6.500" />
      <path d="M15.300 15.300 21 21" />
    </>
  ),
  simulation: <path d="M3 18h18M5 18V9l7-4 7 4v9M8 14l3-3 2 2 3-4" />,
  simMesh: <path d="M3 5h18v14H3zM3 5l9 7 9-7M3 19l9-7 9 7M12 5v14" />,
  simGluing: <path d="M3 4h8v16H3zM13 4h8v16h-8zM11 8h2M11 12h2M11 16h2" />,
  simContact: <path d="M3 4h8v16H3zM13 4h8v16h-8zM15 9l-2 3 2 3M9 9l2 3-2 3" />,
  simFixed: <path d="M12 4l-6 9h12zM4 16h16M6 16l-2 4M10 16l-2 4M14 16l-2 4M18 16l-2 4" />,
  simPinned: (
    <>
      <circle cx="12" cy="9" r="4" />
      <path d="M12 13v3M5 16h14M7 16l-2 4M11 16l-2 4M15 16l-2 4M19 16l-2 4" />
    </>
  ),
  copy: <path d="M9 9h10v10H9zM5 15V5h10" />,
  simSimplySupported: <path d="M5 13h14M8 13l-3 5M12 13l-3 5M16 13l-3 5M20 13l-3 5M9 6h6v4H9z" />,
  simBearing: <path d="M12 5a7 7 0 1 0 .01 0M12 9a3 3 0 1 0 .01 0M3 12h4M5 10l2 2-2 2" />,
  simSymmetric: <path d="M12 3v2M12 8v2M12 13v2M12 18v3M4 7l5 5-5 5zM20 7l-5 5 5 5z" />,
  simUserDefined: <path d="M12 4l-6 9h12zM4 16h16M15 4h6M18 1v6" />,
  simEnforced: <path d="M4 18h16M7 18v-6h10v6M12 3v7M9 7l3 3 3-3" />,
  simForce: <path d="M12 2v14M7 11l5 5 5-5M4 20h16" />,
  simPressure: <path d="M6 3v10M18 3v10M12 3v10M4 10l2 3 2-3M10 10l2 3 2-3M16 10l2 3 2-3M3 19h18" />,
  simTorque: <path d="M5 12a7 7 0 1 0 2-5M4 4v4h4M12 12h.01" />,
  simGravity: <path d="M12 3v15M7 13l5 5 5-5M8 21h8" />,
  simTemperature: (
    <>
      <path d="M10 4a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0z" />
      <path d="M12 9v7" />
    </>
  ),
  simConvection: <path d="M4 20h16M6 16c2-2 0-4 2-6s0-4 2-6M11 16c2-2 0-4 2-6s0-4 2-6M16 16c2-2 0-4 2-6s0-4 2-6" />,
  simHeatFlux: <path d="M4 20h16M7 4v12M4 13l3 3 3-3M14 4c1.5 2-1.5 4 0 6s-1.5 4 0 6" />,
  simHeatGeneration: (
    <>
      <rect x="4" y="6" width="16" height="12" rx="1" />
      <path d="M12 8c2 2.5 2.5 4 1 6.5-1 1.5-3 1-3-1 0-1.5 1-2 2-5.5z" />
    </>
  ),
  simSolve: <path d="M7 4l12 8-12 8z" />,
  simContour: <path d="M3 19c3-6 6-6 9-3s6 0 9-6M3 13c3-5 6-5 9-2s6 0 9-5M3 7c3-3 6-3 9 0s6-1 9-3" />,
  simDeformed: <path d="M3 8h18M3 16h18M3 8v8M21 8v8M3 16c6-4 12 4 18 0" />,
  contourRange: <path d="M5 4h5v16H5zM5 9.5h5M5 14.5h5M17 4v16M14 7l3-3 3 3M14 17l3 3 3-3" />,
  simProbe: <path d="M4 20l6-6M10 14l3 3 7-11-11 7zM14 4h6v6" />,
  minimizeRibbon: <path d="M3 4h18v5H3zM7 15l5 4 5-4" />,
  interference: <path d="M3 3h11v11H3zM10 10h11v11H10zM10 10h4v4h-4z" />,
  clearance: <path d="M3 4h7v16H3zM14 4h7v16h-7zM10 12h4M11 10l-1 2 1 2M13 10l1 2-1 2" />,
  addComponent: <path d="M3 9l6-3 6 3v7l-6 3-6-3zM3 9l6 3 6-3M9 12v7M18 3v6M15 6h6" />,
  waveLink: <path d="M3 13h7v8H3zM14 3h7v8h-7zM10 17c4 0 4-10 4-10M12 9l2-2 2 2" />,
  mirrorAssembly: <path d="M12 2v20M3 9l5-2.5V17l-5-2.5zM21 9l-5-2.5V17l5-2.5z" />,
  makeUnique: <path d="M3 8l5-2.5L13 8v6l-5 2.5L3 14zM3 8l5 2.5L13 8M8 10.5v6M15 11l5-2.5 0 0M15 11v5l5 2.5V13.5z" />,
  patternComponent: <path d="M2 10l3-1.500 3 1.500v4l-3 1.500-3-1.500zM9 10l3-1.500 3 1.500v4l-3 1.500-3-1.500zM16 10l3-1.500 3 1.500v4l-3 1.500-3-1.500zM2 19h20" />,
  replaceComponent: <path d="M3 9l6-3 6 3v7l-6 3-6-3zM3 9l6 3 6-3M9 12v7M16 3.5a4 4 0 0 1 4.5 4M20.5 4.5v3h-3" />,
  spaceMove: <path d="M5 15c0-2 3-3.500 7-3.500s7 1.500 7 3.500v2c0 2-3 3.500-7 3.500s-7-1.500-7-3.500zM5 15c0 2 3 3.500 7 3.500s7-1.500 7-3.500M8 13c0-1.500 1.800-2.500 4-2.500s4 1 4 2.500M12 3v6M9 6l3-3 3 3" />,
  moveComponent: <path d="M4 10l5-2.500 5 2.500v6l-5 2.500-5-2.500zM4 10l5 2.500 5-2.500M9 12.500v6M15 4h6v6M21 4l-6 6" />,
  assembly: <path d="M2 14l4-2 4 2v5l-4 2-4-2zM14 14l4-2 4 2v5l-4 2-4-2zM8 5l4-2 4 2v5l-4 2-4-2z" />,
  new: <path d="M6 3h8l4 4v14H6zM14 3v4h4" />,
  drawing: <path d="M2 5h20v14H2zM4 7h16v10H4zM13 14h7M13 14v3" />,
  helix: <path d="M6 21c0-2 12-2 12-4.500S6 14 6 12s12-2 12-4.500S6 5 6 3" />,
  spline: (
    <>
      <path d="M3 17C7 3 11 21 15 10s5-4 6-6" />
      <circle cx="3" cy="17" r="1.200" />
      <circle cx="21" cy="4" r="1.200" />
    </>
  ),
  projectCurve: <path d="M4 5c4-3 8 3 14 0M12 6v6M9.500 10 12 12.500 14.500 10M3 19l4-5h14l-4 5zM7 17c3-1.500 6 1 9-.500" />,
  intersectionCurve: <path d="M3 8l9-4 9 4-9 4zM12 4v16M5 16l7 4 7-4" />,
  offsetCurve: <path d="M4 19V9a5 5 0 0 1 5-5h11M9 19v-8a2 2 0 0 1 2-2h9" />,
  compositeCurve: <path d="M3 18h6l3-12h4l5 8M9 18l.01 0M12 6l.01 0M16 6l.01 0" />,
  bridgeCurve: <path d="M2 18h5M17 6h5M7 18c6 0 4-12 10-12" />,
  sweep: <path d="M4 20c0-9 6-14 15-14M4 20l3 1.500M4 20l-1.500-3M17 3.500v5M21.500 6h-5M19 4l-2 4.500 4.500-.500z" />,
  tube: (
    <>
      <path d="M4 19C4 9 9 5 19 5M8 21C8 12 11 9 21 9" />
      <ellipse cx="6" cy="20" rx="2.200" ry="1.200" />
      <ellipse cx="20" cy="7" rx="1.200" ry="2.200" />
    </>
  ),
  wcs: <path d="M5 19V5M5 19h14M5 19l8-7M3 7l2-2 2 2M17 17l2 2-2 2M10.500 12H13v2.500" />,
  repeat: <path d="M5 12a7 7 0 0 1 12-5l2 2M19 4v5h-5M19 12a7 7 0 0 1-12 5l-2-2M5 20v-5h5" />,
  animation: <path d="M3 5h18v14H3zM3 9h18M7 5v4M12 5v4M17 5v4M10 12.500v4l3.500-2z" />,
  play: <path d="M7 5v14l11-7z" />,
  pause: <path d="M8 5v14M16 5v14" />,
  stepForward: <path d="M6 5v14l9-7zM18 5v14" />,
  stepBack: <path d="M18 5v14l-9-7zM6 5v14" />,
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.700.400-1 .900-1 1.700M12 17v.01" />
    </>
  ),
  open: <path d="M3 7h6l2 2h10v10H3zM3 11h18" />,
  save: <path d="M4 4h13l3 3v13H4zM8 4v6h8V4M8 20v-6h8v6" />,
  export: <path d="M12 3v12M8 11l4 4 4-4M4 17v4h16v-4" />,
  undo: <path d="M9 7 4 12l5 5M4 12h10a5 5 0 0 1 0 10h-2" />,
  redo: <path d="m15 7 5 5-5 5M20 12H10a5 5 0 0 0 0 10h2" />,
  sketch: <path d="M4 20 6 14 16 4l4 4-10 10zM14 6l4 4M3 21h18" />,
  extrude: <path d="M4 16l8 4 8-4-8-4zM4 16V9l8-4 8 4v7M12 5v7M12 20v-8" />,
  hole: (
    <>
      <path d="M4 15l8 5 8-5-8-5z" />
      <ellipse cx="12" cy="15" rx="3" ry="1.7" />
      <path d="M12 3v8M9.5 8.5 12 11l2.5-2.5" />
    </>
  ),
  edgeBlend: <path d="M4 20V12a8 8 0 0 1 8-8h8v16zM8 20v-8a4 4 0 0 1 4-4h8" />,
  faceBlend: <path d="M3 20h9M20 3v9M12 20a8 8 0 0 0 8-8M3 16h4M16 3v4" />,
  chamfer: <path d="M4 20V10l6-6h10v16zM4 10h6V4" />,
  fit: (
    <>
      <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
      <path d="M12 8.500 9 10.200v3.600l3 1.700 3-1.700v-3.600zM9 10.200l3 1.700 3-1.700M12 11.900v3.600" strokeWidth={1.2} />
    </>
  ),
  shadedEdges: (
    <>
      <path d="M12 3 4 7.5 12 12l8-4.5z" fill="currentColor" fillOpacity={0.2} strokeWidth={0} />
      <path d="M4 7.5 12 12v9l-8-4.5z" fill="currentColor" fillOpacity={0.45} strokeWidth={0} />
      <path d="M20 7.5 12 12v9l8-4.5z" fill="currentColor" fillOpacity={0.7} strokeWidth={0} />
      <path d="M12 3 4 7.5v9L12 21l8-4.5v-9zM12 12 4 7.5M12 12l8-4.5M12 12v9" />
    </>
  ),
  shaded: (
    <>
      <path d="M12 3 4 7.5 12 12l8-4.5z" fill="currentColor" fillOpacity={0.25} strokeWidth={0} />
      <path d="M4 7.5 12 12v9l-8-4.5z" fill="currentColor" fillOpacity={0.55} strokeWidth={0} />
      <path d="M20 7.5 12 12v9l8-4.5z" fill="currentColor" fillOpacity={0.8} strokeWidth={0} />
    </>
  ),
  dimWireframe: (
    <>
      <path d="M12 3 4 7.5v9L12 21l8-4.5v-9zM12 12 4 7.5M12 12l8-4.5M12 12v9" />
      <path d="M12 3v9M4 16.5 12 12l8 4.5" strokeWidth={1} strokeOpacity={0.55} strokeDasharray="1.500 2" />
    </>
  ),
  hiddenWireframe: <path d="M12 3 4 7.5v9L12 21l8-4.5v-9zM12 12 4 7.5M12 12l8-4.5M12 12v9" />,
  staticWireframe: <path d="M12 3 4 7.5v9L12 21l8-4.5v-9zM12 12 4 7.5M12 12l8-4.5M12 12v9M12 3v9M4 16.5 12 12l8 4.5" />,
  studio: (
    <>
      <circle cx="12" cy="12" r="8" fill="currentColor" fillOpacity={0.3} />
      <path d="M8 9a5 5 0 0 1 4-2.5" strokeWidth={2} />
    </>
  ),
  rayTraced: (
    <>
      <circle cx="14" cy="14" r="6" fill="currentColor" fillOpacity={0.3} />
      <path d="M3 3l6.5 6.5M9.5 9.5 4 13M3 8l2-1M7 3 6 5" />
    </>
  ),
  perspective: <path d="M3 5l18 3v8L3 19zM9 6v12M15 7v10" />,
  background: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="1" />
      <path d="M3 10h18M3 14.5h18" strokeOpacity={0.5} />
    </>
  ),
  restoreView: <path d="M9 7H4V2M4 7a9 9 0 1 1-1 6" />,
  zoomRectangle: <path d="M3 3h10v8H3zM11 11l3 3M17 17a3 3 0 1 0-0.01 0zM19.200 19.200 22 22" />,
  zoomIn: <path d="M10 3a7 7 0 1 0 0.01 0zM15 15l6 6M7 10h6M10 7v6" />,
  zoomOut: <path d="M10 3a7 7 0 1 0 0.01 0zM15 15l6 6M7 10h6" />,
  pan: <path d="M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3" />,
  namedView: <path d="M3 6h12v12H3zM15 10l6-3v10l-6-3M6 10h6M6 14h4" />,
  faceAnalysis: (
    <>
      <path d="M12 3 4 7.500v9L12 21l8-4.500v-9z" />
      <path d="M4 7.500 12 12l8-4.500L12 3z" fill="currentColor" fillOpacity={0.6} />
      <path d="M12 12v9l8-4.500v-9z" fill="currentColor" fillOpacity={0.25} />
    </>
  ),
  curveCurvature: <path d="M3 18C7 6 15 6 21 14M6 11.5 4 7M9 9 8.300 4M12 8.200 12.500 3.500M15 8.800 17 4.500M18 10.600 21 7.500M4 7C6 4 10 2.500 13 3.300 16 4 19 5.500 21 7.500" />,
  faceCurvature: (
    <>
      <path d="M3 17C6 9 10 7 12 7s6 2 9 10z" />
      <path d="M7 17c1-4 3-6 5-6s4 2 5 6z" fill="currentColor" fillOpacity={0.45} />
    </>
  ),
  reflection: (
    <>
      <path d="M3 18C6 9 10 6 12 6s6 3 9 12z" />
      <path d="M5.500 12.500c4-1.500 9-1.500 13 0M4.200 15.500c5-1.500 10.600-1.500 15.600 0M8 9c2.500-1 5.500-1 8 0" />
    </>
  ),
  section: <path d="M12 3 4 7.500v9L12 21l8-4.500v-9zM2 13h20M4 7.500 12 12l8-4.500" />,
  draftAnalysis: (
    <>
      <path d="M12 2v6M9 5l3 3 3-3M6 21l3-11h6l3 11z" />
      <path d="M7.500 15.500h9" strokeDasharray="1.500 1.500" />
    </>
  ),
  surfaceContinuity: <path d="M3 18c3-6 6-8 9-8s6 2 9 8M12 10V3M9 13l-1-4M15 13l1-4M6 16l-2-3M18 16l2-3" />,
  deviationGauge: (
    <>
      <path d="M3 9c4-3 14-3 18 0M3 17c4-3 14-3 18 0" />
      <path d="M8 7.200v7.600M12 6.700v7.600M16 7.200v7.600" strokeDasharray="1.500 1.500" />
    </>
  ),
  sectionAnalysis: <path d="M3 17C7 9 15 9 21 15M6 4v16M12 4v16M18 4v16M8 12.200 7 9M13 11 13.500 7.500M17 12.500 19 10" />,
  tileVertical: <path d="M3 5h18v14H3zM12 5v14" />,
  tileHorizontal: <path d="M3 5h18v14H3zM3 12h18" />,
  windowTabs: <path d="M3 8h18v11H3zM3 8V5h7v3M10 5h6v3" />,
  newWindow: <path d="M3 9h13v11H3zM8 9V4h13v11h-5" />,
  switchWindow: <path d="M4 8h13l-3-3M20 16H7l3 3" />,
  part: <path d="M12 3 4 7.5v9L12 21l8-4.5v-9zM12 12 4 7.5M12 12l8-4.5M12 12v9" />,
  trimetric: (
    <>
      <path d="M3 9 13 4 21 8 11 13z" fill="currentColor" fillOpacity={0.15} />
      <path d="M3 9 11 13v8L3 17z" fill="currentColor" fillOpacity={0.35} />
      <path d="M11 13 21 8v8l-10 5z" fill="currentColor" fillOpacity={0.6} />
    </>
  ),
  top: cubeFace("M12 3 4 7.5 12 12l8-4.5z"),
  front: cubeFace("M4 7.5 12 12v9l-8-4.5z"),
  right: cubeFace("M20 7.5 12 12v9l8-4.5z"),
  datum: <path d="M4 18 14 21 20 8 10 5zM12 13v-9M12 13l7 4M12 13l-7 2" />,
  finish: <path d="M5 21V4M5 4h13l-3 4 3 4H5" />,
  cancel: <path d="M6 6l12 12M18 6 6 18" />,
  select: <path d="M6 3v15l4-4 3 7 2-1-3-7h6z" />,
  line: <path d="M4 18 10 8l4 7 6-11" />,
  rectangle: <path d="M4 6h16v12H4z" />,
  circle: <circle cx="12" cy="12" r="8" />,
  ellipse: <ellipse cx="12" cy="12" rx="9" ry="5.5" transform="rotate(-25 12 12)" />,
  arc: <path d="M4 18A14 14 0 0 1 18 4" />,
  point: (
    <>
      <path d="M12 4v5M12 15v5M4 12h5M15 12h5" />
      <circle cx="12" cy="12" r="1.5" />
    </>
  ),
  dimension: <path d="M4 5v14M20 5v14M4 12h16M7 9l-3 3 3 3M17 9l3 3-3 3" />,
  // Arrows rather than end bars: a vertical bar with end bars reads as the text cursor.
  horizontal: <path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4" />,
  vertical: <path d="M12 4v16M8 8l4-4 4 4M8 16l4 4 4-4" />,
  coincident: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M4 20 9.5 14.5M20 4l-5.5 5.5" />
    </>
  ),
  parallel: <path d="M5 19 13 5M11 19 19 5" />,
  perpendicular: <path d="M4 19h16M12 19V5" />,
  equal: <path d="M5 9h14M5 15h14" />,
  tangent: (
    <>
      <circle cx="10" cy="14" r="6" />
      <path d="M4 5 21 11" />
    </>
  ),
  midpoint: (
    <>
      <path d="M4 16h16" />
      <path d="M12 12v8" />
      <circle cx="12" cy="8" r="2" />
    </>
  ),
  fixed: <path d="M12 4v10M8 8h8M6 14a6 6 0 0 0 12 0M12 20v-2" />,
  reference: <path d="M4 12h3M10 12h4M17 12h3" />,
  delete: <path d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13M10 11v6M14 11v6" />,
  cut: (
    <>
      <circle cx="6" cy="18" r="2.5" />
      <circle cx="18" cy="18" r="2.5" />
      <path d="M8 16.5 17 4M16 16.5 7 4" />
    </>
  ),
  suppress: <path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6zM4 4l16 16" />,
  suppressFeature: <path d="M12 3 4 7.500v9L12 21l8-4.500v-9zM4 4l16 16" />,
  feature: <path d="M12 3 4 7.5v9L12 21l8-4.5v-9z" />,
  block: <path d="M12 3 4 7.5v9L12 21l8-4.5v-9zM12 12 4 7.500M12 12l8-4.500M12 12v9" />,
  profile: <path d="M3 19h7V9M10 9a6 6 0 0 1 11 3v7" />,
  polygon: <path d="M12 3l8 4.500v9L12 21l-8-4.500v-9z" />,
  gear: (
    <>
      <path d="M18.4 9.6L21.3 10.1L21.3 13.9L18.4 14.4L18.2 14.8L19.9 17.2L17.2 19.9L14.8 18.2L14.4 18.4L13.9 21.3L10.1 21.3L9.6 18.4L9.2 18.2L6.8 19.9L4.1 17.2L5.8 14.8L5.6 14.4L2.7 13.9L2.7 10.1L5.6 9.6L5.8 9.2L4.1 6.8L6.8 4.1L9.2 5.8L9.6 5.6L10.1 2.7L13.9 2.7L14.4 5.6L14.8 5.8L17.2 4.1L19.9 6.8L18.2 9.2z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  fillet: <path d="M4 20h6M10 20a10 10 0 0 0 10-10M20 10V4" />,
  sketchChamfer: <path d="M4 20h8l8-8V4" />,
  trim: (
    <>
      <path d="M12 3v18M3 12h4M17 12h4" />
      <path d="M8 9.500l8 5M8 14.500l8-5" strokeWidth={1.2} />
    </>
  ),
  extend: <path d="M20 3v18M3 12h6M11 12h7M15 9l3 3-3 3" />,
  corner: <path d="M5 4v15h15M5 19l5-5" />,
  offset: <path d="M4 16c4-10 12-10 16 0M7 20c3-6 7-6 10 0" />,
  sketchProjectCurve: <path d="M6 4h12l-3 6H9zM12 10v6M9.5 13.5 12 16l2.5-2.5M4 20h16" />,
  mirror: <path d="M12 3v18M9 7 4 17h5zM15 7l5 10h-5z" />,
  pattern: (
    <>
      <circle cx="6" cy="12" r="2.5" />
      <circle cx="12" cy="12" r="2.5" />
      <circle cx="18" cy="12" r="2.5" />
    </>
  ),
  pointOnCurve: (
    <>
      <path d="M3 18C8 6 16 6 21 18" />
      <circle cx="12" cy="9" r="2.2" fill="currentColor" />
    </>
  ),
  collinear: <path d="M3 17 9.5 12.500M13.5 10l7.5-5M10 9.500l3 4.5" />,
  concentric: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="3.5" />
    </>
  ),
  equalLength: <path d="M5 9h14M5 15h14" />,
  horizontalAlignment: (
    <>
      <path d="M3 12h18" strokeDasharray="2 2" />
      <circle cx="6" cy="12" r="2" />
      <circle cx="18" cy="12" r="2" />
    </>
  ),
  verticalAlignment: (
    <>
      <path d="M12 3v18" strokeDasharray="2 2" />
      <circle cx="12" cy="6" r="2" />
      <circle cx="12" cy="18" r="2" />
    </>
  ),
  constantLength: <path d="M4 17 20 7M4 13v8M20 3v8M9 5h6" />,
  constantAngle: <path d="M4 19h16M4 19 17 6M10 19a6 6 0 0 0-1.800-4.200" />,
  rigidSet: <path d="M5 18 12 5l7 13zM9 14h6M3 21h18" />,
  equalRadius: (
    <>
      <path d="M4 8h8M4 13h8" />
      <path d="M14 18a7 7 0 0 1 7-7" />
    </>
  ),
  symmetric: <path d="M12 3v18M8 8l-4 4 4 4M16 8l4 4-4 4" />,
  constraints: (
    <>
      <path d="M4 18h9M13 18V8" />
      <circle cx="17.5" cy="8" r="3.5" />
    </>
  ),
  showConstraints: (
    <>
      <path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z" />
      <path d="M9 12h6M12 9v6" />
    </>
  ),
  relations: <path d="M4 6h3M4 12h3M4 18h3M10 6h10M10 12h10M10 18h10" />,
  linearDimension: <path d="M4 6v12M20 6v12M4 12h16M7 9.5 4 12l3 2.500M17 9.500l3 2.5-3 2.5" />,
  radialDimension: (
    <>
      <circle cx="11" cy="13" r="7" />
      <path d="M11 13l9-9M16 4h4v4" />
    </>
  ),
  angularDimension: <path d="M4 20h16M4 20 16 5M13 20a9 9 0 0 0-3-7" />,
  ordinateDimension: <path d="M4 20h16M4 20V4M9 20V8M15 20V8M20 20V8M4 4h0" />,
  chamferDimension: <path d="M4 20V10l6-6h10M7 7 12 2h7" />,
  thicknessDimension: <path d="M4 20a16 16 0 0 1 16-16M10 20a10 10 0 0 1 10-10M7 13l6 6M7 13l2 0M7 13l0 2" />,
  arcLengthDimension: <path d="M5 19a10 10 0 0 1 14 0M3 14a14 14 0 0 1 18 0M9 7a4 4 0 0 1 6 0" />,
  isometric: (
    <>
      <path d="M12 3 4 7.5 12 12l8-4.5z" fill="currentColor" fillOpacity={0.3} />
      <path d="M4 7.5 12 12v9l-8-4.5z" fill="currentColor" fillOpacity={0.3} />
      <path d="M20 7.5 12 12v9l8-4.5z" fill="currentColor" fillOpacity={0.3} />
    </>
  ),
  back: cubeFace("M12 3 20 7.5v9L12 12z"),
  bottom: cubeFace("M4 16.5 12 12l8 4.5L12 21z"),
  left: cubeFace("M4 7.5 12 3v9l-8 4.5z"),
  orient: <path d="M4 4h16v16H4zM4 12h16M12 4v16" />,
  rotate: <path d="M20 12a8 8 0 1 1-3-6.200M20 4v5h-5" />,
  turntable: (
    <>
      <ellipse cx="12" cy="17" rx="8" ry="3" />
      <path d="M8 14V7l4-2 4 2v7M8 7l4 2 4-2M12 9v6" />
    </>
  ),
  record: <circle cx="12" cy="12" r="6" />,
  pauseRecording: <path d="M9 6v12M15 6v12" />,
  stopRecording: <rect x="6.500" y="6.500" width="11" height="11" rx="1" />,
  show: <path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6zM12 9.500a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z" />,
  rename: <path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4" />,
  editParameters: <path d="M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4" />,
  editRollback: <path d="M11 20h3l7-7-3-3-7 7zM3 8h7a4 4 0 0 1 0 8M3 8l3-3M3 8l3 3" />,
  reorder: <path d="M8 20V4M5 7l3-3 3 3M16 4v16M13 17l3 3 3-3" />,
  moveToLayer: <path d="M12 3 3 7.500l9 4.500 9-4.500zM3 12l9 4.500 9-4.500M3 16.500l9 4.500 9-4.500" />,
  reset: <path d="M5 12a7 7 0 1 0 2.5-5.300M5 4v5h5" />,
  chevronUp: <path d="m6 15 6-6 6 6" />,
  chevronDown: <path d="m6 9 6 6 6-6" />,
  snapEnd: (
    <>
      <path d="M4 18 18 6" />
      <circle cx="18" cy="6" r="2.5" fill="currentColor" />
    </>
  ),
  snapMid: (
    <>
      <path d="M4 18 20 6" />
      <circle cx="12" cy="12" r="2.5" fill="currentColor" />
    </>
  ),
  snapControl: (
    <>
      <path d="M4 18 20 6" />
      <circle cx="4" cy="18" r="2" fill="currentColor" />
      <circle cx="12" cy="12" r="2" fill="currentColor" />
      <circle cx="20" cy="6" r="2" fill="currentColor" />
    </>
  ),
  snapTangent: (
    <>
      <circle cx="12" cy="14" r="6" />
      <path d="M3 8h18" />
      <circle cx="12" cy="8" r="2.2" fill="currentColor" />
    </>
  ),
  snapCentre: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="2" fill="currentColor" />
    </>
  ),
  snapQuadrant: (
    <>
      <circle cx="12" cy="12" r="7" />
      <circle cx="19" cy="12" r="2.5" fill="currentColor" />
    </>
  ),
  snapIntersection: (
    <>
      <path d="M5 5l14 14M19 5 5 19" />
      <circle cx="12" cy="12" r="2.2" fill="currentColor" />
    </>
  ),
  snapExisting: (
    <>
      <path d="M12 5v14M5 12h14" />
    </>
  ),
  snapOnCurve: (
    <>
      <path d="M3 17C8 5 16 5 21 17" />
      <circle cx="8" cy="10.3" r="2.2" fill="currentColor" />
    </>
  ),
  snapOnFace: (
    <>
      <path d="M3 16 9 7h12l-6 9z" />
      <circle cx="12" cy="11.500" r="2.2" fill="currentColor" />
    </>
  ),
  snapClear: <path d="M6 4v8a6 6 0 0 0 12 0V4M6 8h3M15 8h3M4 20 20 4" />,
  snap: <path d="M6 4v8a6 6 0 0 0 12 0V4M6 8h3M15 8h3" />,
  inferred: <path d="M4 18 12 6l8 12M8 12h8" />,
  relaxRelations: <path d="M4 18 9 6M15 6l5 12M6 13h3M15 13h3" />,
  animateDimension: <path d="M4 18h16M6 18V8M18 18V8M6 10h12M9 7l-3 3 3 3M15 7l3 3-3 3" />,
  mechanism: <path d="M5 18 9 7l8 4-3 7M5 18h14M9 7a1.500 1.500 0 1 0 0 .100" />,
  ignoreRelation: <path d="M4 19 10 5M9 19 15 5M18 4v8M14.500 6l7 4M21.500 6l-7 4" />,
  relaxDimensions: <path d="M4 7v10M20 7v10M4 12h4M16 12h4M9 13c1-2 2-2 3 0s2 2 3 0" />,
  quickPick: <path d="M12 3v12M6 9h12M9 19h.010M12 19h.010M15 19h.010" />,
  revolve: <path d="M12 3v18M12 6c5 0 8 2 8 6s-3 6-8 6M17 4.500l3 1.500-2 2.500" />,
  cylinder: (
    <>
      <ellipse cx="12" cy="6" rx="7" ry="2.5" />
      <path d="M5 6v12c0 1.400 3.100 2.500 7 2.500s7-1.100 7-2.500V6" />
    </>
  ),
  cone: (
    <>
      <path d="M12 3 5 18M12 3l7 15" />
      <path d="M5 18c0 1.400 3.100 2.500 7 2.500s7-1.100 7-2.500" />
    </>
  ),
  sphere: (
    <>
      <circle cx="12" cy="12" r="8.500" />
      <path d="M3.500 12c0 1.700 3.800 3 8.500 3s8.500-1.300 8.500-3" />
    </>
  ),
  unite: <path d="M4 4h10v6h6v10H10v-6H4z" />,
  subtract: (
    <>
      <path d="M4 4h10v6h-4v4H4z" />
      <path d="M14 10h6v10H10v-6" strokeDasharray="2.500 2" />
    </>
  ),
  intersect: (
    <>
      <path d="M10 10h4v4h-4z" fill="currentColor" fillOpacity="0.35" />
      <path d="M14 10V4H4v10h6M10 14v6h10V10h-6" strokeDasharray="2.500 2" />
    </>
  ),
  datumPlane: <path d="M3 16 9 6h12l-6 10zM12 11V3M10 5l2-2 2 2" />,
  datumAxis: <path d="M4 20 20 4M15 4h5v5M6 14l4 4" />,
  datumCsys: <path d="M8 16V4M8 16h12M8 16l-5 5M6 6l2-2 2 2M18 14l2 2-2 2" />,
  patternFeature: (
    <>
      <path d="M3 5h5v5H3zM10 5h5v5h-5zM17 5h4v5h-4zM3 13h5v5H3zM10 13h5v5h-5zM17 13h4v5h-4z" />
    </>
  ),
  mirrorFeature: <path d="M12 3v18M9 8H4v9h5zM15 8h5v9h-5z" />,
  mirrorGeometry: <path d="M12 2v20M9 6 3 9v8l6 3zM15 6l6 3v8l-6 3z" />,
  shell: <path d="M4 5h16v15H4zM7 5v12h10V5" />,
  draft: <path d="M4 20h16M7 20 10 5h4l3 15M12 2v6" />,
  offsetFace: <path d="M4 18h16M4 12h16M12 17v-4M10 15l2-2 2 2M4 18v2M20 18v2" />,
  deleteFace: <path d="M4 8l8-4 8 4v8l-8 4-8-4zM9 10l6 6M15 10l-6 6" />,
  moveFace: <path d="M4 14l6-3 6 3-6 3zM10 11V3M7.500 5.500 10 3l2.500 2.500M18 12h3M19.500 10.500 21 12l-1.500 1.500" />,
  moveObject: <path d="M3 12h7v7H3zM14 5h7v7h-7zM8 9l5-4M10.500 4.500H13v2.500" />,
  offsetRegion: <path d="M3 18h7a3 3 0 0 0 3-3V7h8M3 13h5a2 2 0 0 0 2-2V3M16 11l2-2 2 2" />,
  replaceFace: <path d="M3 17l9-4 9 4M3 9l9-4 9 4M12 9v3M10.500 10.500 12 12l1.500-1.500" />,
  resizeBlend: <path d="M4 20V12a8 8 0 0 1 8-8h8M8 20v-8a4 4 0 0 1 4-4h8M14 14l6 6M17 20h3v-3" />,
  resizeHole: <path d="M4 7h16v13H4zM9 7v8h6V7M10 15l2 3 2-3M17 3l3 3-3 3M7 3 4 6l3 3" />,
  boundedPlane: <path d="M4 7l10-3 6 6-4 10-11-3zM8 10l7-2" />,
  thicken: <path d="M3 9c5-4 13-4 18 0M3 15c5-4 13-4 18 0M3 9v6M21 9v6" />,
  sew: <path d="M3 12h8M13 12h8M11 9v6M13 9v6M6 9l2 3-2 3M18 9l-2 3 2 3" />,
  rasterImage: <path d="M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M15.5 9.5h.01" />,
  trimSheet: <path d="M3 8l9-3 9 3-9 3zM3 8v8l9 3M12 11v8M15 4l-6 16" />,
  extendSheet: <path d="M3 9l8-3v10l-8 3zM11 6l8-3M11 16l8-3M13 9l4 0M15 7l2 2-2 2" />,
  offsetSurface: <path d="M3 17c5-4 13-4 18 0M3 9c5-4 13-4 18 0M12 15v-6M10 11l2-2 2 2" />,
  variableOffset: <path d="M3 17c5-4 13-4 18 0M3 11c5-6 13-8 18-8M6 15v-3M18 14v-9" />,
  variableOffsetFace: <path d="M3 18h5l3-5h5l5 5M3 18h18M8 18v-2M16 13v5" />,
  unsew: <path d="M3 12h7M14 12h7M7 8v8M17 8v8M10 9l4 6M14 9l-4 6" />,
  untrim: <path d="M4 6h16v12H4zM8 9h5l2 3-2 3H8z" />,
  trimAndExtend: <path d="M3 17h10M13 17V5M13 17l6 0M16 14l3 3-3 3M9 5l8 8" />,
  patch: <path d="M3 15l9 3 9-3M3 15l9-3 9 3M8 13.5c0-4 8-4 8 0" />,
  ruled: <path d="M4 6c4-3 8 3 16 0M4 18c4 3 8-3 16 0M6 5.5v13M10 6.5v11M14 6.5v11M18 5.5v13" />,
  swept: <path d="M4 20c2-8 8-14 16-16M3 15l4 3 3-4-4-3zM15 3l4 3-1 3-4-3z" />,
  fillSurface: <path d="M5 8c3-4 11-4 14 0s1 10-7 10S2 12 5 8zM8 10c2 1 6 1 8 0M8 13c2 1 6 1 8 0" />,
  nSidedSurface: <path d="M12 3l8 6-3 10H7L4 9zM12 12L12 3M12 12l8-3M12 12l5 7M12 12l-5 7M12 12L4 9" />,
  bridgeSurface: <path d="M2 17h6M16 7h6M8 17c4 0 4-10 8-10M8 17l8-10M5 17v-3M19 7v3" />,
  lawExtension: <path d="M3 18c5-1 9-1 18-4M3 18l2-9M9 17l3-9M15 16l4-8M5 9c4-1 9-1 14-1" />,
  globalShaping: <path d="M4 21V9c0-4 3-6 7-6h9M8 21V10c0-2 1-3 3-3h9M4 13h4M4 17h4M9 3v4M14 3v4" />,
  patchOpenings: <path d="M4 7l8-4 8 4v10l-8 4-8-4zM9 9h6v5H9z" />,
  throughCurveMesh: <path d="M4 6c4-2 12-2 16 0M4 12c4-2 12-2 16 0M4 18c4-2 12-2 16 0M6 5v14M12 4.5v13M18 5v14" />,
  throughCurves: <path d="M4 6c3-2 6 2 9 0M5 12c3-2 6 2 9 0M6 18c3-2 6 2 9 0M4 6l2 12M13 6l2 12" />,
  boss: <path d="M3 17l9 4 9-4-9-4zM8 15V8M16 15V8M8 8a4 2 0 0 0 8 0 4 2 0 0 0-8 0" />,
  pocket: <path d="M2 14l10 5 10-5-10-5zM7 14l5 2.500 5-2.500-5-2.500zM12 11.500V14M12 14l-3.500 1.750M12 14l3.500 1.750" />,
  pad: <path d="M3 17l9 4 9-4-9-4zM6 15V9l6-2 6 2v6M6 9l6 2 6-2M12 11v6" />,
  slot: <path d="M2 14l10 5 10-5-10-5zM8 12h8a2 2 0 0 1 0 4H8a2 2 0 0 1 0-4z" />,
  groove: <path d="M4 6v12M20 6v12M4 6h16M4 18h16M10 6v12M14 6v12M10 10h4" />,
  rib: <path d="M3 20h18M3 20V6M3 6h3v11h12v3M6 17l12-11v11" />,
  sheetTab: <path d="M3 14l9-4 9 4-9 4zM3 14v2l9 4 9-4v-2M9 13l6 2" />,
  flange: <path d="M3 17h11a3 3 0 0 0 3-3V4h2v10a5 5 0 0 1-5 5H3z" />,
  contourFlange: <path d="M3 6v9a3 3 0 0 0 3 3h12a3 3 0 0 0 3-3V6M5 6v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6" />,
  bend: <path d="M3 18h8a4 4 0 0 0 4-4V5h2v9a6 6 0 0 1-6 6H3zM13 9h6" />,
  hemFlange: <path d="M3 18h14a3 3 0 0 0 0-6H8v2h9a1 1 0 0 1 0 2H3z" />,
  closedCorner: <path d="M3 21V9h2v10h6v2zm18 0h-8v-2h6V9h2zM7 3h10v2H7zm5 4a3 3 0 1 1 0 6 3 3 0 0 1 0-6z" />,
  breakCorner: <path d="M4 20V10a6 6 0 0 1 6-6h10v2H10a4 4 0 0 0-4 4v10z" />,
  jog: <path d="M2 18h6a2 2 0 0 0 2-2V9a2 2 0 0 1 2-2h10v2H12v7a4 4 0 0 1-4 4H2z" />,
  unbend: <path d="M3 18h18v2H3zM15 14V5h2v9M12 8l4-4 4 4M5 14h6" />,
  rebend: <path d="M3 18h9a4 4 0 0 0 4-4V5h2v9a6 6 0 0 1-6 6H3zM4 9l3-3 3 3M7 6v8" />,
  flatSolid: <path d="M3 15l9-4 9 4-9 4zM3 15v2l9 4 9-4v-2M12 11V3M9 6l3-3 3 3" />,
  flatPattern: <path d="M4 6h16v12H4zM10 6v12M14 6v12M4 12h3M17 12h3" />,
  sheetMetal: <path d="M3 18h9a4 4 0 0 0 4-4V6M3 21h9a7 7 0 0 0 7-7V6M16 6h3" />,
  thread: <path d="M6 4h12v16H6zM6 7l12 2M6 11l12 2M6 15l12 2" />,
  patternGeometry: <path d="M3 13h5v5H3zM10 13h5v5h-5zM17 13h4v5h-4zM3 6h5v5H3z" />,
  patternFace: <path d="M3 4h18v16H3zM7 8h3v3H7zM14 8h3v3h-3zM7 14h3v3H7zM14 14h3v3h-3z" />,
  mirrorFace: <path d="M3 4h18v16H3zM12 2v20M6 9h3v6H6zM15 9h3v6h-3z" />,
  scaleBody: <path d="M4 20V10h10v10zM9 9V4h11v11h-5M14 10l5-5M15 5h4v4" />,
  trimBody: <path d="M3 14 21 8M6 20h12V11.500M6 20v-7" />,
  splitBody: <path d="M3 13 21 9M6 20h12v-8M6 20v-5M6 11V5h12v2.500" />,
  deleteBody: <path d="M3 9h10v10H3zM3 9l4-4h10v10l-4 4M13 9l4-4M15 15l6 6M21 15l-6 6" />,
  expressions: <path d="M4 6h7M4 12h5M4 18h7M14 8l6 8M20 8l-6 8" />,
  measure: <path d="M3 17 17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2" />,
  information: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6M12 7.500v.5" />
    </>
  ),
  import: <path d="M12 15V3M8 7l4-4 4 4M4 17v4h16v-4" />,
  body: <path d="M12 3 4 7.500v9L12 21l8-4.500v-9zM4 7.500l8 4.500 8-4.500" />,
  frozenBody: (
    <>
      <path d="M12 3 4 7.500v9L12 21l8-4.500v-9zM4 7.500l8 4.500 8-4.500" />
      <path d="M12 12v9" strokeWidth={1} strokeOpacity={0.5} />
      <path d="M12 6.500v11M7.200 9.200l9.600 5.600M16.800 9.200l-9.600 5.600" strokeWidth={1.4} />
    </>
  ),
  notRebuilt: <path d="M12 3 4 7.500v9L12 21l8-4.500v-9z" strokeDasharray="2.500 2.500" />,
  objectDisplay: (
    <>
      <path d="M12 3 4 7.500v9L12 21l8-4.500v-9z" />
      <circle cx="12" cy="12" r="3" fill="currentColor" fillOpacity="0.4" />
    </>
  ),
  current: <path d="M5 4v16M9 8l8 4-8 4z" />,
  rolledBack: <path d="M3 4h18M9 9v11M15 9v11" />,
  replayFirst: <path d="M6 5v14M19 5 9 12l10 7z" />,
  replayBack: <path d="M17 5 7 12l10 7z" />,
  replayForward: <path d="m7 5 10 7-10 7z" />,
  replayLast: <path d="M18 5v14M5 5l10 7-10 7z" />,
  reverse: <path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4" />,
  ok: <path d="m5 12 5 5 9-10" />,
  preferences: (
    <>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </>
  ),
  warning: <path d="M12 4 3 20h18zM12 10v5M12 17.500v.5" />,
  note: <path d="M5 4h14v16H5zM8 8h8M8 12h8M8 16h5" />,
  assistant: <path d="M4 5h16v10h-8l-4 4v-4H4z" />,
  featureControlFrame: (
    <>
      <path d="M2 8h20v8H2zM9 8v8M17 8v8" />
      <circle cx="5.500" cy="12" r="1.600" />
    </>
  ),
  datumFeature: <path d="M7 3h10v8H7zM12 11v5M8 20h8l-4-4z" />,
  datumTarget: <path d="M4 9a6 6 0 1 0 12 0a6 6 0 1 0-12 0M4 9h12M14 14l6 6M17 17l3-3M17 17l-3 3" />,
  surfaceFinish: <path d="M5 11l4 8 8-15h4M7 15h6" />,
  weld: <path d="M3 20 10 11h12M10 13h12M13 11l3-4 3 4" />,
  centerMark: <path d="M12 2v6M12 10v4M12 16v6M2 12h6M10 12h4M16 12h6" />,
  centerline: <path d="M4 5v14M20 5v14M12 3v5M12 10v4M12 16v5" />,
  centerline3d: <path d="M7 6h10M7 18h10M7 6v12M17 6v12M12 2v3M12 7v4M12 13v4M12 19v3" />,
  boltCircle: (
    <>
      <path d="M12 4a8 8 0 1 1 0 16a8 8 0 1 1 0-16" strokeDasharray="4 2" />
      <path d="M12 1v6M12 17v6M1 12h6M17 12h6" />
    </>
  ),
  circularCenterline: <path d="M4 14a8 8 0 0 1 16 0" strokeDasharray="4 2" />,
  symmetricalCenterline: <path d="M12 2v3M12 7v4M12 13v4M12 19v3M8 5h8M8 7h8M8 17h8M8 19h8" />,
  automaticCenterline: <path d="M3 4h18v16H3zM12 6v3M12 11v2M12 15v3M7 12h3M14 12h3M18 2l1 2 2 1-2 1-1 2-1-2-2-1 2-1z" />,
  crosshatch: <path d="M3 4h18v16H3zM3 11l7-7M3 18l14-14M7 20l14-14M14 20l7-7" />,
  areaFill: (
    <>
      <path d="M3 4h18v16H3z" />
      <path d="M6 7h12v10H6z" fill="currentColor" stroke="none" />
    </>
  ),
  holeCallout: (
    <>
      <circle cx="7" cy="16" r="4" />
      <path d="M10 13 15 7h7M15 4h6" />
    </>
  ),
  holeTable: <path d="M3 5h18v14H3zM3 9h18M3 14h18M8 5v14M13 5v14" />,
  bendTable: <path d="M3 5h18v14H3zM3 9h18M9 5v14M3 15h4l2-3M13 15h6M13 12h6" />,
  balloon: (
    <>
      <circle cx="15" cy="9" r="6" />
      <path d="M10.800 13.200 4 20M14 7l1.500-1v6" />
    </>
  ),
  autoBalloon: (
    <>
      <circle cx="7" cy="6" r="4" />
      <circle cx="17" cy="6" r="4" />
      <path d="M7 10v5M17 10v5M4 15h16v6H4z" />
    </>
  ),
  reuseLibrary: <path d="M3 20h18M5 20V6h4v14M10 20V4h4v16M16 20 18 5l3.500.800L19.500 20" />,
  pmiNavigator: <path d="M4 3v8M14 3v8M4 7h10M7 5 4 7l3 2M11 5l3 2-3 2M4 15h10v6H4z" />,
  partsList: <path d="M3 4h18v16H3zM3 16h18M3 12h18M3 8h18M7 4v16M10 4v16" />,
  tabularNote: <path d="M3 4h18v16H3zM3 9h18M3 14h18M12 9v11M7 14v6" />,
  exportAnimation: <path d="M3 6h11v12H3zM6.500 6v12M10.500 6v12M17 12h5M19.500 9.500 22 12l-2.500 2.500" />,
  sheet: <path d="M3 5h18v14H3zM13 14h8M13 14v5" />,
  revisionTable: <path d="M3 4h18v16H3zM3 16h18M3 12h18M7 4v16M17 4v16" />,
  loadExact: <path d="M12 3 4 7.5v9L12 21l8-4.5v-9zM12 12 4 7.5M12 12l8-4.5M12 12v9" />,
  loadLightweight: <path d="M12 3 4 7.5v9L12 21l8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9M4 7.5l8 13.5M20 7.5l-8 13.5M4 7.5h16" />,
  loadMixed: <path d="M12 3 4 7.5v9L12 21l8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9M4 7.5l8 13.5" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;

export const ICON_NAMES = Object.keys(PATHS) as IconName[];

export function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}
