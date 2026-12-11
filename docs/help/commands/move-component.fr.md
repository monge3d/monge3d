---
title: Move Component
command: [move-component, move, spacemouse-move]
related: [assembly-constraints, explode, add-component]
---

# Déplacer le composant

Déplace ou tourne des composants sans les contraindre. Les contraintes d'assemblage limitent le déplacement.

Onglet Assemblages > groupe Position du composant. Aussi **Déplacer** dans le menu d'un composant.

![Déplacer le composant avec ses poignées](shots/assembly/move-dynamic-handles.png)

## Procédure

1. Choisissez Déplacer le composant et sélectionnez un composant.
2. Réglez Mouvement sur Distance, choisissez l'axe X et tapez 30.
3. Cliquez sur Appliquer pour voir le déplacement, ou sur OK pour terminer.

## Composants à déplacer

**Sélectionner les composants** : dans la fenêtre graphique ou dans le Navigateur d'assemblage.

## Transformer

**Mouvement** :

| Mouvement | Champs |
|---|---|
| Dynamique | Faites glisser une poignée. **Déplacer les poignées seulement** déplace les poignées seules, pour placer le pivot. |
| Distance | **Définir le vecteur** et **Distance**. |
| Angle | Un vecteur, un point d'axe (l'origine du composant par défaut) et **Angle** en degrés. |
| Point à point | Points **De** et **Vers**. |
| Rotation par trois points | Point de pivot, **Point de départ**, **Point d'extrémité** et un vecteur. |
| Aligner l'axe sur le vecteur | Vecteur de départ, **Vers le vecteur**, point de pivot facultatif. |
| Repère à repère | **Du repère** (celui du composant par défaut) et **Vers le repère**. |
| Delta XYZ | **Référence** (Absolu - pièce affichée ou Repère de travail - pièce affichée) et **XC**, **YC**, **ZC**. |

## Copier

**Mode** : Sans copie ou Copier. **Nombre de copies** fixe le nombre de nouvelles instances.

## Détection de collision

**Action en cas de collision** : Aucun, Mettre en évidence les collisions ou Arrêter avant collision. Vérifiée à Appliquer, à OK et pendant le glissement. Absente avec Copier.

## Déplacement SpaceMouse

Case à cocher sous Transformer, visible seulement avec une SpaceMouse branchée. Le capuchon déplace le composant sélectionné au lieu de la vue. Échap rend le capuchon à la vue.

## Conseils

- Quand un éclaté est affiché, la boîte de dialogue devient Modifier l'éclaté et ne propose que Dynamique, Distance, Angle et Delta XYZ. Voir [Éclaté](explode.md).
