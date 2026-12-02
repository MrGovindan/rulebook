# prefer-readonly-parameter-types forces disables on every tagged-error parameter

Label: needs-triage
Status: resolved

`typescript/prefer-readonly-parameter-types` (pedantic) rejects any parameter typed as a `Schema.TaggedError`, because those extend `Error`, whose `message` and `stack` are mutable. That leaves six `oxlint-disable-next-line` comments:

- the two `Effect.mapError` callbacks in `src/rulebook.ts`
- `formatToolError` and its `Match.tag` callback in `src/report.ts`
- `reportToolError` in `src/cli.ts`
- the `Runtime.Teardown` in `src/main.ts`, whose `Exit` holds a `Cause` of errors

Each new error handler will need another. This breaks **"Comments are rare, and names come first."**

Decide one of:

- Configure the rule's `allow` option in `.oxlintrc.json` for `Error` subclasses (confirm oxlint supports it), then delete the disables.
- Turn the rule off.
- Keep the disables.

## Resolution

Gave the rule an `allow` list in `.oxlintrc.json`:

- our own error classes (`from: "file"`)
- effect's `AiError`, `PlatformError` and `Exit` (`from: "package"`)

All six disables are gone. A lib `Error` entry alone did not work, because the rule matches the exact type name, not subclasses. When a new error class appears, add it to the list. The rule still flags ordinary mutable parameters such as `string[]`.
