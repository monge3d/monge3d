---
title: Datum Plane
command: datum-plane
related: [datum-axis, dcs, mirror-feature, sketch]
---

# Plan de référence

Crée un plan de référence sur lequel esquisser, par rapport auquel faire une symétrie, à utiliser comme limite ou contre lequel placer des composants. Il suit ce qui le définit.

Onglet Accueil > groupe Fonction.

![Plans de référence](shots/datums/datum-planes.png)

## Procédure

1. Choisissez Plan de référence.
2. Sélectionnez une face plane. Le type devient un décalage.
3. Tapez une distance et cliquez sur OK.
4. Esquissez sur le nouveau plan.

## Type

Déduit (par défaut), À une distance, À un angle, Bissectrice, Courbes et points, Tangence, Deux droites, Par l'objet, Point et direction, Sur la courbe, Plan YC-ZC, Plan XC-ZC, Plan XC-YC, Par équation.

## Objets définissant le plan

Type Déduit uniquement. **Sélectionner un objet** : faces, plans, arêtes, axes, courbes et points. La boîte de dialogue indique ce qu'elle a déduit, et affiche un groupe Décalage ou Angle si besoin.

## Autres groupes, par type

- **À une distance** : **Référence plane**, puis **Décalage** avec une **Distance**.
- **À un angle** : **Référence plane**, **Par l'axe**, puis **Angle** en degrés.
- **Bissectrice** : **Premier objet plan**, **Second objet plan**, puis **Paramètres** : **Autre solution** et **% entre plans parallèles**.
- **Courbes et points** : **Sous-type** Trois points, Deux points, Point et courbe/axe, ou Point et plan/face.
- **Tangence** : **Sous-type** Angle par rapport au plan, Une face, Point de passage ou Par la ligne, sur une face cylindrique ou sphérique.
- **Deux droites** : **Première ligne** et **Seconde ligne**.
- **Par l'objet** : une face plane, un plan ou une courbe plane, ou un objet linéaire auquel le plan est normal.
- **Point et direction** : **Point de passage** et **Normale**.
- **Sur la courbe** : **Courbe**, **Position sur la courbe** (% de longueur d'arc, Longueur d'arc, Pourcentage du paramètre ou Point de passage) et **Orientation sur la courbe**.
- **Plan YC-ZC**, **Plan XC-ZC**, **Plan XC-YC** : les plans du repère de travail, avec un groupe **Décalage** et sa **Distance**.
- **Par équation** : **Coefficients** a, b, c, d de a X + b Y + c Z = d.

## Orientation du plan

**Inverser la direction** retourne la normale.

## Aperçu

**Aperçu** montre le plan.
