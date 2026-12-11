---
title: Ray Traced Studio
command: [ray-traced-studio, ray-traced-studio-preferences, denoiser]
related: [lights]
---

# Ray Traced Studio

Path traces the Studio scene: reflections, refraction through glass and soft light. The image refines while the view is still and restarts when the view or model changes; the status line counts the samples gathered against their target.

Render tab > Display group. Enters Studio if needed; press again to go back to Studio.

![A spot light traced in Ray Traced Studio](shots/raytrace/spot-light-traced.png)

## Progress

A bar at the bottom left reads **Rendering...** and shows the samples against the target and the time spent. The first image comes at a quarter resolution, then refines.

- **Pause** keeps the image; **Resume** continues. A change of the view starts again.
- **Restart** starts the samples again.
- **Save Image** saves the image as shown, a PNG of the window's size, without tracing again.
- **Preferences** opens Ray Traced Studio Preferences.

## Preferences

**Ray Traced Studio Preferences** (Display group or the bar) apply at once and are kept.

- **Quality**: Draft, Medium (the default), High or Final set samples, bounces, denoiser and render scale, as for a High Resolution Image. Any other setting reads **Custom**.
- **Render Duration**: Number of Samples, up to **Samples** (64 by default, 1 to 4096), or Time Limited, with a **Time Limit** as HH:MM:SS, up to 23:59:59. With **Stop at Target** off, refining goes on until paused.
- **Maximum Bounces**: reflections or refractions per path, 1 to 32, 5 by default. Glass seen through glass needs more.
- **Render Scale**: share of the pixels traced in each direction. 50 % is four times faster, less sharp.
- **Denoiser**: smooths noise but keeps edges sharp. On by default, also a button in the Display group. The background is not denoised.
- **Exposure**: in stops, from -2 to +2 EV.
- **Scene Preferences** opens the settings of the scene and its ground.

## Graphics card

**Graphics Card** names the card in use and, in the desktop application, every adapter found, the active one marked.

- **High-Performance Graphics Card** (on by default, also in File, Preferences): uses the discrete card of a laptop with two. Takes effect at the next start. On Windows it also sets Monge3D to **High performance** in Settings, System, Display, Graphics.
- **Graphics Interface** (Windows, next start): **OpenGL**, the default, compiles the shaders in about ten seconds. **Direct3D 11** takes a minute or more; use it if OpenGL draws wrongly.

The desktop application writes `desktop.log` in `%APPDATA%\Monge3D`: adapters found and the time to the first image.
