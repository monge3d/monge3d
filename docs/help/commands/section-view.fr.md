---
title: Section View
command: section-view
related: [base-view, projected-view, quick-dimension]
---

# Vue en coupe

Coupe la pièce selon une ligne de coupe tracée sur une vue parente et montre la coupe hachurée, alignée sur la ligne.

Dans une mise en plan : onglet Accueil > groupe Affichage. Nécessite une vue de base. Choisissez la commande sur une vue en coupe existante pour la modifier.

![Une vue en coupe en cours de placement](shots/drawingsection/section-placing.png)

## Procédure

1. Placez une vue de face avec [Vue de base](base-view.md).
2. Choisissez Vue en coupe et cliquez sur la vue de face.
3. Gardez Simple et cliquez le point par lequel passe la coupe.
4. Déplacez le curseur sur le côté et cliquez pour placer la vue.

## Ligne de coupe

**Définition** : Dynamique. **Méthode** :

| Méthode | Coupe |
|---|---|
| Simple | Droite, par un point. |
| À plans parallèles | Avec des décrochements, par plusieurs points. |
| Demi-coupe | Une moitié seulement. **Moitié coupée** : Gauche ou inférieure, ou Droite ou supérieure. |
| Coupe rabattue | Deux branches autour d'un point de rotation, rabattues à plat. |
| Point à point | Par les points que vous sélectionnez. |

## Ligne de charnière

**Orientation** : Déduite du curseur. **Inverser le sens de coupe** regarde depuis l'autre côté.

## Segments de la ligne de coupe

**Définir l'emplacement** sélectionne les points sur la vue parente. **Retirer le dernier point** annule le dernier. Lorsque vous modifiez une vue Simple ou À plans parallèles, **Segments** : Déplacer, Ajouter un segment ou Supprimer le segment, avec les poignées de la ligne.

## Vue parente

**Sélectionner la vue** : cliquez sur la vue parente sur la feuille.

## Origine de la vue

Sélectionnez le point de coupe, les points de coupe (à plans parallèles), le point de pliage (demi-coupe) ou le point de rotation (coupe rabattue), puis placez la vue. Une vue modifiée garde sa place.

## Conseils

- Un message d'erreur sous les groupes indique pourquoi une coupe échoue, par exemple quand elle manque la pièce.
- Cotez-la comme toute autre vue, avec [Cotes](quick-dimension.md).
