---
title: Assembly Clearance
command: [assembly-clearance, simple-interference]
related: [assembly-constraints, move-component, measure]
---

# Jeu d'assemblage

Trouve les paires de composants qui interfèrent, se touchent, s'englobent ou sont plus proches qu'une distance de sécurité.

Onglet Assemblages > groupe Analyse de jeu, ou onglet Analyse > groupe Interférence.

![Un axe dans la zone de jeu](shots/assemblymeasure/clearance-soft.png)

## Procédure

1. Choisissez Jeu d'assemblage.
2. Réglez la zone, par exemple 0,5.
3. Cliquez sur Appliquer et lisez le navigateur.

## Ensemble de jeu

Choisissez une analyse enregistrée dans **Ensemble de jeu**, ou commencez-en une avec **Nouvel ensemble**.

## Objets à analyser

**Collection** : Tous les objets ou Objets sélectionnés. Avec Objets sélectionnés, désignez-les dans **Sélectionner les composants**.

## Zones de sécurité

**Zone de jeu par défaut** : la distance en dessous de laquelle deux composants sont trop proches. Par défaut 0.

## Exceptions

Les paires ignorées ou autorisées, chacune avec un bouton Retirer.

## Navigateur de jeu

Après Appliquer, une ligne par paire avec son type (Interférence, Inclusion, Contact, Jeu insuffisant ou Libre) et une valeur. Cliquez sur une ligne pour la sélectionner.

- **Ignorer** écarte la paire des analyses suivantes.
- **Autoriser le contact**, sur une paire en contact, l'accepte.
- **Créer un corps d'interférence** fait du volume commun de la ligne sélectionnée, ou de toutes les lignes, un corps de l'assemblage.

## Interférence simple

Onglet Analyse > groupe Interférence, ou onglet Assemblages > groupe Analyse de jeu. **Premier corps** et **Second corps** prennent chacun un composant avec tous ses corps. **Résultats du contrôle d'interférence** indique s'ils interfèrent.

## Conseils

- Un grand assemblage peut ne pas être entièrement contrôlé dans le temps imparti. La boîte de dialogue indique combien de paires n'ont pas été atteintes.
