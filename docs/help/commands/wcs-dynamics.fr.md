---
title: Work Coordinate System
command: [wcs-dynamics, wcs-orient, wcs-origin, rotate-wcs, set-wcs-to-absolute, display-wcs]
related: [dcs, fit, sketch]
---

# Repère de travail

Le repère (axes XC, YC, ZC) auquel se rapportent les coordonnées saisies. Le déplacer ne déplace rien de ce qui existe déjà.

Onglet Outils > groupe WCS.

![Dynamique du WCS avec ses poignées](shots/wcsdynamics/ball-dragged.png)

## Dynamique du WCS

Faites glisser une flèche ou saisissez **Distance XC**, **YC** ou **ZC** pour déplacer ; faites glisser une boule ou saisissez **Angle XC**, **YC** ou **ZC** pour tourner. **Accrochage** (1 mm) et **Accrochage d'angle** (45 degrés) arrondissent le glissement. **Définir l'origine** déplace l'origine sur un point.

## Orientation du WCS

**Type** :

- **Origine, point X, point Y** : l'origine, un point sur XC, un point du côté de YC.
- **Axe X, axe Y, origine** : deux vecteurs, chacun avec son inversion, et l'origine.
- **Plan ou face plane** : **Sélectionner un objet plan**, avec **Inverser la normale**.
- **Repère de l'objet** : **Sélectionner un repère**.
- **Repère absolu**.

## Origine du WCS

Déplace l'origine sur un point, sans changer les axes.

## Faire pivoter le WCS

Le fait tourner autour de l'un de ses axes, choisi dans **À propos**, d'un **Angle**.

## WCS sur absolu et Afficher le WCS

**WCS sur absolu** le remet au repère absolu. **Afficher le WCS** (W) l'affiche ou le masque.
