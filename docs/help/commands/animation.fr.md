---
title: Animation
command: [animation, animation-movie]
related: [expressions, record, assembly-constraints]
---

# Animation

Anime une pièce ou un assemblage en pilotant des expressions ou des contraintes au cours du temps.

Onglet Outils > groupe Animation. Les études sont enregistrées avec la pièce.

![La boîte Animation](shots/animation/animation-dialog.png)

## Étude

Choisissez une étude dans la liste, **Nouveau**, **Renommer** ou **Supprimer**. Réglez son **Nom**, ses **Images par seconde** et sa **Durée** en secondes. **Enregistrer** garde l'étude avec la pièce.

## Pistes

Choisissez une expression ou une contrainte dans la liste, puis **Ajouter une piste**. Chaque piste la pilote **De** une valeur **Vers** une autre, à partir de **Début** pendant **Durée** secondes, avec une loi d'accélération. **Aller-retour** revient à la première valeur. À partir de deux pistes, **En séquence** les joue l'une après l'autre ; **En parallèle** les joue ensemble.

## Effets

Choisissez un **Effet** et un objet, puis **Ajouter un effet** :

- Déplacer : **Distance** et **Rotation**, suivant une direction X, Y, Z.
- Translucidité : **De** et **Vers**.
- Couleur : **De** et **Vers**.
- Le long de la trajectoire : Fixe ou Suivre la trajectoire. **Trajectoire depuis la sélection** prend les arêtes sélectionnées comme trajectoire.
- Coupe : **De** et **Vers**, suivant une direction X, Y, Z, sans objet.

Chaque effet a ses propres **Début** et **Durée**.

## Caméra

**Ajouter une clé** garde la vue courante à un instant en secondes, avec une loi d'accélération.

## Chronologie

Des barres représentent les pistes et les effets : faites glisser une barre pour la déplacer, son extrémité pour l'étirer. **Calculer** calcule d'abord les images ; **Annuler** l'interrompt. Ensuite, lisez, mettez en pause, avancez image par image ou faites glisser le long de la chronologie. **Boucle** reprend la lecture au début ; **Vitesse** va de 0,25 x à 4 x. Les images en échec sont marquées en rouge.

## Film d'animation

Onglet Rendu > groupe Film. **Film d'animation** écrit un film WebM d'une animation enregistrée.
