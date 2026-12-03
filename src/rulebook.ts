import { Array, Number, Context, Effect, FileSystem, Option, Ref, Result, Schema } from 'effect'
import { Decision, DecisionModel } from 'effect/ai'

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

const SCORE_TOLERANCE = 1e-9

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

export class UnansweredFile extends Schema.TaggedError<UnansweredFile, { readonly brand: unique symbol }>()(
  'UnansweredFile',
  {
    path: Schema.String,
    reason: Schema.String,
    description: Schema.String,
  },
) {}

export class RuleBroken extends Schema.TaggedError<RuleBroken, { readonly brand: unique symbol }>()('RuleBroken', {}) {}

export class NoFilesGiven extends Schema.TaggedError<NoFilesGiven, { readonly brand: unique symbol }>()(
  'NoFilesGiven',
  {},
) {}

export class MissingCredentials extends Schema.TaggedError<MissingCredentials, { readonly brand: unique symbol }>()(
  'MissingCredentials',
  { keys: Schema.Array(Schema.String) },
) {}

export class DecisionModelAccess extends Context.Service<
  DecisionModelAccess,
  Result.Result<DecisionModel.DecisionModel, MissingCredentials>
>()('DecisionModelAccess') {}

export type ToolError =
  | UnreadableFile
  | BrokenRulebookFile
  | NoRulebookFile
  | RuleAndRulebookConflict
  | UnansweredFile
  | NoFilesGiven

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
  samples: Schema.NonEmptyArray(Schema.Finite),
  isPass: Schema.Boolean,
  isUncertain: Schema.Boolean,
})
export type Judgment = typeof Judgment.Type

export class Verdict extends Schema.Class<Verdict, { readonly brand: unique symbol }>('Verdict')({
  path: Schema.String,
  ruleName: RuleName,
  judgment: Schema.Option(Judgment),
}) {}

export const failingJudgment = (verdict: Verdict) => Option.filter(verdict.judgment, ({ isPass }) => !isPass)

export const uncertainJudgment = (verdict: Verdict) => Option.filter(verdict.judgment, ({ isUncertain }) => isUncertain)

export const isFailing = (verdict: Verdict) => Option.isSome(failingJudgment(verdict))

class FailedFast extends Schema.TaggedError<FailedFast, { readonly brand: unique symbol }>()('FailedFast', {}) {}

interface Pair {
  readonly rule: RulebookRule
  readonly file: SourceFile
}

interface SourceFile {
  readonly path: string
  readonly content: string
}

export const checkFiles = (
  paths: ReadonlyArray<string>,
  rules: ReadonlyArray<RulebookRule>,
  concurrency: Concurrency,
  isFailFast: boolean,
) =>
  Effect.gen(function* () {
    const pathsSomeRuleAppliesTo = Array.filter(paths, (path) => Array.some(rules, (rule) => rule.appliesTo(path)))
    const files = yield* readFiles(pathsSomeRuleAppliesTo)
    if (Array.isReadonlyArrayEmpty(files)) {
      return []
    }
    const decisionModel = yield* Effect.fromResult(yield* DecisionModelAccess)
    return yield* judgeFiles(decisionModel, rules, files, concurrency, isFailFast)
  })

const readFiles = (paths: ReadonlyArray<string>) => Effect.forEach(paths, readFile)

const readFile = (path: string) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem
    const content = yield* fileSystem
      .readFileString(path)
      .pipe(
        Effect.mapError(
          ({ reason: { _tag, description } }) =>
            new UnreadableFile({ path, reason: _tag, description: description ?? 'could not read the file' }),
        ),
      )
    return { path, content }
  })

const judgeFiles = (
  decisionModel: DecisionModel.DecisionModel,
  rules: ReadonlyArray<RulebookRule>,
  files: ReadonlyArray<SourceFile>,
  concurrency: Concurrency,
  isFailFast: boolean,
) =>
  Effect.gen(function* () {
    const completed = yield* Ref.make<ReadonlyArray<Verdict>>([])
    const pairs = Array.flatMap(rules, (rule) => {
      const filesTheRuleAppliesTo = Array.filter(files, (file) => rule.appliesTo(file.path))
      return Array.map(filesTheRuleAppliesTo, (file) => ({ rule, file }))
    })
    const judgments = Array.map(pairs, ({ rule, file }: Pair) =>
      judgeFile(decisionModel, rule, file).pipe(
        Effect.tap((verdict) => Ref.update(completed, Array.append(verdict))),
        Effect.filterOrFail(
          (verdict) => {
            const shouldStop = isFailing(verdict) && isFailFast
            return !shouldStop
          },
          () => new FailedFast(),
        ),
      ),
    )
    return yield* Effect.all(judgments, { concurrency }).pipe(
      Effect.catchTag('FailedFast', () =>
        Ref.get(completed).pipe(
          Effect.map((done) =>
            Array.map(pairs, ({ rule, file }: Pair) =>
              Array.findFirst(done, (verdict) => {
                const isVerdictForPair = verdict.ruleName === rule.name && verdict.path === file.path
                return isVerdictForPair
              }).pipe(
                Option.getOrElse(() => new Verdict({ path: file.path, ruleName: rule.name, judgment: Option.none() })),
              ),
            ),
          ),
        ),
      ),
    )
  })

const judgeFile = (decisionModel: DecisionModel.DecisionModel, rulebookRule: RulebookRule, file: SourceFile) =>
  Effect.gen(function* () {
    const { name, passThreshold, maybeRerunning } = rulebookRule
    const askJev = askJevHowLikelyTheFileFollows(decisionModel, rulebookRule, file)
    const firstSample = yield* askJev
    const rerunSamples = yield* Option.match(maybeRerunning, {
      onNone: () => Effect.succeed([]),
      onSome: ({ margin, reruns }) =>
        isWithinMargin(firstSample, passThreshold, margin)
          ? Effect.replicateEffect(askJev, reruns)
          : Effect.succeed([]),
    })
    const samples = Array.prepend(rerunSamples, firstSample)
    const score = Number.sumAll(samples) / samples.length
    const wasRerun = Array.isReadonlyArrayNonEmpty(rerunSamples)
    return new Verdict({
      path: file.path,
      ruleName: name,
      judgment: Option.some({
        score,
        samples,
        isPass: isAtOrAbove(score, passThreshold),
        isUncertain:
          wasRerun && Option.exists(maybeRerunning, ({ margin }) => isWithinMargin(score, passThreshold, margin)),
      }),
    })
  })

const askJevHowLikelyTheFileFollows = (
  decisionModel: DecisionModel.DecisionModel,
  { rule }: RulebookRule,
  file: SourceFile,
) =>
  Effect.gen(function* () {
    const response = yield* decisionModel
      .decide(followsTheRule(rule), { input: file })
      .pipe(
        Effect.mapError(
          ({ reason: { _tag, message } }) =>
            new UnansweredFile({ path: file.path, reason: _tag, description: message }),
        ),
      )
    return response.answers.follows.probability
  })

const isAtOrAbove = (score: number, passThreshold: PassThreshold) => score + SCORE_TOLERANCE >= passThreshold

const isWithinMargin = (score: number, passThreshold: PassThreshold, margin: Margin) =>
  Math.abs(score - passThreshold) <= margin + SCORE_TOLERANCE

const followsTheRule = (rule: Rule) =>
  Decision.make({
    input: Schema.Struct({ path: Schema.String, content: Schema.String }),
    decisions: {
      follows: Decision.probability({
        instructions: rule,
        criteria: { true: 'The file follows the rule.', false: 'The file breaks the rule.' },
      }),
    },
  })
