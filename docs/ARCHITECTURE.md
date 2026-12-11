# Architecture

Most of what follows is a starting hypothesis. [DECISIONS.md](DECISIONS.md) says which points are settled and which still need an experiment.

## Layers

| Layer | Technology | Location |
|---|---|---|
| CAD engine | C++20, CMake, Ninja, Open CASCADE 8.0.1 (built from source, decision 488) | `engine/` |
| Protocol | Binary messages between engine and interface | `protocol/` (empty for now) |
| Interface | React, TypeScript, Tailwind CSS, Vite | `ui/` |
| Viewport | Three.js | `ui/src/viewport/` |
| Desktop shell | Electron, added when there is an application to package | not started |

## The engine is a separate process

The engine owns documents, features, dependencies, geometric computation and file operations. It knows nothing about Electron or React.

It runs as its own process and speaks a binary protocol. An HTTP bridge (`ui/dev/engineHttp.js`, one POST per message) exposes it through the UI development server, so that a browser on another machine can drive an engine running in the container. The desktop application serves the same bridge on a loopback port its window alone holds the token of (`packaging/desktop/server.mjs`), and the self-hosted server image serves it behind a shared secret, one engine per signed-in browser (`packaging/server/`, [SELF-HOSTING.md](SELF-HOSTING.md)). A crash inside the geometry library therefore cannot take the interface down, and the interface never blocks on a recomputation.

## The geometry library is behind a seam

`engine/include/` contains no Open CASCADE type. Everything that touches the library lives in `engine/src/`. Toolkit names and locations are resolved in one file, `engine/cmake/FindOCCT.cmake`. Upgrading from the distribution's 7.6.3 to a recent release should be confined to those two places.

## Viewport

Three.js displays triangulations produced by the engine. Each rendered face, edge and vertex keeps an explicit link to its exact topological entity. Hover, selection and navigation are resolved in the browser, with an identifier buffer on the graphics card, without a round trip to the engine for every mouse movement. Meshes travel as raw buffers, never as JSON.

## What exists

- `engine/include/kernel/`: solids, their operations and their persistent names. No geometry library type.
- `engine/include/sketch/`: 2D sketch model and constraint solving. No solver type.
- `engine/include/model/`: the document, a history of features replayed on every change.
- `engine/include/protocol/`: the session that answers requests.
- `ui/src/engine/`: client of the protocol. `ui/src/app/`: store and controller. `ui/src/viewport/`: 3D view and picking. `ui/src/sketch/`: sketch editing logic, independent of the 3D view. `ui/src/panels/`: ribbon, navigator, dialogs.

Decisions and their status are in [DECISIONS.md](DECISIONS.md); what is missing is in [ROADMAP.md](ROADMAP.md).
