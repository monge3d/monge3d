---
title: Solve
command: [solve, model-setup-check, create-report, clone, edit-solution-attributes]
related: [new-study, results, fixed-constraint]
---

# Résoudre

Lance l'étude active.

Application Simulation, onglet Accueil > groupe Solution.

![Contrainte de von Mises après Résoudre](shots/simulation/von-mises.png)

## Ce que fait la commande

1. Vérifie le modèle. Les problèmes sont listés dans le nœud Solution du navigateur, et rien n'est résolu.
2. Maille les corps pas encore maillés.
3. Résout l'étude selon son type d'analyse : Statique linéaire, Modes vibratoires, Thermique ou Thermomécanique.

Les étapes affichent un bouton **Arrêter**, qui laisse le maillage et les résultats tels qu'ils étaient.

## Vérification de la configuration du modèle

Groupe Vérifications et informations. Vérifie seulement : matériau manquant, corps libre de bouger, contraintes en conflit. Résultats dans le navigateur et la ligne d'état.

## Créer un rapport

Groupe Solution, et menu de la ligne Solution. Une page HTML, imprimable en PDF : matériaux et limite élastique, maillage, contraintes et chargements, plages de résultats et emplacement du maximum, contrainte maximale comparée à la limite élastique, réactions, images du déplacement et de la contrainte.

## Cloner et modifier les attributs de la solution

Menu de la ligne Solution. Cloner copie l'étude avec ses paramètres de maillage, ses contraintes et ses chargements. Modifier les attributs de la solution, ou un double-clic sur Solution, change les corps et les modes ; le type d'analyse reste le même.

## Après la résolution

Ouvrez l'onglet Résultats. Voir [Résultats](results.md).

## Conseils

- Un corps sans aucune contrainte est refusé, avec ses mouvements libres nommés.
- Un solveur direct est utilisé jusqu'à 300 000 inconnues, un solveur itératif au-delà.
- Il n'y a pas de coefficient de sécurité. La légende de von Mises marque la limite élastique et signale quand le maximum la dépasse.
