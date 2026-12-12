# Ray Traced Studio: lost graphics context (decision 680)

## Reports
1. Main machine: orbiting right after pressing Ray Traced Studio, before any image, gives "graphics context lost".
2. Ubuntu laptop with a small NVIDIA card: context lost after about a minute without moving. The high-performance preference makes no difference.

## Causes found in the code
- `stepRayTrace` deleted the pending tile fence (decision 199) at every restart of the samples. While orbiting, every frame queued a full-size tile (1/9 of the window) plus the whole-window quarter-resolution pass in one draw, without waiting for the GPU. That builds an unbounded GPU backlog with long draws, which is what watchdogs reset (Windows TDR 2 s, i915 preemption, Chromium's GPU watchdog). This matches report 1.
- The denoiser (on by default) filtered the full image in 4 full-size passes on every tile frame, 9 times per sample.
- Each tracer that was created and then dropped (toggle, restore) left its scene on the card. The library's `WebGLPathTracer.dispose` never disposes the path tracing material's uniform textures (BVH, attributes, materials, texture array, IES, env CDF, stratified/blue noise), its program, or the low-res tracer's targets and sobol texture.
- Report 2 is not proven from here. The still path has no per-frame reallocation that I could find. Long single draws (one tile of 1/9 of a full HD window, 5 bounces, heavy BVH) on a weak or integrated card are the likely cause. Under Linux, Chromium's `force_high_performance_gpu` likely has no effect, so the laptop may be tracing on the integrated card: this would explain why the preference changes nothing. Not verified.

## Changes
- `ui/src/render/tracePacing.ts`: `PassBudget`, which sizes each batch in pixels from the time between submission and the fence being signalled. The target is 40 ms; the first batch is 128x128 pixels' worth; after a long batch the budget shrinks to 0.75 of the proportional size; it grows ×1.5 only when a batch that used it came back within 20 ms; the grid is at most 64 a side, and a batch never goes past the end of the sample under way. Also `ContextLosses`: resume from a smaller budget; a 4th loss within 2 min stops the studio for good.
- `ui/src/render/pathTrace.ts`:
  - The fence and pacing now live in `RayTracer.sample()`, which returns false while the GPU is busy.
  - The low-res first pass is tiled under the same budget and never runs alongside a full-size tile.
  - The denoiser result is cached per run and per sample count.
  - `dispose` frees the material's textures and program and the low-res tracer.
  - `pacing` is published as `data-ray-pacing`.
- `ViewportScene.ts`:
  - A restart never drops the fence. A view change while the GPU is busy draws the raster.
  - On context loss, the bar and the status line say it is waiting. On `webglcontextrestored`, a new tracer resumes and the status line says "resumed" until the first sample.
  - If the context is not back within 15 s, the studio says it stopped, and it still resumes if the context returns later.
  - A diagnostic line (phase, pacing, three's memory) goes to the console and `desktop.log`.
  - `data-gl-memory` is published.
- `movie.ts`: the convergence check runs only when the sample count changes, since a sample may now take several calls. High Resolution Image and movies use the same batches.
- `packaging/desktop/main.mjs`: logs `child-process-gone` for the GPU process (reason, exit code).
- French strings; `docs/DECISIONS.md` gets entry 680 and amends 285 and the redraw entry.

## Checked
- Unit tests: `tracePacing.test.ts`.
- Scenarios:
  - `raytrace`: the context is lost during the compile; after restore, rendering resumes by itself.
  - New `raytracepacing`: batches stay within budget while orbiting; `data-gl-memory` is identical after 3 off/on runs; a context that does not come back gives "stopped"; when it is restored later, rendering resumes.
- SwiftShader times are only a proxy.

## Only on her hardware
- Whether report 2 is gone. If not, `desktop.log` now holds the GPU process reason and the pacing state at the loss.
- Which card the laptop uses (Preferences names it). If it is the Intel card, NVIDIA PRIME offload (`__NV_PRIME_RENDER_OFFLOAD=1`, `__GLX_VENDOR_LIBRARY_NAME=nvidia`) is the next thing to try. It is not done blind.

## Gates
- `lint --changed`: ok.
- `test`: green (engine 1720 tests, ui 3270 tests).
- Captures, all passing: raytracepacing, raytrace, raytraceprogress, raytracesave, studiomirrorfloor, studiofloorpick, rendering.
- Graphics memory after three runs (textures|geometries|programs): 8|24|19 each time.
- The window now redraws only when the samples restart or when a sample (or the first pass) completes.
- Software rendering (SwiftShader) is about twice as slow in wall time:
  - raytracesave: 64 samples in 8:05 against 3:50;
  - raytrace: first image at 99 s.
  - Cause: batches stay near 40 ms, and the poll runs once per frame.
  - A real card grows its budget instead.
