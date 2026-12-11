---
title: Journals and Movies
command: [record, stop-recording, pause-recording, edit, turntable]
related: [animation, expressions]
---

# Journals and Movies

Record your commands as a journal (Tools tab > Journal group), or the graphics window as a movie (Render tab > Movie group).

![The Journal Editor after a recording](shots/journal/recorded.png)

## Journal

- **Record** starts recording commands.
- **Stop Recording** ends it and opens the journal in the editor.
- **Edit** opens the Journal Editor.

## Journal Editor

- **Name** and **Language**: JavaScript or Python.
- **Open** and **Save** read and write journal files.
- **Run** plays the journal on the displayed part as one Undo step. **Stop** ends it.
- Click beside a line for a breakpoint. **Step Into**, **Step Over**, **Step Out**, **Run to Line** and **Continue** step through, with the **Variables** shown.
- **Console** runs one statement at a time. **Output** shows what the journal prints.

## Movie

Needs a browser with a video encoder.

- **Record** opens Record Movie: **File Name**, **Format** (WebM VP9 or WebM AV1), **Capture Area** and **Frames per Second**. **Record** in the dialog starts recording.
- **Pause Recording** pauses and **Resume Recording** continues; **Stop Recording** saves the movie.
- **Turntable** records one full turn of the view: **Axis** (Screen Vertical, or Specified Vector with **Reverse Direction**), **Direction** (Counterclockwise or Clockwise), **Duration** (8 s by default), **Size**, **Width**, **Height**, **Frames per Second** and **Background**.
