---
title: Journals and Movies
command: [record, stop-recording, pause-recording, edit, turntable]
related: [animation, expressions]
---

# Journaux et films

Enregistrez vos commandes dans un journal (onglet Outils > groupe Journal), ou la fenêtre graphique dans un film (onglet Rendu > groupe Film).

![L'éditeur de journal après un enregistrement](shots/journal/recorded.png)

## Journal

- **Enregistrer** démarre l'enregistrement des commandes.
- **Arrêter l'enregistrement** le termine et ouvre le journal dans l'éditeur.
- **Modifier** ouvre l'éditeur de journal.

## Éditeur de journal

- **Nom** et langue : JavaScript ou Python.
- **Ouvrir** et **Enregistrer** lisent et écrivent des fichiers de journal.
- **Exécuter** joue le journal sur la pièce affichée, en une seule étape d'annulation. **Arrêter** l'interrompt.
- Cliquez à côté d'une ligne pour poser un point d'arrêt. **Pas à pas détaillé**, **Pas à pas principal**, **Pas à pas sortant**, **Exécuter jusqu'à la ligne** et **Continuer** avancent pas à pas, avec les variables affichées.
- La console exécute une instruction à la fois. La sortie montre ce que le journal affiche.

## Film

Nécessite un navigateur doté d'un encodeur vidéo.

- **Enregistrer** ouvre Enregistrer un film : **Nom du fichier**, **Format** (WebM VP9 ou WebM AV1), **Zone de capture** et **Images par seconde**. **Enregistrer**, dans la boîte de dialogue, démarre l'enregistrement.
- **Suspendre l'enregistrement** met en pause et **Reprendre l'enregistrement** reprend ; **Arrêter l'enregistrement** enregistre le film.
- **Plateau tournant** enregistre un tour complet de la vue : **Axe** (Verticale à l'écran, ou Vecteur défini avec **Inverser la direction**), **Direction** (Sens antihoraire ou Sens horaire), **Durée** (8 s par défaut), **Taille**, **Largeur**, **Hauteur**, **Images par seconde** et **Arrière-plan**.
