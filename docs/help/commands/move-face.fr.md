---
title: Move Face
command: move-face
related: [offset-region, delete-face, replace-face, resize-blend]
---

# Déplacer la face

Déplace ou tourne des faces d'un solide, quelles que soient les fonctions qui les ont créées. Les faces voisines sont prolongées ou ajustées pour suivre. Fonctionne sur les corps importés.

Onglet Accueil > groupe Modélisation directe. Nécessite un corps solide.

![Déplacer la face d'une distance](shots/synchronous/move-face.png)

## Procédure

1. Choisissez Déplacer la face.
2. Sélectionnez la face supérieure d'un bloc.
3. Tapez une distance de 10, puis cliquez sur OK. Le bloc gagne 10 mm de hauteur.

## Face

**Sélectionner une face** : les faces à déplacer.

## Recherche de faces

**Trouver la face liée** (désactivé par défaut) ajoute les faces liées à celles sélectionnées. L'onglet **Paramètres** liste les relations : Coaxial, Tangence, Coplanaire, Axes coplanaires, Rayon égal, Symétrique et Décalage. **Trouvés** liste les faces ajoutées. **Référence** fixe le repère de Symétrique : Absolu - pièce de travail ou WCS - pièce de travail.

## Transformer

**Mouvement**. Un vecteur ou un axe déduit est la normale, ou l'axe, de la première face.

| Mouvement | Champs |
|---|---|
| Distance-angle | Un vecteur, un pivot facultatif, Distance et Angle. Par défaut. |
| Distance | Un vecteur et Distance. |
| Angle | Un axe, un pivot facultatif et Angle. |
| Distance entre points | Un vecteur, un point d'origine et un point de mesure. |
| Distance radiale | Un axe, un pivot facultatif, un point d'origine et un point de mesure : amène l'origine au rayon du point de mesure. |
| Point à point | Points De et Vers. |
| Rotation par trois points | Un axe, un pivot facultatif, un point de départ et un point d'arrivée. |
| Aligner l'axe sur le vecteur | Vecteur de départ, pivot facultatif et vecteur d'arrivée. |
| Repère à repère | Repère de départ et repère d'arrivée. |
| Delta XYZ | DX, DY et DZ. |

Distance vaut 5 mm par défaut. Vous pouvez aussi faire glisser la poignée.

## Paramètres

**Comportement de déplacement** :

- **Déplacer et adapter** : les faces restent dans le corps et leurs voisines s'adaptent.
- **Couper-coller** : les faces sont détachées comme une poche ou un bossage, le corps est refermé, puis elles sont reposées au nouvel emplacement.

## En cas de refus

Un mouvement qui ne déplace rien, ou que les voisines ne peuvent pas refermer, est refusé. Les faces en cause sont nommées et mises en évidence.
