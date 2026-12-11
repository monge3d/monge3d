---
title: Scene and Lights
command: [lights, scene, scene-preferences, studio, ground-shadow, environment-background]
related: [ray-traced-studio]
---

# Scène et lumières

Réglez l'éclairage de la pièce, en Studio et en [Studio à lancer de rayons](ray-traced-studio.md).

Onglet Rendu > groupe **Scène**.

![La boîte Lumières](shots/studioscene/lights-dialog.png)

## Scène

- **Studio** : Studio gris (par défaut), Softbox, Softbox sombre, Cyclorama, Récepteur d'ombre.
- **Intérieur** et **Extérieur** : générées ou photographiées.

Une scène fixe l'environnement, l'arrière-plan, l'intensité et l'ombre au sol. Modifiez l'un d'eux à la main et la liste affiche **Personnalisé**. La scène et son sol sont enregistrés avec la pièce. Une pièce enregistrée sans scène s'ouvre avec la dernière scène choisie dans ce navigateur.

## Préférences de scène

**Préférences de scène** (groupe Scène) regroupe tous les réglages de la scène :

- la palette des scènes, une vignette pour chacune ;
- **Arrière-plan** : **Arrière-plan d'environnement** ;
- **Environnement** : **Intensité** et **Rotation** autour de la verticale du sol ;
- **Ombres** : **Ombre au sol** ;
- **Sol** : **Visibilité du sol**, **Plan du sol** (XC-YC, XC-ZC, YC-ZC, une face ou un plan, un vecteur), **Fixer le décalage** et **Décalage**, **Matériau du sol** (Récepteur d'ombre, Mat, Brillant, Symétrie) avec **Rugosité** et **Couleur du sol**. Le Studio montre la pièce reflétée sur un sol Symétrie ou Brillant ; le Studio à lancer de rayons trace tous les sols réfléchissants.

## Studio et les boutons de scène

Ils agissent dans le style Studio.

- **Studio** (groupe Affichage) : dessine la pièce avec environnement, reflets et ombres.
- **Ombre au sol** : une ombre douce sous la pièce.
- **Arrière-plan d'environnement** : affiche l'environnement flouté derrière la pièce.
- **Intensité de l'environnement** : force avec laquelle l'environnement éclaire la pièce.

## Lumières

**Lumières** ajoute vos propres lumières à la pièce. Nécessite un corps volumique.

- La case de la ligne allume ou éteint une lumière.
- **Type de la nouvelle lumière** : Distante, Point, Projecteur ou Aire. **Nouveau**, **Copier** et **Supprimer**.
- **Nom**, **Type** et **Couleur**.
- **Intensité** : de 0 à 1.
- **Position** : Fixée à l'observateur ou Fixée à la pièce.
- **Source** (distante) ou **Emplacement** (autres), et **Cible**.
- **Angle du cône** : projecteur seulement, de 1 à 179 degrés, 40 par défaut.
- **Largeur** et **Hauteur** : aire seulement, 100 par défaut.

OK ou Appliquer enregistre les lumières dans la pièce. La lumière propre à la scène est toujours présente.
