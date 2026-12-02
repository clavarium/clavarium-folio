# The developer

Keeps Markdown documentation in a git repository; reads diffs.

- A change touches only the lines of the block that changed: no reflow, no blank lines moved, no reordering.
- What Folio does not understand (nested lists, HTML, code) is kept byte for byte.
- Images in a folder beside the documents, tracked by git; no hidden state outside the files.
- Runs `npm test`; every format has tests on real files.
