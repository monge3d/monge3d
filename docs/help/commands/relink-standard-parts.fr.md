---
title: Relink Standard Parts
command: relink-standard-parts
related: [insert-fastener, reuse-library]
---

# Relier de nouveau les pièces normalisées

Ramène dans le dossier des pièces normalisées les copies de pièces normalisées qu'utilise un assemblage, par exemple après le déplacement d'un assemblage exporté.

Onglet Fichier, programme de bureau. Affiché seulement si l'assemblage ouvert contient de telles copies.

![L'onglet Fichier proposant Relier de nouveau les pièces normalisées](shots/exportassembly/relink-offered.png)

## Ce qu'elle fait

1. Écrit chaque copie dans le dossier des pièces normalisées.
2. Enregistre l'assemblage pour qu'il utilise les pièces de ce dossier.
3. Supprime les copies.

La ligne d'état donne les nombres. Refusé si le dossier des pièces normalisées est sur un autre lecteur que le dossier de travail.
