import { Context, Duration, Option, Result, Schema } from 'effect'
import type { DecisionModel } from 'effect/ai'
import { BrokenVerdictCache, Samples } from './verdict-cache.ts'

export const Rule = Schema.String.check(Schema.isPattern(/\S/u)).pipe(Schema.brand('Rule'))
export type Rule = typeof Rule.Type

export const RuleName = Schema.String.check(Schema.isPattern(/\S/u)).pipe(Schema.brand('RuleName'))
export type RuleName = typeof RuleName.Type

export const PassThreshold = Schema.Finite.check(
  Schema.isBetween({ minimum: 0, maximum: 1, exclusiveMinimum: true, exclusiveMaximum: true }),
).pipe(Schema.brand('PassThreshold'))
export type PassThreshold = typeof PassThreshold.Type

export const DEFAULT_PASS_THRESHOLD = PassThreshold.make(0.5)

export const Concurrency = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(Schema.brand('Concurrency'))
export type Concurrency = typeof Concurrency.Type

export const DEFAULT_CONCURRENCY = Concurrency.make(8)

export const Margin = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 0.5 })).pipe(Schema.brand('Margin'))
export type Margin = typeof Margin.Type

export const Reruns = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Schema.brand('Reruns'))
export type Reruns = typeof Reruns.Type

export class UnreadableFile extends Schema.TaggedError<UnreadableFile, { readonly brand: unique symbol }>()(
  'UnreadableFile',
  {
    path: Schema.String,
    reason: Schema.String,
    description: Schema.String,
  },
) {}

export class BrokenRulebookFile extends Schema.TaggedError<BrokenRulebookFile, { readonly brand: unique symbol }>()(
  'BrokenRulebookFile',
  {
    path: Schema.String,
    problems: Schema.Array(Schema.String),
  },
) {}

export class NoRulebookFile extends Schema.TaggedError<NoRulebookFile, { readonly brand: unique symbol }>()(
  'NoRulebookFile',
  { directory: Schema.String },
) {}

export class RuleAndRulebookConflict extends Schema.TaggedError<
  RuleAndRulebookConflict,
  { readonly brand: unique symbol }
>()('RuleAndRulebookConflict', {}) {}

export class OnlyAndRuleConflict extends Schema.TaggedError<OnlyAndRuleConflict, { readonly brand: unique symbol }>()(
  'OnlyAndRuleConflict',
  {},
) {}

export class UnknownRuleNames extends Schema.TaggedError<UnknownRuleNames, { readonly brand: unique symbol }>()(
  'UnknownRuleNames',
  {
    path: Schema.String,
    unknownNames: Schema.Array(Schema.String),
    knownNames: Schema.Array(Schema.String),
  },
) {}

export class OnlyWithoutRule extends Schema.TaggedError<OnlyWithoutRule, { readonly brand: unique symbol }>()(
  'OnlyWithoutRule',
  {},
) {}

export class TooFewRulesToCompare extends Schema.TaggedError<TooFewRulesToCompare, { readonly brand: unique symbol }>()(
  'TooFewRulesToCompare',
  {},
) {}

export class RulebookWithoutOnly extends Schema.TaggedError<RulebookWithoutOnly, { readonly brand: unique symbol }>()(
  'RulebookWithoutOnly',
  {},
) {}

export class UnansweredFile extends Schema.TaggedError<UnansweredFile, { readonly brand: unique symbol }>()(
  'UnansweredFile',
  {
    path: Schema.String,
    reason: Schema.String,
    description: Schema.String,
  },
) {}

export const RATE_LIMIT_MAX_ATTEMPTS = 5

export interface RateLimited {
  readonly path: string
  readonly wait: Duration.Duration
  readonly attempt: number
}

export class RuleBroken extends Schema.TaggedError<RuleBroken, { readonly brand: unique symbol }>()('RuleBroken', {}) {}

export class NoFilesGiven extends Schema.TaggedError<NoFilesGiven, { readonly brand: unique symbol }>()(
  'NoFilesGiven',
  {},
) {}

export class MissingCredentials extends Schema.TaggedError<MissingCredentials, { readonly brand: unique symbol }>()(
  'MissingCredentials',
  { keys: Schema.Array(Schema.String) },
) {}

export interface NamedDecisionModel {
  readonly decisionModel: DecisionModel.DecisionModel
  readonly modelName: string
}

export class DecisionModelAccess extends Context.Service<
  DecisionModelAccess,
  Result.Result<NamedDecisionModel, MissingCredentials>
>()('DecisionModelAccess') {}

export type ToolError =
  | UnreadableFile
  | BrokenRulebookFile
  | NoRulebookFile
  | RuleAndRulebookConflict
  | OnlyAndRuleConflict
  | OnlyWithoutRule
  | TooFewRulesToCompare
  | RulebookWithoutOnly
  | UnknownRuleNames
  | UnansweredFile
  | NoFilesGiven
  | BrokenVerdictCache

export interface Rerunning {
  readonly margin: Margin
  readonly reruns: Reruns
}

export interface RulebookRule {
  readonly name: RuleName
  readonly rule: Rule
  readonly passThreshold: PassThreshold
  readonly maybeRerunning: Option.Option<Rerunning>
  readonly appliesTo: (path: string) => boolean
}

const Judgment = Schema.Struct({
  score: Schema.Finite,
  samples: Samples,
  isPass: Schema.Boolean,
  isUncertain: Schema.Boolean,
})
export type Judgment = typeof Judgment.Type

export class Verdict extends Schema.Class<Verdict, { readonly brand: unique symbol }>('Verdict')({
  path: Schema.String,
  ruleName: RuleName,
  judgment: Schema.Option(Judgment),
  isReusedFromCache: Schema.Boolean,
}) {}

export const failingJudgment = (verdict: Verdict) => Option.filter(verdict.judgment, ({ isPass }) => !isPass)

export const uncertainJudgment = (verdict: Verdict) => Option.filter(verdict.judgment, ({ isUncertain }) => isUncertain)

export const isFailing = (verdict: Verdict) => Option.isSome(failingJudgment(verdict))

export interface ScoresOfFile {
  readonly path: string
  readonly scores: ReadonlyArray<number>
}
