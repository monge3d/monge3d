---
title: Journals
commands: [journal-editor, record, stop-recording]
related: [api, features, examples, python]
---

# Journaux

Un journal est un programme JavaScript ou Python qui construit ou modifie un modèle par les mêmes commandes que les boîtes de dialogue.

Onglet Outils > groupe Journal.

![L'Éditeur de journal après un enregistrement](shots/journal/recorded.png)

- [Référence de l'API des journaux](api.md) : toutes les méthodes qu'un journal peut appeler, générées à partir du programme lui-même.
- [Types de fonctions des journaux](features.md) : toutes les fonctions que crée `part.addFeature`, et leurs paramètres.
- [Exemples de journaux](examples.md) : dix journaux dans les deux langages, prêts à copier.
- [Journaux Python](python.md) : ce qui diffère de JavaScript.

## Enregistrer un journal

1. Cliquez sur **Enregistrer** (groupe Journal).
2. Travaillez normalement. Chaque commande que vous terminez (OK ou Appliquer, Terminer l'esquisse, une expression modifiée) ajoute une ligne. Les mouvements de souris et les aperçus ne sont pas enregistrés.
3. Cliquez sur **Arrêter l'enregistrement**. L'Éditeur de journal s'ouvre, dans le langage de sa liste **Langue**.

Les faces et arêtes sélectionnées sont écrites par leurs noms persistants : le journal se rejoue sur la pièce telle qu'elle était au début de l'enregistrement.

## Modifier et exécuter

**Modifier** ouvre l'Éditeur de journal. Il complète les méthodes après `part.`, les types de fonctions dans `addFeature("`, et les clés des paramètres. Ctrl+Espace complète n'importe où.

**Exécuter** joue le journal sur la pièce affichée. Une seule annulation défait toute l'exécution, même échouée ou arrêtée. **Arrêter** met fin à une exécution. Une exécution est limitée à 10 secondes du temps propre du journal (le temps du moteur ne compte pas) et à 10 000 appels.

Les affichages et les erreurs vont dans le volet Sortie, avec la ligne, par exemple `Journal failed at line 3: the parameters is an object`.

La console, en dessous, exécute une instruction à la fois, chacune étant sa propre étape d'annulation, et affiche la valeur. Les noms déclarés sont conservés. Les flèches Haut et Bas rappellent les instructions précédentes.

## Exécuter pas à pas

- **Pas à pas détaillé** : jusqu'à l'instruction suivante, en entrant dans les fonctions appelées (sur le site web, une fonction qui n'est pas async s'exécute entièrement).
- **Pas à pas principal** : l'instruction suivante au même niveau.
- **Pas à pas sortant** : retour à l'appelant.
- **Exécuter jusqu'à la ligne** : jusqu'à la ligne du curseur.
- **Continuer** : jusqu'au point d'arrêt suivant ou jusqu'à la fin.

Cliquez sur un numéro de ligne pour poser ou retirer un point d'arrêt ; Exécuter s'y arrête. Pendant la pause, le volet Variables montre ce que voit l'instruction.

## Enregistrer, ouvrir et réutiliser

**Enregistrer** écrit le journal sous **Nom** avec l'extension `.js` ou `.py` : dans le dossier de travail sur le bureau, en téléchargement dans un navigateur. **Ouvrir** liste les journaux du dossier de travail (dans un navigateur, choisit un fichier).

Pour faire d'un journal un bouton du ruban, de la barre de raccourcis ou du menu contextuel : onglet Outils > groupe Journal > **Personnaliser**. Un journal qui commence par une déclaration de boîte de dialogue ouvre cette boîte depuis son bouton et reçoit les valeurs dans `params` :

```js
export const dialog = {
  title: "Plate",
  fields: [
    { name: "width", label: "Width", type: "length", default: 100 },
    { name: "holes", label: "Holes", type: "number", default: 4 },
  ],
};
await part.addFeature("block", { dx: params.width, dy: 60, dz: 8 });
```

Types de champ : `number`, `length`, `angle`, `select` (avec `options`), `selection`, `vector`. Exécuter, dans l'éditeur, utilise les valeurs par défaut.

## Plusieurs pièces

Un journal agit sur la pièce courante, celle qui était affichée à son lancement.

- `part.newPart(name)` : une nouvelle pièce dans son propre onglet, qui devient courante.
- `part.usePart(doc)` : revient à la pièce de départ, à une pièce créée par le journal, à l'assemblage affiché, ou à la pièce d'un composant (le `doc` de `part.components()`).
- `part.addComponent(doc)` : place l'une d'elles comme composant de la pièce courante.
- `part.setWorkPart(component)` : fait d'un composant la pièce de travail, comme Rendre la pièce de travail ; `part.setWorkPart()` revient à l'assemblage. Voir [l'exemple d'assemblage](examples.md#an-assembly-of-two-parts).

## Esquisses à partir de formes

`part.addProfileSketch({ plane, shapes })` dessine une esquisse entièrement contrainte et cotée à partir de formes. Une forme est un `rectangle` (`width`, `height`, `center` ou `corner`), un `circle` (`diameter`, `center`), des `circles` d'un même `diameter` à une liste de points, une `slot` (`length` entre les centres des extrémités, `width`, `center`, `angle`), un `polygon` passant par `points`, ou des `points` pour des trous. Les dimensions et les coordonnées peuvent être des formules des expressions de la pièce :

```js
await part.addExpression("L", "80", "length");
const plate = await part.addProfileSketch({
  plane: { type: "datum", name: "XY" },
  shapes: [
    { type: "rectangle", width: "L", height: 50 },
    { type: "circles", diameter: 8, at: [["-L/2 + 10", 0], ["L/2 - 10", 0]] },
  ],
});
await part.addFeature("extrude", { sketch: plate, end: 6 });
```

Le résultat est une esquisse ordinaire que vous pouvez modifier.

Les courbes sont numérotées pour que les faces et les arêtes puissent être nommées à l'avance : la forme n (à partir de 1) a les courbes 100n + 1, 100n + 2, ... dans cet ordre : rectangle bas, droite, haut, gauche ; polygone, côté du point k au suivant ; oblong, ligne du bas, arc de droite, ligne du haut, arc de gauche ; cercles dans l'ordre. La face latérale balayée par la courbe 103 est `extrude:<feature>:side:103`. Les formes d'une même esquisse ne doivent ni se croiser ni se toucher : placez les formes qui se chevauchent dans des esquisses distinctes et extrudez avec `boolean: "unite"`.

## Exécutions par lots

Exécutez un journal sans fenêtre sur des fichiers de pièce :

`Monge3D --batch <journal.js|journal.py> [--params name=value ...] [--save] [--report <file>] <part files...>`

Une pièce est réécrite avec `--save` ou quand le journal appelle `part.save()`. Le rapport donne `ok` ou `failed` par fichier, puis la sortie affichée. Une exécution par lots n'exporte aucun fichier, et les pièces créées avec `newPart` se ferment à la fin de l'exécution.

## Ce qu'un journal ne peut pas faire

Un journal n'accède à aucun fichier, aucun réseau ni aucune fenêtre : seulement `part`, `print` et `console`. Les fichiers exportés vous parviennent comme les donne Fichier > Exporter. Les mises en plan, les études de simulation et les étapes d'esquisse interactives n'ont pas encore de méthodes : créez-les dans la fenêtre, puis laissez le journal les exporter ou les résoudre.
