---
title: Results
command: [results, deformation, undeformed, show-mesh, max-min, iso-lines, flux-vectors, section, animate, update-contour-range, export-animation, identify, return-to-model]
related: [solve, new-study]
---

# Résultats

Affiche un champ résolu sur le maillage déformé, avec une légende. Valeurs en mm et MPa, ou en pouces et psi.

Application Simulation, onglet Résultats.

![Contours par bandes sur la forme déformée](shots/simulation/deformed-banded.png)

## Vue de post-traitement

- **Résultats** affiche le contour. **Définir le résultat** choisit le champ : Déplacement nodal (amplitude, X, Y, Z) et Contrainte (Von Mises, principales max, moyenne et min) ; Température et Flux thermique pour une étude thermique ; Température et Déformation thermique en plus pour une étude thermomécanique ; Pression de contact et État de contact avec du contact. Une étude modale n'affiche que le Déplacement.
- **Contour** : Lisse ou Par bandes (dix bandes).

## Mode

Études modales. **Mode** choisit la déformée modale affichée ; **Mode précédent** et **Mode suivant** passent de l'une à l'autre.

## Déformation

**Déformation** dessine le maillage déformé. **Type d'échelle** : % du modèle (le plus grand déplacement en pourcentage de la taille du modèle, 5 par défaut) ou Absolu (un facteur, 1 par défaut). **Échelle** est la valeur. Les études thermiques n'ont pas de groupe Déformation.

## Affichage

- **Non déformé** : contour de la pièce d'origine. Nécessite Déformation.
- **Afficher le maillage** : arêtes des éléments.
- **Max/Min** : repère les valeurs la plus grande et la plus petite.
- **Isolignes** : lignes d'égale valeur.

## Vecteurs

Études thermiques. **Vecteurs de flux** dessine des flèches de flux thermique ; **Densité** règle leur nombre.

## Coupe

**Coupe** coupe le résultat par le Plan YZ, le Plan XZ ou le Plan XY, déplacé par **Décalage** (de 0 à 100 %), ou Défini par l'utilisateur : une **Face**, un **Point**, un **Plan** ou une **Arête**, avec un **Vecteur**. **Inverser** montre l'autre côté.

## Animation

**Animer** joue de la forme non déformée à la pleine échelle, puis revient. La légende couvre tout le cycle.

**Mettre à jour la plage des contours** ajuste la légende à chaque image, pendant l'animation et dans Exporter l'animation.

**Exporter l'animation** (groupe Exporter) écrit un film WebM : **Format**, **Images par seconde**, **Type d'échelle**, **Échelle de déformation** et **Taille**.

## Outils

**Identifier** lit la valeur au nœud le plus proche du curseur.

## Contexte

**Retour au modèle** revient à la pièce avec ses contraintes et ses chargements.

## Conseils

- La légende affiche « Périmé : résoudre à nouveau » lorsque l'étude a changé depuis sa résolution.
