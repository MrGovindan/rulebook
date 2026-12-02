import { Array, Effect, FileSystem, Schema } from 'effect'
import { Decision, DecisionModel } from 'effect/ai'

export const FOLLOWS_THE_RULE_CUT_OFF = 0.5
export const JUDGING_CONCURRENCY = 8

export const Rule = Schema.String.check(Schema.isPattern(/\S/u)).pipe(Schema.brand('Rule'))
export type Rule = typeof Rule.Type

export class EmptyRule extends Schema.TaggedError<EmptyRule, { readonly brand: unique symbol }>()('EmptyRule', {}) {}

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

export type ToolError = EmptyRule | UnreadableFile | UnansweredFile

export class Verdict extends Schema.Class<Verdict, { readonly brand: unique symbol }>('Verdict')({
  path: Schema.String,
  rule: Rule,
  probability: Schema.Finite,
}) {
  get isPass(): boolean {
    return this.probability >= FOLLOWS_THE_RULE_CUT_OFF
  }
}

interface SourceFile {
  readonly path: string
  readonly content: string
}

export const checkFiles = (paths: ReadonlyArray<string>, ruleTexts: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const rules = yield* decodeRules(ruleTexts)
    const files = yield* readFiles(Array.dedupe(paths))
    return yield* judgeFiles(rules, files)
  })

const decodeRules = (ruleTexts: ReadonlyArray<string>) =>
  Effect.forEach(ruleTexts, decodeRule).pipe(Effect.map(Array.dedupe))

const decodeRule = (ruleText: string) =>
  Schema.decodeEffect(Rule)(ruleText).pipe(Effect.mapError(() => new EmptyRule()))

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

const judgeFiles = (rules: ReadonlyArray<Rule>, files: ReadonlyArray<SourceFile>) => {
  const judgments = Array.flatMap(rules, (rule) => Array.map(files, (file) => judgeFile(rule, file)))
  return Effect.all(judgments, { concurrency: JUDGING_CONCURRENCY })
}

const judgeFile = (rule: Rule, file: SourceFile) =>
  Effect.gen(function* () {
    const response = yield* DecisionModel.decide(followsTheRule(rule), { input: file }).pipe(
      Effect.mapError(
        ({ reason: { _tag, message } }) => new UnansweredFile({ path: file.path, reason: _tag, description: message }),
      ),
    )
    return new Verdict({ path: file.path, rule, probability: response.answers.follows.probability })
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
