---
title: Move Object, Scale Body
command: [move-object, scale-body]
related: [mirror-geometry, move-face]
---

# Déplacer l'objet, mise à l'échelle du corps

Déplacer l'objet déplace un corps, ou en crée des copies, par un mouvement rigide. Les noms des faces sont conservés : les fonctions suivantes les retrouvent. Mise à l'échelle du corps agrandit ou réduit un corps autour d'un point.

Onglet Accueil > groupe Fonction > **Plus**.

![La boîte de dialogue Déplacer l'objet](shots/primitives/move-object-dialog.png)

## Procédure

1. Choisissez Plus, puis Déplacer l'objet.
2. Sélectionnez un corps.
3. Choisissez Distance, tapez 50, choisissez Copier l'original et 3 copies, puis cliquez sur OK.

## Objets

**Sélectionner un objet** : le corps à déplacer.

## Transformer

**Mouvement** :

| Mouvement | Champs |
|---|---|
| Distance | Un vecteur (ZC du WCS s'il est vide) et Distance (10 mm par défaut). |
| Angle | Un axe (ZC du WCS s'il est vide), un pivot facultatif et Angle (90° par défaut). |
| Point à point | Points De et Vers. |
| Rotation par trois points | Un axe, un pivot facultatif, un point de départ et un point d'arrivée. |
| Aligner l'axe sur le vecteur | Vecteur de départ, pivot facultatif et vecteur d'arrivée. |
| Repère à repère | Repère de départ et repère d'arrivée. |
| Delta XYZ | DX, DY et DZ. |

Chaque vecteur a Inverser la direction. Vous pouvez aussi faire glisser la poignée.

## Résultat

**Résultat** : **Déplacer l'original** ou **Copier l'original** avec **Nombre de copies**. Chaque copie est décalée d'un mouvement de plus que la précédente.

## Mise à l'échelle du corps

Type Uniforme. **Corps**, **Point d'échelle** (l'origine s'il est vide) et **Uniforme**, le facteur, 1,5 par défaut.

## Aperçu

**Aperçu** affiche le résultat. **Afficher le résultat** l'applique sans fermer la boîte de dialogue.
