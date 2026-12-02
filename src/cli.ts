import { Array, Console, Effect } from 'effect'
import { Argument, Command, Flag } from 'effect/cli'
import { formatToolErrorLines, formatVerdicts } from './report.ts'
import { readRules } from './rulebook-file.ts'
import { checkFiles, DEFAULT_CONCURRENCY, DEFAULT_PASS_THRESHOLD, isFailing, RuleBroken } from './rulebook.ts'
import type { ToolError, Verdict } from './rulebook.ts'

const reportToolError = (error: ToolError) => Effect.forEach(formatToolErrorLines(error), (line) => Console.error(line))

const failIfRuleBroken = (verdicts: ReadonlyArray<Verdict>) => {
  const hasFailingFile = Array.some(verdicts, isFailing)
  return hasFailingFile ? Effect.fail(new RuleBroken()) : Effect.void
}

export const rulebook = Command.make(
  'rulebook',
  {
    files: Argument.String('files').pipe(Argument.variadic({ min: 1 })),
    maybeRuleText: Flag.String('rule').pipe(Flag.optional),
    maybeRulebookPath: Flag.String('rulebook').pipe(Flag.optional),
    passThreshold: Flag.Finite('pass-threshold').pipe(Flag.withDefault(DEFAULT_PASS_THRESHOLD)),
    concurrency: Flag.Int('concurrency').pipe(Flag.withDefault(DEFAULT_CONCURRENCY)),
    isFailFast: Flag.Boolean('fail-fast').pipe(Flag.withDefault(false)),
  },
  ({ files, maybeRuleText, maybeRulebookPath, passThreshold, concurrency, isFailFast }) =>
    Effect.gen(function* () {
      const paths = Array.dedupe(files)
      const verdicts = yield* readRules({ maybeRuleText, maybeRulebookPath, passThresholdNumber: passThreshold }).pipe(
        Effect.flatMap((rules) => checkFiles(paths, rules, concurrency, isFailFast)),
        Effect.tapError(reportToolError),
      )
      yield* Effect.forEach(formatVerdicts(verdicts, paths.length), (line) => Console.log(line))
      return yield* failIfRuleBroken(verdicts)
    }),
)
