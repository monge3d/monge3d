---
title: PMI Annotations
command: [feature-control-frame, datum-target, datum-feature-symbol, note, surface-finish-symbol]
related: [pmi, quick-dimension]
---

# Annotations PMI

Place sur le modèle les tolérances, les références, les notes et les symboles d'état de surface : **Cadre de tolérancement**, **Cible de référence**, **Symbole de référence**, **Note** et **Symbole d'état de surface**.

Onglet PMI > groupe Annotation. Nécessite **Application > PMI** et un corps solide.

![Un cadre de tolérancement sur une face](shots/pmiannotation/frame-on-face.png)

## Objets associés

Sélectionnez les faces ou, pour une Note, l'objet que vise sa ligne de repère. Pour une Cible de référence, **Définir le point** place la cible sur la face. **Retirer la ligne de repère** supprime la ligne de repère d'une Note.

**Élément dimensionné** (Symbole de référence) et **Empiler sous** (Cadre de tolérancement) rattachent le symbole à une cote PMI au lieu d'une ligne de repère.

## Origine

Comme pour les [cotes PMI](pmi.md#origin) : **Plan alternatif**, **Définir le plan** et **Verrouiller le plan**. Une Note peut aussi rester **Parallèle à l'écran**. Groupe absent pour une Cible de référence et pour un symbole rattaché à une cote.

## Cadre de tolérancement

- **Caractéristique** : Rectitude, Planéité, Circularité, Cylindricité, Parallélisme, Perpendicularité, Inclinaison, Position, Concentricité / coaxialité, Symétrie, Forme d'une ligne, Forme d'une surface, Battement circulaire ou Battement total.
- **Forme de la zone** : Aucun, Diamètre ou Diamètre sphérique.
- **Valeur de tolérance** et **Condition de matière** : Aucun, Maximum de matière ou Minimum de matière.
- **Références spécifiées** : primaire, secondaire et tertiaire, chacune une lettre de référence avec son modificateur de matière. Les tolérances de forme (Rectitude, Planéité, Circularité, Cylindricité) n'en prennent aucune.
- **Modificateurs** : **Zone décalée UZ**, **Zone commune (CZ)**, **État libre Ⓕ**, **Zone projetée Ⓟ** avec sa **Longueur projetée**, et **Entre** deux lettres.
- **Lignes** : **Cadre** vaut Unique (lignes empilées) ou Composite. **Ajouter une ligne** ajoute jusqu'à trois lignes sous la première.
- **Ligne de repère** > **Sur tout le pourtour** : Aucun, Sur tout le pourtour ou Partout.

## Symbole de référence et Cible de référence

**Lettre** nomme la référence.

Cible de référence, groupe **Cible** :

- **Type** : Point (X), Ligne ou Aire.
- Aire : **Forme de la surface** Circulaire ou Rectangulaire, et **Hachurée**.
- **Longueur** (ligne), **Diamètre** (aire circulaire), **Largeur** et **Hauteur** (aire rectangulaire).
- **Lettre de référence** et **Numéro de cible** : les cibles sont numérotées sous leur lettre.

## Note

Tapez le texte dans **Saisie du texte**.

## Symbole d'état de surface

- **Attributs** > **Enlèvement de matière** : Ouvert (de base), Enlèvement de matière exigé ou Enlèvement de matière interdit.
- **Ra (µm)**, **Procédé d'obtention**, **Direction des stries**, **Sur tout le pourtour**.
- **Ligne de repère** : Simple, ou Aucune pour poser le symbole sur la face.
