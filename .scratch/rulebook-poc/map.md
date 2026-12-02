# Rulebook POC

Label: wayfinder:map

## Destination

A build-ready spec for the smallest provable rulebook POC: `bun src/cli.ts <files...> --rule "<one plain-English rule>"` asks Jev whether each file follows the rule, prints each failing file with a one-line reason, and exits `0` all pass / `1` any failure / `2` tool error. The spec is cut into implementer-sized slices; building it is the handoff.

## Notes

- Domain: developer tooling. Vocabulary lives in `GLOSSARY.md` (**Rule**, **Rulebook**).
- Stack: Bun, Effect (consult the `effect` skill), Effect's decision-model AI module with Jev as the provider. Dev hygiene for this repo only: oxlint (strict), oxfmt, Effect language service.
- Standing preference: KISS. Smallest POC first, extend later; consult `ponytail`. Don't overengineer.
- The user will provide the Jev / TypeSafe API key in `.env` for dev testing.
- Tracker: local markdown. Research findings live on local `research/<name>` branches (no remote).

## Decisions so far

## Not yet specified

- Large files: what happens when a file is bigger than Jev's context or request limit (skip, truncate, fail). Depends on the limits the research finds.
- Concurrency and cost: whether files are judged in parallel, and how many at once. Wait until the prototype shows real latency.
- First extensions after the POC: the order in which to add a rulebook file, several rules, staged mode and output formats. Plan these once the POC spec is locked.

## Out of scope

- Code-based (deterministic) rules: oxlint and similar tools already cover these; rules are plain English only.
- Publishing to npm, a public library API, editor integration: this is for the user's own repos, CLI only.
- For the POC (later extensions, not this map): rulebook file format, more than one rule per run, staged/glob/changed file selection, JSON or other output formats, line numbers, severities.
