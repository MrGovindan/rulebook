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
  readonly maybeGivenRulebookFilePath: Option.Option<string>
  readonly maybePassThresholdNumber: Option.Option<number>
}

export interface RulesRead {
  readonly rules: ReadonlyArray<RulebookRule>
  readonly maybeRulebookFilePath: Option.Option<string>
}

export const RULEBOOK_FILE_NAME = 'rulebook.yml'

export const readRules = ({
  maybeRuleText,
  maybeGivenRulebookFilePath,
  maybePassThresholdNumber,
}: RuleSource): Effect.Effect<RulesRead, RulebookFileError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const isRuleAndRulebookConflicting = Option.isSome(maybeRuleText) && Option.isSome(maybeGivenRulebookFilePath)
    if (isRuleAndRulebookConflicting) {
      return yield* new RuleAndRulebookConflict()
    }
    if (Option.isSome(maybeRuleText)) {
      const passThresholdNumber = Option.getOrElse(maybePassThresholdNumber, () => DEFAULT_PASS_THRESHOLD)
      const rules = yield* readRuleFromFlags(maybeRuleText.value, passThresholdNumber)
      return { rules, maybeRulebookFilePath: Option.none() }
    }
    const rulebookFilePath = yield* Option.match(maybeGivenRulebookFilePath, {
      onNone: () => findRulebookFile,
      onSome: Effect.succeed,
    })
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
  const maybeFound = yield* Effect.findFirst(candidates, (candidate) => isRegularFile(fileSystem, candidate))
  const found = yield* Effect.fromOption(maybeFound).pipe(
    Effect.mapError(() => new NoRulebookFile({ directory: currentDirectory })),
  )
  return path.relative(currentDirectory, found)
})

const isRegularFile = (fileSystem: FileSystem.FileSystem, candidate: string) =>
  fileSystem.stat(candidate).pipe(
    Effect.map(({ type }) => type === 'File'),
    Effect.orElseSucceed(() => false),
  )

const readRuleFromFlags = (ruleText: string, passThresholdNumber: number) =>
  Effect.gen(function* () {
    const rule = yield* Schema.decodeEffect(Rule)(ruleText).pipe(Effect.mapError(() => new EmptyRule()))
    const passThreshold = yield* Schema.decodeEffect(PassThreshold)(passThresholdNumber).pipe(
      Effect.mapError(() => new InvalidPassThreshold()),
    )
    return [{ name: RuleName.make(rule), rule, passThreshold, appliesTo: () => true }]
  })

const readRulebookFile = (rulebookFilePath: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    const text = yield* readRulebookFileText(rulebookFilePath)
    const parsed = yield* parseYaml(text, rulebookFilePath)
    const rulebookFile = yield* decodeRulebookFile(parsed, rulebookFilePath)
    const directory = path.dirname(path.resolve(rulebookFilePath))
    return Array.map(rulebookFile.rules, (entry) => toRulebookRule(entry, directory, path))
  })

const readRulebookFileText = (rulebookFilePath: string) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem
    return yield* fileSystem.readFileString(rulebookFilePath).pipe(
      Effect.mapError(
        ({ reason: { _tag, description } }) =>
          new UnreadableFile({
            path: rulebookFilePath,
            reason: _tag,
            description: description ?? 'could not read the file',
          }),
      ),
    )
  })

const parseYaml = (text: string, rulebookFilePath: string) =>
  Effect.fromResult(Yaml.parse(text)).pipe(
    Effect.mapError(({ message }) => new BrokenRulebookFile({ path: rulebookFilePath, problems: [message] })),
  )

const decodeRulebookFile = (parsed: unknown, rulebookFilePath: string) =>
  Schema.decodeUnknownEffect(RulebookFile, {
    errors: 'all',
    onExcessProperty: 'error',
    reportInput: true,
  })(parsed).pipe(
    Effect.mapError(
      ({ issue }) => new BrokenRulebookFile({ path: rulebookFilePath, problems: describeProblems(issue) }),
    ),
  )

const toRulebookRule = (entry: typeof RulebookFileRule.Type, directory: string, path: Path.Path): RulebookRule => ({
  name: entry.name,
  rule: entry.rule,
  passThreshold: entry['pass-threshold'],
  appliesTo: appliesToFilesOf(entry.files, directory, path),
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

const isOutsideDirectory = (relativePath: string, path: Path.Path) =>
  Array.head(relativePath.split(path.sep)).pipe(Option.exists((firstSegment) => firstSegment === '..'))

// PathFilter throws on a path that climbs out of the Rulebook file's directory, so those are dropped first.
const appliesToFilesOf = (patterns: ReadonlyArray<string>, directory: string, path: Path.Path) => {
  const filter = PathFilter.select(patterns)
  return (givenPath: string) => {
    const relativePath = path.relative(directory, path.resolve(givenPath))
    if (isOutsideDirectory(relativePath, path)) {
      return false
    }
    return !PathFilter.excludes(filter, relativePath)
  }
}
