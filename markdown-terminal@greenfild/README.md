# Markdown Terminal

Markdown Terminal displays a note in a monochrome, terminal-style frame on the Cinnamon desktop. Write Markdown in the settings editor or import a local UTF-8 Markdown or text file. Edits to an imported note are saved in the desklet's settings, while the original file is preserved.

- Render Markdown headings, lists, task checkboxes, code and a subset of HTML.
- Press Enter on a task line to continue the list. Use `- [c] Practice \5` for a repeatable task with five squares, then click `[c]` to fill them.
- Use the editor's context menu to set colors. Hide the tags added by those controls and use Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y to undo or redo edits.
- Configure automatic width and height, rounded corners, and background blur. Reduce background opacity to see the blur.
- Move the desklet with the mouse while its settings are open, or enable mouse resizing to adjust its edges.
- Enable links or the right-click menu if desired. When the menu is disabled, clicks pass through outside the enabled links and checkboxes.

On first launch the desklet displays an English example note. The interface includes a Russian translation. Open **System Settings → Desklets → Configure** to edit the note and customize the desklet.

The settings editor uses GtkSourceView 4 or 3. Tested on Cinnamon 6.6.9 on X11.
