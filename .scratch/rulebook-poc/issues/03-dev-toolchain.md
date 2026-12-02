# Dev toolchain: oxlint strict, oxfmt and the Effect LSP on Bun

Type: research
Status: open
Map: ../map.md

## Question

How do we set up this repo's hygiene toolchain on Bun so it runs clean both locally and in a single check command? Find: oxlint's strict setup (which categories or plugins, whether type-aware linting needs tsgolint, and the config file shape); whether oxfmt is released and how to configure and run it; how the Effect language service (`@effect/language-service`) is installed, and how its diagnostics are made to run from the command line, not just in the editor; which TypeScript version all of these need (in particular, whether the native TypeScript 7 compiler breaks the language-service plugin); and how `bun check` fits in.
