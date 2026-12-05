import { Array, Effect } from 'effect'
import { askJevHowLikelyTheFileFollows } from './ask-jev.ts'
import type { AskingJev } from './ask-jev.ts'
import { readFiles } from './read-files.ts'
import type { SourceFile } from './read-files.ts'
import { DecisionModelAccess } from './rulebook.ts'
import type { Concurrency, Rule, ScoresOfFile } from './rulebook.ts'

export const compareFiles = (
  paths: ReadonlyArray<string>,
  rules: ReadonlyArray<Rule>,
  concurrency: Concurrency,
  onRateLimited: AskingJev['onRateLimited'],
) =>
  Effect.gen(function* () {
    const files = yield* readFiles(paths)
    if (Array.isReadonlyArrayEmpty(files)) return []

    const { decisionModel } = yield* Effect.fromResult(yield* DecisionModelAccess)
    const asking = { decisionModel, onRateLimited }
    return yield* Effect.forEach(
      files,
      (file: SourceFile) =>
        Effect.forEach(rules, (rule) => askJevHowLikelyTheFileFollows(asking, rule, file)).pipe(
          Effect.map((scores: ReadonlyArray<number>): ScoresOfFile => ({ path: file.path, scores })),
        ),
      { concurrency },
    )
  })
