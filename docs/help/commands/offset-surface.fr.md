---
title: Offset Surface, Variable Offset, Variable Offset Face, Thicken and Offset Face
command: [offset-surface, variable-offset, variable-offset-face, thicken, offset-face]
related: [shell, sew, through-curve-mesh]
---

# Décalage de surface, décalage variable, décalage variable de face, épaissir et décaler la face

Déplacent des faces le long de leur normale.

Onglet Surface > groupe Base. **Épaissir** et **Décaler la face** sont aussi dans l'onglet Accueil > groupe Fonction > Plus.

![La boîte de dialogue Décalage de surface](shots/surfaceedit/offset-surface-dialog.png)

## Décalage de surface

Copie des faces en nouveaux corps surfaciques, un par ensemble de faces qui se touchent.

- **Face** et son **Décalage 1** : 5 mm par défaut, différent de 0. Une valeur négative, ou **Inverser la direction**, part de l'autre côté. Toutes les faces sur un même corps.
- **Ajouter un ensemble** : d'autres faces avec leur propre décalage, affichées dans la **Liste**.
- **Sortie de fonction** : **Une fonction pour toutes les faces** ou **Une fonction pour chaque face**.
- **Résultat partiel** > **Activer le décalage partiel** : garde les faces qui réussissent. Les autres sont sélectionnées et la barre d'état dit pourquoi. Décoché, une seule face en échec fait refuser l'ensemble.

## Décalage variable

Copie une face en corps surfacique, à une distance qui varie sur la face.

- **Faces à décaler** : la face.
- **Décalage A** à **Décalage D** : les distances en quatre points. 5 mm par défaut ; certaines peuvent valoir 0, pas toutes. **Appliquer à tout** fixe un seul **Décalage** pour les quatre.
- **Points** > U et V : la place de chaque point sur la face, de 0 à 1. Par défaut, les coins. Jamais trois points alignés.
- **Paramètres** > **Méthode** : **Cubique** (par défaut) ou **Linéaire**.

## Décalage variable de face

Découpe une face en régions par des courbes et décale chaque région, ou la raccorde, pour relever ou enfoncer un panneau.

- **Type** : **Panneau**.
- **Face** : la face. **Inverser la direction** inverse tous les décalages.
- **Limite de région** : des courbes qui vont d'arête à arête ou qui sont fermées, projetées sur la face.
- **Décalage** : pour les régions non listées, 0 par défaut.
- **Sélectionner la région** : cliquez à l'intérieur d'une région. **Rôle** : **Décalage** avec sa propre valeur, ou **Liaison**. **Ajouter un ensemble** ajoute une région à la **Liste**.
- **Continuité** : **Connexe (G0)** ou **Tangente (G1)**. Un raccord touche au moins deux régions, dont aucune n'est un raccord.
- **Sortie de corps** : **Décaler en nouveau corps**, ou **Décaler le corps d'origine** (les régions situées sur des arêtes partagées doivent rester à 0).

## Épaissir

Donne une épaisseur à un corps surfacique pour en faire un solide.

- **Sélectionner un corps surfacique** : la surface.
- **Décalage 1** (2 mm par défaut) et **Décalage 2** (0 par défaut), le long de la normale. Ils doivent différer. **Inverser la direction** retourne la normale.
- **Région à percer** : des faces laissées sans épaisseur. Une surface percée de part en part se sépare en plusieurs corps.
- **Région d'épaisseur différente** : des faces avec leurs propres **Décalage 1 de la région** (1 mm par défaut), **Décalage 2 de la région** (0 par défaut) et **Inverser la direction**. **Ajouter un ensemble** ajoute une région à la **Liste**. Une face appartient à une région au plus.
- Là où des régions se rejoignent à fleur, leurs épaisseurs doivent se recouvrir, sinon elles sont refusées.
- **Booléen** : Aucun (un nouveau corps, par défaut), Unir, Soustraire ou Intersecter. Sans corps solide, Aucun seulement.

## Décaler la face

Déplace des faces d'un solide le long de leur normale.

- **Faces à décaler** et **Décalage** : 1 mm par défaut, différent de 0.
- **Ajouter un ensemble** : d'autres faces avec un autre décalage, dans la **Liste**.
- **Inverser la direction** : vers l'intérieur du corps.

## Aperçu

**Aperçu** affiche le résultat. **Afficher le résultat** l'applique sans fermer la boîte de dialogue.
