---
title: Through Curves
command: through-curves
related: [extrude, revolve, sketch]
---

# Par courbes

Crée une surface ou un volume passant par une suite de sections.

Onglet Surface > groupe Surface.

![La boîte de dialogue Par courbes](shots/surfacesections/through-curves-dialog.png)

## Coupes

Sélectionnez les courbes de chaque section, puis commencez la suivante. La liste les montre dans l'ordre.

- **Specify Origin Curve (Section 1, 2...)** (facultatif, sections fermées) : la section commence à la courbe sélectionnée. Les sections suivantes qui n'en ont pas commencent au coin le plus proche du début précédent.
- Un point peut remplacer la première ou la dernière section.

## Continuité

Affichée quand les sections d'extrémité sont libres. Continuité à la première et à la dernière section.

## Alignement

Manière dont les sections se correspondent le long de la surface.

## Options de surface de sortie

- **Type de pièce de surface** : Multiple, Unique ou Chaîne à rechercher.
- **Fermé en V** : relie la dernière section à la première.
- **Réglée** : droite entre les sections.
- **Normale aux sections d'extrémité** : pas avec Réglée.
- **De construction** : Normale, Points de spline ou Simple (le moins de travées).
- **Modèle de section** (Simple) : la section choisie fixe les travées. Un modèle lisse peut écarter les autres sections au-delà de la tolérance G0 ; sur un volume, les sections d'extrémité restent toujours dans la tolérance.

## Booléen

Combine un résultat volumique avec un corps existant.

## Paramètres

- **Type de corps** : Volumique ou Feuille.
- **Diviser le résultat le long des courbes limites** : une face par travée ; la forme est inchangée.
- **Régénérer** : Aucun, Degré et tolérance (avec **Degré**), ou Cadrage auto.
- **Degré maximal** (1 à 9) et **Segments maximum** (1 à 200), pour Cadrage auto : le plus petit degré qui respecte la tolérance G0. Refusé si aucun ne convient.
- **G0 (position)** et **G1 (tangence)** : les tolérances.

## Aperçu

**Aperçu** montre le résultat. **Afficher le résultat** l'applique sans fermer la boîte de dialogue.
