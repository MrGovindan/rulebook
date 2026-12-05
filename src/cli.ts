import { Array, Console, Effect, Option, Path } from 'effect'
import { Argument, Command, Flag } from 'effect/cli'
import {
  formatMissingCredentials,
  formatFlagsIgnored,
  formatRateLimited,
  formatToolErrorLines,
  formatVerdicts,
} from './report.ts'
import { DEFAULT_CACHE_DIRECTORY_NAME } from './verdict-cache.ts'
import { readRules } from './rulebook-file.ts'
import type { RuleSource } from './rulebook-file.ts'
import { checkFiles } from './check-files.ts'
import {
  Concurrency,
  DEFAULT_CONCURRENCY,
  isFailing,
  Margin,
  PassThreshold,
  Reruns,
  Rule,
  RuleBroken,
  RuleName,
} from './rulebook.ts'
import type { MissingCredentials, RulebookRule, ToolError, Verdict } from './rulebook.ts'

export const rulebook = Command.make(
  'rulebook',
  {
    files: Argument.String('files').pipe(Argument.variadic()),
    maybeRule: Flag.String('rule').pipe(Flag.withSchema(Rule), Flag.optional),
    maybeGivenRulebookFilePath: Flag.String('rulebook').pipe(Flag.optional),
    onlyRuleNames: Flag.String('only').pipe(Flag.withSchema(RuleName), Flag.atLeast(0)),
    maybePassThreshold: Flag.Finite('pass-threshold').pipe(Flag.withSchema(PassThreshold), Flag.optional),
    concurrency: Flag.Int('concurrency').pipe(Flag.withSchema(Concurrency), Flag.withDefault(DEFAULT_CONCURRENCY)),
    maybeMargin: Flag.Finite('margin').pipe(Flag.withSchema(Margin), Flag.optional),
    maybeReruns: Flag.Int('reruns').pipe(Flag.withSchema(Reruns), Flag.optional),
    isFailFast: Flag.Boolean('fail-fast').pipe(Flag.withDefault(false)),
    maybeCacheDirectory: Flag.String('cache-dir').pipe(Flag.optional),
    isCacheReadSkipped: Flag.Boolean('no-cache').pipe(Flag.withDefault(false)),
  },
  ({ files, concurrency, isFailFast, maybeCacheDirectory, isCacheReadSkipped, ...ruleSource }) =>
    Effect.gen(function* () {
      const maybeCheckedFiles = yield* readRulesAndCheckFiles(
        files,
        ruleSource,
        concurrency,
        isFailFast,
        maybeCacheDirectory,
        isCacheReadSkipped,
      ).pipe(
        Effect.asSome,
        Effect.catchTag('MissingCredentials', (missingCredentials) =>
          warnMissingCredentials(missingCredentials).pipe(Effect.as(Option.none())),
        ),
        Effect.tapError(reportToolError),
      )
      return yield* Option.match(maybeCheckedFiles, { onNone: () => Effect.void, onSome: reportVerdicts })
    }),
)

const readRulesAndCheckFiles = (
  files: ReadonlyArray<string>,
  ruleSource: RuleSource,
  concurrency: Concurrency,
  isFailFast: boolean,
  maybeCacheDirectory: Option.Option<string>,
  isCacheReadSkipped: boolean,
) =>
  Effect.gen(function* () {
    const { rules, maybeRulebookFilePath, listFilesTheRulesSelect } = yield* readRules(ruleSource)
    yield* warnIfFlagsIgnored(ruleSource, maybeRulebookFilePath)
    const paths = Array.isReadonlyArrayEmpty(files) ? yield* listFilesTheRulesSelect : Array.dedupe(files)
    const directory = yield* findCacheDirectory(maybeCacheDirectory, maybeRulebookFilePath)
    const verdicts = yield* checkFiles(
      paths,
      rules,
      concurrency,
      isFailFast,
      {
        directory,
        isReadSkipped: isCacheReadSkipped,
      },
      (rateLimited) => Console.error(formatRateLimited(rateLimited)),
    )
    return { verdicts, rules, fileCount: paths.length }
  })

const findCacheDirectory = (maybeGivenDirectory: Option.Option<string>, maybeRulebookFilePath: Option.Option<string>) =>
  Effect.gen(function* () {
    if (Option.isSome(maybeGivenDirectory)) {
      return maybeGivenDirectory.value
    }
    const path = yield* Path.Path
    const baseDirectory = Option.match(maybeRulebookFilePath, { onNone: () => '.', onSome: path.dirname })
    return path.join(baseDirectory, DEFAULT_CACHE_DIRECTORY_NAME)
  })

const warnIfFlagsIgnored = (
  { maybePassThreshold, maybeMargin, maybeReruns }: RuleSource,
  maybeRulebookFilePath: Option.Option<string>,
) =>
  Effect.gen(function* () {
    if (Option.isNone(maybeRulebookFilePath)) {
      return
    }
    const ignoredFlags = Array.getSomes([
      Option.as(maybePassThreshold, '--pass-threshold'),
      Option.as(maybeMargin, '--margin'),
      Option.as(maybeReruns, '--reruns'),
    ])
    if (Array.isReadonlyArrayNonEmpty(ignoredFlags)) {
      yield* Console.error(formatFlagsIgnored(ignoredFlags, maybeRulebookFilePath.value))
    }
  })

interface CheckedFiles {
  readonly verdicts: ReadonlyArray<Verdict>
  readonly rules: ReadonlyArray<RulebookRule>
  readonly fileCount: number
}

const reportVerdicts = ({ verdicts, rules, fileCount }: CheckedFiles) =>
  Effect.gen(function* () {
    yield* Effect.forEach(formatVerdicts(verdicts, fileCount, rules), (line) => Console.log(line))
    return yield* failIfRuleBroken(verdicts)
  })

const warnMissingCredentials = (missingCredentials: MissingCredentials) =>
  Console.error(formatMissingCredentials(missingCredentials))

const reportToolError = (error: ToolError) => Effect.forEach(formatToolErrorLines(error), (line) => Console.error(line))

const failIfRuleBroken = (verdicts: ReadonlyArray<Verdict>) => {
  const hasFailingFile = Array.some(verdicts, isFailing)
  return hasFailingFile ? Effect.fail(new RuleBroken()) : Effect.void
}
