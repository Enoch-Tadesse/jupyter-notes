# Jupyter Notes

A VS Code sidebar for notes about your Jupyter notebooks. You write in Markdown, and a note can link to notebook cells: click the link and the notebook scrolls there.

![A note about Gaussian noise next to the notebook cell it links to](docs/screenshot.png)

I made it to keep study notes out of my notebooks while still being able to jump to the code they are about.

## Install

In VS Code, open the Extensions view, search for "Jupyter Notes" and press Install. You need VS Code 1.100 or newer.

## Notes

Open a project folder and click the page-and-pencil icon in the Activity Bar. The + button makes a note and files it under the notebook you have open. Right-click a note to rename it, delete it, move it to another notebook or open it in a tab. Linked notes are listed in the order of their cells.

Notes open as formatted text. Double-click a word to edit the Markdown at that spot, or double-click a title to rename the note. Math goes between dollar signs, `$\sigma^2$` in a line or `$$...$$` on its own. `- [ ]` makes a checkbox you can tick in the preview. Image paths can start from the project folder, as in `![Loss](outputs/loss.png)`. Everything saves as you type and works offline.

![A note with checkboxes, a table and code, open in a tab beside the notebook](docs/tab.png)

The magnifier icon searches the text of all notes. VS Code's own search skips them if `.jupyter-notes/` is in `.gitignore`.

![Searching all notes for the word clip](docs/search.png)

| Key | Action |
|---|---|
| `Ctrl+Enter` | switch between the preview and editing |
| `Esc` | back to the preview |
| `Tab`, `Shift+Tab` | indent or outdent, and nest list items |
| `Ctrl+B`, `Ctrl+I` | bold, italic |
| `Ctrl+N` | new note, when the sidebar has the focus |
| `F2`, `Delete` | rename or delete the note selected in the list |

## Links to cells

![Clicking note titles and links, and the notebook scrolling to their cells](docs/links.gif)

To link a note's title to a cell, select the cell in the notebook and press "Link to cell" above the note. Clicking the title then takes you to that cell.

To link from inside the text, do one of these:

- Press the note icon in a cell's toolbar. Choose a note, and the link is added at its end. If you are editing a note, it goes there without asking.
- Type `[[` while editing and pick a cell.
- Type the cell's number, as in `[[cell:12]]`, or `[[denoising.ipynb#cell:12]]` for a cell in another notebook.

To start a note from a cell, open the `...` menu in the cell's toolbar and choose "New Note About This Cell".

Cells show the titles of the notes that point to them. Click one to open the note.

When you go back to the preview, a typed number is replaced by the cell's ID, so the link still works after you add or move cells. If the cell is deleted, the link is marked "not found".

If you rename or move a notebook in VS Code, its notes are updated. If you did it somewhere else, click one of the links and choose the notebook under its new name.

Notebooks saved in a format older than nbformat 4.5 have no cell IDs. There, a link finds its cell by the first line of code, and changing that line breaks the link.

## Follow automatically

While you scroll a notebook, the sidebar shows the note whose title is linked to the cell you have reached. With one note linked to cell 23 and the next to cell 28, the first stays open until you get to cell 28. The note does not change while you are editing.

Turn this off with the eye icon above the note, or with the setting `jupyterNotes.followAutomatically`.

## Where notes are stored

Each note is a Markdown file in `.jupyter-notes/` in your project folder. The notebook and the linked cell are written at the top:

```markdown
---
notebook: denoising.ipynb
cell: {"id":"a1b2c3","text":"def add_noise(x, sigma=0.2):"}
---
# Gaussian noise

Used in [[#a1b2c3 def add_noise(x, sigma=0.2):]].
```

Add `.jupyter-notes/` to `.gitignore` if you don't want to commit your notes with the project.

## Development

Press F5 in VS Code to run the extension in a second window.

```sh
npm run check        # types
npm test             # unit tests
npm run test:vscode  # opens VS Code with a temporary profile and tests in there
```

To build and install it from source, you need Node.js 20 or newer:

```sh
npm install
npx vsce package -o jupyter-notes.vsix
code --install-extension jupyter-notes.vsix
```

## License

[MIT](LICENSE). Jupyter Notes is an independent project and is not affiliated with Project Jupyter.
