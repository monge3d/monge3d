---
title: Chamfer
command: chamfer
related: [edge-blend, hole, extrude]
---

# Chanfrein

Chanfreine des arêtes par une distance, deux distances, ou une distance et un angle. Chaque ensemble d'arêtes a ses propres valeurs.

Onglet Accueil > groupe Fonction. Nécessite un corps solide.

![Chanfrein à deux distances](shots/detail/chamfer-asymmetric.png)

## Arête

**Sélectionner une arête** sélectionne les arêtes de l'ensemble courant. Maj+clic désélectionne. La règle Courbes tangentes prend toute la chaîne tangente.

**Section transversale** :

| Section transversale | Champs |
|---|---|
| Symétrique | Distance |
| Asymétrique | Distance 1 et Distance 2 |
| Décalage et angle | Distance et Angle |

Valeurs par défaut : 2 mm, seconde distance 4 mm, angle 45 degrés. Toutes les valeurs doivent être strictement positives. **Inverser la direction** permute les côtés d'un chanfrein Asymétrique ou Décalage et angle.

**Ajouter un ensemble** crée un autre ensemble dès que l'ensemble courant a des arêtes. À partir de deux ensembles, une **Liste** affiche chacun avec ses valeurs et son nombre d'arêtes. Cliquez sur un ensemble pour le modifier. La section transversale s'applique à tous les ensembles.

Toutes les arêtes d'un même chanfrein doivent appartenir à un seul corps. Un chanfrein plus large qu'une face voisine de son arête est refusé.

## Paramètres

**Méthode de décalage** : Décaler les arêtes le long des faces.

## Aperçu

**Aperçu** montre le résultat. **Afficher le résultat** l'applique sans fermer la boîte de dialogue.
