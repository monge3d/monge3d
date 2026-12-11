---
title: Sew, Unsew and Patch
command: [sew, unsew, patch]
related: [trim-sheet, bounded-plane, offset-surface]
---

# Coudre, Découdre et Raccord

Assemblez des corps surfaciques, séparez des corps, ou remplacez une partie d'un corps par un corps surfacique.

Onglet Surface > groupe Combiner. Coudre figure aussi dans le menu Plus de l'onglet Accueil.

![La boîte de dialogue Coudre](shots/surfacecombine/sew-dialog.png)

## Coudre

Assemble des corps surfaciques le long de leurs arêtes communes en un seul corps surfacique, ou en un volume lorsqu'ils se referment.

- **Type** : Feuille.
- **Cible** : **Sélectionner un corps surfacique**.
- **Outil** : **Sélectionner un corps surfacique**. Pas la cible.
- **Paramètres** : **Conserver la cible**, **Conserver l'outil**, **Optimiser les faces**, **Vérifier la tangence**, **Tolérance** (0,000001 mm par défaut).

## Découdre

Sépare un corps surfacique ou un volume en corps surfaciques distincts.

- **Type** : **Arête** (le long des **Arêtes à découdre**) ou **Face** (autour des **Faces à découdre**).

## Raccord

Remplace la région d'un corps située à l'intérieur des arêtes libres d'un corps surfacique par ce corps surfacique. Les arêtes libres doivent reposer sur le corps et former une boucle fermée.

- **Cible** : **Sélectionner un corps**, volumique ou surfacique.
- **Outil** : **Sélectionner un corps surfacique**. Pas la cible.
- **Région cible à enlever** : **Inverser la direction** choisit l'autre côté.
- **Paramètres** : **Tolérance**, 0,01 mm par défaut.

Un volume reste un volume lorsque les faces se referment.
