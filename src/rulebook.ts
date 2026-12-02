import { Array, Context, Effect, FileSystem, Option, Ref, Result, Schema } from 'effect'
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

export interface RulebookRule {
  readonly name: RuleName
  readonly rule: Rule
  readonly passThreshold: PassThreshold
  readonly appliesTo: (path: string) => boolean
}

export class Verdict extends Schema.Class<Verdict, { readonly brand: unique symbol }>('Verdict')({
  path: Schema.String,
  ruleName: RuleName,
  judgment: Schema.Option(Schema.Struct({ score: Schema.Finite, isPass: Schema.Boolean })),
}) {}

export const failingJudgment = (verdict: Verdict) => Option.filter(verdict.judgment, ({ isPass }) => !isPass)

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

const judgeFile = (
  decisionModel: DecisionModel.DecisionModel,
  { name, rule, passThreshold }: RulebookRule,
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
    const score = response.answers.follows.probability
    return new Verdict({
      path: file.path,
      ruleName: name,
      judgment: Option.some({ score, isPass: score >= passThreshold }),
    })
  })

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
