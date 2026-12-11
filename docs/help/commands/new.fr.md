---
title: Files
command: [new, open, save, save-as, save-work-part-only, save-all, save-parts, close, close-all, save-and-close, save-all-and-close, close-part, close-all-parts, preferences]
related: [import-step, recover-session, window-layout]
---

# Fichiers

Créez, ouvrez, enregistrez et fermez des pièces, des assemblages et des mises en plan. Chaque pièce ouverte a un onglet au-dessus de la fenêtre graphique.

Onglet Fichier.

![La boîte de dialogue Nouveau sur son onglet Modèle](shots/newdialog/model-tab.png)

## Nouveau

**Nouveau** (Ctrl+N) :

- Onglet **Modèle** : Modèle (une pièce), Assemblage et Tôlerie, avec **Unités** : Millimètres ou Pouces.
- Onglet **Mise en plan** : A0 à A3 en paysage et A4 en portrait. A3 est sélectionné d'abord.
- **Propriétés** et **Aperçu** : le modèle sélectionné.
- **Nom** : le nouveau fichier, sous **Nouveau nom de fichier**.
- **Pièce dont créer la mise en plan** : la pièce que montre la feuille. **Référencer une pièce existante** prend une pièce ouverte.

## Ouvrir

**Ouvrir** lit un fichier de pièce. Vous pouvez aussi le déposer sur la fenêtre. Les assemblages se chargent selon Options de chargement de l'assemblage.

## Enregistrer

- **Enregistrer** (Ctrl+S) : la pièce affichée.
- **Enregistrer sous** (Ctrl+Maj+A) : sous un nouveau **Nom**.
- **Enregistrer la pièce de travail seulement** : la pièce de travail, sans les assemblages au-dessus.
- **Tout enregistrer** : toutes les pièces modifiées.
- **Enregistrer les pièces** : cochez les fichiers modifiés à écrire.

## Fermer

**Fermer** ferme la pièce affichée, **Tout fermer** toutes les pièces. S'il y a des modifications, vous choisissez : **Enregistrer et fermer**, **Fermer sans enregistrer** ou **Annuler**.

Sous la flèche de Fermer, sans question :

- **Enregistrer et fermer** : enregistre les fichiers modifiés de la pièce affichée, puis la ferme.
- **Tout enregistrer et fermer** : enregistre tout, puis ferme tout.

Le menu de l'onglet d'une pièce propose aussi **Fermer**, **Tout fermer** et **Fermer tous les autres**.

## Préférences

Conservées dans le navigateur.

- **Interface utilisateur** : **Langue** (Automatique, English ou Français) et **Thème** : Sombre, Clair, Bleu de Prusse ou Papier de mise en plan.
- **Souris** > **Zoom avant** : Molette vers l'avant ou Molette vers soi. **Ctrl+double-clic cadre la vue**.
- **Assemblages** : **Mettre en valeur la pièce de travail** et **Afficher comme pièce entière**.
- **Barre de ressources** : le côté où elle s'ancre.
- **Noms / Cadres** : **Afficher les noms de vues du modèle**.
- **Boîtes de dialogue** > **Places des boîtes de dialogue** > **Réinitialiser** : les boîtes de dialogue s'ouvrent de nouveau en haut à gauche de la fenêtre graphique.
- **Souris 3D (SpaceMouse)** : sensibilité, panoramique, zoom, rotation, axe dominant et centre de rotation.

## Conseils

- Le travail non enregistré revient après un plantage : voir [Récupérer la session](recover-session.md).
