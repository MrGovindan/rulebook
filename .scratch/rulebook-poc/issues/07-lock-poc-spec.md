# Lock the POC spec and cut it into build slices

Type: grilling
Status: resolved
Assignee: Jesse Govindan
Blocked by: 03, 06
Map: ../map.md

## Question

What exactly is the POC to build? Settle: CLI argument parsing (Effect's CLI module or a hand-rolled parser), validation and error messages, the output format, the mapping of errors to exit code 2 (what to print from an `AiError`: the full error is large, while `reason._tag` and the provider message are short), the concurrency of the per-file calls (an `Effect.forEach` concurrency number; a call takes about 0.4 s), pinning the model id `jev-1.14`, the module layout, the test strategy (a fake decision model, no network), and the definition of done (the oxlint, oxfmt, Effect LSP and test commands). Then cut it into implementer-sized slices.

## Answer

Settled by grilling with the user (2026-12-02). This is the build spec; building it is the handoff.

### Behaviour

- **Command:** `bun src/main.ts <files...> --rule "<rule>"`, parsed with `effect/cli` (`Command.make`, a variadic files `Argument` with at least one, a `--rule` `Flag`). Missing files or `--rule` are parse errors → exit `2`.
- **Validation:** an empty or whitespace-only `--rule` → `rulebook: --rule must not be empty`, exit `2`. Duplicate paths are judged and reported once, in first-seen order. Empty files are judged normally.
- **Read first:** all files are read before any Jev call. A missing path, directory or unreadable file → exit `2`, and no call is made.
- **Judge:** the `follows` probability definition from How does a Jev answer become pass/fail plus a reason? (05), via `Effect.forEach` with `concurrency: 8`. Pass at `probability >= 0.5`. No size policy: every file is sent whole. If Jev rejects one, that's an `AiError` → exit `2`.
- **Output (stdout):** one line per failing file, in input order, `src/foo.ts: fails (follows the rule: 0.12)` (two decimals), then `N of M files fail the rule.` When all pass, only `M files follow the rule.` No colour, no verbose mode.
- **Tool errors:** the run stops at the first one. stderr gets one line, `rulebook: <path>: <reason._tag>: <description>` (no path for errors that aren't about one file, such as a missing key or a parse error). No verdicts and no summary are printed. The full error object is never printed. Exit `2`.
- **Exit codes:** the handler fails with a typed `RuleBroken` when any file fails. The teardown in `main.ts` maps success → `0`, `RuleBroken` → `1`, anything else → `2`.
- **Constants in code:** model `jev-1.14`, base URL `https://opencode.ai/inference/go/systemone/v1`, `User-Agent: rulebook/0.0.0`, cut-off `0.5`, concurrency `8`. Only `OPENCODE_API_KEY` comes from the environment (`Config.Redacted`). Configurable cut-off and concurrency are later extensions.

### Layout

```
src/main.ts      entry: provides the Jev layer + BunServices, runs the cli with BunRuntime.runMain and the 0/1/2 teardown
src/cli.ts       exports the Command only (no layers, no running)
src/rulebook.ts  the `follows` Decision, read-all-then-judge, Verdicts, cut-off
src/report.ts    pure: Verdicts → stdout lines + summary; error → one stderr line
src/jev.ts       live DecisionModel layer (TypeSafeClient for Go + TypeSafeDecisionModel.model("jev-1.14"))
test/cli.test.ts Command.runWith + a fake DecisionModel layer + test/fixtures/
```

### Tests

`bun test`, no network. The fake `DecisionModel` returns a canned probability per path, or an `AiError`. Cases: all pass (success, summary only); some fail (`RuleBroken`, failing lines in input order + summary); exactly 0.5 passes; Jev error → tool error, one stderr line, no verdicts; missing file → tool error and the model is never called; no files / no `--rule` / empty rule → tool error; duplicate paths judged once.

### Toolchain (changes Dev toolchain: oxlint strict, oxfmt and the Effect LSP on Bun (03))

- **Effect diagnostics go through oxlint**, per https://effect.website/docs/v4/getting-started/devtools. `prepare: "effect-tsgo patch --oxlint && husky"`. This pins `oxlint@1.95.0`: `@effect/tsgo@0.74.1` supports only 1.93–1.95. The tsconfig plugin `@effect/language-service` gets `"diagnostics": false`.
- `.oxlintrc.json`: `$schema` `./node_modules/@effect/tsgo/oxlint-schema.json`; extends `@effect/tsgo`'s **strict** preset; categories `correctness`, `suspicious`, `pedantic`, `perf` as errors (Effect rules those categories pull in stay on, and can be switched off by name with a comment); type-aware via `oxlint-tsgolint@7.0.2009`; **all unstable/experimental APIs allowed** (the unstable-API rule is off; the implementer confirms the exact rule name and preset path); `ignorePatterns: ["node_modules/**", "repos/**"]`.
- **Types:** Bun's built-in `bun check` (TS 7.0.2); `effect-tsgo` is not used as the type checker.
- `.oxfmtrc.json`: `printWidth: 120`, `semi: false`, `singleQuote: true`, `repos/**` ignored.
- Scripts: `"check": "oxfmt --check && oxlint --deny-warnings && bun check && bun test"` (inside a `check` script, `bun check` is the type checker).
- **Husky + lint-staged:** the pre-commit hook runs `lint-staged && bun check --no-script && bun test`; lint-staged runs `oxfmt` and `oxlint --fix --deny-warnings` on staged `*.ts`.
- `bunfig.toml` `[test] pathIgnorePatterns = ["repos/**"]`; tsconfig `include` covers `src/**/*.ts` and `test/**/*.ts`.

### Definition of done

`bun check` is green, plus one manual live run against Jev: a file that clearly follows the rule (exit `0`), one that clearly breaks it (exit `1`, expected line), a bad path (exit `2`) and a missing key (exit `2`).

### Build slices (in order, each ends with `bun check` green)

1. **Toolchain scaffold:** pinned deps (`effect@4.2.0`, `@effect/ai-typesafe`, `@effect/platform-bun`, `@effect/tsgo@0.74.1`, `typescript@7.0.2`, `oxlint@1.95.0`, `oxlint-tsgolint@7.0.2009`, `oxfmt@0.81.0`, `husky`, `lint-staged`, `@types/bun`), the configs and hook above. Done when `bun install && bun check` passes with no code (`bun test --pass-with-no-tests` until tests exist) and each tool fails on an injected problem (format, lint, Effect rule, type error, failing test).
2. **The checker, tested offline:** `cli.ts`, `rulebook.ts`, `report.ts` and `test/cli.test.ts` with every case above. No network.
3. **Live wiring:** `jev.ts` and `main.ts` with the teardown; then the manual live run from the definition of done.
