import { Array, Console, Effect } from 'effect'
import { Argument, Command, Flag } from 'effect/cli'
import { formatToolError, formatVerdicts } from './report.ts'
import { checkFiles, RuleBroken } from './rulebook.ts'
import type { ToolError, Verdict } from './rulebook.ts'

const reportToolError = (error: ToolError) => Console.error(formatToolError(error))

const failIfRuleBroken = (verdicts: ReadonlyArray<Verdict>) => {
  const hasFailingFile = Array.some(verdicts, (verdict) => !verdict.isPass)
  return hasFailingFile ? Effect.fail(new RuleBroken()) : Effect.void
}

export const rulebook = Command.make(
  'rulebook',
  {
    files: Argument.String('files').pipe(Argument.variadic({ min: 1 })),
    rule: Flag.String('rule'),
  },
  ({ files, rule }) =>
    Effect.gen(function* () {
      const verdicts = yield* checkFiles(files, rule).pipe(Effect.tapError(reportToolError))
      yield* Effect.forEach(formatVerdicts(verdicts), (line) => Console.log(line))
      return yield* failIfRuleBroken(verdicts)
    }),
)
