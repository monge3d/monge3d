---
title: Raster Image
command: [raster-image]
related: [sketch, datum-plane]
---

# Raster Image

Places a picture (PNG, JPEG, WebP, GIF or BMP) on a plane, planar face or datum plane, to sketch over it.

Tools tab > Utilities group.

The picture is saved in the part and follows its plane. It is drawn under the model, cannot be picked or snapped to, and is not exported.

![A picture placed on a plane](shots/rasterimage/image-placed.png)

## Target Object

The plane, face or datum plane to place the picture on.

## Image Definition

**Browse** for a file, or pick one of the **Images in Part**.

## Orientation

- **Basepoint**: the point of the picture that is placed. Center by default.
- **Insertion Point**: CSYS Origin or User Defined.
- **Reference Direction**: Horizontal or Vertical, with a **Rotation** about the basepoint.

## Size

**Scaling Method**:

- User Defined, the default: **Width** and **Height**, 100 mm, with **Lock Aspect Ratio** on.
- Image Size: one millimetre per pixel.
- **Reference Scaling**: true size from two image points at a known distance. Image point 1 goes onto model point 1, and the picture is scaled, keeping its aspect, so image point 2 lands at the distance of model point 2.

Image points are pixels from the top left corner. When editing, click them on the image with **Specify Image Point 1** and **2**. Model points are typed in millimetres on the plane, or picked on the part with **Specify Model Point 1** and **2**.

To trace a scan at true size:

1. Place it at Image Size.
2. Edit it and choose Reference Scaling.
3. Click both ends of a known dimension on the image.
4. Type model point 1 as 0, 0 and model point 2 at the dimension's length along X.

## Image Settings

- **Color Mode**: RGB, Greyscale or Monochrome.
- **Transparency**: None, From Image (the default), or Pixel Color (White or Black) with a **Tolerance**, 10 by default.
- **Overall Translucency**: 0 to 100, 0 by default.
