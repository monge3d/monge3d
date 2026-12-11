---
title: Unite, Subtract, Intersect
command: [unite, subtract, intersect]
related: [extrude, shell]
---

# Unir, Soustraire, Intersecter

Combinez des corps volumiques.

- **Unir** ajoute les outils à la cible.
- **Soustraire** retire les outils de la cible.
- **Intersecter** garde ce que la cible et les outils ont en commun.

Onglet Accueil > groupe Fonction.

![La boîte de dialogue Unir](shots/primitives/unite-dialog.png)

## Procédure

1. Créez deux blocs qui se chevauchent.
2. Choisissez Soustraire, sélectionnez le premier bloc comme cible et le second comme outil.
3. Cliquez sur OK. Le second bloc laisse une poche dans le premier.

## Cible

**Sélectionner un corps** : le corps qui garde son nom.

## Outil

**Sélectionner un corps** : les corps outils. Pas la cible.

## Paramètres

- **Conserver la cible** : garde aussi une copie de la cible d'origine.
- **Conserver l'outil** : garde les corps outils.

## Aperçu

**Aperçu** montre le résultat. **Afficher le résultat** l'applique sans fermer la boîte de dialogue.

## Conseils

- Extrusion et Révolution ont un groupe Booléen qui fait cela en une seule étape.
