# Lock the POC spec and cut it into build slices

Type: grilling
Status: open
Blocked by: 03, 06
Map: ../map.md

## Question

What exactly is the POC to build? Settle: CLI argument parsing (Effect's CLI module or a hand-rolled parser), validation and error messages, the output format, the mapping of errors to exit code 2, the module layout, the test strategy (a fake decision model, no network), and the definition of done (the oxlint, oxfmt, Effect LSP and test commands). Then cut it into implementer-sized slices.
