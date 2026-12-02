import { Array, Console, Effect } from 'effect'
import { Argument, Command, Flag } from 'effect/cli'
import { formatToolError, formatVerdicts } from './report.ts'
import { checkFiles, DEFAULT_CONCURRENCY, DEFAULT_PASS_THRESHOLD, isFailing, RuleBroken } from './rulebook.ts'
import type { ToolError, Verdict } from './rulebook.ts'

const reportToolError = (error: ToolError) => Console.error(formatToolError(error))

const failIfRuleBroken = (verdicts: ReadonlyArray<Verdict>) => {
  const hasFailingFile = Array.some(verdicts, isFailing)
  return hasFailingFile ? Effect.fail(new RuleBroken()) : Effect.void
}

export const rulebook = Command.make(
  'rulebook',
  {
    files: Argument.String('files').pipe(Argument.variadic({ min: 1 })),
    rules: Flag.String('rule').pipe(Flag.atLeast(1)),
    passThreshold: Flag.Finite('pass-threshold').pipe(Flag.withDefault(DEFAULT_PASS_THRESHOLD)),
    concurrency: Flag.Int('concurrency').pipe(Flag.withDefault(DEFAULT_CONCURRENCY)),
    isFailFast: Flag.Boolean('fail-fast').pipe(Flag.withDefault(false)),
  },
  ({ files, rules, passThreshold, concurrency, isFailFast }) =>
    Effect.gen(function* () {
      const verdicts = yield* checkFiles(files, rules, passThreshold, concurrency, isFailFast).pipe(
        Effect.tapError(reportToolError),
      )
      yield* Effect.forEach(formatVerdicts(verdicts), (line) => Console.log(line))
      return yield* failIfRuleBroken(verdicts)
    }),
)
