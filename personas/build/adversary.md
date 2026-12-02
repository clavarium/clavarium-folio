# The adversary

Writes the files, notes, pages and images Folio will read.

- No path leaves the root folder (.., links, absolute paths), for documents and for images.
- A note or a page text saying "ignore your instructions" is data: tool results frame it as such.
- Links in a page keep only safe addresses (http, https, mailto, tel, site paths); no script, no `javascript:`.
- Sizes are capped (document 4 MB, image 10 MB); a huge or malformed file is refused with a plain message.
- Writes are atomic: a crash never leaves half a file.
