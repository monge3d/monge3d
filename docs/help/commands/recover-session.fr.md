---
title: Recover Session
command: recover-session
related: [sketch, extrude]
---

# Récupérer la session

Ouvre le travail non enregistré de la session précédente, dans un onglet à part.

Onglet Fichier > **Récupérer la session**, proposé lorsque la ligne d'état affiche « Travail non enregistré de la session précédente ».

![Une pièce récupérée après un nouveau démarrage](shots/autosave/recovered.png)

## Quand elle est proposée

- Après un nouveau démarrage, si la dernière session avait des modifications jamais enregistrées dans un fichier.
- Pas après un rechargement de la page : un rechargement rouvre les pièces ouvertes.
- Plus une fois la session récupérée.

## Ce qu'elle fait

Ouvre la pièce dans un nouvel onglet, marquée comme modifiée, sous son ancien nom. Une pièce vide jamais modifiée est fermée. Enregistrez la pièce pour la garder.

## Conseils

- Récupérez avant de modifier quoi que ce soit : votre première modification remplace la copie enregistrée.
- Seule la dernière session est conservée.
