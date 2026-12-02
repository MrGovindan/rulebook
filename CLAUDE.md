Rulebook is a command-line checker that asks Jev, a decision model, whether code files follow a plain-English **Rule**: `bun src/main.ts <files...> --rule "<rule>"` exits `0` when every file passes, `1` when any fails, `2` on a tool error. It is a POC for the user's own repos; the build spec is the last decision in `.scratch/rulebook-poc/map.md`.

Read `CODING_STANDARDS.md` before writing or reviewing code.

## Commands

`bun check` runs this repo's `check` script: oxfmt check, oxlint (with the Effect rules), types and tests. A change is done when it passes. `bun check --no-script` checks types only.

Format with `bunx oxfmt` and nothing else: Prettier wraps lines that oxfmt keeps on one line, and oxfmt doesn't undo it.

Tests run offline against a fake `DecisionModel`. A live run calls Jev and needs `JEV_API_URL`, `JEV_API_KEY` and `JEV_MODEL` in `.env`; copy `.env.example`, which points at OpenCode Go.

## Agent skills

### Issue tracker

Issues are tracked locally in `docs/issues/`, one Markdown file per issue named `NN-slug.md`: a `# Title`, then `Label:` and `Status:` lines (`open` or `resolved`), then the body. The labels are `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human` and `wontfix`. Wayfinder maps and their tickets live in `.scratch/<effort>/`.

### Domain docs

Single-context: one `GLOSSARY.md` at the repo root, and ADRs in `docs/adr/` when a decision needs one. Load the `domain-modeling` skill when you edit either.

### Deviations

When you find code that breaks `CODING_STANDARDS.md`, or a gap or deliberate skip you did not fix (including ones subagents and reviewers report), file an issue for it in `docs/issues/` without asking, as the Deviations section there describes. Number it after the highest file there. Give the place, the standard and the fix. Label it `ready-for-agent` when the fix is clear and needs no decision from me, and `needs-triage` when I have to decide something first (a design choice, a rename that might be rejected, a standard that may be wrong). File clear fixes and open decisions as separate issues. Check the open files in `docs/issues/` first so you don't file a duplicate. Don't file one for anything you fixed in the same change. List the issue numbers in your final summary.

### Effect

Load the `effect` skill. For API lookups, read `repos/effect` (the source, tests, `LLMS.md` and `ai-docs/` at `effect@4.2.0`) and trust it over what you remember from v3. The decision-model API is `packages/effect/src/ai/`; the Jev provider is `packages/ai/typesafe/`.

### Vendored source

`repos/effect` is a squashed `git subtree`, vendored for reading only: never import from it. It sits outside lint, format, type-check and tests. It follows the pinned `effect` version in `package.json`, so a bump moves the subtree in the same change:

```sh
git subtree pull --prefix repos/effect https://github.com/Effect-TS/effect.git effect@<version> --squash
```
