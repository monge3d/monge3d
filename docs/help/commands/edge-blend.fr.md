---
title: Edge Blend
command: edge-blend
related: [chamfer, hole, extrude]
---

# Arrondi d'arête

Arrondit des arêtes par un raccord circulaire ou conique, tangent (G1) aux faces de part et d'autre. Chaque ensemble d'arêtes a son propre rayon, et un raccord circulaire peut faire varier son rayon le long d'une arête.

Onglet Accueil > groupe Fonction. Nécessite un corps volumique.

![Arrondi d'arête avec deux ensembles](shots/detail/edge-blend-two-sets.png)

## Arête

**Forme** : Circulaire ou Conique.

Un raccord conique touche les faces là où le toucherait un raccord circulaire du **Rayon de limite**. **Méthode conique** : **Frontière et rho**, **Frontière et centre** ou **Centre et rho**.

- **Rho**, entre 0 et 1 : petit, il est plat ; proche de 1, il épouse le coin ; 0,5 donne une parabole.
- **Rayon central** : le raccord circulaire par le milieu duquel passe la conique. Égal au Rayon de limite, il donne un cercle.

Un raccord conique ne suit que des arêtes droites entre des plans ou des cercles autour d'un axe, se termine sur des faces planes ou sur un autre raccord conique, et n'accepte pas de rayon variable.

**Sélectionner une arête** désigne les arêtes de l'ensemble courant. Maj+clic désélectionne. La règle Courbes tangentes prend toute la chaîne tangente.

**Radius 1**, **Radius 2**... : le rayon de l'ensemble courant, supérieur à 0, 3 mm par défaut.

**Ajouter un ensemble** commence un autre ensemble dès que l'ensemble courant a des arêtes. À partir de deux ensembles, une **Liste** montre chacun avec son rayon et son nombre d'arêtes. Cliquez sur un ensemble pour le modifier ou le retirer.

Toutes les arêtes d'un même Arrondi d'arête doivent appartenir à un seul corps.

## Débordement

Un raccord plus large qu'une face voisine roule sur l'arête opposée de cette face lorsque cette arête est droite entre des faces planes aux faces d'extrémité d'équerre. Des raccords qui se chevauchent, comme les deux arêtes d'une rainure étroite, s'ajustent l'un à l'autre. Les autres raccords plus larges qu'une face sont refusés.

## Rayon variable

**Définir le nouvel emplacement** désigne un point sur une arête de l'ensemble. Donnez à chaque point un **V Radius 1**, **V Radius 2**... et un **% Arc Length 1**, **% Arc Length 2**... le long de son arête.

## Aperçu

**Aperçu** montre le raccord. **Afficher le résultat** l'applique sans fermer la boîte de dialogue.
