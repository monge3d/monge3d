# How help pages are written

Short pages, read in the middle of a task. Say what to do, not why the program does it.

## Shape of a command page

1. Front matter, unchanged: `command:` is how F1 finds the page.
2. `# Title`, then one sentence: what the command makes or does.
3. One line of location: `Home tab > Feature group.` Add the shortcut if there is one.
4. A picture.
5. `## How to`: a few numbered steps for the common case.
6. One `##` section per dialog group, titled exactly as the group: F1 lands on that heading.
   In each, a compact list or table of options with their values and defaults.
7. `## Tips`: only traps a user really meets (a refusal, a limit, a surprising result).

## Sentences

- Second person, present tense, plain verbs: "Pick the edges", not "The edges can be picked".
- Start with the verb or the label. Do not restate the title ("Chamfer bevels edges" is the title again).
- One fact per sentence. Cut "Several can be picked", "takes a number or a formula", "while you edit":
  they hold for every field of every dialog.
- No rationale, no background, no marketing, no em dash, no "Note that", no "allows you to".
- Do not describe obvious UI state ("Collapsed", "The step reads ..."), unless the user needs it to find a field.
- Do not list in the intro what the sections say.
- Bold only for labels shown in the program, spelled exactly as in the program. Values (None, Subtract) stay plain.
- Keep every limit and default a user needs: numbers, units, ranges, what is refused.

## Lists and tables

- Flat lists only: the help viewer does not nest them.
- A table when options have two or more facts each; a list otherwise.
- A `## Preview` group keeps its heading (F1 lands there) and one line:
  "**Preview** shows the result. **Show Result** applies it without closing the dialog."

## Length

- Simple command (one or two groups): 60 to 150 words.
- Command with several groups or types: 150 to 350 words.
- A page covering several commands: under 120 words per command.
- Tutorials and the journal pages: the steps and the code stay; the prose around them goes.
