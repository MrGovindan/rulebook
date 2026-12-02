# Dev toolchain: oxlint strict, oxfmt and the Effect LSP on Bun

Type: research
Status: resolved
Map: ../map.md

## Question

How do we set up this repo's hygiene toolchain on Bun so it runs clean both locally and in a single check command? Find: oxlint's strict setup (which categories or plugins, whether type-aware linting needs tsgolint, and the config file shape); whether oxfmt is released and how to configure and run it; how the Effect language service (`@effect/language-service`) is installed, and how its diagnostics are made to run from the command line, not just in the editor; which TypeScript version all of these need (in particular, whether the native TypeScript 7 compiler breaks the language-service plugin); and how `bun check` fits in.

## Answer

Findings: branch `research/dev-toolchain`, file `research/dev-toolchain.md`. Verified in a throwaway Bun 1.4.5 + effect 4.2.0 project: `bun check` passes on clean code and fails on each injected problem.

- TypeScript 7 has no plugin API, so use **`@effect/tsgo@0.74.1`** with `typescript@7.0.2`. The tsconfig plugin name stays `"@effect/language-service"`. CLI diagnostics: `effect-tsgo tsc --noEmit`.
- Strict Effect settings: `ignoreEffectSuggestionsInTscExitCode: false`, and `allowedUnstableApis: ["effect/ai", "effect/cli", "@effect/ai-typesafe"]` (otherwise `DecisionModel` fails the check).
- **One command:** `bun check` runs a `check` script when one exists: `"check": "oxfmt --check && oxlint --deny-warnings && effect-tsgo tsc --noEmit && bun test"`.
- oxlint `1.96.0` with `.oxlintrc.json`. Categories `correctness`, `suspicious`, `pedantic`, `perf` as errors; plugins `eslint typescript unicorn oxc import promise node`; `eslint/max-classes-per-file` off. Type-aware linting via `oxlint-tsgolint@7.0.2009` + `options.typeAware: true`. Don't enable `style`/`restriction` wholesale.
- oxfmt `0.81.0` (beta), configured in `.oxfmtrc.json`; `oxfmt --check`.
- Excluding `repos/`: `"ignorePatterns": ["repos/**"]` in both oxlint and oxfmt configs (oxlint also needs `"node_modules/**"`, or it spins); tsconfig `"include": ["src/**/*.ts"]`; `bunfig.toml` `[test] pathIgnorePatterns = ["repos/**"]`.
- Pitfalls: `bun test` exits 1 with no test files (`--pass-with-no-tests`); pin exact versions. Avoid running the Effect rules inside oxlint (it pins oxlint to 1.93–1.95, and the integration is experimental).
