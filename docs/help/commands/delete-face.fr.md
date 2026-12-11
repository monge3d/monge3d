---
title: Delete Face
command: delete-face
related: [move-face, resize-blend]
---

# Supprimer la face

Retire des faces d'un corps volumique et prolonge les faces voisines pour refermer le vide. Supprime trous, raccords, bossages et poches, sur des pièces natives ou importées.

Onglet Accueil > groupe Modélisation directe. Nécessite un corps volumique.

![La boîte de dialogue Supprimer la face avec une face sélectionnée](shots/syncstep/delete-face.png)

## Procédure

1. Choisissez Supprimer la face.
2. Sélectionnez la paroi d'un trou.
3. Cliquez sur OK. Le trou disparaît.

## Type

- **Face** : supprime les faces sélectionnées.
- **Trou** : supprime tous les trous ronds du corps dont le diamètre est au plus **Taille de trou <=** (10 mm par défaut). Sélectionnez n'importe quelle face du corps.

## Face

**Sélectionner une face** désigne les faces. Une face qui ne peut pas partir seule emporte le reste de sa fonction, comme le fond d'un trou borgne.

## Face de fermeture

**Sélectionner une face** (facultatif) : une face plane ou un plan qui ferme le vide à la place. Les faces voisines sont ajustées ou prolongées jusqu'à lui. Utilisez-la là où les faces voisines ne se rejoignent jamais, comme une face plane entre des raccords tangents. Si elles ne se ferment pas sur la face de fermeture, la suppression est refusée.

## Recherche de faces

**Trouver le clone** (décoché par défaut) ajoute des faces semblables à celles sélectionnées, listées dans **Trouvés**. **Correspondance exacte** : même nature, même taille et même aire. **Correspondance approchée** : même rayon.

## En cas de refus

Le message dit pourquoi et les faces sont mises en évidence :

- Une face plane dont les voisines lui sont d'équerre, comme une face d'un bloc : « the faces around it stand square to it, and extended they never meet to close the part ».
- Des faces prolongées qui ne se rejoignent pas.
- Avec une face de fermeture : « the faces around it, trimmed or extended, do not close on the cap ».
