---
title: Revolve
command: revolve
related: [extrude, hole, sketch]
---

# Révolution

Fait tourner une section autour d'un axe. La section peut toucher l'axe mais pas le traverser.

Onglet Accueil > groupe Fonction.

![Boîte de dialogue Révolution avec une poignée sur l'angle](shots/handles/revolve-handle.png)

## Coupe

**Sélectionner une courbe** : une esquisse, certaines de ses courbes, des régions, ou des courbes dans l'espace. Une section ouverte donne un corps surfacique.

## Axe

**Définir le vecteur** : une ligne, une arête, un axe de référence, deux points, ou un axe du WCS. **Inverser la direction** le retourne. **Définir le point** place l'axe lorsqu'il n'est pas déduit.

## Limites

**Début** et **Fin** : **Valeur** (un angle) ou **Jusqu'à la sélection** (une face ou un plan). Par défaut : 0 et 360 degrés.

- Fin moins Début doit être supérieur à 0 et au plus égal à 360.
- Une seule limite peut être Jusqu'à la sélection.

Vous pouvez aussi faire glisser la poignée.

![Une section en révolution autour d'une ligne](shots/curvesection/revolve-about-line.png)

## Booléen

**Booléen** : Déduit, Aucun, Unir, Soustraire ou Intersecter. **Sélectionner un corps** désigne la cible. Un corps surfacique, ou une pièce sans volume, prend Aucun.

## Paramètres

**Type de corps** : Volumique ou Feuille. Une section ouverte donne toujours un corps surfacique.

## Aperçu

**Aperçu** montre le résultat. **Afficher le résultat** l'applique sans fermer la boîte de dialogue.
