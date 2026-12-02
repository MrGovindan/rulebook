import { Array, Effect, FileSystem, Option, Path, PathFilter, Schema, SchemaIssue } from 'effect'
import { Yaml } from 'effect/encoding'
import { BrokenRulebookFile, EmptyRule, InvalidPassThreshold, NoRulebookGiven, UnreadableFile } from './rulebook.ts'
import { PassThreshold, Rule, RuleName } from './rulebook.ts'
import type { RulebookRule } from './rulebook.ts'

const RulebookFileRule = Schema.Struct({
  name: RuleName.check(Schema.isPattern(/^[^\r\n]*$/u)),
  rule: Rule,
  'pass-threshold': PassThreshold,
  files: Schema.Array(Schema.String).check(Schema.isMinLength(1)),
})

const hasUniqueNames = Schema.makeFilter((rules: ReadonlyArray<{ readonly name: RuleName }>) =>
  Array.flatMap(rules, ({ name }, index) => {
    const isRepeat = Array.findFirstIndex(rules, (other) => other.name === name).pipe(
      Option.exists((first) => first < index),
    )
    return isRepeat ? [{ path: [index, 'name'], issue: `Duplicate name ${JSON.stringify(name)}` }] : []
  }),
)

const RulebookFile = Schema.Struct({
  rules: Schema.Array(RulebookFileRule).check(Schema.isMinLength(1), hasUniqueNames),
})

type RulebookFileError = EmptyRule | InvalidPassThreshold | NoRulebookGiven | UnreadableFile | BrokenRulebookFile

export interface RuleSource {
  readonly maybeRuleText: Option.Option<string>
  readonly maybeRulebookPath: Option.Option<string>
  readonly passThresholdNumber: number
}

export const readRules = ({
  maybeRuleText,
  maybeRulebookPath,
  passThresholdNumber,
}: RuleSource): Effect.Effect<ReadonlyArray<RulebookRule>, RulebookFileError, FileSystem.FileSystem | Path.Path> =>
  Option.match(maybeRuleText, {
    onSome: (ruleText) => readRuleFromFlags(ruleText, passThresholdNumber),
    onNone: () =>
      Option.match(maybeRulebookPath, {
        onSome: readRulebookFile,
        onNone: () => Effect.fail(new NoRulebookGiven()),
      }),
  })

const readRuleFromFlags = (ruleText: string, passThresholdNumber: number) =>
  Effect.gen(function* () {
    const rule = yield* Schema.decodeEffect(Rule)(ruleText).pipe(Effect.mapError(() => new EmptyRule()))
    const passThreshold = yield* Schema.decodeEffect(PassThreshold)(passThresholdNumber).pipe(
      Effect.mapError(() => new InvalidPassThreshold()),
    )
    return [{ name: RuleName.make(rule), rule, passThreshold, appliesTo: () => true }]
  })

const readRulebookFile = (rulebookPath: string) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const text = yield* fileSystem.readFileString(rulebookPath).pipe(
      Effect.mapError(
        ({ reason: { _tag, description } }) =>
          new UnreadableFile({
            path: rulebookPath,
            reason: _tag,
            description: description ?? 'could not read the file',
          }),
      ),
    )
    const parsed = yield* Effect.fromResult(Yaml.parse(text)).pipe(
      Effect.mapError(({ message }) => new BrokenRulebookFile({ path: rulebookPath, problems: [message] })),
    )
    const rulebookFile = yield* Schema.decodeUnknownEffect(RulebookFile, {
      errors: 'all',
      onExcessProperty: 'error',
      reportInput: true,
    })(parsed).pipe(
      Effect.mapError(({ issue }) => new BrokenRulebookFile({ path: rulebookPath, problems: describeProblems(issue) })),
    )
    const directory = path.dirname(path.resolve(rulebookPath))
    return Array.map(rulebookFile.rules, (entry): RulebookRule => ({
      name: entry.name,
      rule: entry.rule,
      passThreshold: entry['pass-threshold'],
      appliesTo: appliesToFilesOf(entry.files, directory, path),
    }))
  })

const describeProblems = (issue: SchemaIssue.Issue) =>
  Array.map(SchemaIssue.makeFormatterStandardSchemaV1()(issue).issues, ({ message, path }) => {
    const hasPath = path !== undefined && path.length > 0
    return hasPath ? `at ${describePath(path)}: ${message}` : message
  })

const describePath = (path: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>) =>
  Array.map(path, (segment) => {
    const key = typeof segment === 'object' ? segment.key : segment
    return typeof key === 'string' ? `[${JSON.stringify(key)}]` : `[${String(key)}]`
  }).join('')

// The paths a Rule applies to are matched relative to the Rulebook file's directory.
// PathFilter throws on a path that climbs out of that directory, so those are dropped first.
const appliesToFilesOf = (patterns: ReadonlyArray<string>, directory: string, path: Path.Path) => {
  const filter = PathFilter.select(patterns)
  return (givenPath: string) => {
    const relativePath = path.relative(directory, path.resolve(givenPath))
    const isOutsideDirectory = Array.head(relativePath.split(path.sep)).pipe(Option.exists((first) => first === '..'))
    return !isOutsideDirectory && !PathFilter.excludes(filter, relativePath)
  }
}
