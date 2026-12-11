---
title: Export PDF, DXF, SVG and Images
command: [export-pdf, export-dxf, export-svg, export-image, high-resolution-image]
related: [import-step, base-view, ray-traced-studio]
---

# Exporter en PDF, DXF, SVG et images

Écrivez une feuille de mise en plan ou la fenêtre graphique dans un fichier.

![The Export Image dialog](shots/exportimage/image-dialog.png)

## Feuille de mise en plan

Dans une mise en plan, Fichier > Exporter > **Feuille de mise en plan** écrit la feuille affichée en **PDF**, **AutoCAD DXF** ou **SVG**. Il faut une mise en plan (Fichier > Nouveau, onglet Mise en plan).

## Exporter l'image

Fichier > Exporter > **Image** enregistre la fenêtre graphique en image.

- **Exporter vers** : **Nom du fichier** et **Type de fichier**, PNG ou JPEG.
- **Options** : **Taille de l'image** (Fenêtre graphique, 2 x fenêtre, 4 x fenêtre ou Largeur personnalisée, 1920 px par défaut), **Arrière-plan** (Courant, Blanc, ou Transparent pour un PNG), **Arêtes lisses**, **Inclure les références et les repères**.

## Image haute résolution

Onglet Rendu > groupe Image. Calcule la scène Studio en plus grand que la fenêtre.

- **Exporter vers** : **Nom du fichier** et **Format**, PNG ou JPEG.
- **Image** : **Rendu** (Style courant ou Studio à lancer de rayons), **Taille de l'image** (Fenêtre graphique, 2 x fenêtre, 4 x fenêtre, ou Largeur et hauteur), puis **Arrière-plan**, **Arêtes lisses** et **Inclure les références et les repères** comme dans Exporter l'image.
- Avec Largeur et hauteur : **Unités** (Pixels, Millimètres ou Pouces), **Format de feuille** (A4 à A0, ANSI A à D) et **Points par pouce** (72, 150 ou 400).

Avec **Rendu** sur Studio à lancer de rayons, l'image est calculée par tracé de chemins, **Qualité** fixe le nombre d'échantillons et la boîte de dialogue les compte. **Arêtes lisses** et **Inclure les références et les repères** sont alors masqués.
