---
title: New Study
command: new-study
related: [3d-tetrahedral-mesh, fixed-constraint, solve]
---

# Nouvelle étude

Crée une étude : une analyse d'une pièce avec ses corps, matériaux, maillage, contraintes, chargements et résultats. Une pièce peut en contenir plusieurs.

Application > Simulation, puis onglet Accueil > groupe Étude. Nécessite un corps solide.

Le Navigateur de simulation liste les étapes : Matériau, Maillage, Contraintes, Chargements, Solution et Résultats. Cliquez sur une étape manquante pour ouvrir sa commande. La liste du haut change d'étude.

![Nouvelle étude pour des modes vibratoires](shots/simulation-modal/new-study-modes.png)

## Procédure

1. Ouvrez Application > Simulation.
2. Choisissez Affecter les matériaux dans l'onglet Accueil et donnez un matériau au corps.
3. Créez le maillage, les contraintes et les chargements, puis Résoudre. Voir les pages liées.

## Corps à utiliser

**Corps à utiliser** : Tout le visible, ou Sélectionner avec **Sélectionner un corps**.

## Analyse

**Type d'analyse** :

- **Statique linéaire** : petits déplacements, matériau linéaire.
- **Modes vibratoires** : fréquences et déformées propres. Voir [Modes vibratoires](vibration-modes.md).
- **Thermique** : température en régime permanent. Voir [Analyse thermique](temperature.md).
- **Thermomécanique** : contraintes dues à un Chargement thermique.

Les éléments sont des tétraèdres paraboliques à 10 nœuds. Le Type d'analyse d'une étude ne peut plus changer une fois l'étude créée.

## Température

Thermomécanique. **Température de référence** : 20 °C par défaut, 68 °F dans une pièce en pouces.

## Méthode des valeurs propres

Modes vibratoires. **Méthode** : Lanczos.

- **Nombre de modes voulus** : 6 par défaut, de 1 à 200. Les modes de corps rigide d'une pièce libre comptent.
- **Plage de fréquences** : conserve les modes entre **Fréquence basse (Hz)** (0 par défaut) et **Fréquence haute (Hz)** (1000 par défaut). La fréquence haute doit dépasser la fréquence basse.

## Conseils

- Une contrainte ou un chargement créé sans étude crée « Study 1 » sur tous les corps solides.
- Le maillage et les résultats ne sont pas enregistrés avec la pièce. Ils sont recalculés quand la forme, les paramètres de maillage ou un matériau changent.
- Les résultats périmés restent listés, avec « Solve again » dans le navigateur et « Périmé » dans la légende.
