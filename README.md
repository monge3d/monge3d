<p align="center">
  <img src="packaging/linux/monge3d.svg" width="112" alt="Monge3D logo">
</p>

<h1 align="center">Monge3D</h1>

<p align="center">
  <b>Free parametric mechanical CAD.</b><br>
  Parts, assemblies and drawings, with the working habits of the professional modellers.<br>
  On your machine, offline, and free software for good.
</p>

<p align="center">
  <a href="https://monge3d.org"><b>monge3d.org</b></a>
</p>

<p align="center">
  <a href="https://monge3d.org"><img alt="Website" src="https://img.shields.io/badge/website-monge3d.org-C8794A"></a>
  <a href="https://git.monge3d.org/monge3d/monge3d/releases/latest"><img alt="Latest release" src="https://img.shields.io/badge/download-latest%20release-C8794A"></a>
  <img alt="Windows, Debian, Ubuntu" src="https://img.shields.io/badge/Windows%20%7C%20Debian%20%7C%20Ubuntu-x64-2A2E33">
  <a href="https://monge3d.org/docs/"><img alt="Help" src="https://img.shields.io/badge/help-EN%20%7C%20FR-2A2E33"></a>
  <a href="LICENSE"><img alt="License: AGPL-3.0-or-later" src="https://img.shields.io/badge/license-AGPL--3.0--or--later-blue"></a>
  <a href="https://ko-fi.com/emoncode"><img alt="Support on Ko-fi" src="https://img.shields.io/badge/Ko--fi-support-FF6A4D?logo=ko-fi&logoColor=white"></a>
</p>

Monge3D is a free parametric CAD program for mechanical design: parts, assemblies and drawings. It works the way the professional modellers do, it runs offline on your own machine, and it is released under AGPL-3.0-or-later. Its name honours Gaspard Monge, who founded descriptive geometry.

I am emon, a mechanical designer, and I build Monge3D on my own.

## 📸 A look

| Modelling | Assembly |
|:---:|:---:|
| ![An edge blend on a part, with its model history](site/shots/modeling.png) | ![A pin placed with assembly constraints](site/shots/assembly.png) |
| **Drawing** | **Simulation** |
| ![A drawing with datum targets and GD&T frames](site/shots/drawing.png) | ![Von Mises stress in a cantilever](site/shots/simulation.png) |

## 🖥️ Install

A release is numbered by the year and week it comes out (`2026.50`), and there is never more than one a week. Each one comes as:

- a Windows x64 installer;
- a `.deb` for Debian 12 and 13 and for Ubuntu 24.04 and later;
- a server image, to run Monge3D on your own server and use it from a browser.

The instructions are at <https://monge3d.org/install>, the files on the [releases](https://git.monge3d.org/monge3d/monge3d/releases) page. For the server, see [docs/SELF-HOSTING.md](docs/SELF-HOSTING.md).

## ✨ What it does

- Sketches with constraints, and features in a history you can edit.
- Direct editing of imported bodies, surfaces and sheet metal.
- Assemblies with constraints, and drawings with GD&T.
- Linear static, modal and thermal simulation.
- Rendering, and journals in JavaScript or Python.
- STEP, IGES, STL, 3MF and DXF files.

The project is young, so you will find rough edges. Report them on the [forge](https://git.monge3d.org/monge3d/monge3d/issues): you can sign in with a Codeberg, GitHub or GitLab account.

## 🛠️ How it is made

The code is written by an AI coding assistant. I decide what the software does and how it behaves, and I try it on real parts.

Every change is merged with its tests and a replay of the visual scenarios of the whole interface. A geometric operation is accepted on measures (volume, area, faces, edges, validity), not on a picture.

The geometry kernel is [Open CASCADE](https://dev.opencascade.org). The engine is in C++20, the interface in React and Three.js, and the desktop program is an Electron shell.

- [docs/PRODUCT.md](docs/PRODUCT.md): scope.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): engine, protocol, interface.
- [docs/DECISIONS.md](docs/DECISIONS.md): every design decision, numbered.
- [docs/ROADMAP.md](docs/ROADMAP.md): what is missing, by importance.

## 👩‍💻 Build from source

Docker with the Compose plugin is the only requirement; nothing is installed on the host.

```bash
scripts/test    # build the engine with sanitizers and run every test
scripts/up      # serve the interface on http://127.0.0.1:5173
scripts/down    # stop it
```

Details in [docs/DEV_ENV.md](docs/DEV_ENV.md). The Open CASCADE build applies the patches in `scripts/occt-patches/`.

## ☕ Support

Monge3D is free and will stay free. If it is useful to you and you want to help it along, you can [buy me a coffee on Ko-fi](https://ko-fi.com/emoncode). Entirely optional, and thank you.

## 📄 Licence

AGPL-3.0-or-later, see [LICENSE](LICENSE). Copyright 2026 emon and Monge3D contributors. Third-party components keep their own licences; the repository follows the [REUSE](https://reuse.software) specification, and the packages carry the licence texts of what they ship.
