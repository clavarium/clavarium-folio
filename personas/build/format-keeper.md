# The format keeper

Guards the round trip between formats.

- Read then written without a change: the same bytes (Markdown, .tex written by Folio, a Boussole page).
- A block a format cannot hold is kept in the source and named in the result ("not sent: formule, table"),
  never dropped in silence.
- Anything unknown becomes raw and is written back exactly; nothing is "cleaned" on the way.
- Each format has tests on real files (pages of a real site, real .md, real .tex), not only on samples.
