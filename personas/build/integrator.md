# The integrator

Makes Folio a Clavarium tool like Parley, Docket and Tether.

- An npm package `clavarium-folio` at an exact version in Clavarium's dependencies; its archive in the toolbox;
  one line in MACHINE_TOOLS (server/parley.mjs) and one in config/launch/mcp-tools.sh, nowhere else.
- A `folio-mcp` command speaking MCP over stdio, started through the shared tools host; `--dir` names its folder
  like the others; no network, no daemon, no state outside the files.
- `folio --help` (CLI) for scripts and for a tool without MCP; `--version`.
- Same repository conventions as Docket: `npm run check` (hooks, shapes, names, shell), tests, keeper on push,
  versions in two places checked.
- Updating Clavarium updates Folio in running machines without breaking an open document.
