import { Array, Effect, FileSystem, Option, Path, PathFilter, Schema, SchemaIssue } from 'effect'
import { Yaml } from 'effect/encoding'
import {
  BrokenRulebookFile,
  EmptyRule,
  InvalidPassThreshold,
  NoRulebookFile,
  RuleAndRulebookConflict,
  UnreadableFile,
} from './rulebook.ts'
import { DEFAULT_PASS_THRESHOLD, PassThreshold, Rule, RuleName } from './rulebook.ts'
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

type RulebookFileError =
  | EmptyRule
  | InvalidPassThreshold
  | NoRulebookFile
  | RuleAndRulebookConflict
  | UnreadableFile
  | BrokenRulebookFile

export interface RuleSource {
  readonly maybeRuleText: Option.Option<string>
  readonly maybeRulebookPath: Option.Option<string>
  readonly maybePassThresholdNumber: Option.Option<number>
}

export interface RulesRead {
  readonly rules: ReadonlyArray<RulebookRule>
  readonly maybeRulebookFilePath: Option.Option<string>
}

const RULEBOOK_FILE_NAME = 'rulebook.yml'

export const readRules = ({
  maybeRuleText,
  maybeRulebookPath,
  maybePassThresholdNumber,
}: RuleSource): Effect.Effect<RulesRead, RulebookFileError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    if (Option.isSome(maybeRuleText) && Option.isSome(maybeRulebookPath)) {
      return yield* new RuleAndRulebookConflict()
    }
    if (Option.isSome(maybeRuleText)) {
      const passThresholdNumber = Option.getOrElse(maybePassThresholdNumber, () => DEFAULT_PASS_THRESHOLD)
      const rules = yield* readRuleFromFlags(maybeRuleText.value, passThresholdNumber)
      return { rules, maybeRulebookFilePath: Option.none() }
    }
    const rulebookFilePath = Option.isSome(maybeRulebookPath) ? maybeRulebookPath.value : yield* findRulebookFile
    const rules = yield* readRulebookFile(rulebookFilePath)
    return { rules, maybeRulebookFilePath: Option.some(rulebookFilePath) }
  })

const findRulebookFile = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const currentDirectory = process.cwd()
  const directories = Array.unfold(Option.some(currentDirectory), (maybeDirectory) =>
    Option.map(maybeDirectory, (directory) => {
      const parent = path.dirname(directory)
      return [directory, parent === directory ? Option.none() : Option.some(parent)] as const
    }),
  )
  const candidates = Array.map(directories, (directory) => path.join(directory, RULEBOOK_FILE_NAME))
  const maybeFound = yield* Effect.findFirst(candidates, (candidate) =>
    fileSystem.exists(candidate).pipe(Effect.orElseSucceed(() => false)),
  )
  const found = yield* Effect.fromOption(maybeFound).pipe(
    Effect.mapError(() => new NoRulebookFile({ directory: currentDirectory })),
  )
  return path.relative(currentDirectory, found)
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
