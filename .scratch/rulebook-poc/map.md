# Rulebook POC

Label: wayfinder:map

## Destination

A build-ready spec for the smallest provable rulebook POC: `bun src/cli.ts <files...> --rule "<one plain-English rule>"` asks Jev whether each file follows the rule, prints each failing file with a one-line reason, and exits `0` all pass / `1` any failure / `2` tool error. The spec is cut into implementer-sized slices; building it is the handoff.

## Notes

- Domain: developer tooling. Vocabulary lives in `GLOSSARY.md` (**Rule**, **Rulebook**).
- Stack: Bun, Effect (consult the `effect` skill), Effect's decision-model AI module with Jev as the provider. Dev hygiene for this repo only: oxlint (strict), oxfmt, Effect language service.
- Standing preference: KISS. Smallest POC first, extend later; consult `ponytail`. Don't overengineer.
- Jev is reached through the user's OpenCode Go account; the key goes in `.env` as `OPENCODE_API_KEY`.
- Reference source: Effect 4.2.0 is vendored as a squashed git subtree at `repos/effect` (tag `effect@4.2.0`). Read it for APIs and usage patterns (`packages/effect/src/ai/`, `packages/ai/typesafe/`). Never import from it, and exclude `repos/` from lint, format, type-check and tests.
- Tracker: local markdown. Research findings live on local `research/<name>` branches (no remote).

## Decisions so far

- [Effect's decision-model AI module: what is the API?](issues/01-effect-decision-model-api.md): `effect/ai` `Decision` + `DecisionModel` in effect 4.2.0 (unstable); four kinds; answers carry no reason text.
- [Jev: what is it and how does Effect talk to it?](issues/02-jev-provider.md): a text-free probability model via `@effect/ai-typesafe`; key in `TYPESAFE_API_KEY`; 64k tokens per request; no retries built in.
- [Jev through OpenCode Go: which endpoint and provider?](issues/08-jev-via-opencode-go.md): same `@effect/ai-typesafe` client with Go's base URL, `OPENCODE_API_KEY`, model `jev-1.14`; the same key offers text models.
- [Put the Jev API key in .env](issues/04-api-key-in-env.md): `OPENCODE_API_KEY` is set in a gitignored `.env`.
- [Dev toolchain: oxlint strict, oxfmt and the Effect LSP on Bun](issues/03-dev-toolchain.md): `@effect/tsgo` (TypeScript 7), oxlint 1.96 + tsgolint, oxfmt beta, all chained behind `bun check`; `repos/` excluded.

## Not yet specified

- Large files: what happens when a file is bigger than Jev's context or request limit (skip, truncate, fail). Limits are known (64k tokens per request, 262k with long context); the policy is still open.
- Concurrency and cost: whether files are judged in parallel, and how many at once. Wait until the prototype shows real latency.
- First extensions after the POC: the order in which to add a rulebook file, several rules, staged mode and output formats. Plan these once the POC spec is locked.

## Out of scope

- Code-based (deterministic) rules: oxlint and similar tools already cover these; rules are plain English only.
- Publishing to npm, a public library API, editor integration: this is for the user's own repos, CLI only.
- For the POC (later extensions, not this map): rulebook file format, more than one rule per run, staged/glob/changed file selection, JSON or other output formats, line numbers, severities.
