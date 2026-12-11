---
title: Thermal Analysis
command: [temperature, convection, heat-flux, heat-generation, temperature-load]
related: [new-study, solve, results, fixed-constraint]
---

# Analyse thermique

Calcule la température en régime permanent d'une pièce. Choisissez **Thermique** comme Type d'analyse dans [Nouvelle étude](new-study.md).

Application Simulation, onglet Accueil > groupe Chargements et conditions. Études thermiques seulement.

Une face sans condition est isolée. L'étude demande au moins une Température ou une Convection. Les températures sont en degrés Celsius (Fahrenheit dans une pièce en pouces) ; les autres unités suivent la pièce.

![La boîte de dialogue Température](shots/simulation-thermal/temperature-dialog.png)

## Procédure

1. Choisissez Thermique dans Nouvelle étude et donnez un matériau au corps.
2. Créez le maillage.
3. Choisissez Température et sélectionnez la face chaude, puis Convection et sélectionnez les faces refroidies.
4. Choisissez Résoudre.

## Objets du modèle

Température, Convection et Flux thermique. **Sélectionner une face** : les faces sur lesquelles agit la condition.

## Amplitude

- **Température** : maintient les faces à cette valeur.
- **Flux thermique** : en W/m2, positif quand il chauffe la pièce. Zéro est refusé.

## Propriétés

Convection seulement. **Coefficient de convection** (W/(m2 K), supérieur à 0) et **Température ambiante**.

## Corps

Génération de chaleur seulement. **Corps** : Tous les corps de l'étude, ou Sélectionner avec **Sélectionner un corps**. Sous **Amplitude**, **Génération de chaleur** en W/m3. Zéro est refusé.

## Chargement thermique

Études thermomécaniques. **Chargement thermique** maintient des corps à une **Température** pour qu'ils se dilatent. **Corps** : Tous les corps de l'étude ou Sélectionner. Par défaut 100 degrés Celsius.

## Matériau

Chaque corps demande un matériau doté d'une conductivité thermique. Les matériaux de la bibliothèque en ont une.

## Résultats

**Définir le résultat** : Température - nodale, Flux de chaleur - nodal (amplitude, X, Y, Z). **Vecteurs de flux** dessine des flèches. Déformation, Non déformé et Animer ne sont pas disponibles.

Le nœud Résultats du navigateur donne la plage de températures, le flux le plus fort et la chaleur apportée par chaque condition, en W. **Équilibre**, leur somme, doit être proche de 0.

## Conseils

- Là où deux conditions Température se rejoignent, les nœuds communs prennent la moyenne.
- Un corps tenu par aucune Température ni Convection est refusé.
- Pas de rayonnement ni de régime transitoire. Pour les contraintes thermiques, utilisez une étude Thermomécanique.
