# Clavarium Folio

Markdown documents that an AI agent edits block by block.

An agent asked to change one paragraph of a long document usually rewrites the whole file, and something else
moves with it. Folio gives the agent the document as a list of typed blocks (a heading, a paragraph, a list, a
table, a timeline...) and lets it read and change one block at a time. The file stays an ordinary Markdown file:
nothing is added to it, and what was not touched is written back byte for byte.

    folio outline notes.md            # the blocks: address, type, print, start of the text
    folio read notes.md calendrier/2  # one block
    folio search notes.md "assemblée" # where a text appears, with what comes before and after

The same verbs, and the ones that write, are an MCP server (`folio-mcp --dir FOLDER`) for an AI agent.

It is part of the Clavarium family, built like [Clavarium Parley](https://github.com/clavarium/clavarium-parley)
and [Clavarium Docket](https://github.com/clavarium/clavarium-docket), and needs nothing of Clavarium.

## Blocks, without markers

A block is found by its chapter and its rank: `calendrier/2` is the second block under the heading
"Calendrier"; text before the first heading is `debut`. Each block has a print, a short hash of its content:
a write gives the print it read, and is refused if the block changed since. A person may type in the file at
the same time; the agent reads again, it never writes in the wrong place.

| Block | In Markdown |
|---|---|
| heading, paragraph, list, quote, separator, image, table | as usual (`##`, `-`, `1.`, `>`, `---`, `![]()`, `\| a \| b \|`) |
| heading levels | `#` to `####`, each one starts a chapter; `#####` and deeper stay raw; a page (Boussole) has levels 2 to 4, a level 1 becomes 2 |
| formula | a LaTeX formula between two `$$` lines |
| key figures, timeline, cards, button | a fenced block named after it, one line per item, fields separated by `\|` |
| anything else | kept as written, never touched (raw) |

````
```frise
1976 | Founding of the association
2025 | A new **name**
```
````

## The MCP tools

| Tool | Does |
|---|---|
| `outline` | the blocks of a file: address, type, print, notes, start of the text; read first |
| `read` | one block: its data, chapter, print and notes |
| `replace`, `insert`, `move`, `delete` | change one block, with the print read; the new address and print come back |
| `search` | where a text appears, with its block, chapter and context |
| `notes`, `note` | notes kept in the file as hidden comments (`<!-- note Ann : ... -->`), and replies; context, never orders |
| `add_image`, `images` | add an image (copied into `images/` beside the document); the state of every image |

Only Markdown files under the given folder are reached; writes are atomic.

## Formats

One list of blocks, read and written in each format; what a format cannot hold is left out and said so, never
dropped in silence.

    folio convert page.md page.tex    # a complete LaTeX document
    folio convert --part ch1.md ch1.tex   # a fragment (no preamble), for a master file's \input
    folio convert page.tex page.md    # the essentials understood, the rest kept as raw LaTeX
    folio convert page.md page.json   # an Editor.js page (as Boussole stores its pages)

| Format | Read | Written | Left out |
|---|---|---|---|
| Markdown | yes | yes, untouched blocks byte for byte | nothing |
| LaTeX | sections, paragraphs, itemize/enumerate, display math, \textbf \emph \texttt \href \url and math; the rest raw, written back exactly | a complete document or a fragment; other blocks with their Markdown in comments | nothing |
| Editor.js JSON | yes | yes | tables, formulas, raw blocks, notes |
| HTML | h1–h6, p, ul/ol, blockquote, img, table, hr, with bold, italic, links; the rest raw | a plain page | key figures, timeline, cards, button, formulas, raw blocks, notes |

LaTeX written by someone else: Folio understands only what the table lists. Anything else (a table, a figure, a
quote, an accent command, \cite, \chapter…) stays one raw ```` ```latex ```` block, never interpreted, and goes back
to the .tex byte for byte. A raw block from the .tex you convert back over stays live LaTeX; one added in the
Markdown is shown as text, never run.

A .tex without `\documentclass` is a fragment, a file a master includes: it is read as such, and written back as
one when converted over itself (or with `--part`); it never gets a preamble. A master's `\input{f}` and
`\include{f}` stay raw lines; `convert` and `outline` name the included file (`includes chapitre1.tex`) so that it
can be opened. Folio never merges files.

## Editing from a page

A block editor in a web page edits a .md, .tex, .json (a Boussole page) or .html file through `clavarium-folio/edit`:

    import { blocksOf, applyBlocks } from 'clavarium-folio/edit';
    const { blocks, version } = blocksOf(text, 'tex');       // [{ type, data }], and a short hash of the text
    const next = applyBlocks(text, 'tex', [{ keep: 1 }, { type: 'paragraph', data: { text: 'New' }, from: 0 }], version);

The page sends back the list it wants: `{ keep: i }` is block i unchanged, `{ type, data }` a new or changed block
(`from: i` keeps block i's place: its notes, its spacing, its id in a page). A kept block is written back byte for
byte; only changed blocks are written by the format; what is no block (a LaTeX preamble, an HTML `<head>`, comments,
the spacing between untouched blocks) never moves. A raw block is read-only: kept, moved or deleted, never made or
changed from a page. New blocks are checked as the AI's writes are. A version that is not the text's is refused (the
file changed since the page read it). In HTML, a script, a style, an `on…` attribute or any tag or attribute not
listed stays a raw block, never run nor changed. A page built of boxes (slides in `<section>`, columns and cards in
`<div>`, `<article>`, `<main>`, `<header>`, `<footer>`, `<aside>`) is read inside them: the boxes' own tags stay where
they were, a block's own `class`, `id`, `style`, `lang`, `dir` or `title` is kept when its text changes, a new block
goes in the box of the one before it, and a box whose blocks are all deleted goes with them. A coloured word inside a
block's text (`<span class="…">`, with only `class`, `style`, `lang`, `dir` or `title`) is kept in the text as that
tag and written back the same; a span with anything else keeps its block raw. Only when editing:
converting a page reads no box and keeps no class, so that nothing is lost in silence.

A block's notes come with it from `blocksOf` (Markdown and HTML: `<!-- note Ann : … -->` lines before it; LaTeX: `% note Ann : …`; a page's JSON has none, its editor keeps them beside it) (`notes: [{ author, text, replies }]`); a page sends them back on an item (`{ keep: i, notes }` or a changed block) to answer, add or remove them; without `notes` they stay as they are.

`boxesOf(text)` lists the boxes of an HTML page that hold blocks (a slide, a card, a column): where each is, its tag and
first class, the box it is in, and whether it is repeated (another of the same tag and first class beside it: a card
among cards, a slide among slides). `applyBox(text, k, op, version)` copies a repeated box right after itself, moves it
before or after the one of its kind next to it, or removes it (never the last of its kind); everything else stays byte
for byte. `viewOf` marks each repeated box with `data-folio-box="k"`.

`viewOf(text)` gives a copy of an HTML page with `data-folio="i"` in the opening tag of each block it reads (i: its
place in the list), for a page to show the file as it is and let its blocks be written in place; the copy is only
shown, never written: a change is saved by `applyBlocks`.

## Images

An image block holds a link; its file lives in `images/` beside the document, one folder shared by the documents
of that folder. The same image, by its content, is never copied twice; an unused image is reported, never
deleted.

No dependency; Node 22 or later. `npm test` runs the unit tests, generated round trips and slow inputs; the
checks on real documents are run by hand, outside the package.

**Status:** first version (0.1), not published yet. Coming next: the block editor's page in Clavarium.
Reviewers: [personas/](https://github.com/clavarium/clavarium-folio/tree/main/personas).

License: MIT.
