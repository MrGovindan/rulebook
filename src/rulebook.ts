import { Array, Effect, FileSystem, Option, Ref, Schema } from 'effect'
import { Decision, DecisionModel } from 'effect/ai'

export const Rule = Schema.String.check(Schema.isPattern(/\S/u)).pipe(Schema.brand('Rule'))
export type Rule = typeof Rule.Type

export const PassThreshold = Schema.Finite.check(
  Schema.isBetween({ minimum: 0, maximum: 1, exclusiveMinimum: true, exclusiveMaximum: true }),
).pipe(Schema.brand('PassThreshold'))
export type PassThreshold = typeof PassThreshold.Type

export const DEFAULT_PASS_THRESHOLD = PassThreshold.make(0.5)

export const Concurrency = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(Schema.brand('Concurrency'))
export type Concurrency = typeof Concurrency.Type

export const DEFAULT_CONCURRENCY = Concurrency.make(8)

export class EmptyRule extends Schema.TaggedError<EmptyRule, { readonly brand: unique symbol }>()('EmptyRule', {}) {}

export class InvalidPassThreshold extends Schema.TaggedError<InvalidPassThreshold, { readonly brand: unique symbol }>()(
  'InvalidPassThreshold',
  {},
) {}

export class InvalidConcurrency extends Schema.TaggedError<InvalidConcurrency, { readonly brand: unique symbol }>()(
  'InvalidConcurrency',
  {},
) {}

export class UnreadableFile extends Schema.TaggedError<UnreadableFile, { readonly brand: unique symbol }>()(
  'UnreadableFile',
  {
    path: Schema.String,
    reason: Schema.String,
    description: Schema.String,
  },
) {}

export class UnansweredFile extends Schema.TaggedError<UnansweredFile, { readonly brand: unique symbol }>()(
  'UnansweredFile',
  {
    path: Schema.String,
    reason: Schema.String,
    description: Schema.String,
  },
) {}

export class RuleBroken extends Schema.TaggedError<RuleBroken, { readonly brand: unique symbol }>()('RuleBroken', {}) {}

export type ToolError = EmptyRule | InvalidPassThreshold | InvalidConcurrency | UnreadableFile | UnansweredFile

export class Verdict extends Schema.Class<Verdict, { readonly brand: unique symbol }>('Verdict')({
  path: Schema.String,
  rule: Rule,
  judgment: Schema.Option(Schema.Struct({ score: Schema.Finite, isPass: Schema.Boolean })),
}) {}

export const failingJudgment = (verdict: Verdict) => Option.filter(verdict.judgment, ({ isPass }) => !isPass)

export const isFailing = (verdict: Verdict) => Option.isSome(failingJudgment(verdict))

class FailedFast extends Schema.TaggedError<FailedFast, { readonly brand: unique symbol }>()('FailedFast', {}) {}

interface Pair {
  readonly rule: Rule
  readonly file: SourceFile
}

interface SourceFile {
  readonly path: string
  readonly content: string
}

export const checkFiles = (
  paths: ReadonlyArray<string>,
  ruleTexts: ReadonlyArray<string>,
  passThresholdNumber: number,
  concurrencyNumber: number,
  isFailFast: boolean,
) =>
  Effect.gen(function* () {
    const rules = yield* decodeRules(ruleTexts)
    const passThreshold = yield* decodePassThreshold(passThresholdNumber)
    const concurrency = yield* decodeConcurrency(concurrencyNumber)
    const files = yield* readFiles(Array.dedupe(paths))
    return yield* judgeFiles(rules, files, passThreshold, concurrency, isFailFast)
  })

const decodeRules = (ruleTexts: ReadonlyArray<string>) =>
  Effect.forEach(ruleTexts, decodeRule).pipe(Effect.map(Array.dedupe))

const decodeRule = (ruleText: string) =>
  Schema.decodeEffect(Rule)(ruleText).pipe(Effect.mapError(() => new EmptyRule()))

const decodePassThreshold = (passThresholdNumber: number) =>
  Schema.decodeEffect(PassThreshold)(passThresholdNumber).pipe(Effect.mapError(() => new InvalidPassThreshold()))

const decodeConcurrency = (concurrencyNumber: number) =>
  Schema.decodeEffect(Concurrency)(concurrencyNumber).pipe(Effect.mapError(() => new InvalidConcurrency()))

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
  rules: ReadonlyArray<Rule>,
  files: ReadonlyArray<SourceFile>,
  passThreshold: PassThreshold,
  concurrency: Concurrency,
  isFailFast: boolean,
) =>
  Effect.gen(function* () {
    const completed = yield* Ref.make<ReadonlyArray<Verdict>>([])
    const pairs = Array.flatMap(rules, (rule) => Array.map(files, (file) => ({ rule, file })))
    const judgments = Array.map(pairs, ({ rule, file }: Pair) =>
      judgeFile(rule, file, passThreshold).pipe(
        Effect.tap((verdict) => Ref.update(completed, Array.append(verdict))),
        Effect.filterOrFail(
          (verdict) => !isFailing(verdict) || !isFailFast,
          () => new FailedFast(),
        ),
      ),
    )
    return yield* Effect.all(judgments, { concurrency }).pipe(
      Effect.catchTag('FailedFast', () =>
        Ref.get(completed).pipe(
          Effect.map((done) =>
            Array.map(pairs, ({ rule, file }: Pair) =>
              Array.findFirst(done, (verdict) => verdict.rule === rule && verdict.path === file.path).pipe(
                Option.getOrElse(() => new Verdict({ path: file.path, rule, judgment: Option.none() })),
              ),
            ),
          ),
        ),
      ),
    )
  })

const judgeFile = (rule: Rule, file: SourceFile, passThreshold: PassThreshold) =>
  Effect.gen(function* () {
    const response = yield* DecisionModel.decide(followsTheRule(rule), { input: file }).pipe(
      Effect.mapError(
        ({ reason: { _tag, message } }) => new UnansweredFile({ path: file.path, reason: _tag, description: message }),
      ),
    )
    const score = response.answers.follows.probability
    return new Verdict({
      path: file.path,
      rule,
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
