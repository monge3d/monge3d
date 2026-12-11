---
title: Assistant
command: assistant
related: [record, undo]
---

# Assistant

Une conversation avec un modèle de langage qui modifie la pièce affichée par les outils du journal.

Onglet Affichage > groupe Fenêtre. Programme installé uniquement.

![Un tour de l'Assistant, son journal déplié](shots/assistant/turn.png)

## Paramètres

- **Point d'accès** : choisissez un point d'accès enregistré. **Nouveau** en ajoute un, **Supprimer** le retire.
- **Nom**, **Format** (Compatible OpenAI ou Anthropic), **Adresse**, **Modèle** et **Clé**. La clé n'est plus jamais affichée.
- **Tester** envoie une courte requête et affiche la latence.
- Le badge indique **Local** (cet ordinateur ou un réseau privé) ou **Externe** : la pièce est envoyée à ce serveur.
- **Contexte** : **Envoyer la sélection** envoie les faces, arêtes et sommets sélectionnés avec chaque message. **Envoyer les vues en images** permet au modèle de rendre des vues en images. Les deux sont cochés par défaut.
- **Limites** : **Appels d'outils par tour** arrête un tour après ce nombre d'appels d'outils. Par défaut 20, au moins 1.

## Changer de modèle

Cliquez sur le badge dans l'en-tête du panneau pour choisir un autre point d'accès ou un autre modèle pour le message suivant. La conversation continue avec le nouveau modèle.

## Un tour

Entrée envoie, Maj+Entrée passe à la ligne. **Arrêter** termine le tour après l'appel d'outil en cours. Dépliez une exécution du journal pour voir ce qui a changé.

Un tour est une étape d'annulation. **Annuler le tour** l'annule si rien n'a été fait depuis. **Modifier** suivi du nom d'une fonction ouvre une fonction créée par le tour.
