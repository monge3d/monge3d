---
title: Centerline
command: [centerline, center-mark, 2d-centerline, 3d-centerline, bolt-circle-centerline, circular-centerline, symmetrical-centerline, automatic-centerline]
related: [base-view, quick-dimension, hole-table]
---

# Ligne d'axe

Trace les axes des trous, des cylindres et des pièces symétriques sur les vues d'une mise en plan.

Dans une mise en plan : onglet Accueil > groupe Annotation, dans la liste Ligne d'axe.

![La boîte de dialogue Ligne d'axe 3D](shots/drawingcenterlines/menu-dialog.png)

## Procédure

1. Choisissez Ligne d'axe, puis Marque de centre.
2. Cliquez sur un trou dans une vue. La marque est placée.
3. Pour marquer toute une vue d'un coup, sélectionnez-la et choisissez Ligne d'axe automatique.

## Types

| Type | Sélection |
|---|---|
| Marque de centre | Un cercle ou un arc d'une vue. |
| Ligne d'axe 2D | Deux lignes parallèles. |
| Ligne d'axe 3D | Le contour latéral d'une face cylindrique ou conique. |
| Ligne d'axe de cercle de perçage | De trois à 32 trous, dans le sens trigonométrique, puis Créer. |
| Ligne d'axe circulaire | De trois à 32 trous, dans le sens trigonométrique, puis Créer. |
| Ligne d'axe de symétrie | Un point de début et un point de fin : une extrémité, ou le centre d'un cercle ou d'un arc. |

Toutes les sélections d'une même marque doivent être dans la même vue. Un centre sélectionné deux fois est retiré.

## Paramètres

**Prolongement** : la longueur dont la marque dépasse, 3 si le champ est vide. **Cercle complet** (Ligne d'axe de cercle de perçage et Ligne d'axe circulaire) : désactivé, donne un arc.

## Ligne d'axe automatique

Dernière entrée de la liste. Sélectionnez d'abord une vue sur la feuille ; la commande trace toutes les marques de cette vue.
