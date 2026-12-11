---
title: Contacts
command: [contacts, contact-region]
related: [new-study, fixed-constraint, solve]
---

# Contacts

Définit comment les faces en contact des composants tiennent ensemble dans une étude d'assemblage.

Application Simulation > onglet Accueil > groupe Chargements et conditions. Nécessite un assemblage.

![Une paire de contact entre deux composants](shots/simulation-assembly/assembly-contact-pair.png)

## Contacts

Trouve les faces de corps différents qui se touchent et les colle. **Détection automatique** : **Valeur de tolérance**, le plus grand jeu en mm considéré comme un contact, supérieur à 0, 0,01 par défaut.

## Zone de contact

Définit une paire à la main.

- **Contact** : **Sélectionner une face**, d'un côté.
- **Cible** : **Sélectionner une face**, de l'autre côté.
- **Définition** : **Type** Collé ou Sans frottement (libre de glisser et de se séparer, pas de s'interpénétrer). Sans frottement n'est proposé que dans les études de statique linéaire.

Une zone trouvée par Contacts s'ouvre sur sa seule Définition.
