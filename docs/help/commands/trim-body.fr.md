---
title: Trim Body, Split Body
command: [trim-body, split-body]
related: [extrude, unite, datum-plane]
---

# Ajuster le corps, Diviser le corps

Ajuster le corps coupe un corps et supprime un côté. Diviser le corps le coupe en corps séparés.

Onglet Accueil > groupe Fonction.

![Ajuster le corps coupant un bloc par un plan](shots/primitives/trim-body-preview.png)

## Procédure

1. Choisissez Ajuster le corps.
2. Sélectionnez le bloc.
3. Sélectionnez un plan de référence qui le traverse.
4. Vérifiez l'aperçu, utilisez Inverser la direction si la mauvaise moitié est conservée, puis OK.

## Cible

**Sélectionner un corps** : le corps à couper.

## Outil

**Option d'outil** :

- **Face ou plan** : une face, un corps surfacique ou un plan de référence. Une face de volume trop courte est prolongée ; une face de feuille représente la feuille entière.
- **Nouveau plan** : construit sur place.
- **Extrusion** (Diviser le corps) : une section et une direction, Normale à la section par défaut.
- **Révolution** (Diviser le corps) : une section, un axe et un point.

Ajuster le corps supprime le côté vers lequel pointe la normale de l'outil. **Inverser la direction** le conserve à la place.

L'outil doit traverser le corps de part en part.
