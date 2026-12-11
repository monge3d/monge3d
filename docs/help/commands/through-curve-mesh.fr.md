---
title: Through Curve Mesh
command: through-curve-mesh
related: [through-curves, bridge, offset-surface]
---

# Par maillage de courbes

Crée une feuille passant par un réseau : deux courbes primaires ou plus, croisées par deux courbes transversales ou plus.

Onglet Surface > groupe Surface.

![La boîte de dialogue Par maillage de courbes](shots/surfacemesh/mesh-dialog.png)

## Courbes primaires

Dans l'ordre. **Sélectionner une courbe** pour une courbe primaire, **Ajouter un ensemble** pour la suivante. Un point peut remplacer la première ou la dernière. Les courbes fermées sont admises.

## Courbes transversales

Dans l'ordre, sélectionnées de la même façon. Chacune doit rencontrer chaque courbe primaire à la Tolérance d'intersection près. Avec des courbes primaires fermées, répétez la première courbe transversale en dernier pour fermer le maillage.

## Continuité

**Première primaire**, **Dernière primaire**, **Première transversale** et **Dernière transversale** : **G0 (position)**, ou **G1 (tangence)** ou **G2 (courbure)** avec la face d'une arête de feuille. Les courbes primaires fermées n'admettent que G0.

## Épine

**Sélectionner une courbe** : facultatif. Maintient les lignes transversales dans des plans perpendiculaires à elle. La première et la dernière courbe primaire doivent se trouver dans de tels plans. Non proposé quand un point remplace une courbe primaire ; G0 seulement.

## Options de surface de sortie

**Accentuation**, là où les courbes ne se rencontrent pas : **Les deux** (à mi-chemin), **Primaire** ou **Transversale**.

## Paramètres

**Type de corps** : **Volumique** ferme un maillage fermé sur son pourtour avec des courbes d'extrémité planes ; tout le reste reste une feuille. **Feuille** crée toujours une feuille.

**Tolérance d'intersection** : 0,01 mm par défaut.
