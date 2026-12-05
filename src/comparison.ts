import { Array, Effect, Option } from 'effect'
import { readRules } from './rulebook-file.ts'
import { NoFilesGiven, OnlyWithoutRule, RulebookWithoutOnly, TooFewRulesToCompare } from './rulebook.ts'
import type { Rule, RuleName } from './rulebook.ts'

export interface ComparisonSource {
  readonly files: ReadonlyArray<string>
  readonly rules: ReadonlyArray<Rule>
  readonly maybeOnlyRuleName: Option.Option<RuleName>
  readonly maybeGivenRulebookFilePath: Option.Option<string>
}

export interface ComparisonRead {
  readonly rules: ReadonlyArray<Rule>
  readonly paths: ReadonlyArray<string>
  readonly fileCount: number
}

export const readComparison = ({ files, rules, maybeOnlyRuleName, maybeGivenRulebookFilePath }: ComparisonSource) =>
  Option.match(maybeOnlyRuleName, {
    onNone: () => readComparedRules(files, rules, maybeGivenRulebookFilePath),
    onSome: (onlyRuleName) => readComparedEntryAndRules(files, onlyRuleName, rules, maybeGivenRulebookFilePath),
  })

const readComparedRules = (
  files: ReadonlyArray<string>,
  rules: ReadonlyArray<Rule>,
  maybeGivenRulebookFilePath: Option.Option<string>,
) =>
  Effect.gen(function* () {
    if (Option.isSome(maybeGivenRulebookFilePath)) {
      return yield* new RulebookWithoutOnly()
    }
    const isTooFewRules = rules.length < 2
    if (isTooFewRules) {
      return yield* new TooFewRulesToCompare()
    }
    const areNoFilesGiven = Array.isReadonlyArrayEmpty(files)
    if (areNoFilesGiven) {
      return yield* new NoFilesGiven()
    }
    const paths = Array.dedupe(files)
    return { rules, paths, fileCount: paths.length }
  })

const readComparedEntryAndRules = (
  files: ReadonlyArray<string>,
  onlyRuleName: RuleName,
  furtherRules: ReadonlyArray<Rule>,
  maybeGivenRulebookFilePath: Option.Option<string>,
) =>
  Effect.gen(function* () {
    if (Array.isReadonlyArrayEmpty(furtherRules)) {
      return yield* new OnlyWithoutRule()
    }
    const { rules: entries, listFilesTheRulesSelect } = yield* readRules({
      maybeRule: Option.none(),
      maybeGivenRulebookFilePath,
      onlyRuleNames: [onlyRuleName],
      maybePassThreshold: Option.none(),
      maybeMargin: Option.none(),
      maybeReruns: Option.none(),
    })
    const entry = yield* Effect.fromOption(Array.head(entries)).pipe(Effect.orDie)
    const givenPaths = Array.dedupe(files)
    const areNoFilesGiven = Array.isReadonlyArrayEmpty(files)
    const paths = areNoFilesGiven ? yield* listFilesTheRulesSelect : Array.filter(givenPaths, entry.appliesTo)
    const fileCount = areNoFilesGiven ? paths.length : givenPaths.length
    return { rules: [entry.rule, ...furtherRules], paths, fileCount }
  })
