---
title: Scene and Lights
command: [lights, scene, scene-preferences, studio, ground-shadow, environment-background]
related: [ray-traced-studio]
---

# Scene and Lights

Set the light the part is shown in, in Studio and [Ray Traced Studio](ray-traced-studio.md).

Render tab > **Scene** group.

![The Lights dialog](shots/studioscene/lights-dialog.png)

## Scene

- **Studio**: Grey Studio (the default), Softbox, Dark Softbox, Cyclorama, Shadow Catcher.
- **Indoor** and **Outdoor**: generated or photographed.

A scene sets environment, background, intensity and ground shadow. Change one by hand and the list reads **Custom**. The scene and its ground are saved with the part. A part saved without a scene opens with the scene last chosen in this browser.

## Scene Preferences

**Scene Preferences** (Scene group) holds every setting of the scene:

- the palette of scenes, a picture for each;
- **Background**: **Environment Background**;
- **Environment**: **Intensity** and **Rotation** about the ground's up;
- **Shadows**: **Ground Shadow**;
- **Ground**: **Ground Visibility**, **Ground Plane** (XC-YC, XC-ZC, YC-ZC, a face or plane, a vector), **Fix Offset** and **Offset**, **Ground Material** (Shadow Catcher, Matte, Glossy, Mirror) with **Roughness** and **Ground Color**. Studio shows the part reflected on a Mirror or Glossy ground; Ray Traced Studio traces every reflecting ground.

## Studio and the scene buttons

These work in the Studio style.

- **Studio** (Display group): draws the part with environment, reflections and shadows.
- **Ground Shadow**: a soft shadow under the part.
- **Environment Background**: shows the blurred environment behind the part.
- **Environment Intensity**: how strongly the environment lights the part.

## Lights

**Lights** adds your own lights to the part. Needs a solid body.

- The row check box turns a light on or off.
- **New Light Type**: Distant, Point, Spot or Area. **New**, **Copy** and **Delete**.
- **Name**, **Type** and **Color**.
- **Intensity**: 0 to 1.
- **Position**: Fixed to Observer or Fixed to Part.
- **Source** (distant) or **Location** (others), and **Target**.
- **Cone Angle**: spot only, 1 to 179 degrees, 40 by default.
- **Width** and **Height**: area only, 100 by default.

OK or Apply saves the lights in the part. The scene's own light is always present.
