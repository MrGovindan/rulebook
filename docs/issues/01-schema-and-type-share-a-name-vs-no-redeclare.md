# A schema and its type can't share one name under oxlint's no-redeclare

Label: needs-triage
Status: resolved

`src/rulebook.ts` `Rule` breaks **"A domain value's schema and its type share one name, with no `Schema` suffix."** (`CODING_STANDARDS.md`, Naming). Adding `export type Rule = typeof Rule.Type` fails oxlint's `no-redeclare`, so signatures spell `typeof Rule.Type` instead.

Decide one of:

- Turn off `eslint/no-redeclare` in `.oxlintrc.json` (TypeScript already rejects real redeclarations), then add `export type Rule = typeof Rule.Type` and use `Rule` in the signatures.
- Change the standard to say signatures use `typeof X.Type`.

## Resolution

Turned off `eslint/no-redeclare` in `.oxlintrc.json` (TypeScript still rejects real redeclarations), and added `export type Rule = typeof Rule.Type`. The signatures in `src/rulebook.ts` now take `Rule`.
