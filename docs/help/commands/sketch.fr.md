---
title: Sketch
command: [sketch, create-sketch, finish-sketch, orient-to-sketch, exit-sketch, sketch-delete]
related: [extrude, revolve, hole]
---

# Esquisse

Courbes 2D sur un plan, utilisées comme sections par Extrusion et Révolution et comme points par Trou. Les courbes entièrement contraintes passent en noir, ou en blanc dans le thème sombre.

Onglet Accueil > groupe Esquisse directe > **Esquisse**. Après OK, le ruban d'esquisse remplace les onglets et regroupe les courbes, les contraintes et les cotes.

![Boîte de dialogue Créer une esquisse](shots/feedback/create-sketch-options.png)

## Plan d'esquisse

**Sélectionner une face plane ou un plan** : une face plane ou un plan de référence. **Inverser la normale du plan** le retourne.

## Orientation de l'esquisse

**Référence** : Horizontale ou Verticale. **Sélectionner la référence** (facultatif) : une arête, un axe, une face ou un plan. **Inverser la direction de référence** la retourne alors.

## Origine de l'esquisse

**Méthode d'origine** :

- **Déduit de la sélection** : le coin de la face le plus proche du point cliqué, ou l'origine de la pièce.
- **Origine de la pièce de travail**.
- **Définir le point** : un sommet, une extrémité, un milieu ou un centre d'arête, ou un point.

## Tracer dans l'esquisse

Choisissez une commande de courbe et cliquez ses points. Touches : `Z` Profil, `R` Rectangle, `L` Ligne. Échap termine une commande.

![Un rectangle tracé dans une esquisse](shots/firstpart/rectangle-drawn.png)

## Quitter l'esquisse

Groupe Esquisse :

- **Terminer l'esquisse** (Ctrl+Q) : conserve l'esquisse.
- **Quitter l'esquisse** : abandonne les modifications, après confirmation.
- **Orienter sur l'esquisse** (Maj+F8) : affiche le plan d'esquisse de face.

**Supprimer** (Ctrl+D), groupe Contraintes, supprime la sélection.

## Conseils

- **Coupe d'esquisse** dans Extrusion et Trou ouvre Créer une esquisse et vous ramène ensuite à la commande.
- Une esquisse ajoutée pendant la modification d'une fonction se place juste avant elle dans l'historique.
- Voir [Extrusion](extrude.md) pour transformer une esquisse en volume.
