---
title: DCS
command: [dcs, datum-csys]
related: [datum-plane, datum-axis]
---

# DCS

Crée un repère de référence : une origine, trois axes et trois plans, chacun sélectionnable ensuite.

Onglet Accueil > groupe Fonction.

![Repères de référence](shots/datums/datum-systems.png)

## Procédure

1. Choisissez DCS et gardez Repère décalé.
2. Saisissez une translation, par exemple X 50.
3. Cliquez sur OK.

## Type

Repère décalé ; Origine, point X, point Y ; Axe X, axe Y, origine ; Axe Z, axe X, origine ; Axe Z, axe Y, origine ; Plan, axe X, point ; Plan, axe Y, point ; Trois plans ; Repère absolu ; Au WCS.

## Autres groupes, selon le type

- **Repère décalé** : **Repère de référence** (Absolu - pièce affichée, ou Repère sélectionné, que vous désignez), **Translation** (X, Y, Z) et **Rotation** (Angle X, Y, Z en degrés).
- **Origine, point X, point Y** : **Origine**, **Point de l'axe X**, **Point sur le plan XY**.
- **Axe X, axe Y, origine** et les deux types Axe Z : un groupe par axe, chacun avec sa case d'inversion, puis une **Origine** facultative. Le second axe est rendu perpendiculaire au premier.
- **Plan, axe X, point** et **Plan, axe Y, point** : **Plan**, l'axe, et **Origine**, un point projeté sur le plan.
- **Trois plans** : **Plans**, Plan X, Plan Y et Plan Z. L'origine est leur point d'intersection.
- **Repère absolu** et **Au WCS** : rien de plus.

## Conseils

- Affichage du repère, dans l'onglet Affichage, change la façon dont il est dessiné.
