import { Array, Console, Effect, Option } from 'effect'
import { Argument, Command, Flag } from 'effect/cli'
import { formatPassThresholdIgnored, formatToolErrorLines, formatVerdicts } from './report.ts'
import { readRules } from './rulebook-file.ts'
import type { RuleSource } from './rulebook-file.ts'
import { checkFiles, Concurrency, DEFAULT_CONCURRENCY, isFailing, PassThreshold, Rule, RuleBroken } from './rulebook.ts'
import type { ToolError, Verdict } from './rulebook.ts'

const reportToolError = (error: ToolError) => Effect.forEach(formatToolErrorLines(error), (line) => Console.error(line))

const failIfRuleBroken = (verdicts: ReadonlyArray<Verdict>) => {
  const hasFailingFile = Array.some(verdicts, isFailing)
  return hasFailingFile ? Effect.fail(new RuleBroken()) : Effect.void
}

const warnIfPassThresholdIgnored = (
  maybePassThreshold: Option.Option<PassThreshold>,
  maybeRulebookFilePath: Option.Option<string>,
) =>
  Effect.gen(function* () {
    const isPassThresholdIgnored = Option.isSome(maybePassThreshold) && Option.isSome(maybeRulebookFilePath)
    if (isPassThresholdIgnored) {
      yield* Console.error(formatPassThresholdIgnored(maybeRulebookFilePath.value))
    }
  })

const readRulesAndCheckFiles = (
  paths: ReadonlyArray<string>,
  ruleSource: RuleSource,
  concurrency: Concurrency,
  isFailFast: boolean,
) =>
  Effect.gen(function* () {
    const { rules, maybeRulebookFilePath } = yield* readRules(ruleSource)
    yield* warnIfPassThresholdIgnored(ruleSource.maybePassThreshold, maybeRulebookFilePath)
    return yield* checkFiles(paths, rules, concurrency, isFailFast)
  })

export const rulebook = Command.make(
  'rulebook',
  {
    files: Argument.String('files').pipe(Argument.variadic({ min: 1 })),
    maybeRule: Flag.String('rule').pipe(Flag.withSchema(Rule), Flag.optional),
    maybeGivenRulebookFilePath: Flag.String('rulebook').pipe(Flag.optional),
    maybePassThreshold: Flag.Finite('pass-threshold').pipe(Flag.withSchema(PassThreshold), Flag.optional),
    concurrency: Flag.Int('concurrency').pipe(Flag.withSchema(Concurrency), Flag.withDefault(DEFAULT_CONCURRENCY)),
    isFailFast: Flag.Boolean('fail-fast').pipe(Flag.withDefault(false)),
  },
  ({ files, concurrency, isFailFast, ...ruleSource }) =>
    Effect.gen(function* () {
      const paths = Array.dedupe(files)
      const verdicts = yield* readRulesAndCheckFiles(paths, ruleSource, concurrency, isFailFast).pipe(
        Effect.tapError(reportToolError),
      )
      yield* Effect.forEach(formatVerdicts(verdicts, paths.length), (line) => Console.log(line))
      return yield* failIfRuleBroken(verdicts)
    }),
)
