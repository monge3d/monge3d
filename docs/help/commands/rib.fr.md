---
title: Rib
command: rib
related: [extrude, shell, draft]
---

# Nervure

Ajoute une paroi mince à un volume à partir de courbes planes. Les extrémités ouvertes se prolongent selon leur tangente jusqu'aux faces de la cible.

Onglet Accueil > groupe Fonction > galerie **Plus**.

![La boîte de dialogue Nervure](shots/rib/rib-dialog.png)

## Procédure

1. Esquissez une ligne en travers de l'intérieur d'une boîte évidée.
2. Choisissez Nervure et sélectionnez la ligne.
3. Choisissez Parallèle au plan de la section, saisissez une épaisseur, puis OK.

## Cible

**Sélectionner un corps** : facultatif lorsque la section trouve elle-même le corps.

## Coupe

**Sélectionner une courbe** : une esquisse, des courbes ou des arêtes situées dans un même plan. **Inverser la direction** change le côté vers lequel croît la paroi.

## Parois

- **Parois** : **Perpendiculaire au plan de la section** fait croître la paroi hors du plan ; **Parallèle au plan de la section** remplit le plan jusqu'au corps, comme un gousset.
- **Cote** : **Symétrique** centre l'épaisseur sur la courbe ; **Asymétrique** la place d'un seul côté, inversé par **Inverser le côté de la nervure**.
- **Épaisseur** : 3 mm par défaut.
- **Combiner la nervure à la cible** (activé par défaut) unit la nervure au corps.

## Bouchon

Parois perpendiculaires seulement. **Géométrie** : Depuis la section (le plan de la section) ou Depuis la sélection (un plan parallèle que vous sélectionnez). **Décalage** rapproche le départ du corps.

## Dépouille

Parois perpendiculaires seulement. **Dépouille** : Aucun, ou Utiliser un bouchon : épaisseur maintenue au bouchon, flancs inclinés vers l'extérieur selon **Angle**, 2 degrés par défaut.
