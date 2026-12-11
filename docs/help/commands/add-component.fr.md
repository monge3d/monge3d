---
title: Add Component
command: add-component
related: [assembly-constraints, measure]
---

# Ajouter un composant

Place une pièce dans l'assemblage affiché : une pièce ouverte dans la session, un fichier de pièce ou une nouvelle pièce vide.

Onglet Assemblages > groupe Composant. Créez d'abord l'assemblage par Fichier > **Nouveau**, modèle **Assemblage**.

**OK** ajoute et ferme. **Appliquer** ajoute et garde la boîte ouverte. Chaque Appliquer est une étape d'annulation.

![Ajout du carter dans un assemblage](shots/assembly/add-component-casing.png)

## Pièce à placer

**Source** :

- **Pièces chargées** : choisissez dans la liste des pièces ouvertes dans la session. Ctrl et Maj en choisissent plusieurs. **Fichier de pièce** > **Ouvrir…** charge des fichiers `.mprt` dans la liste.
- **Nouvelle pièce** : saisissez son **Nom de la pièce**.

**Nombre** répète chaque pièce, 1 par défaut, 100 au plus. Les copies s'alignent suivant +X.

## Emplacement

**Emplacement dans l'assemblage** :

- **Accrochage** : cliquez un point. Sans clic, le composant va à l'origine absolue.
- **Absolu - pièce de travail** : à l'origine de la pièce de travail.
- **Absolu - pièce affichée** : à l'origine de la pièce affichée.
- **WCS** : au WCS.

En Accrochage, les boutons **Orientation cyclique** tournent le composant :

- **Inverser la direction Z**
- **Pivoter de 90 degrés de X vers Y**
- **Revenir à l'orientation accrochée**
- **Aligner sur le WCS**

![Placé par accrochage, direction Z inversée](shots/assemblynew/add-snap-reversed.png)

## Positionnement

**Positionnement**, appliqué à OK :

- **Emplacement seul** (par défaut) : le composant reste là où Emplacement le met. Une contrainte Fixe est proposée sur le premier composant d'un assemblage.
- **Déplacer** : ouvre [Déplacer le composant](move-component.md) sur les composants ajoutés.
- **Contraindre** : ouvre [Contraintes d'assemblage](assembly-constraints.md), le premier objet à choisir sur les composants ajoutés.

## Paramètres

- **Ensemble de référence** : **Modèle** (par défaut), **Pièce entière**, **Vide**, ou un ensemble de référence de la pièce.
- **Nom du composant** : modifiable quand une seule pièce est ajoutée une seule fois. Sinon chacun prend le nom de sa pièce.

## Conseils

- Positionnez le composant avec [Contraintes d'assemblage](assembly-constraints.md).
- Un fichier de pièce déposé sur le Navigateur d'assemblage est chargé et listé ici.
