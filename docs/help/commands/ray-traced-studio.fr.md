---
title: Ray Traced Studio
command: [ray-traced-studio, ray-traced-studio-preferences, denoiser]
related: [lights]
---

# Studio à lancer de rayons

Calcule la scène Studio par tracé de chemins : reflets, réfraction à travers le verre et lumière douce. L'image s'affine tant que la vue reste immobile et repart de zéro quand la vue ou le modèle change ; la barre d'état compte les échantillons calculés face à l'objectif.

Onglet Rendu > groupe Affichage. Passe en Studio si besoin ; cliquez à nouveau pour revenir à Studio.

![Un spot calculé dans le studio à lancer de rayons](shots/raytrace/spot-light-traced.png)

## Progression

Une barre en bas à gauche affiche **Rendering...**, les échantillons calculés face à l'objectif et le temps écoulé. La première image arrive au quart de la résolution, puis s'affine.

- **Pause** garde l'image ; **Reprendre** reprend. Un changement de vue fait repartir le calcul.
- **Restart** recommence les échantillons.
- **Save Image** enregistre l'image telle qu'affichée, en PNG à la taille de la fenêtre, sans nouveau calcul.
- **Preferences** ouvre Préférences du studio à lancer de rayons.

## Préférences

Les **Préférences du studio à lancer de rayons** (groupe Affichage ou barre de progression) s'appliquent immédiatement et sont conservées.

- **Qualité** : Dépouille, Moyen (par défaut), Haut ou Finale règlent les échantillons, les rebonds, le débruiteur et l'échelle du rendu, comme pour une image haute résolution. Tout autre réglage affiche **Personnalisé**.
- **Durée du rendu** : Nombre d'échantillons, jusqu'à **Échantillons** (64 par défaut, de 1 à 4096), ou Durée limitée, avec une **Durée limite** au format HH:MM:SS, jusqu'à 23:59:59. Avec **Arrêter à l'objectif** désactivé, l'affinage continue jusqu'à la pause.
- **Rebonds maximum** : réflexions ou réfractions par chemin, de 1 à 32, 5 par défaut. Un verre vu à travers un verre en demande davantage.
- **Échelle du rendu** : part des pixels calculés dans chaque direction. À 50 %, le calcul est quatre fois plus rapide, mais moins net.
- **Débruiteur** : lisse le bruit en gardant les arêtes nettes. Activé par défaut, aussi disponible en bouton dans le groupe Affichage. L'arrière-plan n'est pas débruité.
- **Exposition** : en diaphragmes, de -2 à +2 EV.
- **Préférences de scène** ouvre les réglages de la scène et de son sol.

## Carte graphique

**Carte graphique** indique la carte utilisée et, dans l'application de bureau, toutes les cartes détectées, la carte active étant signalée.

- **Carte graphique haute performance** (activée par défaut, aussi dans Fichier, Préférences) : utilise la carte dédiée d'un ordinateur portable qui en a deux. Prend effet au prochain démarrage. Sous Windows, elle règle aussi Monge3D sur **Hautes performances** dans Paramètres, Système, Écran, Graphiques.
- **Interface graphique** (Windows, au prochain démarrage) : **OpenGL**, par défaut, compile les shaders en une dizaine de secondes. **Direct3D 11** prend une minute ou plus ; utilisez-le si OpenGL dessine mal.

L'application de bureau écrit `desktop.log` dans `%APPDATA%\Monge3D` : cartes détectées et temps jusqu'à la première image.
