---
title: Thread
command: thread
related: [hole, chamfer, extrude]
---

# Filetage

Crée un filetage sur une face cylindrique, un arbre ou un trou.

Onglet Accueil > groupe Fonction.

![La boîte de dialogue Filetage](shots/thread/thread-dialog.png)

## Procédure

1. Choisissez Filetage et cliquez sur le cylindre d'un arbre.
2. Laissez la taille sur Depuis la face et la longueur sur Filetage complet.
3. Cochez Chanfrein et cliquez sur OK.

## Type de filetage

**Type de filetage** :

- **Symbolique** (par défaut) : une marque sur la face, montrée dans les mises en plan et les annotations. Rapide, forme inchangée.
- **Détaillé** : taille une vraie rainure hélicoïdale.

## Cylindre

**Sélectionner le cylindre** : la face à fileter.

## Taille

**Diamètre d'arbre** :

- **Depuis la face** : la taille métrique la plus proche à 5 % près du diamètre (le diamètre de perçage pour un trou). Un arbre de 9,8 mm donne M10.
- **Depuis la table** : **Taille** liste les tailles métriques, pas gros d'abord, puis pas fin (M10 x 1.25).
- **Saisie manuelle** : **Grand diamètre** et **Pas**.

## Longueur

- **Filetage complet** (coché par défaut) filète toute la face. Décoché, réglez **Longueur**.
- **Sélectionner le début** : un plan ou une face facultatif où commencer. Sans lui, le filetage commence à la face.
- **Inverser la direction** fait courir le filetage dans l'autre sens.

## Paramètres

- **Rotation** : Pas à droite ou Pas à gauche.
- **Méthode** : Couper, Roulé, Fraisé ou Sol. Enregistrée et reportée seulement.
- **Chanfrein** : 45 degrés au début, jusqu'au petit diamètre (arbre) ou au grand diamètre (trou). Refusé quand de la matière dépasse le début.
- **Inclure les occurrences** (Symbolique) : filète aussi les copies de la face par répétition et symétrie.

## Filetages détaillés

La rainure a le profil métrique ISO à 60 degrés et est toujours taillée, jamais ajoutée. Au-delà d'une extrémité libre, la rainure s'échappe ; contre un épaulement, elle s'arrête avant.

- C'est lent : jusqu'à plusieurs secondes pour un M10, à chaque mise à jour. Après 30 secondes, il est abandonné et le corps reste inchangé.
- Refusés avec un message : profils autres que métrique ou unifié, angles autres que 60 degrés, filets multiples, pas trop gros pour le diamètre.
- Les filetages détaillés ne sont pas copiés dans les occurrences de répétition.

## Aperçu

**Aperçu** montre le résultat. **Afficher le résultat** l'applique sans fermer la boîte de dialogue.
