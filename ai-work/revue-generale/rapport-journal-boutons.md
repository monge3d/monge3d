# Journal Editor buttons in French

Fault: the footer toolbar of the Journal Editor (`ui/src/panels/JournalEditor.tsx`) let its buttons shrink
inside one non-wrapping row. In French, "Exécuter", "Pas à pas détaillé", "Pas à pas principal",
"Pas à pas sortant", "Exécuter jusqu'à la ligne", "Continuer" and "Enregistrer" were clipped or broke onto two lines
(before picture: seven buttons failed the fit check).

Fix: each footer button gets `whitespace-nowrap` (`NOWRAP`), and the toolbar row wraps (`flex-wrap`), so the
buttons size to their label and the row goes to a second line when needed. French translations unchanged.
The other controls of the editor (name field, language select, output, variables) hold no overflowing label.

Check: new scenario `ui/dev/scenarios/journalfr.js` (French locale) opens the editor, takes a picture and fails if
any button's label does not fit. Seen before (fails) and after (passes, toolbar on two rows).
