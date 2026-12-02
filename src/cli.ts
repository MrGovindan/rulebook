import { Array, Console, Effect, Option } from 'effect'
import { Argument, Command, Flag } from 'effect/cli'
import { formatPassThresholdIgnored, formatToolErrorLines, formatVerdicts } from './report.ts'
import { readRules } from './rulebook-file.ts'
import { checkFiles, DEFAULT_CONCURRENCY, isFailing, RuleBroken } from './rulebook.ts'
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
    maybePassThresholdNumber: Flag.Finite('pass-threshold').pipe(Flag.optional),
    concurrency: Flag.Int('concurrency').pipe(Flag.withDefault(DEFAULT_CONCURRENCY)),
    isFailFast: Flag.Boolean('fail-fast').pipe(Flag.withDefault(false)),
  },
  ({ files, maybeRuleText, maybeRulebookPath, maybePassThresholdNumber, concurrency, isFailFast }) =>
    Effect.gen(function* () {
      const paths = Array.dedupe(files)
      const verdicts = yield* Effect.gen(function* () {
        const { rules, maybeRulebookFilePath } = yield* readRules({
          maybeRuleText,
          maybeRulebookPath,
          maybePassThresholdNumber,
        })
        if (Option.isSome(maybePassThresholdNumber) && Option.isSome(maybeRulebookFilePath)) {
          yield* Console.error(formatPassThresholdIgnored(maybeRulebookFilePath.value))
        }
        return yield* checkFiles(paths, rules, concurrency, isFailFast)
      }).pipe(Effect.tapError(reportToolError))
      yield* Effect.forEach(formatVerdicts(verdicts, paths.length), (line) => Console.log(line))
      return yield* failIfRuleBroken(verdicts)
    }),
)
