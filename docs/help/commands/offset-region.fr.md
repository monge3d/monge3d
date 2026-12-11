---
title: Offset Region
command: offset-region
related: [move-face, shell]
---

# Décalage de région

Déplace des faces le long de leur normale : une paroi s'épaissit, un trou s'élargit ou se resserre. Les faces voisines suivent.

Onglet Accueil > groupe Modélisation directe. Nécessite un corps solide.

![Décalage de région sur une face d'un bloc](shots/synchronous/offset-region.png)

## Procédure

1. Choisissez Décalage de région.
2. Sélectionnez la paroi d'un trou.
3. Tapez 1 et cliquez sur Inverser la direction si l'aperçu montre le trou varier dans le mauvais sens, puis cliquez sur OK.

## Face

**Sélectionner une face** : les faces à décaler.

## Recherche de faces

**Résultats** liste les faces trouvées. Dans **Paramètres**, **Utiliser la recherche de faces** est activé par défaut. Cochez les relations à utiliser : Coaxial, Tangence, Coplanaire, Axes coplanaires, Rayon égal, Symétrique et Décalage (aucune par défaut). **Référence** fixe le repère de Symétrique : Absolu - pièce de travail ou WCS - pièce de travail.

## Décalage

**Distance** : 2 mm par défaut, différente de 0. Une valeur positive sort du corps. **Inverser la direction** rentre dans le corps.

## Aperçu

**Aperçu** affiche le résultat. **Afficher le résultat** l'applique sans fermer la boîte de dialogue.
