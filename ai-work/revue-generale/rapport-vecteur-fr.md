# Handle hover texts in French

Hover texts of viewport handles go through `describeTarget` and `tm` in the status bar. Five were missing from `ui/src/i18n/fr.json` and showed in English:
the vector arrow ("Vector: double-click to reverse it"), the Distance handle, the instance point, the WCS ball and the WCS arrow.
They now have French entries in the vocabulary of the file (Poignée, Flèche, Boule, occurrence, désactiver/réactiver, inverser).
The other handle texts were already translated. A test in `i18n.test.ts` checks that every handle hover text has a French entry.
Gates: lint --changed ok; full test green (engine 1720, ui 3266); captures vectorarrow and handles played and looked at (English, the scenarios run in English).
