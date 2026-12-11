# Development environment

Everything needed to build and test lives in one container image. Nothing is installed on the host, and the environment can be removed without affecting anything else on the machine.

## Requirements

Docker with the Compose plugin. The scripts assume Linux and a user allowed to run Docker.

## Commands

| Command | Effect |
|---|---|
| `scripts/build [dev\|asan]` | Compile the engine. |
| `scripts/test` | Build with ASan and UBSan, run engine and UI tests. |
| `scripts/lint` | clang-tidy, type checking, ESLint, licence allowlist, REUSE. |
| `scripts/capture <scenario>` | Drive the interface in a headless browser and save screenshots under `.logs/captures/`. |
| `scripts/up` / `scripts/down` | Start or stop the UI server on `http://127.0.0.1:5173`. |
| `scripts/shell [cmd]` | Shell, or one command, in a throwaway container. |
| `scripts/check-env` | Verify the isolation guarantees on the running system. |
| `scripts/remote <gate> [args]` | Run `test`, `lint`, `capture`, `build` or `replay` (history records) on a second build machine (see below). |
| `scripts/purge-project.sh` | Remove every Docker resource of the project. |
| `scripts/purge-rehearsal.sh` | Prove the purge on a throwaway copy. |

Output is deliberately short: one line per step, and on failure a digest of the errors. Full logs are in `.logs/`.

`scripts/test` exits with 3, not 0, when a suite reports success without having run a single test.

## What the environment consists of

| Resource | Name | Purpose |
|---|---|---|
| Image | `local/monge3d-build:occt-8.0.1` | Ubuntu 24.04, g++ 13, CMake, Ninja, ccache, clang-tidy, Catch2, Open CASCADE 8.0.1 and Netgen 6.2.2608 built from their pins into `/opt/monge3d-deps` (decision 488), libslvs, nlohmann-json, Node 24, pnpm, reuse, headless Chromium, NSIS |
| Service `dev` | `monge3d-dev-1` | UI server, 1 CPU, 2 GB |
| Service `build` | one-shot containers | Compilation and tests, 3 CPUs, 6 GB, 3 parallel jobs |
| Volume | `monge3d_home` | ccache and tool caches |
| Volume | `monge3d_build` | CMake build trees |
| Volume | `monge3d_node_modules` | UI dependencies |
| Network | `monge3d_default` | Private bridge, subnet pinned to `192.168.16.0/20` (a proxy on the machine allows its gateway by address) |

In the working tree, `.logs/`, `.pnpm-store/`, `build/` and `ui/node_modules/` are untracked. The last two are only mount points.

## Isolation guarantees

Checked by `scripts/check-env`:

- containers run as uid 1000, not root, with every capability dropped and `no-new-privileges`;
- no privileged mode, no Docker socket, no host path mounted other than the repository;
- memory and CPU limits enforced, and no swap for the build container;
- the only published port is bound to the host loopback;
- files created in the repository belong to the calling user.

## Remote access

The UI port is not reachable from the network. From another machine:

```bash
ssh -L 5173:127.0.0.1:5173 <user>@<server>
```

then open `http://localhost:5173`. Rendering happens on the graphics card of the machine running the browser.

## Serialising heavy work

If `MONGE3D_BUILD_LOCK` names a lock file in an existing directory, `build`, `test` and `lint` queue behind it with `flock`. This lets a shared machine run one heavy compilation at a time across projects. Unset, the scripts run immediately. When the lock is taken, the script exits with 4.

## Second build machine

`scripts/remote [-C <checkout>] <test|lint|capture|build> [args]` runs the same in-container script on another Docker host reached over ssh, so that work can go on while the local lock is taken. It copies the checkout around the current directory (tracked files and untracked files that are not ignored) to `~/monge3d-remote/wt/<name>/` there, runs the gate in the same image with the same limits (3 CPUs, 6 GB, no swap, uid 1000, every capability dropped, `no-new-privileges`, no published port, no Docker socket), prints its summary, and copies `.logs/` back. The pinned engine of this machine is sent along for `--pinned` and for `test ui`; `capture --pin` is refused.

Exit codes are the gate's (0, 1, 3), plus 2 for a usage error, 4 when that checkout already has a remote run or every slot there stayed taken for `MONGE3D_LOCK_WAIT` seconds, and 5 when the machine cannot be reached or was lost during the run: run the gate locally instead. A bench whose env file sets `MONGE3D_REMOTE_LOCK_ALL=1` takes every lock of its `MONGE3D_REMOTE_LOCKS`, for a run as wide as the machine: the runs already going finish first, those started after it wait for its end.

`scripts/remote image` sends `local/monge3d-build` (compressed, about a minute) when the copy there has another image id; a gate does it first when needed. `scripts/remote status` reports reachability, resources and the copies kept there; `scripts/remote clean [--all]` deletes this checkout's copy, or all of them. Copies untouched for seven days are deleted at the next run.

Settings live outside the repository, in `~/.config/monge3d/remote/env` (`MONGE3D_REMOTE_HOST`, `MONGE3D_REMOTE_NETNS` the container whose network reaches the host, `MONGE3D_REMOTE_KEY`) and `~/.config/monge3d/remote/known_hosts`. The ssh client runs in `local/monge3d-remote` (`docker/Dockerfile.remote`).

## Windows build

Nothing here runs a Windows program, and Wine is not used (decisions 78, 153, 232).

1. `scripts/windows/build-engine` cross-compiles, in `local/monge3d-build-windows` (`docker/Dockerfile.windows`, mingw-w64), the engine into `build/win/out/` and the file explorer thumbnail handler (`packaging/windows/thumbnails/`) into `build/win/shell/monge3d-thumbnails.dll`. Both link their runtimes statically and the script fails on any import that is not a Windows DLL.
2. `scripts/windows/package`, in the development image, lays out the desktop shell around them and writes two files into `build/win/`:
   - `monge3d-windows-x64.zip`, a folder to extract and run, with no registration;
   - `monge3d-setup-x64.exe`, the installer, compiled from `packaging/windows/installer.nsi` by NSIS's `makensis`.

`scripts/remote windows` runs both steps on a build machine and fetches the two files into `.logs/windows/`; `scripts/remote deliver <name>.zip|<name>.exe` copies one into the Windows Downloads folder of a WSL bench.

What the installer does:

- Installs for the current user, without administrator rights, in `%LOCALAPPDATA%\Programs\Monge3D`. `monge3d-setup-x64.exe /ALLUSERS`, run as administrator, installs in `Program Files` and registers for every user (HKLM) instead. `/S` installs silently.
- Shows the AGPL-3.0-or-later as its licence page, adds a Start menu shortcut, and a desktop shortcut when ticked.
- Registers `.mprt` under the ProgID `Monge3D.Part` (Open with Monge3D, the program's icon) and the thumbnail handler under `.mprt\ShellEx\{e357fccd-a995-4576-b01f-234630154e96}`, in `HKCU\Software\Classes`. A part file opened from the explorer opens in the running Monge3D, or starts it, as File > Open would.
- Appears in Apps & features with its version, the publisher Monge3D contributors, the icon and the size.
- Run over an installed version, it installs in the same folder, after that version's uninstaller has removed its files; settings and autosaved work stay.
- The uninstaller removes the program, its shortcuts and its registration, and keeps `%APPDATA%\Monge3D` (autosave, preferences, work folders) unless "Remove my settings and autosaved work" is ticked. Part files are never removed.

The thumbnail extraction is portable C++ tested on Linux (`ui/dev/thumbnailHandler.test.js`); the COM half, the installer and the association are checked only on Windows.

## Weekly release

`scripts/release` makes the release of the integration branch's tip (decisions 640 and 645): the full test suite, the `.deb`, the Windows installer and the server image built with `MONGE3D_VERSION`, then the forge's main, tag, release, apt repository and container registry, and the website. `scripts/release --rehearse` (with `--skip-tests` if wanted) builds everything and publishes nothing. Logs, artifacts and the summary are in `.logs/release/<version>/`. To run it every Monday at 04:00 Paris time: `cp packaging/release/monge3d-release.{service,timer} ~/.config/systemd/user/ && systemctl --user daemon-reload && systemctl --user enable --now monge3d-release.timer`.

## Visual bench

`scripts/capture <scenario>` serves the interface inside the build container, runs `ui/dev/scenarios/<scenario>.js` in a headless Chromium and writes numbered screenshots. The scenarios are `modeling`, `sketching` and `arcs`. A scenario also asserts what the interface reports, so it fails when a hover, a selection or an operation stops working.

WebGL is rendered in software there. The screenshots show what is drawn; they say nothing about frame rate.

## Measuring big assemblies

The engine writes the cost of each stage of a request when `MONGE3D_TIMINGS=1` is set (stderr), or to the file the variable names: STEP read, transfer, per-part rewrite, building the documents, meshing, saving, and the same split for opening a saved assembly. Unset, it costs nothing.

`engine/tests/synth_step_main.cpp` builds `synth-step` beside the engine: it writes a synthetic STEP assembly (`--parts`, `--occurrences`, `--subassemblies`, `--copies`, `--detail`) that is never stored. `node ui/dev/benchAssembly.js <engine> (<file.step> | --synth "parts=24 ...") [--reopen]` opens it through the protocol as the interface does and prints each step, the engine's split included. The scenario `bigassembly` logs the page's split of the load (meshes, datums, sets) and of the drawing. These are measuring tools, not gates, and the timings of a shared machine vary by tens of percent.

## Sanitizers and known library leaks

Engine tests run under AddressSanitizer, LeakSanitizer and UndefinedBehaviorSanitizer. Open CASCADE has a few leaks of its own; they are listed, each with its reason, in `engine/tests/lsan.supp`. Nothing else is suppressed.

## Complete removal

```bash
scripts/purge-project.sh --dry-run    # list what would be removed
scripts/purge-project.sh              # remove it, after typing the project name
scripts/purge-project.sh --delete-files   # also delete the working tree, after typing its path
```

Resources are selected by the Compose project label and the image label. No prune command is ever run.

Limits, outside the control of the project:

- **Build cache.** The image is built with Docker's default builder, whose cache is shared and cannot be purged per project. A dedicated builder was rejected because it runs by default as a privileged container. The leftover layers are reclaimed by whatever cache clean-up the machine already performs.
- **Base image.** `ubuntu:24.04` is shared and is left in place.
- Docker daemon logs, file system snapshots and backups made by the host.
