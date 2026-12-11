---
title: Bridge Curve
command: [bridge-curve]
related: [arc-circle, spline, swept]
---

# Courbe de raccord

Relie un point d'une courbe à un point d'une autre par une courbe lisse.

Onglet Courbe > groupe Courbe dérivée.

![La boîte de dialogue Courbe de raccord et son aperçu](shots/bridgecurve/bridge-preview.png)

## Objet de départ et objet d'arrivée

**Sélectionner une courbe**, dans chacun, prend la courbe ou la chaîne de départ et celle d'arrivée.

## Connectivité

**Spécifier la contrainte** bascule entre le **Début** et la **Fin**.

- **Continuité** : **G0 (position)**, **G1 (tangence)** (par défaut) ou **G2 (courbure)**.
- **Position** : **% de longueur d'arc**, **Longueur d'arc** ou **Paramètre** depuis le début de la courbe. S'ouvre à 100 % sur l'objet de départ et à 0 % sur l'objet d'arrivée.
- **Inverser la direction** quitte la courbe, ou y arrive, dans l'autre sens.

## Contrôle de forme

**Méthode** : **Amplitude de tangente**. **Début** et **Fin** (1 par défaut) : plus la valeur est grande, plus la courbe est ample.
